const fs = require('fs');
try {
  require('graceful-fs').gracefulify(fs);
} catch (_) {}

require('dotenv').config();
const { app, BrowserWindow, ipcMain, protocol, Tray, Menu, nativeImage } = require('electron');

// Задаём AppUserModelId ДО создания окна — иначе уведомления покажут иконку Electron
app.setAppUserModelId('ru.diverlin.divlauncher');

protocol.registerSchemesAsPrivileged([
  { scheme: 'local-file', privileges: { bypassCSP: true, secure: true, supportFetchAPI: true, corsEnabled: true, stream: true } }
]);

const { autoUpdater } = require('electron-updater');
const path = require('path');
const axios = require('axios');
axios.defaults.proxy = false;
const AdmZip = require('adm-zip');

const setupClient = require('./core/client');
const { getActiveSessionContext } = setupClient;
const setupServer = require('./core/server');
const { isServerRunning, getServerLogBuffer } = setupServer;
const { resolveClientPath } = require('./core/buildsConfig');
const { normalizeRelPath, safeResolvePath } = require('./core/packSync');
const { inferContentType } = require('./core/packFilter');
const { initDiscord, setIdleStatus, setPlayingStatus } = require('./core/discord');

const activeLocalFileStreams = new Set();

function normalizePathForCompare(targetPath) {
  const resolved = path.resolve(targetPath);
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved;
}

function releaseLocalFileHandles(dirOrFilePath) {
  if (!dirOrFilePath) return Promise.resolve(0);
  const target = normalizePathForCompare(dirOrFilePath);
  const targetPrefix = target.endsWith(path.sep) ? target : target + path.sep;
  const closePromises = [];

  for (const entry of Array.from(activeLocalFileStreams)) {
    const entryPath = normalizePathForCompare(entry.filePath);
    if (entryPath === target || entryPath.startsWith(targetPrefix)) {
      closePromises.push(entry.close());
    }
  }

  if (closePromises.length === 0) return Promise.resolve(0);
  return Promise.allSettled(closePromises).then(() => closePromises.length);
}

function createTrackedFileWebStream(filePath, streamOptions, signal) {
  const readStream = fs.createReadStream(filePath, streamOptions);
  let closed = false;
  let controllerRef = null;
  let closeResolve = null;

  const closedPromise = new Promise((resolve) => {
    closeResolve = resolve;
  });

  const finishTracking = () => {
    activeLocalFileStreams.delete(entry);
    if (closeResolve) {
      closeResolve();
      closeResolve = null;
    }
  };

  const cleanup = (fromError = null) => {
    if (closed) return;
    closed = true;
    activeLocalFileStreams.delete(entry);
    if (signal) {
      try { signal.removeEventListener('abort', onAbort); } catch (_) {}
    }
    if (!readStream.destroyed) {
      try { readStream.destroy(); } catch (_) {}
    }
    if (controllerRef) {
      try {
        if (fromError) {
          controllerRef.error(fromError);
        } else {
          controllerRef.close();
        }
      } catch (_) {}
      controllerRef = null;
    }
    setTimeout(finishTracking, 50);
  };

  const onAbort = () => cleanup();

  const entry = {
    filePath,
    stream: readStream,
    close: () => {
      cleanup();
      return closedPromise;
    },
  };

  activeLocalFileStreams.add(entry);

  if (signal) {
    if (signal.aborted) {
      cleanup();
    } else {
      signal.addEventListener('abort', onAbort, { once: true });
    }
  }

  readStream.on('close', finishTracking);

  return new ReadableStream({
    start(controller) {
      controllerRef = controller;
      if (closed) {
        try { controller.close(); } catch (_) {}
        controllerRef = null;
        return;
      }

      readStream.on('data', (chunk) => {
        if (closed || !controllerRef) {
          if (!readStream.destroyed) {
            try { readStream.destroy(); } catch (_) {}
          }
          return;
        }
        try {
          controllerRef.enqueue(new Uint8Array(chunk.buffer, chunk.byteOffset, chunk.byteLength));
          if (controllerRef.desiredSize !== null && controllerRef.desiredSize <= 0) {
            readStream.pause();
          }
        } catch (_) {
          cleanup();
        }
      });

      readStream.on('end', () => {
        cleanup();
      });

      readStream.on('error', (err) => {
        if (closed) return;
        cleanup(err);
      });
    },
    pull() {
      if (!closed && readStream.isPaused()) {
        readStream.resume();
      }
    },
    cancel() {
      cleanup();
    },
  });
}

function resolveLocalFileRequestPath(requestUrl) {
  let rawUrl = String(requestUrl || '').replace(/^local-file:\/\//i, '');
  let decodedPath = rawUrl;
  try { decodedPath = decodeURIComponent(rawUrl); } catch (_) {}
  let filePath = decodedPath;
  if (process.platform === 'win32') {
    if (/^\/[a-zA-Z][:|]/.test(filePath)) {
      filePath = filePath.substring(1);
    }
    filePath = filePath.replace(/^([a-zA-Z])\|/, '$1:');
    if (/^[a-zA-Z]\/[^:]/.test(filePath)) {
      filePath = filePath.charAt(0) + ':/' + filePath.substring(2);
    }
  }
  const normalized = path.normalize(filePath);
  if (fs.existsSync(normalized)) return normalized;
  const withoutQuery = normalized.split(/[?#]/)[0];
  if (withoutQuery && withoutQuery !== normalized && fs.existsSync(withoutQuery)) {
    return withoutQuery;
  }
  return normalized;
}

let mainWindow = null;
let isInTrayMode = false;
let isExplicitQuit = false;
let tray = null;
let trayContext = { activePackName: null, hasRunningServer: false };
let trayDestroyTimer = null;
let autoUpdaterInitialized = false;
let hasCheckedUpdatesOnStart = false;

function sendToMainWindow(channel, ...args) {
  try {
    if (
      mainWindow &&
      !mainWindow.isDestroyed() &&
      mainWindow.webContents &&
      !mainWindow.webContents.isDestroyed()
    ) {
      mainWindow.webContents.send(channel, ...args);
      return true;
    }
  } catch (_) {}
  return false;
}

function getTrayIcon() {
  const candidates = [
    path.join(__dirname, '..', 'icon.png'),
    path.join(__dirname, '..', 'icon.ico'),
    process.resourcesPath ? path.join(process.resourcesPath, 'icon.png') : null,
    process.resourcesPath ? path.join(process.resourcesPath, 'icon.ico') : null
  ].filter(Boolean);

  for (const p of candidates) {
    if (!fs.existsSync(p)) continue;

    // Prefer createFromBuffer: works reliably both in dev and inside app.asar on Windows
    try {
      const buf = fs.readFileSync(p);
      let img = nativeImage.createFromBuffer(buf);
      if (img && !img.isEmpty()) {
        const size = img.getSize();
        if (size.width > 32 || size.height > 32) {
          img = img.resize({ width: 32, height: 32, quality: 'best' });
        }
        return img;
      }
    } catch (_) {}

    // Fallback to createFromPath (e.g. for .ico outside app.asar)
    try {
      const img = nativeImage.createFromPath(p);
      if (img && !img.isEmpty()) {
        return img;
      }
    } catch (_) {}
  }

  return nativeImage.createEmpty();
}

function buildTrayMenu(ctx) {
  let statusLabel = 'Работает в фоне';
  if (ctx.activePackName && ctx.hasRunningServer) {
    statusLabel = `Играет: ${ctx.activePackName} • Сервер запущен`;
  } else if (ctx.activePackName) {
    statusLabel = `Играет: ${ctx.activePackName}`;
  } else if (ctx.hasRunningServer) {
    statusLabel = 'Сервер запущен';
  }

  return Menu.buildFromTemplate([
    {
      label: 'Открыть лаунчер',
      click: () => restoreMainWindow()
    },
    {
      label: statusLabel,
      enabled: false
    },
    { type: 'separator' },
    {
      label: 'Выход',
      click: () => {
        isExplicitQuit = true;
        isInTrayMode = false;
        destroyTray();
        app.quit();
      }
    }
  ]);
}

function destroyTray() {
  if (tray) {
    try {
      if (!tray.isDestroyed()) tray.destroy();
    } catch (_) {}
    tray = null;
  }
}

function ensureTray(context = {}) {
  trayContext = { ...trayContext, ...context };
  if (!tray || tray.isDestroyed()) {
    tray = new Tray(getTrayIcon());
    tray.on('click', () => restoreMainWindow());
    tray.on('double-click', () => restoreMainWindow());
  }
  const tooltip = trayContext.activePackName
    ? `DivLauncher — ${trayContext.activePackName}`
    : 'DivLauncher';
  tray.setToolTip(tooltip);
  tray.setContextMenu(buildTrayMenu(trayContext));
}

function updateTrayContext(context = {}) {
  trayContext = { ...trayContext, ...context };
  if (tray && !tray.isDestroyed()) {
    const tooltip = trayContext.activePackName
      ? `DivLauncher — ${trayContext.activePackName}`
      : 'DivLauncher';
    tray.setToolTip(tooltip);
    tray.setContextMenu(buildTrayMenu(trayContext));
  }
}

function enterTrayMode(context = {}) {
  isInTrayMode = true;
  ensureTray(context);

  if (trayDestroyTimer) {
    clearTimeout(trayDestroyTimer);
    trayDestroyTimer = null;
  }

  sendToMainWindow('entering-tray-mode');

  trayDestroyTimer = setTimeout(() => {
    trayDestroyTimer = null;
    if (!isInTrayMode) return;
    if (mainWindow && !mainWindow.isDestroyed()) {
      const winToDestroy = mainWindow;
      mainWindow = null;
      winToDestroy.destroy();
    } else {
      mainWindow = null;
    }
  }, 80);
}

function restoreMainWindow() {
  if (trayDestroyTimer) {
    clearTimeout(trayDestroyTimer);
    trayDestroyTimer = null;
  }
  isInTrayMode = false;
  destroyTray();

  if (mainWindow && !mainWindow.isDestroyed()) {
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.show();
    mainWindow.focus();
    return;
  }

  createWindow();
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.show();
    mainWindow.focus();
  }
}

function exitAppKeepingGame() {
  if (trayDestroyTimer) {
    clearTimeout(trayDestroyTimer);
    trayDestroyTimer = null;
  }
  isExplicitQuit = true;
  isInTrayMode = false;
  isCleanExit = true;
  destroyTray();

  Promise.race([
    sendOfflinePresence(),
    new Promise((resolve) => setTimeout(resolve, 1800))
  ]).finally(() => {
    app.exit(0);
  });
}

function setupAutoUpdater() {
  if (autoUpdaterInitialized) return;
  autoUpdaterInitialized = true;

  autoUpdater.autoDownload = false;
  autoUpdater.autoInstallOnAppQuit = true;

  autoUpdater.on('update-available', (info) => {
    sendToMainWindow('update-available', info.version);
  });

  autoUpdater.on('update-not-available', () => {
    sendToMainWindow('update-not-available');
  });

  autoUpdater.on('download-progress', (progressObj) => {
    sendToMainWindow('update-progress', Math.round(progressObj.percent));
  });

  autoUpdater.on('update-downloaded', () => {
    sendToMainWindow('update-downloaded');
  });

  ipcMain.on('restart-and-install', () => {
    isExplicitQuit = true;
    autoUpdater.quitAndInstall(false, true);
  });
}

function getCloseTrayContext() {
  const sessionCtx = typeof getActiveSessionContext === 'function'
    ? getActiveSessionContext()
    : { runningGame: false, activePackName: null, afterLaunchMode: null };
  const hasRunningServer = typeof isServerRunning === 'function' ? Boolean(isServerRunning()) : false;
  return {
    shouldHideToTray: Boolean(sessionCtx.runningGame || hasRunningServer),
    activePackName: sessionCtx.activePackName || null,
    hasRunningServer
  };
}

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1100,
    height: 680,
    minWidth: 860,
    minHeight: 560,
    resizable: true,
    maximizable: true,
    frame: false,
    transparent: true,
    icon: path.join(__dirname, '..', 'icon.ico'),
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      nodeIntegration: false,
      contextIsolation: true,
      webSecurity: true,
      devTools: !app.isPackaged
    }
  });

  mainWindow.on('maximize', () => {
    sendToMainWindow('window-maximized-changed', true);
  });

  mainWindow.on('unmaximize', () => {
    sendToMainWindow('window-maximized-changed', false);
  });

  mainWindow.on('close', (e) => {
    if (isExplicitQuit) return;
    if (isInTrayMode) {
      e.preventDefault();
      return;
    }
    const { shouldHideToTray, activePackName, hasRunningServer } = getCloseTrayContext();
    if (shouldHideToTray) {
      e.preventDefault();
      enterTrayMode({ activePackName, hasRunningServer });
    }
  });

  mainWindow.on('closed', () => {
    mainWindow = null;
  });

  mainWindow.webContents.setUserAgent("Mozilla/5.0 (Windows NT 5.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36".replace("Windows NT 5.0", "Windows NT 10.0"));

  mainWindow.setMenu(null);

  // Режим разработчика — DevTools открываются только в локальной разработке и отключены в релизных сборках
  if (!app.isPackaged) {
    mainWindow.webContents.openDevTools();
  }

  // Проверяем обновления один раз при первом запуске окна
  if (!hasCheckedUpdatesOnStart) {
    hasCheckedUpdatesOnStart = true;
    mainWindow.once('ready-to-show', () => {
      autoUpdater.checkForUpdatesAndNotify();
    });
  }

  // Грузим собранный билд React из папки dist-ui
  mainWindow.loadFile(path.join(__dirname, '..', 'dist-ui', 'index.html'));
}

app.whenReady().then(() => {
  protocol.handle('local-file', async (request) => {
    try {
      const normalized = resolveLocalFileRequestPath(request.url);
      let stat;
      try {
        stat = await fs.promises.stat(normalized);
      } catch (_) {
        console.warn('[local-file] file not found:', normalized);
        return new Response('File not found', { status: 404 });
      }
      if (!stat.isFile()) {
        return new Response('File not found', { status: 404 });
      }

      const fileSize = stat.size;
      const contentType = inferContentType(normalized);
      const baseHeaders = {
        'Content-Type': contentType,
        'Accept-Ranges': 'bytes',
        'Cache-Control': 'no-store',
      };

      if (request.method === 'HEAD') {
        return new Response(null, {
          status: 200,
          headers: {
            ...baseHeaders,
            'Content-Length': String(fileSize),
          },
        });
      }

      const rangeHeader = request.headers.get('range');
      if (rangeHeader) {
        const match = /^bytes=(\d*)-(\d*)$/i.exec(rangeHeader.trim());
        if (!match) {
          return new Response(null, {
            status: 416,
            headers: { 'Content-Range': `bytes */${fileSize}` },
          });
        }

        const startStr = match[1];
        const endStr = match[2];
        let start;
        let end;

        if (startStr === '' && endStr !== '') {
          const suffixLen = parseInt(endStr, 10);
          if (isNaN(suffixLen) || suffixLen <= 0 || fileSize === 0) {
            return new Response(null, {
              status: 416,
              headers: { 'Content-Range': `bytes */${fileSize}` },
            });
          }
          start = Math.max(0, fileSize - suffixLen);
          end = fileSize - 1;
        } else {
          start = startStr === '' ? 0 : parseInt(startStr, 10);
          end = endStr === '' ? fileSize - 1 : parseInt(endStr, 10);
        }

        if (fileSize === 0 || isNaN(start) || isNaN(end) || start < 0 || start >= fileSize || start > end) {
          return new Response(null, {
            status: 416,
            headers: { 'Content-Range': `bytes */${fileSize}` },
          });
        }

        end = Math.min(end, fileSize - 1);
        const chunkSize = end - start + 1;
        const webStream = createTrackedFileWebStream(normalized, { start, end }, request.signal);
        return new Response(webStream, {
          status: 206,
          headers: {
            ...baseHeaders,
            'Content-Range': `bytes ${start}-${end}/${fileSize}`,
            'Content-Length': String(chunkSize),
          },
        });
      }

      if (fileSize === 0) {
        return new Response(new Uint8Array(0), {
          status: 200,
          headers: {
            ...baseHeaders,
            'Content-Length': '0',
          },
        });
      }

      const webStream = createTrackedFileWebStream(normalized, {}, request.signal);
      return new Response(webStream, {
        status: 200,
        headers: {
          ...baseHeaders,
          'Content-Length': String(fileSize),
        },
      });
    } catch (err) {
      console.error('[local-file] protocol handle error:', err);
      return new Response('Error loading file', { status: 500 });
    }
  });

  setupAutoUpdater();
  createWindow();
  setupClient(ipcMain, {
    releaseLocalFileHandles,
    sendToMainWindow,
    enterTrayMode,
    restoreMainWindow,
    updateTrayContext,
    exitAppKeepingGame,
    isInTrayMode: () => isInTrayMode,
    isServerRunning,
    getServerLogBuffer
  });
  setupServer(ipcMain, { sendToMainWindow });
  initDiscord();
});

app.on('window-all-closed', () => {
  if (isInTrayMode) return;
  if (process.platform !== 'darwin') app.quit();
});

// Сброс статуса в offline при закрытии лаунчера
async function sendOfflinePresence() {
  try {
    const AUTH_SERVER = process.env.AUTH_SERVER || 'https://mcauth.diverlin.ru';
    let token = global.launcherAuthToken;
    if (!token) {
      try {
        const cacheCandidates = [
          path.join(app.getPath('userData'), 'custom_auth_cache.json'),
          path.join(app.getPath('appData'), 'div-launcher', 'custom_auth.json')
        ];
        for (const cacheFile of cacheCandidates) {
          if (fs.existsSync(cacheFile)) {
            const cached = JSON.parse(fs.readFileSync(cacheFile, 'utf8'));
            if (cached && cached.webToken) {
              token = cached.webToken;
              break;
            }
          }
        }
      } catch (_) {}
    }
    if (token && token !== 'offline') {
      const headers = { Authorization: `Bearer ${token}` };
      const data = { current_activity: 'offline', current_game: null };
      await Promise.allSettled([
        axios.post(`${AUTH_SERVER}/api/profile/customize`, data, { headers, timeout: 1500 }),
        axios.post(`${AUTH_SERVER}/api/user/heartbeat`, { status: 'offline' }, { headers, timeout: 1500 })
      ]);
    }
  } catch (e) {}
}

let isCleanExit = false;
app.on('before-quit', (e) => {
  if (isInTrayMode) {
    isInTrayMode = false;
    destroyTray();
  }
  if (isCleanExit) return;
  e.preventDefault();
  isCleanExit = true;
  sendOfflinePresence().finally(() => {
    app.exit(0);
  });
});

/*
app.on('before-quit-legacy', () => {
  try {
    const axios = require('axios');
    const AUTH_SERVER = process.env.AUTH_SERVER || 'https://mcauth.diverlin.ru';
    const token = global.launcherAuthToken;
    if (token) {
      // keepAlive: true позволяет запросу завершиться даже при выходе
      axios.post(`${AUTH_SERVER}/api/user/heartbeat`, { status: 'offline' }, {
        headers: { Authorization: `Bearer ${token}` },
        timeout: 2000
      }).catch(() => {});
    }
  } catch (e) {}
});

*/

// Обработка кнопок интерфейса
ipcMain.on('window-minimize', () => {
  if (mainWindow) mainWindow.minimize();
});

ipcMain.on('window-maximize', () => {
  if (!mainWindow) return;
  if (mainWindow.isMaximized()) mainWindow.unmaximize();
  else mainWindow.maximize();
});

ipcMain.on('window-close', () => {
  if (!isExplicitQuit) {
    if (isInTrayMode) return;
    const { shouldHideToTray, activePackName, hasRunningServer } = getCloseTrayContext();
    if (shouldHideToTray) {
      enterTrayMode({ activePackName, hasRunningServer });
      return;
    }
  }
  isExplicitQuit = true;
  app.quit();
});

ipcMain.on('check-for-updates', () => {
  autoUpdater.checkForUpdatesAndNotify();
});

ipcMain.on('download-update', () => {
  autoUpdater.downloadUpdate();
});

// --- DISCORD RPC СОБЫТИЯ ---
ipcMain.on('discord-status-idle', (event, username, isOffline, lang) => {
  setIdleStatus(username, isOffline, lang);
});

ipcMain.on('discord-status-playing', (event, packName, username, isOffline, lang) => {
  setPlayingStatus(packName, username, isOffline, lang);
});

// Умное получение версии (чтобы в dev-режиме не показывало версию Electron)
ipcMain.handle('get-app-version', () => {
  try {
    const packageJsonPath = path.join(__dirname, '..', 'package.json');
    if (fs.existsSync(packageJsonPath)) {
      const packageJson = JSON.parse(fs.readFileSync(packageJsonPath, 'utf8'));
      return packageJson.version;
    }
    return app.getVersion();
  } catch (e) {
    console.error("Ошибка при чтении package.json:", e);
    return app.getVersion();
  }
});

ipcMain.handle('get-system-memory', () => {
  try {
    const os = require('os');
    return Math.round(os.totalmem() / (1024 * 1024 * 1024));
  } catch (e) {
    console.error("Ошибка при получении памяти системы:", e);
    return 16;
  }
});

// --- Сохраняем JWT токен для использования при before-quit ---
ipcMain.on('set-auth-token', (event, token) => {
  global.launcherAuthToken = token;
});

// --- ОБНОВЛЕНИЕ СБОРКИ (МОДПАКОВ) ---
ipcMain.on('update-pack', async (event, pack) => {
  try {
    // 1. Проверяем правильную ссылку из твоего JSON
    if (!pack.packZipUrl) {
      throw new Error('В modpacks.json не указана ссылка (packZipUrl) на архив сборки!');
    }

    // 2. Берем точный путь из твоего JSON (clientDir) через buildsConfig
    const rootPath = resolveClientPath(pack.clientDir);

    if (!fs.existsSync(rootPath)) {
      fs.mkdirSync(rootPath, { recursive: true });
    }

    const zipPath = path.join(rootPath, 'update.zip');

    // Начинаем скачивание архива
    event.reply('launch-progress', { stage: 'download_mods', percent: 0, detail: 'Подготовка к загрузке сборки...' });

    const response = await axios({
      url: pack.packZipUrl, // ИСПОЛЬЗУЕМ ПРАВИЛЬНОЕ ПОЛЕ
      method: 'GET',
      responseType: 'stream'
    });

    const totalLength = parseInt(response.headers['content-length'], 10);
    let downloaded = 0;

    const writer = fs.createWriteStream(zipPath);

    response.data.on('data', (chunk) => {
      downloaded += chunk.length;
      if (totalLength) {
        const percent = Math.round((downloaded / totalLength) * 100);
        event.reply('download-progress', percent);
      }
    });

    response.data.pipe(writer);

    await new Promise((resolve, reject) => {
      writer.on('finish', resolve);
      writer.on('error', reject);
    });

    // Распаковка архива (с сохранением пользовательских config/** и options.txt)
    event.reply('launch-progress', { stage: 'download_mods', percent: 99, detail: 'Распаковка файлов...' });

    const zip = new AdmZip(zipPath);
    for (const entry of zip.getEntries()) {
      if (entry.isDirectory) continue;
      let relPosix;
      try {
        relPosix = normalizeRelPath(entry.entryName);
      } catch {
        continue;
      }
      const targetPath = safeResolvePath(rootPath, relPosix);
      const lowerRel = relPosix.toLowerCase();
      const isPreserved = lowerRel === 'options.txt' || lowerRel.startsWith('config/');
      if (isPreserved && fs.existsSync(targetPath)) {
        continue;
      }
      const parentDir = path.dirname(targetPath);
      if (!fs.existsSync(parentDir)) {
        fs.mkdirSync(parentDir, { recursive: true });
      }
      fs.writeFileSync(targetPath, entry.getData());
    }

    fs.unlinkSync(zipPath);

    event.reply('update-done');

  } catch (error) {
    console.error("Ошибка при обновлении сборки:", error);
    event.reply('launch-progress', 'Ошибка обновления: ' + error.message);
    event.reply('launch-error', error.message);
  }
});
