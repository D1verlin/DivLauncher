const path = require('path');
const fs = require('fs');
const http = require('http');
const https = require('https');
const axios = require('axios');
const extract = require('extract-zip');
const AdmZip = require('adm-zip');
const archiver = require('archiver');
const {
  syncOfficialPack,
  checkPackIntegrity,
  repairPackIntegrity,
  computeFileSha256,
  normalizeRelPath,
  safeResolvePath,
  isBlockedPath,
  inferDefaultPolicy,
  inferDefaultSide
} = require('./packSync');
const {
  PACK_MEDIA_PROPS,
  ALWAYS_EXCLUDED_DIRS,
  DEFAULT_EXPORT_WHITELIST,
  isDefaultExportEntry,
  shouldPruneDir,
  shouldExcludeFile,
  normalizeRelPath: filterNormalizeRelPath,
  isRemoteOrInlineAsset,
  resolveLocalAssetPath,
  inferContentType
} = require('./packFilter');

require('dotenv').config({ path: path.join(__dirname, '../../.env') });
const { S3Client, PutObjectCommand, HeadObjectCommand, ListObjectsV2Command, DeleteObjectsCommand } = require('@aws-sdk/client-s3');
const { Upload } = require('@aws-sdk/lib-storage');

const R2_SINGLE_PUT_THRESHOLD = 5 * 1024 * 1024; // 5 MB
const R2_PUBLIC_BASE_URL = 'https://mc.diverlin.ru';

function buildR2PublicUrl(remoteKey, base = R2_PUBLIC_BASE_URL) {
  const cleanBase = String(base || R2_PUBLIC_BASE_URL).replace(/\/+$/, '');
  const cleanKey = String(remoteKey || '').replace(/^\/+/, '');
  const encodedKey = cleanKey
    .split('/')
    .map((segment) => encodeURIComponent(segment))
    .join('/');
  return `${cleanBase}/${encodedKey}`;
}

function extractHttpErrorMessage(err) {
  if (!err) return 'Неизвестная ошибка';
  const data = err.response?.data;
  if (data && typeof data === 'object') {
    const msg = data.message || data.errorMessage;
    const code = data.error;
    if (msg && code && String(msg).toLowerCase() !== String(code).toLowerCase() && !String(msg).includes(String(code))) {
      return `${code}: ${msg}`;
    }
    if (msg) return String(msg);
    if (code) return String(code);
  } else if (typeof data === 'string' && data.trim()) {
    return data.trim().slice(0, 300);
  }
  const s3Status = err.$metadata?.httpStatusCode;
  if (s3Status && err.name) {
    return `${err.name} (HTTP ${s3Status}): ${err.message || ''}`.trim();
  }
  return err.message || String(err);
}

function isRetryableR2Error(err) {
  if (!err) return false;
  if (err.name === 'AbortError' || err.code === 'ERR_CANCELED') return false;
  const status = err.response?.status || err.$metadata?.httpStatusCode || err.statusCode || err.status;
  if (status === 400 || status === 401 || status === 403 || status === 404 || status === 422) return false;
  if (status >= 500 || status === 429 || status === 408) return true;
  const codeOrName = String(err.name || err.code || err.Code || err.response?.data?.error || '');
  if (/InternalServerError|InternalError|ServiceUnavailable|SlowDown|RequestTimeout|TimeoutError|NetworkingError|ECONNRESET|ETIMEDOUT|ECONNABORTED|EPIPE|ENOTFOUND|EAI_AGAIN/i.test(codeOrName)) {
    return true;
  }
  const msg = String(err.message || err.response?.data?.message || err.response?.data?.errorMessage || '');
  if (/InternalServerError|Internal Server Error|socket hang up|ECONNRESET|ETIMEDOUT|EPIPE|temporarily unavailable/i.test(msg)) {
    return true;
  }
  return false;
}

async function withR2Retry(fn, { retries = 3, baseDelayMs = 600, signal = null, label = '' } = {}) {
  let lastErr = null;
  for (let attempt = 0; attempt <= retries; attempt++) {
    if (signal && signal.aborted) {
      const abortErr = new Error('ABORTED');
      abortErr.name = 'AbortError';
      throw abortErr;
    }
    try {
      return await fn(attempt);
    } catch (err) {
      lastErr = err;
      if ((signal && signal.aborted) || err?.name === 'AbortError' || err?.code === 'ERR_CANCELED') {
        throw err;
      }
      if (attempt >= retries || !isRetryableR2Error(err)) {
        throw err;
      }
      const delay = Math.round(baseDelayMs * Math.pow(2, attempt) + Math.random() * 200);
      if (label) {
        console.warn(`[R2 retry] ${label} failed (attempt ${attempt + 1}/${retries + 1}): ${extractHttpErrorMessage(err)}. Retrying in ${delay}ms...`);
      }
      await new Promise((resolve, reject) => {
        const timer = setTimeout(resolve, delay);
        if (signal) {
          const onAbort = () => {
            clearTimeout(timer);
            const abortErr = new Error('ABORTED');
            abortErr.name = 'AbortError';
            reject(abortErr);
          };
          signal.addEventListener('abort', onAbort, { once: true });
        }
      });
    }
  }
  throw lastErr;
}

function getR2Client() {
  const accountId = process.env.R2_PUBLISH_ACCOUNT_ID || '56f46b6d72aab3a75bd5103fe9fa174c';
  const accessKeyId = process.env.R2_PUBLISH_ACCESS_KEY_ID || 'bc214cac1b1bbd9e233528705c3b162a';
  const secretAccessKey = process.env.R2_PUBLISH_SECRET_ACCESS_KEY || 'e9c18259a2677459b5f32ff2f3a14a9de19a6e7c99fc70afa8f67d3f20c73bcc';
  const bucketName = process.env.R2_PUBLISH_BUCKET_NAME || 'minecraft';

  const s3 = new S3Client({
    endpoint: `https://${accountId}.r2.cloudflarestorage.com`,
    requestChecksumCalculation: 'WHEN_REQUIRED',
    responseChecksumValidation: 'WHEN_REQUIRED',
    credentials: {
      accessKeyId,
      secretAccessKey
    },
    region: 'auto'
  });

  return { s3, bucketName };
}

async function uploadToR2Direct(filePath, remoteKey, onProgress) {
  const { s3, bucketName } = getR2Client();
  const fileStats = fs.statSync(filePath);
  const contentType = inferContentType(remoteKey || filePath);

  if (fileStats.size <= R2_SINGLE_PUT_THRESHOLD) {
    const fileBuf = fs.readFileSync(filePath);
    await s3.send(new PutObjectCommand({
      Bucket: bucketName,
      Key: remoteKey,
      Body: fileBuf,
      ContentLength: fileBuf.length,
      ContentType: contentType
    }));
    if (onProgress) onProgress(100);
    return buildR2PublicUrl(remoteKey);
  }

  const fileStream = fs.createReadStream(filePath);
  const parallelUploads3 = new Upload({
    client: s3,
    params: {
      Bucket: bucketName,
      Key: remoteKey,
      Body: fileStream,
      ContentType: contentType
    },
    queueSize: 4,
    partSize: 10 * 1024 * 1024,
    leavePartsOnError: false
  });

  if (onProgress) {
    parallelUploads3.on('httpUploadProgress', (progress) => {
      const total = progress.total || fileStats.size;
      const loaded = progress.loaded || 0;
      if (total > 0) {
        const percent = Math.round((loaded / total) * 100);
        onProgress(percent);
      }
    });
  }

  await parallelUploads3.done();
  return buildR2PublicUrl(remoteKey);
}

async function uploadBufferToR2Direct(buffer, remoteKey, contentType = 'application/json') {
  const { s3, bucketName } = getR2Client();
  const buf = Buffer.isBuffer(buffer) ? buffer : Buffer.from(buffer);

  if (buf.length <= R2_SINGLE_PUT_THRESHOLD) {
    await s3.send(new PutObjectCommand({
      Bucket: bucketName,
      Key: remoteKey,
      Body: buf,
      ContentLength: buf.length,
      ContentType: contentType
    }));
    return buildR2PublicUrl(remoteKey);
  }

  const parallelUploads3 = new Upload({
    client: s3,
    params: {
      Bucket: bucketName,
      Key: remoteKey,
      Body: buf,
      ContentType: contentType
    },
    queueSize: 1,
    partSize: 10 * 1024 * 1024,
    leavePartsOnError: false
  });

  await parallelUploads3.done();
  return buildR2PublicUrl(remoteKey);
}

// Устанавливаем стандартный User-Agent браузера для обхода защиты Cloudflare от ботов
axios.defaults.headers.common['User-Agent'] = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36';
// Отключаем проксирование для внутренних запросов лаунчера
axios.defaults.proxy = false;
const { app, shell, dialog, Notification, session } = require('electron'); 
const { execSync } = require('child_process');
const { Worker } = require('worker_threads');
const crypto = require('crypto');
const { pipeline } = require('stream/promises');
const { Client, Authenticator } = require('minecraft-launcher-core');

// Patch minecraft-launcher-core Handler to prevent EMFILE (too many open files) on Windows:
// 1. MCLC's getAssets() runs Promise.all() over all ~3900 assets at once, opening thousands of
//    simultaneous fs.createWriteStream / fs.createReadStream descriptors.
// 2. MCLC's checksum.file() does not attach an 'error' listener on its ReadStream, turning any
//    stream EMFILE/EACCES error into an uncaught exception that crashes the Electron main process.
(function patchMclcHandler() {
  try {
    const MclcHandler = require('minecraft-launcher-core/components/handler');
    if (!MclcHandler || !MclcHandler.prototype || MclcHandler.prototype.__divEmfilePatched) return;
    MclcHandler.prototype.__divEmfilePatched = true;

    const createSemaphore = (maxConcurrent) => {
      let active = 0;
      const queue = [];
      return async (fn) => {
        if (active >= maxConcurrent) {
          await new Promise((resolve) => queue.push(resolve));
        }
        active++;
        try {
          return await fn();
        } finally {
          active--;
          const next = queue.shift();
          if (next) next();
        }
      };
    };

    const withChecksumSlot = createSemaphore(16);
    const withDownloadSlot = createSemaphore(8);

    MclcHandler.prototype.checkSum = function safeCheckSum(hash, file) {
      return withChecksumSlot(() => new Promise((resolve) => {
        const sha1 = crypto.createHash('sha1');
        const stream = fs.createReadStream(file);
        let settled = false;
        const finish = (result) => {
          if (settled) return;
          settled = true;
          resolve(result);
        };
        stream.on('data', (chunk) => sha1.update(chunk));
        stream.on('end', () => finish(hash === sha1.digest('hex')));
        stream.on('error', (err) => {
          stream.destroy();
          if (this.client && typeof this.client.emit === 'function') {
            this.client.emit('debug', `[MCLC]: Failed to check file hash due to ${err}`);
          }
          finish(false);
        });
      }));
    };

    const origDownloadAsync = MclcHandler.prototype.downloadAsync;
    if (typeof origDownloadAsync === 'function') {
      MclcHandler.prototype.downloadAsync = function boundedDownloadAsync(url, directory, name, retry, type) {
        // Internal retries from origDownloadAsync pass retry=false while already holding a slot.
        if (retry === false) {
          return origDownloadAsync.call(this, url, directory, name, retry, type);
        }
        return withDownloadSlot(() => origDownloadAsync.call(this, url, directory, name, retry, type));
      };
    }
  } catch (e) {
    console.warn('[DivLauncher] Failed to patch MCLC Handler:', e.message);
  }
})();

const { getBuildsDir, setBuildsDir, getDefaultBuildsDir, resolveClientPath, resolveServerPath } = require('./buildsConfig');
const { setIdleStatus, setPlayingStatus } = require('./discord');

const launcher = new Client();
let gameProcess = null;
let activeGamePackId = null;
let activeGameClientDir = null;
let currentLaunchLogFile = null;
let activeGameSession = null;
let pendingPlaytimeDeltas = {};
let pendingCrash = null;

const GAME_START_REGEX = /Setting user:|LWJGL|Backend library|Sound engine started|Created:/i;

function getPendingPlaytimePath() {
  return path.join(app.getPath('userData'), 'pending_playtime.json');
}

function loadPendingPlaytimeDeltas() {
  try {
    const filePath = getPendingPlaytimePath();
    if (fs.existsSync(filePath)) {
      const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8'));
      if (parsed && typeof parsed === 'object') {
        for (const [packId, secs] of Object.entries(parsed)) {
          const n = Number(secs);
          if (Number.isFinite(n) && n > 0) {
            pendingPlaytimeDeltas[packId] = (pendingPlaytimeDeltas[packId] || 0) + Math.floor(n);
          }
        }
      }
    }
  } catch (e) {
    console.warn('[DivLauncher] Failed to load pending_playtime.json:', e.message);
  }
}

function savePendingPlaytimeDeltas() {
  try {
    const filePath = getPendingPlaytimePath();
    const clean = {};
    let hasAny = false;
    for (const [packId, secs] of Object.entries(pendingPlaytimeDeltas)) {
      const n = Math.floor(Number(secs) || 0);
      if (n > 0) {
        clean[packId] = n;
        hasAny = true;
      }
    }
    if (!hasAny) {
      if (fs.existsSync(filePath)) fs.unlinkSync(filePath);
      return;
    }
    fs.writeFileSync(filePath, JSON.stringify(clean, null, 2));
  } catch (e) {
    console.warn('[DivLauncher] Failed to save pending_playtime.json:', e.message);
  }
}

function addPendingPlaytime(packId, elapsedSec) {
  if (!packId) return;
  const secs = Math.floor(Number(elapsedSec) || 0);
  if (secs <= 0) return;
  pendingPlaytimeDeltas[packId] = (pendingPlaytimeDeltas[packId] || 0) + secs;
  savePendingPlaytimeDeltas();
}

async function updateMainOnlineActivity(activity, gameName) {
  try {
    let token = global.launcherAuthToken;
    let isOffline = false;
    const cacheFile = path.join(app.getPath('userData'), 'custom_auth_cache.json');
    if (fs.existsSync(cacheFile)) {
      try {
        const cached = JSON.parse(fs.readFileSync(cacheFile, 'utf8'));
        if (cached.isOffline) isOffline = true;
        if (!token && cached.webToken) token = cached.webToken;
      } catch (_) {}
    }
    if (isOffline || !token || token === 'offline') return;
    const headers = { Authorization: `Bearer ${token}` };
    await Promise.allSettled([
      axios.post(`${AUTH_SERVER}/api/profile/customize`, {
        current_activity: activity,
        current_game: gameName || null
      }, { headers, timeout: 5000 }),
      axios.post(`${AUTH_SERVER}/api/user/heartbeat`, {
        status: activity === 'offline' ? 'offline' : 'online'
      }, { headers, timeout: 5000 })
    ]);
  } catch (_) {}
}

const SHA1_HASH_REGEX = /^[0-9a-f]{40}$/i;

function formatBytesShort(bytes) {
  const num = Number(bytes);
  if (!Number.isFinite(num) || num <= 0) return '0 Б';
  if (num >= 1024 * 1024) return `${(num / (1024 * 1024)).toFixed(1)} МБ`;
  if (num >= 1024) return `${Math.round(num / 1024)} КБ`;
  return `${Math.round(num)} Б`;
}

function createAssetHashResolver(gameRoot, preferredAssetId) {
  const hashToPath = new Map();
  const loadedFiles = new Set();
  let lastScanAt = 0;

  const loadIndexFile = (filePath) => {
    if (loadedFiles.has(filePath)) return;
    try {
      const raw = fs.readFileSync(filePath, 'utf8');
      const parsed = JSON.parse(raw);
      if (parsed && parsed.objects && typeof parsed.objects === 'object') {
        for (const [assetPath, meta] of Object.entries(parsed.objects)) {
          if (meta && typeof meta.hash === 'string') {
            hashToPath.set(meta.hash.toLowerCase(), assetPath);
          }
        }
        loadedFiles.add(filePath);
      }
    } catch (_) {
      // Index file might still be writing; retry on a later lookup
    }
  };

  const scanIndexes = () => {
    const indexesDir = path.join(gameRoot, 'assets', 'indexes');
    if (!fs.existsSync(indexesDir)) return;

    if (preferredAssetId) {
      const preferredPath = path.join(indexesDir, `${preferredAssetId}.json`);
      if (fs.existsSync(preferredPath)) {
        loadIndexFile(preferredPath);
      }
    }

    try {
      const entries = fs.readdirSync(indexesDir);
      for (const entry of entries) {
        if (entry.toLowerCase().endsWith('.json')) {
          loadIndexFile(path.join(indexesDir, entry));
        }
      }
    } catch (_) {}
  };

  return (hash) => {
    if (typeof hash !== 'string') return null;
    const key = hash.trim().toLowerCase();
    if (!SHA1_HASH_REGEX.test(key)) return null;

    let resolved = hashToPath.get(key);
    if (resolved) return resolved;

    const now = Date.now();
    if (loadedFiles.size === 0 || now - lastScanAt >= 1000) {
      lastScanAt = now;
      scanIndexes();
      resolved = hashToPath.get(key);
    }
    return resolved || null;
  };
}

function formatAssetPathDetail(assetPath, assetsProgress) {
  const normalized = String(assetPath || '').replace(/\\/g, '/');
  const lower = normalized.toLowerCase();
  const baseName = normalized.split('/').pop() || normalized;
  const countSuffix = assetsProgress && assetsProgress.total > 0
    ? ` (${assetsProgress.task} / ${assetsProgress.total})`
    : '';

  if (lower.includes('/sounds/') || lower.startsWith('sounds/') || lower.endsWith('.ogg')) {
    return `Загрузка звуков игры: ${baseName}${countSuffix}`;
  }
  if (lower.includes('/lang/') || lower.startsWith('lang/')) {
    return `Загрузка локализаций: ${baseName}${countSuffix}`;
  }
  if (lower.includes('/textures/') || lower.startsWith('textures/') || lower.includes('icons/')) {
    return `Загрузка текстур: ${baseName}${countSuffix}`;
  }
  return `Ресурсы: ${baseName}${countSuffix}`;
}

function formatMclcProgressDetail(type, task, total) {
  const safeTask = Number.isFinite(Number(task)) ? Number(task) : 0;
  const safeTotal = Number.isFinite(Number(total)) ? Number(total) : 0;
  const counter = safeTotal > 0 ? `${safeTask} / ${safeTotal}` : `${safeTask}`;

  switch (type) {
    case 'assets':
      return `Ресурсы игры: ${counter}`;
    case 'assets-copy':
      return `Подготовка ресурсов: ${counter}`;
    case 'classes':
      return `Библиотеки Minecraft: ${counter}`;
    case 'classes-custom':
    case 'classes-maven-custom':
      return `Библиотеки ядра: ${counter}`;
    case 'natives':
      return `Нативные библиотеки: ${counter}`;
    default:
      return `Загрузка файлов: ${counter}`;
  }
}

function formatMclcDownloadStatusDetail(e, resolveAssetHash, latestProgressByType) {
  const rawName = typeof e?.name === 'string' ? e.name.trim() : '';
  const type = typeof e?.type === 'string' ? e.type : '';
  const isSha1 = SHA1_HASH_REGEX.test(rawName);
  const assetsProgress = latestProgressByType?.assets;

  if (isSha1 || type === 'assets') {
    const resolvedPath = isSha1 ? resolveAssetHash(rawName) : null;
    if (resolvedPath) {
      return formatAssetPathDetail(resolvedPath, assetsProgress);
    }
    if (assetsProgress && assetsProgress.total > 0) {
      return `Загрузка ресурсов игры (${assetsProgress.task} / ${assetsProgress.total})`;
    }
    if (e && e.total > 0) {
      return `Загрузка ресурсов игры (${formatBytesShort(e.current)} / ${formatBytesShort(e.total)})`;
    }
    return 'Загрузка ресурсов игры...';
  }

  if (type === 'asset-json') {
    return 'Загрузка индекса ресурсов...';
  }

  if (type === 'version-jar') {
    if (e && e.total > 0) {
      return `Загрузка клиента Minecraft (${formatBytesShort(e.current)} / ${formatBytesShort(e.total)})`;
    }
    return 'Загрузка клиента Minecraft...';
  }

  const baseName = rawName ? path.basename(rawName) : '';
  const safeName = baseName && !SHA1_HASH_REGEX.test(baseName) ? baseName : '';

  if (type === 'natives') {
    return safeName ? `Нативные библиотеки: ${safeName}` : 'Загрузка нативных библиотек...';
  }

  if (type === 'classes' || type === 'classes-custom' || type === 'classes-maven-custom') {
    return safeName ? `Библиотека: ${safeName}` : 'Загрузка библиотек Minecraft...';
  }

  if (safeName) {
    return `Загрузка: ${safeName}`;
  }

  return 'Загрузка ресурсов игры...';
}

function isPackRunning(pack) {
  if (!gameProcess || gameProcess.killed) return false;
  if (!pack) return true;
  if (activeGamePackId && pack.id && activeGamePackId === pack.id) return true;
  if (activeGameClientDir && pack.clientDir && activeGameClientDir === pack.clientDir) return true;
  return false;
}

function getActiveSessionContext() {
  const runningGame = Boolean(
    activeGameSession &&
    activeGameSession.running &&
    !activeGameSession.unrefed &&
    gameProcess &&
    !gameProcess.killed &&
    gameProcess.exitCode == null
  );
  return {
    runningGame,
    activePackName: runningGame ? (activeGameSession.packName || null) : null,
    afterLaunchMode: activeGameSession ? (activeGameSession.afterLaunchMode || 'tray') : null
  };
}

function splitJvmArgs(rawArgs) {
  if (typeof rawArgs !== 'string' || !rawArgs.trim()) return [];
  const result = [];
  let current = '';
  let quote = null;
  for (let i = 0; i < rawArgs.length; i++) {
    const ch = rawArgs[i];
    if (quote) {
      if (ch === quote) {
        quote = null;
      } else {
        current += ch;
      }
    } else if (ch === '"' || ch === "'") {
      quote = ch;
    } else if (/\s/.test(ch)) {
      if (current.length > 0) {
        result.push(current);
        current = '';
      }
    } else {
      current += ch;
    }
  }
  if (current.length > 0) result.push(current);
  return result;
}

function copyPreservingUserConfigs(srcDir, destDir, relPrefix = '') {
  if (!fs.existsSync(srcDir)) return;
  if (!fs.existsSync(destDir)) fs.mkdirSync(destDir, { recursive: true });
  const entries = fs.readdirSync(srcDir, { withFileTypes: true });
  for (const entry of entries) {
    const srcPath = path.join(srcDir, entry.name);
    const destPath = path.join(destDir, entry.name);
    const relPosix = relPrefix ? `${relPrefix}/${entry.name}` : entry.name;
    const lowerRel = relPosix.toLowerCase();

    if (entry.isDirectory()) {
      copyPreservingUserConfigs(srcPath, destPath, relPosix);
    } else {
      const isPreserved = lowerRel === 'options.txt' || lowerRel.startsWith('config/');
      if (isPreserved && fs.existsSync(destPath)) {
        continue;
      }
      fs.copyFileSync(srcPath, destPath);
    }
  }
}

const AUTH_SERVER = process.env.AUTH_SERVER || 'https://mcauth.diverlin.ru';

function sysLog(...args) {
  const msg = args.map(arg => typeof arg === 'object' ? JSON.stringify(arg) : String(arg)).join(' ');
  const timestamp = new Date().toISOString();
  const formatted = `[${timestamp}] ${msg}`;
  console.log(formatted);
  try {
    const uData = app.getPath('userData');
    if (uData) {
      const logFile = path.join(uData, 'debug.log');
      fs.appendFileSync(logFile, formatted + '\n');
    }
  } catch (e) {}

  if (currentLaunchLogFile) {
    try {
      fs.appendFileSync(currentLaunchLogFile, formatted + '\n');
    } catch (e) {}
  }
}

function uploadFileNative(targetUrl, webToken, boundary, payload) {
  return new Promise((resolve, reject) => {
    const parsedUrl = new URL(targetUrl);
    const client = parsedUrl.protocol === 'https:' ? https : http;

    const options = {
      hostname: parsedUrl.hostname,
      port: parsedUrl.port || (parsedUrl.protocol === 'https:' ? 443 : 80),
      path: parsedUrl.pathname + parsedUrl.search,
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${webToken}`,
        'Content-Type': `multipart/form-data; boundary=${boundary}`,
        'Content-Length': payload.length,
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36'
      },
      timeout: 45000,
      rejectUnauthorized: false
    };

    const req = client.request(options, (res) => {
      let data = '';
      res.on('data', (chunk) => { data += chunk; });
      res.on('end', () => {
        if (res.statusCode >= 200 && res.statusCode < 300) {
          try {
            resolve(JSON.parse(data));
          } catch (e) {
            resolve({ message: 'Success but non-JSON response', raw: data });
          }
        } else {
          reject(new Error(`HTTP error ${res.statusCode}: ${data}`));
        }
      });
    });

    req.on('error', (err) => reject(err));
    req.on('timeout', () => {
      req.destroy();
      reject(new Error('Connection timed out'));
    });

    req.write(payload);
    req.end();
  });
}

function isAbortError(err) {
  if (!err) return false;
  return (
    err.name === 'AbortError' ||
    err.name === 'CanceledError' ||
    err.code === 'ERR_CANCELED' ||
    err.message === 'ABORTED' ||
    err.message === 'canceled'
  );
}

function computeFileHash(filePath, algorithm = 'sha512') {
  return new Promise((resolve, reject) => {
    const hash = crypto.createHash(algorithm);
    const stream = fs.createReadStream(filePath);
    let settled = false;
    stream.on('data', (chunk) => hash.update(chunk));
    stream.on('end', () => {
      if (settled) return;
      settled = true;
      resolve(hash.digest('hex'));
    });
    stream.on('error', (err) => {
      if (settled) return;
      settled = true;
      stream.destroy();
      reject(err);
    });
  });
}

async function runWithConcurrency(items, concurrency, workerFn, signal = null) {
  if (!items || !items.length) return [];
  const limit = Math.max(1, Math.min(concurrency || 4, items.length));
  const results = new Array(items.length);
  let nextIndex = 0;

  async function worker() {
    while (true) {
      if (signal && signal.aborted) {
        const abortErr = new Error('ABORTED');
        abortErr.name = 'AbortError';
        throw abortErr;
      }
      const currentIndex = nextIndex++;
      if (currentIndex >= items.length) break;
      results[currentIndex] = await workerFn(items[currentIndex], currentIndex);
    }
  }

  const workers = [];
  for (let i = 0; i < limit; i++) {
    workers.push(worker());
  }
  await Promise.all(workers);
  return results;
}

async function unlinkWithRetry(filePath, attempts = 6, delayMs = 250) {
  if (!filePath) return;
  for (let i = 0; i < attempts; i++) {
    try {
      if (fs.existsSync(filePath)) {
        await fs.promises.unlink(filePath);
      }
      return;
    } catch (err) {
      if (err.code === 'ENOENT') return;
      if (i < attempts - 1) {
        await new Promise((r) => setTimeout(r, delayMs));
      }
    }
  }
}

async function copyDirFilteredAsync(srcDir, destDir, { signal = null, filterOptions = {}, onProgress = null } = {}) {
  const filesToCopy = [];

  function collect(currentDir, relPrefix) {
    if (signal && signal.aborted) {
      const abortErr = new Error('ABORTED');
      abortErr.name = 'AbortError';
      throw abortErr;
    }
    if (!fs.existsSync(currentDir)) return;
    const entries = fs.readdirSync(currentDir, { withFileTypes: true });
    for (const entry of entries) {
      const fullPath = path.join(currentDir, entry.name);
      const relPosix = relPrefix ? `${relPrefix}/${entry.name}` : entry.name;
      if (entry.isDirectory()) {
        if (shouldPruneDir(relPosix, filterOptions)) continue;
        collect(fullPath, relPosix);
      } else if (entry.isFile()) {
        if (shouldExcludeFile(relPosix, filterOptions)) continue;
        filesToCopy.push({ srcPath: fullPath, relPath: relPosix });
      }
    }
  }

  collect(srcDir, '');

  const total = filesToCopy.length;
  for (let i = 0; i < total; i++) {
    if (signal && signal.aborted) {
      const abortErr = new Error('ABORTED');
      abortErr.name = 'AbortError';
      throw abortErr;
    }
    const { srcPath, relPath } = filesToCopy[i];
    let targetPath;
    try {
      targetPath = safeResolvePath(destDir, relPath);
    } catch {
      continue;
    }
    await fs.promises.mkdir(path.dirname(targetPath), { recursive: true });
    await fs.promises.copyFile(srcPath, targetPath);
    if (onProgress && (i % 15 === 0 || i === total - 1)) {
      onProgress(i + 1, total, relPath);
    }
  }
  return total;
}

async function downloadFile(url, destPath, onProgress, signal = null) {
  sysLog(`Starting download (axios): ${url} -> ${destPath}`);
  if (signal && signal.aborted) {
    const abortErr = new Error('ABORTED');
    abortErr.name = 'AbortError';
    throw abortErr;
  }
  let response = null;
  let writer = null;
  const onAbort = () => {
    try { if (response && response.data) response.data.destroy(new Error('ABORTED')); } catch {}
    try { if (writer) writer.destroy(new Error('ABORTED')); } catch {}
  };
  if (signal) {
    signal.addEventListener('abort', onAbort, { once: true });
  }
  try {
    response = await axios({
      method: 'GET',
      url: url,
      responseType: 'stream',
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36'
      },
      timeout: 45000,
      signal: signal || undefined
    });

    const totalBytes = parseInt(response.headers['content-length'], 10);
    let downloadedBytes = 0;

    response.data.on('data', (chunk) => {
      downloadedBytes += chunk.length;
      if (totalBytes && onProgress) {
        onProgress(Math.round((downloadedBytes / totalBytes) * 100));
      }
    });

    writer = fs.createWriteStream(destPath);
    await pipeline(response.data, writer);
    sysLog(`Successfully downloaded: ${url} -> ${destPath}`);
  } catch (err) {
    if (fs.existsSync(destPath)) {
      try { fs.unlinkSync(destPath); } catch {}
    }
    sysLog(`Download error for ${url}: ${err.message}`);
    if (!isAbortError(err)) {
      const status = err.response?.status;
      const statusText = status ? `HTTP ${status}` : (err.code || err.message);
      const wrapped = new Error(`Ошибка загрузки (${statusText}): ${url}`);
      wrapped.status = status;
      wrapped.url = url;
      wrapped.cause = err;
      throw wrapped;
    }
    throw err;
  } finally {
    if (signal) {
      signal.removeEventListener('abort', onAbort);
    }
  }
}

function getRequiredJavaVersion(mcVersion) {
  if (!mcVersion) return 17;
  const parts = mcVersion.split('.');
  const major = parseInt(parts[0] || '1', 10);
  const minor = parseInt(parts[1] || '0', 10);
  const patch = parseInt(parts[2] || '0', 10);
  if (major === 1) {
    if (minor < 17) return 8;
    if (minor === 17) return 16;
    if (minor === 20 && patch >= 5) return 21;
    if (minor > 20) return 21;
    return 17;
  }
  return 21;
}

async function ensureJava(event, version = 17, exeName = 'javaw.exe') {
  sysLog(`ensureJava called for version ${version}, looking for ${exeName}`);
  const jreDir = path.join(app.getPath('userData'), `jre${version}`);
  
  function findJava(dir) {
    if (!fs.existsSync(dir)) return null;
    const files = fs.readdirSync(dir, {withFileTypes: true});
    for (const f of files) {
      if (f.isDirectory()) {
        const res = findJava(path.join(dir, f.name));
        if (res) return res;
      } else if (f.name === exeName || f.name === 'java.exe') {
        return path.join(dir, f.name);
      }
    }
    return null;
  }

  let javaPath = findJava(jreDir);
  if (javaPath) {
    sysLog(`Found existing Java at: ${javaPath}`);
    return javaPath;
  }

  sysLog(`Java not found at ${jreDir}. Proceeding to download...`);
  if (!fs.existsSync(jreDir)) fs.mkdirSync(jreDir, { recursive: true });
  const zipPath = path.join(jreDir, 'jre.zip');
  
  let urls = [];
  if (version === 21) {
    urls = [
      `https://api.adoptium.net/v3/binary/latest/21/ga/windows/x64/jre/hotspot/normal/eclipse`,
      `https://cdn.azul.com/zulu/bin/zulu21.34.19-ca-jre21.0.3-win_x64.zip`,
      `https://github.com/adoptium/temurin21-binaries/releases/download/jdk-21.0.2%2B13/OpenJDK21U-jre_x64_windows_hotspot_21.0.2_13.zip`
    ];
  } else if (version === 16) {
    urls = [
      `https://corretto.aws/downloads/latest/amazon-corretto-16-x64-windows-jre.zip`,
      `https://cdn.azul.com/zulu/bin/zulu16.32.15-ca-jre16.0.2-win_x64.zip`
    ];
  } else if (version === 8) {
    urls = [
      `https://api.adoptium.net/v3/binary/latest/8/ga/windows/x64/jre/hotspot/normal/eclipse`,
      `https://cdn.azul.com/zulu/bin/zulu8.78.0.19-ca-jre8.0.412-win_x64.zip`,
      `https://corretto.aws/downloads/latest/amazon-corretto-8-x64-windows-jre.zip`
    ];
  } else {
    urls = [
      `https://api.adoptium.net/v3/binary/latest/17/ga/windows/x64/jre/hotspot/normal/eclipse`,
      `https://cdn.azul.com/zulu/bin/zulu17.50.19-ca-jre17.0.11-win_x64.zip`,
      `https://github.com/adoptium/temurin17-binaries/releases/download/jdk-17.0.19%2B10/OpenJDK17U-jre_x64_windows_hotspot_17.0.19_10.zip`
    ];
  }

  let downloadSuccess = false;
  let lastError = null;

  for (let i = 0; i < urls.length; i++) {
    const url = urls[i];
    const sourceName = url.includes('adoptium.net') ? 'Adoptium API' : url.includes('azul.com') ? 'Azul Zulu CDN' : 'GitHub Releases';
    sysLog(`Attempting to download Java ${version} from ${sourceName}: ${url} (attempt ${i + 1}/${urls.length})`);
    event.reply('launch-progress', { stage: 'init', percent: 0, detail: `Подключение к источнику Java ${version} (${sourceName})...` });
    try {
      await downloadFile(url, zipPath, (p) => event.reply('launch-progress', { stage: 'init', percent: p, detail: `Java ${version}: ${p}%` }));
      downloadSuccess = true;
      sysLog(`Successfully downloaded JRE from ${sourceName}`);
      break;
    } catch (err) {
      lastError = err;
      sysLog(`Failed to download from ${sourceName}: ${err.message}. Trying next mirror...`);
      if (fs.existsSync(zipPath)) {
        try { fs.unlinkSync(zipPath); } catch(e){}
      }
    }
  }

  if (!downloadSuccess) {
    sysLog(`All Java download attempts failed! Last error: ${lastError?.message}`);
    throw new Error(`Не удалось загрузить Java ${version} из доступных источников: ${lastError?.message}`);
  }

  event.reply('launch-progress', { stage: 'init', percent: 99, detail: `Распаковка Java ${version}...` });
  sysLog(`Extracting JRE zip: ${zipPath} -> ${jreDir}`);
  await extract(zipPath, { dir: jreDir });
  sysLog(`Extraction complete. Unlinking zip file.`);
  fs.unlinkSync(zipPath);
  
  let newJavaPath = findJava(jreDir);
  if (!newJavaPath) {
    throw new Error(`Java executable not found after extraction in ${jreDir}`);
  }
  sysLog(`Resolved downloaded Java path: ${newJavaPath}`);
  return newJavaPath;
}

function getJavaMajorVersion(javaPath) {
  try {
    const javaExe = javaPath.replace(/javaw\.exe$/i, 'java.exe');
    const { execSync } = require('child_process');
    const output = execSync(`"${javaExe}" -version`, { timeout: 2000, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
    const versionMatch = output.match(/(?:version\s*\"|openjdk\s*version\s*\")(\d+)/i) || output.match(/\"1\.(\d+)/);
    if (versionMatch) {
      const major = parseInt(versionMatch[1], 10);
      sysLog(`Validated custom Java version: major = ${major}`);
      return major;
    }
  } catch (e) {
    sysLog(`Failed to check custom Java version for ${javaPath}: ${e.message}`);
  }
  return null;
}

const neoForgeLatestVersions = {
  '1.20.1': '20.1.89',
  '1.20.2': '20.2.93',
  '1.20.4': '20.4.251',
  '1.20.6': '20.6.139',
  '1.21': '21.0.167',
  '1.21.1': '21.1.233',
  '1.21.2': '21.2.1-beta',
  '1.21.3': '21.3.96',
  '1.21.4': '21.4.157'
};

async function resolveNeoForgeVersion(mcVersion) {
  if (neoForgeLatestVersions[mcVersion]) {
    return neoForgeLatestVersions[mcVersion];
  }

  const parts = mcVersion.split('.');
  const minor = parts[1] || '21';
  const patch = parts[2] || '0';
  const prefix = `${minor}.${parts[2] || '0'}.`;

  try {
    sysLog(`Fetching NeoForge maven-metadata.xml for dynamic version resolution...`);
    const metadataUrl = 'https://maven.neoforged.net/releases/net/neoforged/neoforge/maven-metadata.xml';
    
    const res = await axios.get(metadataUrl, { timeout: 5000 });
    const xml = res.data;

    const regex = /<version>([^<]+)<\/version>/g;
    let match;
    const matches = [];
    while ((match = regex.exec(xml)) !== null) {
      const v = match[1];
      if (v.startsWith(prefix)) {
        matches.push(v);
      }
    }

    if (matches.length > 0) {
      matches.sort((a, b) => {
        const aParts = a.split('-');
        const bParts = b.split('-');
        const ap = parseInt(aParts[0].split('.')[2] || '0', 10);
        const bp = parseInt(bParts[0].split('.')[2] || '0', 10);
        if (bp !== ap) return bp - ap;
        if (aParts.length === 1 && bParts.length > 1) return -1;
        if (bParts.length === 1 && aParts.length > 1) return 1;
        return 0;
      });
      sysLog(`Dynamically resolved NeoForge version for ${mcVersion}: ${matches[0]}`);
      return matches[0];
    }
  } catch (e) {
    sysLog(`Failed to dynamically resolve NeoForge version: ${e.message}`);
  }

  const fallback = `${minor}.${patch}.150`;
  sysLog(`Falling back to NeoForge version for ${mcVersion}: ${fallback}`);
  return fallback;
}

async function saveCorrectedPackConfig(pack) {
  if (!pack.isCustom) return;
  try {
    const file = path.join(app.getPath('userData'), 'custom_modpacks.json');
    if (fs.existsSync(file)) {
      let packs = JSON.parse(fs.readFileSync(file, 'utf8'));
      const existingIndex = packs.findIndex(p => p.id === pack.id);
      if (existingIndex > -1) {
        packs[existingIndex] = {
          ...packs[existingIndex],
          loaderVersion: pack.loaderVersion,
          installerUrl: pack.installerUrl,
          installerName: pack.installerName,
          forgeUrl: pack.forgeUrl,
          forgeInstallerName: pack.forgeInstallerName
        };
        fs.writeFileSync(file, JSON.stringify(packs, null, 2));
        sysLog(`Successfully updated custom_modpacks.json for corrected pack ${pack.name}`);
      }
    }
  } catch (err) {
    sysLog(`Failed to write corrected pack to custom_modpacks.json: ${err.message}`);
  }
}

async function resolveLoaderDetails(pack) {
  if (!pack) return;
  if (pack.loaderType === 'fabric') {
    let loaderVersion = pack.loaderVersion || '0.16.10';
    let installerUrl = pack.installerUrl || 'https://maven.fabricmc.net/net/fabricmc/fabric-installer/1.1.1/fabric-installer-1.1.1.jar';
    let installerName = pack.installerName || 'fabric-installer-1.1.1.jar';
    let updated = false;

    if (installerUrl.includes('/fabric-installer/1.0.1/')) {
      installerUrl = 'https://maven.fabricmc.net/net/fabricmc/fabric-installer/1.1.1/fabric-installer-1.1.1.jar';
      installerName = 'fabric-installer-1.1.1.jar';
      updated = true;
    }

    try {
      sysLog(`Fetching Fabric loader metadata for ${pack.mcVersion}...`);
      if (!pack.loaderVersion) {
        const loaderRes = await axios.get(`https://meta.fabricmc.net/v2/versions/loader/${pack.mcVersion}`, { timeout: 5000 });
        if (loaderRes.data && loaderRes.data.length > 0) {
          const latestLoader = loaderRes.data[0].loader;
          if (latestLoader) {
            loaderVersion = latestLoader.version;
            updated = true;
          }
        }
      }
      
      const instRes = await axios.get('https://meta.fabricmc.net/v2/versions/installer', { timeout: 5000 });
      if (instRes.data && instRes.data.length > 0) {
        const latestInst = instRes.data.find(i => i.stable === true) || instRes.data[0];
        if (latestInst && latestInst.url && latestInst.url !== pack.installerUrl) {
          installerUrl = latestInst.url;
          installerName = `fabric-installer-${latestInst.version}.jar`;
          updated = true;
        }
      }
    } catch (e) {
      sysLog(`Failed to dynamically resolve Fabric versions: ${e.message}. Using fallbacks.`);
    }

    if (updated || !pack.installerUrl) {
      pack.loaderVersion = loaderVersion;
      pack.installerUrl = installerUrl;
      pack.installerName = installerName;
      await saveCorrectedPackConfig(pack);
    }
  } else if (pack.loaderType === 'quilt') {
    let loaderVersion = pack.loaderVersion || '0.26.3';
    let installerUrl = pack.installerUrl || 'https://maven.quiltmc.org/repository/release/org/quiltmc/quilt-installer/0.14.1/quilt-installer-0.14.1.jar';
    let installerName = pack.installerName || 'quilt-installer-0.14.1.jar';
    let updated = false;

    if (installerUrl.includes('/quilt-installer/0.9.1/')) {
      installerUrl = 'https://maven.quiltmc.org/repository/release/org/quiltmc/quilt-installer/0.14.1/quilt-installer-0.14.1.jar';
      installerName = 'quilt-installer-0.14.1.jar';
      updated = true;
    }

    try {
      sysLog(`Fetching Quilt loader metadata for ${pack.mcVersion}...`);
      if (!pack.loaderVersion) {
        const loaderRes = await axios.get(`https://meta.quiltmc.org/v3/versions/loader/${pack.mcVersion}`, { timeout: 5000 });
        if (loaderRes.data && loaderRes.data.length > 0) {
          const latestLoader = loaderRes.data[0].loader;
          if (latestLoader) {
            loaderVersion = latestLoader.version;
            updated = true;
          }
        }
      }

      const instRes = await axios.get('https://meta.quiltmc.org/v3/versions/installer', { timeout: 5000 });
      if (instRes.data && instRes.data.length > 0) {
        const latestInst = instRes.data[0];
        if (latestInst && latestInst.url && latestInst.url !== pack.installerUrl) {
          installerUrl = latestInst.url;
          installerName = `quilt-installer-${latestInst.version}.jar`;
          updated = true;
        }
      }
    } catch (e) {
      sysLog(`Failed to dynamically resolve Quilt versions: ${e.message}. Using fallbacks.`);
    }

    if (updated || !pack.installerUrl) {
      pack.loaderVersion = loaderVersion;
      pack.installerUrl = installerUrl;
      pack.installerName = installerName;
      await saveCorrectedPackConfig(pack);
    }
  } else if (pack.loaderType === 'neoforge') {
    let resolvedVersion = pack.loaderVersion;
    if (!resolvedVersion || resolvedVersion === 'latest') {
      resolvedVersion = await resolveNeoForgeVersion(pack.mcVersion);
    }
    let newUrl = `https://maven.neoforged.net/releases/net/neoforged/neoforge/${resolvedVersion}/neoforge-${resolvedVersion}-installer.jar`;
    let newName = `neoforge-${resolvedVersion}-installer.jar`;

    if (!pack.installerUrl || !pack.installerUrl.includes(resolvedVersion)) {
      sysLog(`Setting NeoForge pack "${pack.name}" loader version to "${resolvedVersion}"`);
      pack.forgeUrl = newUrl;
      pack.forgeInstallerName = newName;
      pack.installerUrl = newUrl;
      pack.installerName = newName;
      pack.loaderVersion = resolvedVersion;
      await saveCorrectedPackConfig(pack);
    }
  /* old forge loader
    let currentUrl = pack.installerUrl || pack.forgeUrl;
    if (currentUrl && currentUrl.includes('maven.minecraftforge.net')) {
      const mcVersion = pack.mcVersion;
      const installerName = pack.installerName || pack.forgeInstallerName || '';
      const match = installerName.match(/forge-(?:[0-9.]+)-([0-9.]+)(?:-[0-9.]+)?-installer\.jar/);
      if (match) {
        const forgeVersion = match[1];
        const needsSuffix = mcVersion === '1.8.9' || /^(1\.[0-7]\b)/.test(mcVersion);
        const expectedVersionStr = needsSuffix ? `${mcVersion}-${forgeVersion}-${mcVersion}` : `${mcVersion}-${forgeVersion}`;
        const newUrl = `https://maven.minecraftforge.net/net/minecraftforge/forge/${expectedVersionStr}/forge-${expectedVersionStr}-installer.jar`;
        const newName = `forge-${expectedVersionStr}-installer.jar`;
        
        if (currentUrl !== newUrl) {
          sysLog(`Correcting Forge pack "${pack.name}" loader version string to "${expectedVersionStr}"`);
          pack.forgeUrl = newUrl;
          pack.forgeInstallerName = newName;
          pack.installerUrl = newUrl;
          pack.installerName = newName;
          await saveCorrectedPackConfig(pack);
        }
      }
    }
  }
}

*/

  } else if (pack.loaderType === 'forge') {
    let currentUrl = pack.installerUrl || pack.forgeUrl;
    let forgeVersion = pack.loaderVersion;

    if (!forgeVersion || forgeVersion === 'latest' || forgeVersion === 'recommended') {
      try {
        sysLog(`Fetching Forge promotions for ${pack.mcVersion}...`);
        const promoRes = await axios.get('https://files.minecraftforge.net/net/minecraftforge/forge/promotions_slim.json', { timeout: 6000 });
        const promos = promoRes.data?.promos || {};
        forgeVersion = promos[`${pack.mcVersion}-recommended`] || promos[`${pack.mcVersion}-latest`] || promos[pack.mcVersion];
        if (forgeVersion) {
          sysLog(`Resolved Forge version from promotions for ${pack.mcVersion}: ${forgeVersion}`);
        }
      } catch (e) {
        sysLog(`Failed to fetch Forge promotions: ${e.message}`);
      }
    }

    const existingInstallerName = pack.installerName || pack.forgeInstallerName;
    if (!forgeVersion && existingInstallerName) {
      const match = existingInstallerName.match(/forge-(?:[0-9.]+)-([0-9.]+)(?:-[0-9.]+)?-installer\.jar/);
      if (match) forgeVersion = match[1];
    }

    if (forgeVersion) {
      const mcVersion = pack.mcVersion;
      const needsSuffix = mcVersion === '1.8.9' || /^(1\.[0-7]\b)/.test(mcVersion);
      const expectedVersionStr = needsSuffix ? `${mcVersion}-${forgeVersion}-${mcVersion}` : `${mcVersion}-${forgeVersion}`;
      const newUrl = `https://maven.minecraftforge.net/net/minecraftforge/forge/${expectedVersionStr}/forge-${expectedVersionStr}-installer.jar`;
      const newName = `forge-${expectedVersionStr}-installer.jar`;

      if (currentUrl !== newUrl || !pack.installerUrl || !pack.installerName) {
        sysLog(`Setting Forge pack "${pack.name}" loader version to "${expectedVersionStr}"`);
        pack.forgeUrl = newUrl;
        pack.forgeInstallerName = newName;
        pack.installerUrl = newUrl;
        pack.installerName = newName;
        pack.loaderVersion = forgeVersion;
        await saveCorrectedPackConfig(pack);
      }
    }
  }
}

const DEFAULT_CURSE_API_KEY = process.env.CURSEFORGE_API_KEY || '$2a$10$bL4bIL5pUWqfcO7KQtnMReakwtfHbNKh6v1uTpKlzhwoueEJQnPnm';

function getCurseBaseUrl() {
  return 'https://api.curseforge.com/v1';
}

function getCurseHeaders() {
  return {
    'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36',
    'Accept': 'application/json',
    'x-api-key': DEFAULT_CURSE_API_KEY
  };
}

function getCurseCdnUrls(fileId, fileName) {
  if (!fileId || !fileName) return [];
  const part1 = Math.floor(fileId / 1000).toString();
  const part2 = (fileId % 1000).toString();
  const encodedName = encodeURIComponent(fileName);
  return [
    `https://edge.forgecdn.net/files/${part1}/${part2}/${encodedName}`,
    `https://media.forgecdn.net/files/${part1}/${part2}/${encodedName}`
  ];
}

async function fetchCurseFilesBatch(fileIds, signal = null) {
  if (!fileIds || fileIds.length === 0) return new Map();
  const resultsMap = new Map();
  const chunkSize = 50;

  for (let i = 0; i < fileIds.length; i += chunkSize) {
    if (signal && signal.aborted) {
      const abortErr = new Error('ABORTED');
      abortErr.name = 'AbortError';
      throw abortErr;
    }
    const chunk = fileIds.slice(i, i + chunkSize);
    try {
      const res = await axios.post(
        `${getCurseBaseUrl()}/mods/files`,
        { fileIds: chunk },
        { headers: getCurseHeaders(), timeout: 20000, signal: signal || undefined }
      );
      if (res.data && Array.isArray(res.data.data)) {
        for (const fileData of res.data.data) {
          if (fileData && fileData.id) {
            resultsMap.set(fileData.id, fileData);
          }
        }
      }
    } catch (err) {
      if ((signal && signal.aborted) || isAbortError(err)) throw err;
      sysLog(`[fetchCurseFilesBatch] Batch POST failed: ${err.message}. Retrying files individually...`);
      for (const singleId of chunk) {
        if (signal && signal.aborted) {
          const abortErr = new Error('ABORTED');
          abortErr.name = 'AbortError';
          throw abortErr;
        }
        try {
          const res = await axios.get(
            `${getCurseBaseUrl()}/mods/files/${singleId}`,
            { headers: getCurseHeaders(), timeout: 10000, signal: signal || undefined }
          );
          if (res.data && res.data.data) {
            resultsMap.set(singleId, res.data.data);
          }
        } catch (singleErr) {
          if ((signal && signal.aborted) || isAbortError(singleErr)) throw singleErr;
          sysLog(`[fetchCurseFilesBatch] Single file ${singleId} lookup failed: ${singleErr.message}`);
        }
      }
    }
  }
  return resultsMap;
}

async function resolveCurseDownloadUrl(projectId, fileId, fileData, signal = null) {
  if (fileData && fileData.downloadUrl) {
    return fileData.downloadUrl;
  }
  if (projectId && fileId) {
    if (signal && signal.aborted) {
      const abortErr = new Error('ABORTED');
      abortErr.name = 'AbortError';
      throw abortErr;
    }
    try {
      const res = await axios.get(
        `${getCurseBaseUrl()}/mods/${projectId}/files/${fileId}/download-url`,
        { headers: getCurseHeaders(), timeout: 8000, signal: signal || undefined }
      );
      if (res.data && res.data.data) {
        return res.data.data;
      }
    } catch (e) {
      if ((signal && signal.aborted) || isAbortError(e)) throw e;
    }
  }
  return null;
}

async function downloadCurseModFile(fileData, projectId, fileId, modsFolder, signal = null) {
  if (signal && signal.aborted) {
    const abortErr = new Error('ABORTED');
    abortErr.name = 'AbortError';
    throw abortErr;
  }
  let fileName = fileData?.fileName;
  if (!fileName) {
    fileName = `mod-${fileId}.jar`;
  }

  const destPath = path.join(modsFolder, fileName);
  if (fs.existsSync(destPath) && fs.statSync(destPath).size > 1000) {
    return fileName;
  }

  const candidateUrls = [];
  if (fileData?.downloadUrl) {
    candidateUrls.push(fileData.downloadUrl);
  }

  const resolvedApiUrl = await resolveCurseDownloadUrl(projectId, fileId, fileData, signal);
  if (resolvedApiUrl && !candidateUrls.includes(resolvedApiUrl)) {
    candidateUrls.push(resolvedApiUrl);
  }

  if (fileData?.fileName) {
    const cdnUrls = getCurseCdnUrls(fileId, fileData.fileName);
    for (const cdnUrl of cdnUrls) {
      if (!candidateUrls.includes(cdnUrl)) {
        candidateUrls.push(cdnUrl);
      }
    }
  }

  if (candidateUrls.length === 0) {
    throw new Error(`Не удалось сформировать ссылку для скачивания (fileId: ${fileId})`);
  }

  let lastError = null;
  for (const url of candidateUrls) {
    if (signal && signal.aborted) {
      const abortErr = new Error('ABORTED');
      abortErr.name = 'AbortError';
      throw abortErr;
    }
    try {
      await downloadFile(url, destPath, null, signal);
      if (fs.existsSync(destPath) && fs.statSync(destPath).size > 500) {
        return fileName;
      }
    } catch (err) {
      lastError = err;
      if (fs.existsSync(destPath)) {
        try { fs.unlinkSync(destPath); } catch (_) {}
      }
      if ((signal && signal.aborted) || isAbortError(err)) throw err;
      sysLog(`[downloadCurseModFile] Download failed from ${url}: ${err.message}. Trying next mirror...`);
    }
  }

  throw lastError || new Error(`Не удалось загрузить мод ${fileName}`);
}

/* old curseforge api
  if (process.env.CURSEFORGE_API_KEY) {
    return 'https://api.curseforge.com/v1';
  }
  return 'https://api.curse.tools/v1/cf';
}

function getCurseHeaders() {
  const headers = {
    'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36',
    'Accept': 'application/json'
  };
  if (process.env.CURSEFORGE_API_KEY) {
    headers['x-api-key'] = process.env.CURSEFORGE_API_KEY;
  }
  return headers;
}

*/

function findManifestFile(dir) {
  if (!dir || !fs.existsSync(dir)) return null;
  const rootManifest = path.join(dir, 'manifest.json');
  if (fs.existsSync(rootManifest)) return rootManifest;

  try {
    const items = fs.readdirSync(dir, { withFileTypes: true });
    for (const item of items) {
      if (item.isDirectory()) {
        const subPath = path.join(dir, item.name, 'manifest.json');
        if (fs.existsSync(subPath)) return subPath;
      }
    }
  } catch (e) {}

  return null;
}

function parseCurseForgeManifestData(manifest) {
  const packName = manifest.name || 'CurseForge Pack';
  const mcVersion = manifest.minecraft?.version || '1.20.1';
  let loaderType = 'vanilla';
  let loaderVersion = 'latest';
  if (manifest.minecraft && manifest.minecraft.modLoaders && manifest.minecraft.modLoaders.length > 0) {
    const primaryLoader = manifest.minecraft.modLoaders.find(l => l.primary) || manifest.minecraft.modLoaders[0];
    const loaderId = primaryLoader.id;
    if (loaderId.startsWith('forge-')) {
      loaderType = 'forge';
      loaderVersion = loaderId.replace('forge-', '');
    } else if (loaderId.startsWith('fabric-')) {
      loaderType = 'fabric';
      loaderVersion = loaderId.replace('fabric-', '');
    } else if (loaderId.startsWith('neoforge-')) {
      loaderType = 'neoforge';
      loaderVersion = loaderId.replace('neoforge-', '');
    } else if (loaderId.startsWith('quilt-')) {
      loaderType = 'quilt';
      loaderVersion = loaderId.replace('quilt-', '');
    }
  }
  return {
    packName,
    mcVersion,
    loaderType,
    loaderVersion,
    version: manifest.version || '1.0.0',
    filesCount: manifest.files ? manifest.files.length : 0,
    overrides: manifest.overrides || 'overrides'
  };
}

async function syncModpack(event, rootDir, pack) {
  sysLog(`syncModpack called for rootDir: ${rootDir}`);
  if (!fs.existsSync(rootDir)) fs.mkdirSync(rootDir, { recursive: true });

  const targetVersion = pack.packVersion || pack.version || '1.0.0';

  if (pack.packZipUrl) {
    const versionFile = path.join(rootDir, 'pack_version.txt');
    const zipPath = path.join(rootDir, 'update.zip');
    const currentVersion = fs.existsSync(versionFile) ? fs.readFileSync(versionFile, 'utf8').trim() : '0';
    sysLog(`Current zip pack version: ${currentVersion}, target version: ${targetVersion}`);

    const hasValidZip = fs.existsSync(zipPath) && fs.statSync(zipPath).size > 1000;

    if (currentVersion !== targetVersion) {
      if (!hasValidZip) {
        event.reply('launch-progress', { stage: 'download_mods', percent: 0, detail: 'Подключение к серверу обновлений...' });
        await downloadFile(pack.packZipUrl, zipPath, (p) => event.reply('launch-progress', { stage: 'download_mods', percent: p, detail: `Загрузка архива: ${p}%` }));
      } else {
        sysLog(`Reusing cached archive at: ${zipPath}`);
        event.reply('launch-progress', { stage: 'download_mods', percent: 50, detail: 'Использование кэша...' });
      }

      const tempExtractDir = path.join(app.getPath('temp'), `pack_sync_${Date.now()}`);
      if (fs.existsSync(tempExtractDir)) fs.rmSync(tempExtractDir, { recursive: true, force: true });
      fs.mkdirSync(tempExtractDir, { recursive: true });

      try {
        event.reply('launch-progress', { stage: 'download_mods', percent: 99, detail: 'Распаковка архива сборки...' });
        await extract(zipPath, { dir: tempExtractDir });

        const modsPath = path.join(rootDir, 'mods');
        sysLog(`Clearing mods/ folder before extraction (preserving existing config/ and options.txt)...`);
        if (fs.existsSync(modsPath)) {
          try { fs.rmSync(modsPath, { recursive: true, force: true }); } catch (e) { sysLog(`Error clearing mods: ${e.message}`); }
        }

        const manifestPath = findManifestFile(tempExtractDir);
        if (manifestPath) {
          const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
          const manifestDir = path.dirname(manifestPath);

          // Core loader check from manifest
          const parsedData = parseCurseForgeManifestData(manifest);
          if (parsedData.loaderType && parsedData.loaderType !== 'vanilla') {
            pack.loaderType = parsedData.loaderType;
            if (parsedData.loaderVersion && parsedData.loaderVersion !== 'latest') {
              pack.loaderVersion = parsedData.loaderVersion;
            }
            await saveCorrectedPackConfig(pack);
          }

          const overridesPath = path.join(manifestDir, manifest.overrides || 'overrides');
          if (fs.existsSync(overridesPath)) {
            copyPreservingUserConfigs(overridesPath, rootDir);
          }
          copyPreservingUserConfigs(tempExtractDir, rootDir);

          const manifestFiles = manifest.files || [];
          if (manifestFiles.length > 0) {
            const modsFolder = path.join(rootDir, 'mods');
            if (!fs.existsSync(modsFolder)) fs.mkdirSync(modsFolder, { recursive: true });

            event.reply('launch-progress', { stage: 'download_mods', percent: 10, detail: `Получение списка модов (${manifestFiles.length})...` });
            const fileIds = manifestFiles.map(f => f.fileID).filter(Boolean);
            const filesMetaMap = await fetchCurseFilesBatch(fileIds);

            let downloadedCount = 0;
            const concurrency = 4;
            for (let i = 0; i < manifestFiles.length; i += concurrency) {
              const chunk = manifestFiles.slice(i, i + concurrency);
              await Promise.all(chunk.map(async (file) => {
                const fileData = filesMetaMap.get(file.fileID);
                try {
                  await downloadCurseModFile(fileData, file.projectID, file.fileID, modsFolder);
                } catch (err) {
                  sysLog(`[syncModpack] Error downloading mod ${file.projectID} / ${file.fileID}: ${err.message}`);
                } finally {
                  downloadedCount++;
                  const pct = Math.min(99, Math.round(10 + (downloadedCount / manifestFiles.length) * 88));
                  event.reply('launch-progress', {
                    stage: 'download_mods',
                    percent: pct,
                    detail: `Загрузка модов (${downloadedCount}/${manifestFiles.length}): ${fileData?.fileName || file.fileID}`
                  });
                }
              }));
            }
          }
          /* old_extract_sync */
          if (fs.existsSync(overridesPath)) {
            copyPreservingUserConfigs(overridesPath, rootDir);
          }
          copyPreservingUserConfigs(tempExtractDir, rootDir);
        } else {
          copyPreservingUserConfigs(tempExtractDir, rootDir);
        }

        fs.writeFileSync(versionFile, targetVersion);
      } finally {
        if (fs.existsSync(tempExtractDir)) fs.rmSync(tempExtractDir, { recursive: true, force: true });
      }
    }
  }

  if (pack.filesManifestUrl || pack.modsJsonUrl) {
    event.reply('launch-progress', { stage: 'download_mods', percent: 0, detail: 'Проверка файлов сборки...' });
    sysLog(`Syncing official pack via packSync (filesManifestUrl=${pack.filesManifestUrl || 'none'}, modsJsonUrl=${pack.modsJsonUrl || 'none'})`);
    const syncRes = await syncOfficialPack(pack, rootDir, {
      targetSide: 'client',
      onProgress: (p) => {
        event.reply('launch-progress', {
          stage: 'download_mods',
          percent: typeof p.percent === 'number' ? p.percent : 0,
          detail: p.detail || 'Синхронизация файлов сборки...'
        });
      }
    });
    sysLog(`packSync completed: ${JSON.stringify(syncRes)}`);
  }
}

async function ensureInstallerLibraries(event, installerPath, gameRoot) {
  sysLog(`Checking installer libraries for: ${installerPath}`);
  if (!fs.existsSync(installerPath)) return;

  try {
    const zip = new AdmZip(installerPath);
    const profileEntry = zip.getEntry('install_profile.json');
    if (!profileEntry) {
      sysLog(`No install_profile.json found in installer jar.`);
      return;
    }

    const profileData = JSON.parse(profileEntry.getData().toString('utf8'));
    if (!profileData.libraries || profileData.libraries.length === 0) {
      sysLog(`No libraries listed in install_profile.json.`);
      return;
    }

    sysLog(`Found ${profileData.libraries.length} libraries in installer profile.`);
    const missingLibraries = [];

    profileData.libraries.forEach(lib => {
      const art = lib.downloads && lib.downloads.artifact;
      if (art && art.url && art.path) {
        const destPath = path.join(gameRoot, 'libraries', art.path);
        if (!fs.existsSync(destPath)) {
          missingLibraries.push({ url: art.url, destPath });
        }
      }
    });

    if (missingLibraries.length === 0) {
      sysLog(`All installer libraries are already present.`);
      return;
    }

    sysLog(`Downloading ${missingLibraries.length} missing installer libraries...`);
    event.reply('launch-progress', { stage: 'init', percent: 0, detail: 'Загрузка библиотек ядра...' });

    for (let i = 0; i < missingLibraries.length; i++) {
      const item = missingLibraries[i];
      const percent = Math.round((i / missingLibraries.length) * 100);
      event.reply('launch-progress', { stage: 'init', percent, detail: `Библиотеки ядра: ${percent}%` });
      
      const dir = path.dirname(item.destPath);
      if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });

      sysLog(`Downloading missing library [${i + 1}/${missingLibraries.length}]: ${item.url} -> ${item.destPath}`);
      try {
        await downloadFile(item.url, item.destPath);
      } catch (err) {
        sysLog(`Failed to download library from URL: ${item.url}. Error: ${err.message}. Retrying...`);
        try {
          await downloadFile(item.url, item.destPath);
        } catch (retryErr) {
          throw new Error(`Не удалось загрузить библиотеку ядра: ${path.basename(item.destPath)}. Ошибка: ${retryErr.message}`);
        }
      }
    }
    event.reply('launch-progress', { stage: 'init', percent: 100, detail: 'Библиотеки ядра загружены!' });
  } catch (e) {
    sysLog(`Error in ensureInstallerLibraries: ${e.message}`);
    if (e.message.includes('Не удалось загрузить')) {
      throw e;
    }
  }
}

async function ensureLoader(event, pack) {
  sysLog(`ensureLoader called for pack: ${pack.name}`);
  await resolveLoaderDetails(pack);
  
  const cacheDir = path.join(app.getPath('userData'), 'loader-cache');
  if (!fs.existsSync(cacheDir)) fs.mkdirSync(cacheDir, { recursive: true });

  const installerName = pack.installerName || pack.forgeInstallerName;
  const installerUrl = pack.installerUrl || pack.forgeUrl;
  
  if (!installerName || !installerUrl) {
    sysLog(`Loader properties missing on pack object!`);
    throw new Error(`Отсутствуют параметры загрузчика (installerName/installerUrl) для сборки ${pack.name}. Попробуйте пересоздать сборку.`);
  }

  const installerPath = path.join(cacheDir, installerName);
  
  if (!fs.existsSync(installerPath)) {
    sysLog(`Downloading loader installer to ${installerPath} from ${installerUrl}`);
    event.reply('launch-progress', { stage: 'init', percent: 0, detail: 'Загрузка ядра...' });
    await downloadFile(installerUrl, installerPath, (p) => event.reply('launch-progress', { stage: 'init', percent: p, detail: `Ядро: ${p}%` }));
  } else {
    sysLog(`Loader installer already cached at: ${installerPath}`);
  }

  if (pack.loaderType === 'neoforge' || pack.loaderType === 'forge') {
    const gameRoot = resolveClientPath(pack.clientDir);
    await ensureInstallerLibraries(event, installerPath, gameRoot);
  }

  return installerPath;
}

async function ensureAuthlibInjector(event) {
  sysLog(`ensureAuthlibInjector called`);
  const cacheDir = path.join(app.getPath('userData'), 'loader-cache');
  if (!fs.existsSync(cacheDir)) fs.mkdirSync(cacheDir, { recursive: true });

  const injectorPath = path.join(cacheDir, 'authlib-injector.jar');
  const injectorUrl = 'https://github.com/yushijinhun/authlib-injector/releases/download/v1.2.5/authlib-injector-1.2.5.jar';
  
  if (!fs.existsSync(injectorPath)) {
    sysLog(`Downloading authlib-injector to ${injectorPath}`);
    event.reply('launch-progress', { stage: 'init', percent: 0, detail: 'Загрузка authlib-injector...' });
    try {
      await downloadFile(injectorUrl, injectorPath, (p) => event.reply('launch-progress', { stage: 'init', percent: p, detail: `authlib: ${p}%` }));
    } catch (e) {
      sysLog(`Download failed from Github, trying mirror: ${e.message}`);
      event.reply('launch-progress', { stage: 'init', percent: 0, detail: 'Ошибка, пробуем зеркало...' });
      const mirrorUrl = 'https://mirror.ghproxy.com/https://github.com/yushijinhun/authlib-injector/releases/download/v1.2.5/authlib-injector-1.2.5.jar';
      await downloadFile(mirrorUrl, injectorPath, (p) => event.reply('launch-progress', { stage: 'init', percent: p, detail: `authlib (зеркало): ${p}%` }));
    }
  } else {
    sysLog(`authlib-injector already cached at: ${injectorPath}`);
  }
  return injectorPath;
}

function setupClient(ipcMain, {
  releaseLocalFileHandles,
  sendToMainWindow,
  enterTrayMode,
  restoreMainWindow,
  updateTrayContext,
  exitAppKeepingGame,
  isInTrayMode,
  isServerRunning,
  getServerLogBuffer
} = {}) {
  loadPendingPlaytimeDeltas();

  const replyToWindow = (event, channel, ...args) => {
    if (typeof sendToMainWindow === 'function') {
      return sendToMainWindow(channel, ...args);
    }
    try {
      if (event && event.sender && !event.sender.isDestroyed()) {
        event.reply(channel, ...args);
        return true;
      }
    } catch (_) {}
    return false;
  };

  ipcMain.handle('get-runtime-state', () => {
    const deltasToReturn = { ...pendingPlaytimeDeltas };
    pendingPlaytimeDeltas = {};
    savePendingPlaytimeDeltas();

    const crashToReturn = pendingCrash;
    pendingCrash = null;

    const runningGame = (activeGameSession && activeGameSession.running && gameProcess && !gameProcess.killed)
      ? {
          packId: activeGameSession.packId,
          packName: activeGameSession.packName,
          startedAt: activeGameSession.startedAt || Date.now()
        }
      : null;

    const runningServer = typeof isServerRunning === 'function' ? Boolean(isServerRunning()) : false;
    const serverLogs = typeof getServerLogBuffer === 'function' ? getServerLogBuffer() : [];

    return {
      runningGame,
      runningServer,
      pendingPlaytimeDeltas: deltasToReturn,
      pendingCrash: crashToReturn,
      serverLogs
    };
  });

  ipcMain.handle('select-folder', async () => {
    const { canceled, filePaths } = await dialog.showOpenDialog({
      title: 'Выберите папку для сборок',
      properties: ['openDirectory', 'createDirectory']
    });
    if (!canceled && filePaths.length > 0) {
      return filePaths[0];
    }
    return null;
  });

  ipcMain.handle('select-file', async (_event, filters) => {
    const dialogOpts = {
      title: 'Выберите файл',
      properties: ['openFile']
    };
    if (Array.isArray(filters) && filters.length > 0) {
      dialogOpts.filters = filters;
    }
    const { canceled, filePaths } = await dialog.showOpenDialog(dialogOpts);
    if (!canceled && filePaths.length > 0) {
      return filePaths[0];
    }
    return null;
  });

  ipcMain.handle('get-builds-dir', () => {
    return getBuildsDir();
  });

  ipcMain.handle('get-default-builds-dir', () => {
    return getDefaultBuildsDir();
  });

  ipcMain.handle('set-builds-dir', (event, dir) => {
    return setBuildsDir(dir);
  });

  ipcMain.on('open-client-folder', (event, pack) => {
    if (!pack) return;
    shell.openPath(resolveClientPath(pack.clientDir));
  });

  ipcMain.on('upload-client-configs', async (event, pack) => {
    if (!pack) return;
    const { canceled, filePaths } = await dialog.showOpenDialog({ title: 'Выберите папку', properties: ['openDirectory'] });
    if (!canceled && filePaths.length > 0) {
      try {
        event.reply('launch-progress', `Копирование...`);
        fs.cpSync(filePaths[0], path.resolve(resolveClientPath(pack.clientDir), 'config'), { recursive: true, force: true });
        event.reply('launch-progress', `Конфиги загружены!`);
        setTimeout(() => event.reply('launch-progress', 'Готово к запуску'), 4000);
      } catch (err) { event.reply('launch-error', `Ошибка: ${err.message}`); }
    }
  });

  ipcMain.on('launch-game', async (event, options) => {
    const safeEvent = { reply: (channel, ...args) => replyToWindow(event, channel, ...args) };
    try {
      const pack = options.pack;
      const gameRoot = resolveClientPath(pack.clientDir);
      const afterLaunchMode = options.afterLaunchMode || 'tray';
      const lang = options.lang || 'ru';
      const serverActive = typeof isServerRunning === 'function' ? Boolean(isServerRunning()) : false;
      let effectiveMode = afterLaunchMode;
      if (afterLaunchMode === 'close' && serverActive) {
        effectiveMode = 'tray';
        sysLog(`[launch-game] Local host server is active, falling back from 'close' to 'tray'.`);
      }

      // Инициализируем файл логов запуска в папке сборки
      try {
        if (!fs.existsSync(gameRoot)) fs.mkdirSync(gameRoot, { recursive: true });
        currentLaunchLogFile = path.join(gameRoot, 'launcher_launch.log');
        fs.writeFileSync(currentLaunchLogFile, `=== LAUNCH LOG FOR PACK: ${pack.name} ===\nTime: ${new Date().toISOString()}\n\n`);
      } catch (err) {
        console.error("Failed to initialize launch log file:", err);
      }

      sysLog("=== [launch-game] START ===");
      sysLog("Options RAM:", options.ram, "PlayMode:", options.playMode, "JavaPath setting:", options.javaPath, "AfterLaunchMode:", afterLaunchMode, "EffectiveMode:", effectiveMode);
      sysLog(`Pack ID: ${pack.id}, Name: ${pack.name}, Version: ${pack.mcVersion}, Loader: ${pack.loaderType}`);
      sysLog(`Game root directory: ${gameRoot}`);
      launcher.removeAllListeners();
      if (activeGameSession) {
        if (activeGameSession.confirmTimer) clearTimeout(activeGameSession.confirmTimer);
        if (activeGameSession.heartbeatTimer) clearInterval(activeGameSession.heartbeatTimer);
        activeGameSession = null;
      }
      if (!fs.existsSync(gameRoot)) {
        sysLog(`Creating game root directory: ${gameRoot}`);
        fs.mkdirSync(gameRoot, { recursive: true });
      }

      // === CUSTOM YGGDRASIL AUTH ===
      let auth;
      let isOffline = false;
      const cacheFile = path.join(app.getPath('userData'), 'custom_auth_cache.json');
      if (fs.existsSync(cacheFile)) {
        try {
          const cached = JSON.parse(fs.readFileSync(cacheFile, 'utf8'));
          isOffline = !!cached.isOffline;
          if (isOffline) {
            auth = Authenticator.getAuth(cached.selectedProfile.name);
            options.username = cached.selectedProfile.name;
            sysLog(`Loaded cached offline auth profile for: ${options.username}`);
          } else {
            auth = {
              access_token: cached.accessToken,
              client_token: cached.clientToken || require('crypto').randomUUID(),
              uuid: cached.selectedProfile.id,
              name: cached.selectedProfile.name,
              user_properties: "{}"
            };
            options.username = cached.selectedProfile.name; // Use auth username
            sysLog(`Loaded cached auth profile for: ${options.username}`);
          }
        } catch (e) {
          sysLog(`Failed to parse auth cache: ${e.message}. Falling back to offline mode.`);
          auth = Authenticator.getAuth(options.username);
          isOffline = true;
        }
      } else {
        sysLog(`Auth cache file not found. Launching in offline mode for: ${options.username}`);
        auth = Authenticator.getAuth(options.username);
        isOffline = true;
      }

      // 1. EARLY JAVA VERSION RESOLUTION
      const javaVersion = getRequiredJavaVersion(pack.mcVersion);
      sysLog(`Required Java version: ${javaVersion}`);
      
      let activeJavaPath = options.javaPath && options.javaPath.trim() !== '' 
        ? options.javaPath 
        : null;

      if (activeJavaPath) {
        const majorVersion = getJavaMajorVersion(activeJavaPath);
        if (majorVersion && majorVersion < javaVersion) {
          sysLog(`Custom Java version ${majorVersion} is less than required ${javaVersion}. Falling back to automatic JRE.`);
          activeJavaPath = null;
        }
      }

      if (!activeJavaPath) {
        activeJavaPath = await ensureJava(safeEvent, javaVersion, 'javaw.exe');
      }
      sysLog(`Active Java path resolved: ${activeJavaPath}`);

      let installerPath = null;
      const clientLoaderType = (pack.loaderType === 'paper' || pack.loaderType === 'spigot') 
        ? 'vanilla' 
        : (pack.loaderType === 'hybrid' || pack.loaderType === 'neoforge') ? 'forge' : pack.loaderType;
      sysLog(`Client loader type resolved to: ${clientLoaderType}`);

      if (clientLoaderType !== 'vanilla') {
        sysLog(`Resolving installer/loader...`);
        installerPath = await ensureLoader(safeEvent, pack);
        sysLog(`Installer path resolved: ${installerPath}`);
      }
      
      let authlibPath = null;
      if (!isOffline) {
        sysLog(`Checking authlib injector...`);
        authlibPath = await ensureAuthlibInjector(safeEvent);
        sysLog(`Authlib injector path: ${authlibPath}`);
      }
      
      sysLog(`Syncing modpack files...`);
      await syncModpack(safeEvent, gameRoot, pack);
      sysLog(`Modpack sync complete.`);

      let customArgs = [];
      if (!isOffline && authlibPath) {
        customArgs.push(`-javaagent:${authlibPath}=${AUTH_SERVER}/api/yggdrasil`);
      }
      customArgs.push('-Dhttp.agent=Mozilla/5.0');
      if (options.jvmArgs && typeof options.jvmArgs === 'string' && options.jvmArgs.trim()) {
        const extraJvmArgs = splitJvmArgs(options.jvmArgs);
        if (extraJvmArgs.length > 0) {
          sysLog(`Appending custom JVM args: ${JSON.stringify(extraJvmArgs)}`);
          customArgs.push(...extraJvmArgs);
        }
      }

      const resolvedMinRam = (options.minRam && String(options.minRam).trim()) ? String(options.minRam).trim() : "2G";
      let opts = {
        clientPackage: null, authorization: auth, root: gameRoot,
        memory: { max: options.ram, min: resolvedMinRam }, javaPath: activeJavaPath,
        overrides: { detached: effectiveMode === 'close', maxSockets: 8 },
        customArgs: customArgs,
        window: {
          width: options.width || "1280",
          height: options.height || "720",
          fullscreen: options.fullscreen || false
        }
      };

      if (clientLoaderType === 'fabric' || clientLoaderType === 'quilt') {
        const isFabric = clientLoaderType === 'fabric';
        const prefix = isFabric ? 'fabric-loader' : 'quilt-loader';
        const fabricVersionName = `${prefix}-${pack.loaderVersion}-${pack.mcVersion}`;
        const versionDir = path.join(gameRoot, 'versions', fabricVersionName);
        if (!fs.existsSync(versionDir)) {
          sysLog(`Installing ${isFabric ? 'Fabric' : 'Quilt'} core to: ${versionDir}`);
          safeEvent.reply('launch-progress', { stage: 'init', percent: 0, detail: `Установка ядра ${isFabric ? 'Fabric' : 'Quilt'}...` });
          const profilesPath = path.join(gameRoot, 'launcher_profiles.json');
          if (!fs.existsSync(profilesPath)) fs.writeFileSync(profilesPath, JSON.stringify({ profiles: {} }));
          
          const localJava = activeJavaPath.replace(/javaw\.exe$/i, 'java.exe');
          sysLog(`Running installer command: "${localJava}" -jar "${installerPath}" client -dir "${gameRoot}" -mcversion ${pack.mcVersion} -loader ${pack.loaderVersion}`);
          execSync(`"${localJava}" -jar "${installerPath}" client -dir "${gameRoot}" -mcversion ${pack.mcVersion} -loader ${pack.loaderVersion}`, { timeout: 120000, stdio: 'ignore' });
          sysLog(`Installer completed successfully.`);
        }
        opts.version = { number: pack.mcVersion, type: "release", custom: fabricVersionName };
      } else if (clientLoaderType === 'forge') {
        const parts = pack.mcVersion.split('.');
        const minor = parseInt(parts[1] || '0', 10);
        const isLegacyForge = minor < 13;
        if (isLegacyForge) {
          sysLog(`Configuring Legacy Forge settings (< 1.13) for version: ${pack.mcVersion}`);
          const forgeVersionName = `forge-${pack.mcVersion}`;
          const versionDir = path.join(gameRoot, 'versions', forgeVersionName);
          if (!fs.existsSync(versionDir)) {
            fs.mkdirSync(versionDir, { recursive: true });
          }
          const versionJsonPath = path.join(versionDir, `${forgeVersionName}.json`);
          sysLog(`Extracting legacy Forge version details from: ${installerPath}`);
          const zip = new AdmZip(installerPath);
          const profileEntry = zip.getEntry('install_profile.json');
          if (profileEntry) {
            const profileData = JSON.parse(profileEntry.getData().toString('utf8'));
            if (profileData.versionInfo) {
              const versionInfo = profileData.versionInfo;
              if (versionInfo.libraries) {
                versionInfo.libraries.forEach(library => {
                  const lib = library.name.split(':');
                  if (lib[0] === 'net.minecraftforge' && lib[1] === 'forge') {
                    if (!library.name.includes(':universal')) {
                      library.name = library.name + ':universal';
                    }
                    if (!library.url) {
                      library.url = 'https://maven.minecraftforge.net/';
                    }
                  } else if (!library.url) {
                    if (library.serverreq || library.clientreq) {
                      library.url = 'https://libraries.minecraft.net/';
                    }
                  }
                });
              }
              fs.writeFileSync(versionJsonPath, JSON.stringify(versionInfo, null, 2));
              sysLog(`Successfully created custom legacy Forge version JSON at: ${versionJsonPath}`);
            } else {
              throw new Error("Не удалось найти 'versionInfo' в install_profile.json устаревшего установщика Forge");
            }
          } else {
            throw new Error("Не удалось найти 'install_profile.json' в установщике Forge");
          }
          opts.version = { number: pack.mcVersion, type: "release", custom: forgeVersionName };
        } else {
          sysLog(`Configuring Modern Forge settings (>= 1.13). Installer: ${installerPath}`);
          opts.version = { number: pack.mcVersion, type: "release" };
          opts.forge = installerPath;
          opts.customArgs.push('-Dforge.forceNoIgui=true');
        }
      } else {
        sysLog(`Configuring vanilla/plugin client launch.`);
        opts.version = { number: pack.mcVersion, type: "release" };
      }

      if (options.playMode === 'connect' && options.serverIp) {
        sysLog(`Quick play auto-connect enabled. Target Server IP: ${options.serverIp}`);
        opts.quickPlay = { type: "multiplayer", identifier: options.serverIp };
      }

      sysLog(`Setting launcher listeners...`);

      const parts = pack.mcVersion.split('.');
      const minor = parseInt(parts[1] || '0', 10);
      const isLegacyForge = clientLoaderType === 'forge' && minor < 13;
      if (isLegacyForge) {
        launcher.on('arguments', (launchArgs) => {
          const cpIndex = launchArgs.indexOf('-cp');
          if (cpIndex !== -1 && cpIndex + 1 < launchArgs.length) {
            const cpString = launchArgs[cpIndex + 1];
            const separator = process.platform === 'win32' ? ';' : ':';
            const paths = cpString.split(separator);
            const resolvedInstaller = installerPath ? path.resolve(installerPath).toLowerCase() : '';
            const filteredPaths = paths.filter(p => {
              if (!p) return false;
              const resolvedPath = path.resolve(p).toLowerCase();
              return resolvedPath !== resolvedInstaller;
            });
            launchArgs[cpIndex + 1] = filteredPaths.join(separator);
            sysLog(`[DivLauncher Intercept] Legacy Forge installer JAR filtered out from classpath.`);
          }
        });
      }

      let overallAssetsPercent = 0;
      const latestProgressByType = {};
      const preferredAssetId = (opts.version && (opts.version.custom || opts.version.number)) || pack.mcVersion;
      const resolveAssetHash = createAssetHashResolver(gameRoot, preferredAssetId);

      const session = {
        packId: pack.id || null,
        packName: pack.name || 'Minecraft',
        clientDir: pack.clientDir || null,
        startedAt: null,
        running: true,
        afterLaunchMode,
        effectiveMode,
        lang,
        username: options.username || null,
        isOffline,
        confirmedStart: false,
        confirmTimer: null,
        heartbeatTimer: null,
        unrefed: false
      };

      const confirmGameStarted = (triggerReason) => {
        if (!session.running || session.confirmedStart) return;
        if (!gameProcess || gameProcess.killed || gameProcess.exitCode !== null) return;
        session.confirmedStart = true;
        if (session.confirmTimer) {
          clearTimeout(session.confirmTimer);
          session.confirmTimer = null;
        }
        session.startedAt = Date.now();
        sysLog(`[launch-game] Game start confirmed (${triggerReason}). Effective mode: ${effectiveMode}`);

        try {
          setPlayingStatus(session.packName, session.username, session.isOffline, session.lang);
        } catch (err) {
          sysLog(`[Discord RPC] setPlayingStatus error: ${err.message}`);
        }

        updateMainOnlineActivity('playing', session.packName);
        if (session.heartbeatTimer) clearInterval(session.heartbeatTimer);
        session.heartbeatTimer = setInterval(() => {
          if (session.running) {
            updateMainOnlineActivity('playing', session.packName);
          }
        }, 3 * 60 * 1000);

        if (effectiveMode === 'tray') {
          if (typeof enterTrayMode === 'function') {
            const hasRunningServer = typeof isServerRunning === 'function' ? Boolean(isServerRunning()) : false;
            enterTrayMode({ activePackName: session.packName, hasRunningServer });
          }
        } else if (effectiveMode === 'close') {
          session.unrefed = true;
          try {
            if (gameProcess) {
              if (gameProcess.stdout) {
                gameProcess.stdout.removeAllListeners();
                gameProcess.stdout.destroy();
              }
              if (gameProcess.stderr) {
                gameProcess.stderr.removeAllListeners();
                gameProcess.stderr.destroy();
              }
              if (gameProcess.stdin) {
                gameProcess.stdin.destroy();
              }
              if (typeof gameProcess.unref === 'function') {
                gameProcess.unref();
              }
            }
          } catch (detachErr) {
            sysLog(`[launch-game] Error detaching gameProcess: ${detachErr.message}`);
          }
          if (session.heartbeatTimer) {
            clearInterval(session.heartbeatTimer);
            session.heartbeatTimer = null;
          }
          setTimeout(() => {
            if (typeof exitAppKeepingGame === 'function') {
              exitAppKeepingGame();
            }
          }, 150);
        }
      };

      launcher.on('download-status', (e) => {
        sysLog(`[MCLC download-status] Name: ${e.name}, Progress: ${e.current}/${e.total}`);
        const detail = formatMclcDownloadStatusDetail(e, resolveAssetHash, latestProgressByType);
        safeEvent.reply('launch-progress', { stage: 'download_assets', percent: overallAssetsPercent, detail });
      });
      launcher.on('progress', (e) => {
        sysLog(`[MCLC progress] Type: ${e.type}, Task: ${e.task}/${e.total}`);
        if (e && e.type) {
          latestProgressByType[e.type] = { task: e.task, total: e.total };
        }
        const pct = e.total > 0 ? Math.round((e.task / e.total) * 100) : 0;
        
        let mappedPct = 0;
        if (e.type === 'classes-maven-custom' || e.type === 'classes-custom') {
          mappedPct = Math.round(pct * 0.3);
        } else if (e.type === 'classes') {
          mappedPct = 30 + Math.round(pct * 0.35);
        } else if (e.type === 'assets' || e.type === 'assets-copy') {
          mappedPct = 65 + Math.round(pct * 0.3);
        } else if (e.type === 'natives') {
          mappedPct = 95 + Math.round(pct * 0.05);
        } else {
          mappedPct = pct;
        }

        if (mappedPct > overallAssetsPercent) {
          overallAssetsPercent = mappedPct;
        }

        const detail = formatMclcProgressDetail(e.type, e.task, e.total);
        safeEvent.reply('launch-progress', { stage: 'download_assets', percent: overallAssetsPercent, detail });
      });
      launcher.on('close', (code) => {
        sysLog(`[MCLC close] Game process closed with code: ${code}`);
        session.running = false;
        if (session.confirmTimer) {
          clearTimeout(session.confirmTimer);
          session.confirmTimer = null;
        }
        if (session.heartbeatTimer) {
          clearInterval(session.heartbeatTimer);
          session.heartbeatTimer = null;
        }

        const elapsedSec = session.startedAt
          ? Math.max(0, Math.floor((Date.now() - session.startedAt) / 1000))
          : 0;

        gameProcess = null;
        activeGamePackId = null;
        activeGameClientDir = null;
        if (activeGameSession === session) {
          activeGameSession = null;
        }

        if (session.unrefed) return;

        try {
          setIdleStatus(session.username, session.isOffline, session.lang);
        } catch (err) {
          sysLog(`[Discord RPC] setIdleStatus error: ${err.message}`);
        }
        updateMainOnlineActivity('online', null);

        const inTray = typeof isInTrayMode === 'function' ? Boolean(isInTrayMode()) : false;
        const isCrash = code !== 0 && code !== null && code !== undefined;

        if (inTray) {
          if (elapsedSec > 0 && session.packId) {
            addPendingPlaytime(session.packId, elapsedSec);
          }
          if (isCrash) {
            pendingCrash = {
              packId: session.packId,
              packName: session.packName,
              code,
              timestamp: Date.now()
            };
          }
          if (typeof restoreMainWindow === 'function') {
            restoreMainWindow();
          }
        } else {
          const delivered = safeEvent.reply('launch-closed', {
            code,
            packId: session.packId,
            packName: session.packName,
            elapsedSec
          });
          if (!delivered) {
            if (elapsedSec > 0 && session.packId) {
              addPendingPlaytime(session.packId, elapsedSec);
            }
            if (isCrash) {
              pendingCrash = {
                packId: session.packId,
                packName: session.packName,
                code,
                timestamp: Date.now()
              };
            }
          }
        }
      });
      
      launcher.on('debug', (e) => {
        sysLog(`[MC DEBUG]: ${e}`);
        safeEvent.reply('launch-progress', '[LOG]' + e);
      });
      launcher.on('data', (e) => {
        sysLog(`[MC DATA]: ${e}`);
        safeEvent.reply('launch-progress', '[LOG]' + e);
        if (!session.confirmedStart && typeof e === 'string' && GAME_START_REGEX.test(e)) {
          confirmGameStarted('mc-log');
        }
      });

      // Автонастройка CustomSkinLoader
      try {
        const cslDir = path.join(gameRoot, 'CustomSkinLoader');
        if (!fs.existsSync(cslDir)) fs.mkdirSync(cslDir, { recursive: true });
        const cslConfigPath = path.join(cslDir, 'CustomSkinLoader.json');
        const cleanAuthServer = AUTH_SERVER.replace(/\/$/, '');

        const localSkinsEntry = {
          name: "LocalSkins",
          type: "Legacy",
          skin: "resourcepacks/skins/{USERNAME}.png",
          cape: "resourcepacks/skins/{USERNAME}_cape.png",
          model: "auto"
        };
        const divYggdrasilEntry = {
          name: "DivLauncher",
          type: "Yggdrasil",
          apiRoot: `${cleanAuthServer}/api/yggdrasil/`
        };
        const divLegacyEntry = {
          name: "DivLauncherLegacy",
          type: "Legacy",
          skin: `${cleanAuthServer}/api/skins/{USERNAME}.png`,
          cape: `${cleanAuthServer}/api/capes/{USERNAME}.png`,
          model: "auto"
        };
        const mojangEntry = {
          name: "Mojang",
          type: "MojangAPI"
        };

        const cslConfig = {
          version: "14.12",
          enable: true,
          cacheExpiry: 30,
          loadlist: isOffline
            ? [localSkinsEntry, divYggdrasilEntry, divLegacyEntry, mojangEntry]
            : [divYggdrasilEntry, divLegacyEntry, localSkinsEntry, mojangEntry]
        };
        fs.writeFileSync(cslConfigPath, JSON.stringify(cslConfig, null, 2));
        sysLog(`Configured CustomSkinLoader configuration successfully.`);
      } catch (e) {
        sysLog(`[WARNING] CustomSkinLoader auto-config error: ${e.message}`);
      }

      sysLog(`Launching game client...`);
      if (Notification.isSupported()) {
        new Notification({ 
          title: 'DivLauncher', 
          body: `Сборка ${pack.name} успешно установлена и запускается!`,
          icon: path.join(__dirname, '..', '..', 'icon.ico')
        }).show();
      }

      gameProcess = await launcher.launch(opts);
      activeGamePackId = pack.id || null;
      activeGameClientDir = pack.clientDir || null;
      activeGameSession = session;
      sysLog(`Minecraft launch command completed (process spawned).`);
      safeEvent.reply('launch-progress', { stage: 'launch', percent: 100, detail: 'Запуск Minecraft...' });

      if (gameProcess && !session.confirmedStart) {
        session.confirmTimer = setTimeout(() => {
          session.confirmTimer = null;
          confirmGameStarted('12s-fallback');
        }, 12000);
      }
    } catch (error) {
      sysLog(`[launch-game] CRITICAL ERROR: ${error.stack || error.message}`);
      const status = error?.response?.status || error?.status;
      const reqUrl = error?.config?.url || error?.url;
      let userMsg = error?.message || String(error);
      if (status && reqUrl && !userMsg.includes(reqUrl)) {
        userMsg = `HTTP ${status} (${reqUrl}): ${userMsg}`;
      }
      safeEvent.reply('launch-error', userMsg);
    }
  });
  ipcMain.on('kill-game', () => {
    if (gameProcess) {
      try {
        sysLog(`kill-game event received. Killing Minecraft process...`);
        gameProcess.kill('SIGKILL');
        gameProcess = null;
        activeGamePackId = null;
        activeGameClientDir = null;
      } catch (e) {
        sysLog(`Error during killing game process: ${e.message}`);
      }
    }
  });

  // ─── CUSTOM AUTH для страницы настроек ────────────────────────────────

  const getCustomCacheFile = () => path.join(app.getPath('userData'), 'custom_auth_cache.json');
  // Initialize the log files on start
  try {
    fs.writeFileSync(debugLogPath, `=== DIVLAUNCHER DEBUG LOG STARTED ${new Date().toISOString()} ===\n`);
  } catch(e) {}
  try {
    const userDataLogPath = path.join(app.getPath('userData'), 'debug.log');
    fs.writeFileSync(userDataLogPath, `=== DIVLAUNCHER DEBUG LOG STARTED ${new Date().toISOString()} ===\n`);
  } catch(e) {}

  function createLogger() {
    const logs = [];
    return {
      log: (...args) => {
        sysLog(...args);
        const msg = args.map(arg => typeof arg === 'object' ? JSON.stringify(arg) : String(arg)).join(' ');
        const timestamp = new Date().toISOString();
        const formatted = `[${timestamp}] ${msg}`;
        logs.push(formatted);
      },
      getLogs: () => logs
    };
  }

  ipcMain.handle('custom-login', async (event, username, password, twoFactorCode) => {
    const logger = createLogger();
    logger.log("=== [custom-login] START ===");
    logger.log(`Username: "${username}"`);
    try {
      // First call Web login to check 2FA requirement and retrieve JWT
      let webToken = null;
      let webResponse = null;
      try {
        logger.log(`Sending login request to Web API: ${AUTH_SERVER}/api/login`);
        webResponse = await axios.post(`${AUTH_SERVER}/api/login`, {
          username: username,
          password: password,
          two_factor_code: twoFactorCode
        }, { proxy: false });
        logger.log("Web login response status:", webResponse.status);
        if (webResponse.data && webResponse.data.requires_2fa) {
          return { success: false, requires_2fa: true, message: webResponse.data.message, logs: logger.getLogs() };
        }
        webToken = webResponse.data.token;
        logger.log("Web token received:", webToken ? (webToken.slice(0, 15) + "...") : "null");
      } catch (webErr) {
        logger.log("Web login failed! Error:", webErr.message);
        if (webErr.response) {
          logger.log("Web login error response status:", webErr.response.status, "data:", webErr.response.data);
        }
        const errMsg = webErr.response?.data?.errorMessage || webErr.response?.data?.error || webErr.message;
        return { success: false, error: errMsg, logs: logger.getLogs() };
      }

      const currentClientToken = require('crypto').randomUUID();
      logger.log(`Sending authentication request to Yggdrasil: ${AUTH_SERVER}/authserver/authenticate`);
      const response = await axios.post(`${AUTH_SERVER}/authserver/authenticate`, {
        agent: { name: 'Minecraft', version: 1 },
        username: username,
        password: password,
        clientToken: currentClientToken
      });
      
      const data = response.data;
      if (!data.clientToken) data.clientToken = currentClientToken;
      logger.log("Yggdrasil authenticate response status:", response.status);
      if (data.accessToken && data.selectedProfile) {
        logger.log("Yggdrasil authenticate success. UUID:", data.selectedProfile.id);

        const cacheData = {
          ...data,
          webToken: webToken
        };
        fs.writeFileSync(getCustomCacheFile(), JSON.stringify(cacheData));
        global.launcherAuthToken = webToken;

        const userProfile = webResponse.data.user || {};
        return { 
          ...userProfile,
          success: true, 
          id: userProfile.id || null,
          name: data.selectedProfile.name, 
          uuid: data.selectedProfile.id, 
          accessToken: data.accessToken,
          webToken: webToken,
          is_admin: userProfile.is_admin || 0,
          badge: userProfile.badge || null,
          two_factor_enabled: userProfile.two_factor_enabled || 0,
          logs: logger.getLogs() 
        };
      }
      return { success: false, error: 'Неверный ответ Yggdrasil сервера', logs: logger.getLogs() };
    } catch (err) {
      logger.log("Login exception! Error:", err.message);
      if (err.response) {
        logger.log("Error response status:", err.response.status, "data:", err.response.data);
      }
      const errMsg = err.response?.data?.errorMessage || err.response?.data?.error || err.message;
      return { success: false, error: errMsg, logs: logger.getLogs() };
    }
  });

  ipcMain.handle('setup-2fa', async () => {
    try {
      const cacheFile = getCustomCacheFile();
      console.log('[setup-2fa] Cache file path:', cacheFile);
      if (!fs.existsSync(cacheFile)) {
        console.log('[setup-2fa] ERROR: Cache file not found');
        return { success: false, error: 'Вы не авторизованы' };
      }
      const cached = JSON.parse(fs.readFileSync(cacheFile, 'utf8'));
      console.log('[setup-2fa] Cache keys:', Object.keys(cached));
      console.log('[setup-2fa] webToken exists:', !!cached.webToken);
      if (cached.webToken) console.log('[setup-2fa] webToken prefix:', cached.webToken.substring(0, 20) + '...');
      if (!cached.webToken) {
        console.log('[setup-2fa] ERROR: webToken missing from cache');
        return { success: false, error: 'Токен веб-авторизации не найден. Выйдите и войдите заново.' };
      }

      console.log('[setup-2fa] Sending request to:', `${AUTH_SERVER}/api/auth/2fa/setup`);
      const response = await axios.post(`${AUTH_SERVER}/api/auth/2fa/setup`, {}, {
        headers: { 'Authorization': `Bearer ${cached.webToken}` }
      });
      console.log('[setup-2fa] SUCCESS, status:', response.status);
      return { success: true, ...response.data };
    } catch (err) {
      console.log('[setup-2fa] ERROR:', err.response?.status, err.response?.data || err.message);
      const errMsg = err.response?.data?.errorMessage || err.response?.data?.error || err.message;
      return { success: false, error: errMsg };
    }
  });

  ipcMain.handle('enable-2fa', async (event, secret, code, backupCodes) => {
    try {
      const cacheFile = getCustomCacheFile();
      if (!fs.existsSync(cacheFile)) return { success: false, error: 'Вы не авторизованы' };
      const cached = JSON.parse(fs.readFileSync(cacheFile, 'utf8'));
      if (!cached.webToken) return { success: false, error: 'Токен веб-авторизации не найден' };

      const response = await axios.post(`${AUTH_SERVER}/api/auth/2fa/enable`, { secret, code, backupCodes }, {
        headers: { 'Authorization': `Bearer ${cached.webToken}` }
      });
      return { success: true, ...response.data };
    } catch (err) {
      const errMsg = err.response?.data?.errorMessage || err.response?.data?.error || err.message;
      return { success: false, error: errMsg };
    }
  });

  ipcMain.handle('disable-2fa', async (event, password, code) => {
    try {
      const cacheFile = getCustomCacheFile();
      if (!fs.existsSync(cacheFile)) return { success: false, error: 'Вы не авторизованы' };
      const cached = JSON.parse(fs.readFileSync(cacheFile, 'utf8'));
      if (!cached.webToken) return { success: false, error: 'Токен веб-авторизации не найден' };

      const response = await axios.post(`${AUTH_SERVER}/api/auth/2fa/disable`, { password, code }, {
        headers: { 'Authorization': `Bearer ${cached.webToken}` }
      });
      return { success: true, ...response.data };
    } catch (err) {
      const errMsg = err.response?.data?.errorMessage || err.response?.data?.error || err.message;
      return { success: false, error: errMsg };
    }
  });

  ipcMain.handle('custom-register', async (event, username, password) => {
    const logger = createLogger();
    logger.log("=== [custom-register] START ===");
    logger.log(`Username: "${username}"`);
    try {
      logger.log(`Sending register request to Web API: ${AUTH_SERVER}/api/register`);
      const response = await axios.post(`${AUTH_SERVER}/api/register`, {
        username: username,
        password: password
      });
      logger.log("Register response status:", response.status, "data:", response.data);
      return { success: true, logs: logger.getLogs() };
    } catch (err) {
      logger.log("Register failed! Error:", err.message);
      if (err.response) {
        logger.log("Register error response status:", err.response.status, "data:", err.response.data);
      }
      const msg = err.response?.data?.error || err.response?.data?.errorMessage || err.message;
      return { success: false, error: msg, logs: logger.getLogs() };
    }
  });

  ipcMain.handle('custom-check-auth', async () => {
    const logger = createLogger();
    logger.log("=== [custom-check-auth] START ===");
    try {
      const cacheFile = getCustomCacheFile();
      if (!fs.existsSync(cacheFile)) {
        logger.log("No cache file found at path:", cacheFile);
        return null;
      }
      
      logger.log("Reading cache file...");
      const cached = JSON.parse(fs.readFileSync(cacheFile, 'utf8'));
      if (cached.isOffline) {
        logger.log("Offline mode cached session found for:", cached.selectedProfile?.name);
        return {
          success: true,
          id: 'offline',
          name: cached.selectedProfile.name,
          uuid: cached.selectedProfile.id,
          accessToken: 'offline',
          webToken: 'offline',
          is_admin: 0,
          badge: null,
          isOffline: true,
          logs: logger.getLogs()
        };
      }
      logger.log("Cached access token prefix:", cached.accessToken ? cached.accessToken.slice(0, 8) + "..." : "undefined");
      logger.log("Cached web token prefix:", cached.webToken ? cached.webToken.slice(0, 15) + "..." : "undefined");
      logger.log("Cached username:", cached.selectedProfile?.name, "UUID:", cached.selectedProfile?.id);
      
      // Refresh token
      const currentClientToken = cached.clientToken || require('crypto').randomUUID();
      logger.log(`Sending token refresh request: ${AUTH_SERVER}/authserver/refresh`);
      const response = await axios.post(`${AUTH_SERVER}/authserver/refresh`, {
        accessToken: cached.accessToken,
        clientToken: currentClientToken
      });

      const data = response.data;
      if (!data.clientToken) data.clientToken = currentClientToken;
      logger.log("Refresh response status:", response.status);
      if (data.accessToken && data.selectedProfile) {
        logger.log("Yggdrasil refresh success. New access token prefix:", data.accessToken.slice(0, 8) + "...");
        
        // Verify webToken is still valid
        let webToken = cached.webToken;
        logger.log("Verifying web token with /api/profile...");
        let profileDetails = null;
        try {
          const webRes = await axios.get(`${AUTH_SERVER}/api/profile`, {
            headers: { 'Authorization': `Bearer ${webToken}` }
          });
          logger.log("Web token verification success. Profile data:", webRes.data);
          profileDetails = webRes.data;
          if (webRes.data && webRes.data.newToken) {
            webToken = webRes.data.newToken;
            logger.log("Received rotated web token from server.");
          }
        } catch (webErr) {
          logger.log("Web token verification failed! Error:", webErr.message);
          if (webErr.response) {
            logger.log("Web token verification error response status:", webErr.response.status, "data:", webErr.response.data);
          }
          if (webErr.response && (webErr.response.status === 401 || webErr.response.status === 403)) {
            logger.log("Forcing re-login due to invalid web token (401/403).");
            try { if (fs.existsSync(cacheFile)) fs.unlinkSync(cacheFile); } catch(e){}
            return null;
          } else {
            logger.log("Network error during web token verification. Preserving session cache.");
          }
        }

        const updatedCache = {
          ...data,
          webToken: webToken
        };
        fs.writeFileSync(cacheFile, JSON.stringify(updatedCache));
        logger.log("Updated auth cache written back to file.");
        global.launcherAuthToken = webToken;
        // Return all user profile fields (customizations, google link status, etc.) to the UI
        return { 
          ...profileDetails,
          id: profileDetails ? profileDetails.id : null,
          name: data.selectedProfile.name, 
          uuid: data.selectedProfile.id, 
          accessToken: data.accessToken,
          webToken: webToken,
          is_admin: profileDetails ? profileDetails.is_admin : 0,
          badge: profileDetails ? profileDetails.badge : null,
          logs: logger.getLogs()
        };
      }
      logger.log("Invalid response from refresh API.");
      return null;
    } catch (err) {
      logger.log("custom-check-auth exception! Error:", err.message);
      if (err.response) {
        logger.log("Error response status:", err.response.status, "data:", err.response.data);
        if (err.response.status === 401 || err.response.status === 403) {
          try { if (fs.existsSync(getCustomCacheFile())) fs.unlinkSync(getCustomCacheFile()); logger.log("Cleared invalid auth cache."); } catch(e){}
        }
      }
      return null;
    }
  });

  ipcMain.handle('custom-offline-login', async (event, username) => {
    const logger = createLogger();
    logger.log("=== [custom-offline-login] START ===");
    logger.log(`Username: "${username}"`);
    try {
      const crypto = require('crypto');
      const hash = crypto.createHash('md5').update('OfflinePlayer:' + username).digest();
      hash[6] = (hash[6] & 0x0f) | 0x30;
      hash[8] = (hash[8] & 0x3f) | 0x80;
      const offlineUuid = hash.toString('hex').replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, '$1-$2-$3-$4-$5');
      
      logger.log(`Generated Offline UUID: ${offlineUuid}`);

      const cacheData = {
        accessToken: "offline",
        clientToken: "offline",
        selectedProfile: {
          id: offlineUuid,
          name: username
        },
        isOffline: true
      };
      fs.writeFileSync(getCustomCacheFile(), JSON.stringify(cacheData));
      logger.log("Offline auth credentials written to cache file successfully.");

      return {
        success: true,
        id: 'offline',
        name: username,
        uuid: offlineUuid,
        accessToken: 'offline',
        webToken: 'offline',
        is_admin: 0,
        badge: null,
        isOffline: true,
        logs: logger.getLogs()
      };
    } catch (err) {
      logger.log("Offline login failed! Error:", err.message);
      return { success: false, error: err.message, logs: logger.getLogs() };
    }
  });

  ipcMain.handle('custom-logout', async () => {
    try {
      const cacheFile = getCustomCacheFile();
      if (fs.existsSync(cacheFile)) {
        try {
          const cached = JSON.parse(fs.readFileSync(cacheFile, 'utf8'));
          const token = cached.webToken || global.launcherAuthToken;
          if (token && token !== 'offline') {
            const headers = { Authorization: `Bearer ${token}` };
            const data = { current_activity: 'offline', current_game: null };
            await Promise.allSettled([
              axios.post(`${AUTH_SERVER}/api/profile/customize`, data, { headers, timeout: 1500 }),
              axios.post(`${AUTH_SERVER}/api/user/heartbeat`, { status: 'offline' }, { headers, timeout: 1500 })
            ]);
          }
        } catch (_) {}
        fs.unlinkSync(cacheFile);
      }
      global.launcherAuthToken = null;
      return { success: true };
    } catch (err) {
      global.launcherAuthToken = null;
      return { success: true };
    }
  });

  /*
  ipcMain.handle('custom-logout-legacy', () => {
    const cacheFile = getCustomCacheFile();
    if (fs.existsSync(cacheFile)) fs.unlinkSync(cacheFile);
    return { success: true };
  });

  */

  ipcMain.handle('get-skin-data', async (event, uuid) => {
    const logger = createLogger();
    logger.log("=== [get-skin-data] START ===");
    logger.log("Requested UUID:", uuid);

    const cacheFile = getCustomCacheFile();
    if (fs.existsSync(cacheFile)) {
      try {
        const cached = JSON.parse(fs.readFileSync(cacheFile, 'utf8'));
        if (cached.isOffline) {
          logger.log("Offline mode: skipping skin fetch from sessionserver");
          return { success: false, error: 'Офлайн-режим: скин недоступен', logs: logger.getLogs() };
        }
      } catch (e) {}
    }

    const getAbsoluteUrl = (url) => {
      if (!url) return null;
      if (url.startsWith('http://') || url.startsWith('https://')) return url;
      if (url.startsWith('/')) return `${AUTH_SERVER}${url}`;
      return `${AUTH_SERVER}/${url}`;
    };

    try {
      const cleanUuid = uuid.replace(/-/g, '');
      logger.log(`Requesting sessionserver profile: ${AUTH_SERVER}/sessionserver/session/minecraft/profile/${cleanUuid}`);
      const sessionRes = await axios.get(`${AUTH_SERVER}/sessionserver/session/minecraft/profile/${cleanUuid}?t=${Date.now()}`);
      logger.log("Sessionserver status:", sessionRes.status);
      
      const texturesProp = sessionRes.data.properties?.find(p => p.name === 'textures');
      if (!texturesProp) {
        logger.log("No textures property found in sessionserver response.");
        return { success: false, error: 'Скин не найден', logs: logger.getLogs() };
      }

      const texturesData = JSON.parse(Buffer.from(texturesProp.value, 'base64').toString('utf8'));
      const skinUrl = texturesData.textures?.SKIN?.url;
      const capeUrl = texturesData.textures?.CAPE?.url;
      const model = texturesData.textures?.SKIN?.metadata?.model || 'classic';
      logger.log("Parsed skinUrl:", skinUrl, "capeUrl:", capeUrl, "model:", model);
      
      let skinDataUrl = null;
      let capeDataUrl = null;

      const appendQueryParam = (url, key, value) => {
        if (!url) return null;
        const separator = url.includes('?') ? '&' : '?';
        return `${url}${separator}${key}=${value}`;
      };

      if (skinUrl) {
        const absoluteSkinUrl = getAbsoluteUrl(skinUrl);
        const downloadUrl = appendQueryParam(absoluteSkinUrl, 't', Date.now());
        logger.log("Downloading skin image from:", downloadUrl);
        const skinRes = await axios.get(downloadUrl, { responseType: 'arraybuffer', timeout: 15000 });
        const base64 = Buffer.from(skinRes.data).toString('base64');
        skinDataUrl = `data:image/png;base64,${base64}`;
      }
      
      if (capeUrl) {
        const absoluteCapeUrl = getAbsoluteUrl(capeUrl);
        const downloadUrl = appendQueryParam(absoluteCapeUrl, 't', Date.now());
        logger.log("Downloading cape image from:", downloadUrl);
        const capeRes = await axios.get(downloadUrl, { responseType: 'arraybuffer', timeout: 15000 });
        const base64 = Buffer.from(capeRes.data).toString('base64');
        capeDataUrl = `data:image/png;base64,${base64}`;
      }

      logger.log("=== [get-skin-data] FINISH SUCCESS ===");
      return { success: true, skinDataUrl, capeDataUrl, model, logs: logger.getLogs() };
    } catch (err) {
      logger.log("get-skin-data failed. Error:", err.message);
      return { success: false, error: err.message, logs: logger.getLogs() };
    }
  });

  const STEVE_URL = 'https://minotar.net/skin/Steve';
  ipcMain.handle('get-default-skin', async () => {
    try {
      const cacheFile = path.join(app.getPath('userData'), 'steve_skin_cache.png');
      if (fs.existsSync(cacheFile)) {
        const data = fs.readFileSync(cacheFile);
        return { success: true, skinDataUrl: `data:image/png;base64,${data.toString('base64')}` };
      }
      const res = await axios.get(STEVE_URL, { responseType: 'arraybuffer', timeout: 15000 });
      fs.writeFileSync(cacheFile, Buffer.from(res.data));
      const base64 = Buffer.from(res.data).toString('base64');
      return { success: true, skinDataUrl: `data:image/png;base64,${base64}` };
    } catch (err) {
      return { success: false };
    }
  });

  ipcMain.handle('save-skin-file', async (event, skinDataUrl, username, packClientDir) => {
    try {
      const base64Data = skinDataUrl.replace(/^data:image\/png;base64,/, '');
      const buffer = Buffer.from(base64Data, 'base64');

      const gameRoot = resolveClientPath(packClientDir || 'div-launcher');
      const skinsDir = path.join(gameRoot, 'resourcepacks', 'skins');
      if (!fs.existsSync(skinsDir)) fs.mkdirSync(skinsDir, { recursive: true });

      const skinPath = path.join(skinsDir, `${username}.png`);
      fs.writeFileSync(skinPath, buffer);

      return { success: true, skinPath };
    } catch (err) {
      return { success: false, error: err.message };
    }
  });

  ipcMain.handle('upload-skin', async (event, clientDir, username) => {
    const logger = createLogger();
    logger.log("=== [upload-skin] START ===");
    logger.log(`clientDir: "${clientDir}", username: "${username}"`);
    try {
      const cacheFile = getCustomCacheFile();
      if (!fs.existsSync(cacheFile)) {
        logger.log("Cache file not found!");
        return { success: false, error: 'Вы не авторизованы', logs: logger.getLogs() };
      }
      const cached = JSON.parse(fs.readFileSync(cacheFile, 'utf8'));
      const webToken = cached.webToken || cached.accessToken;
      logger.log("Web token prefix:", webToken ? webToken.slice(0, 15) + "..." : "undefined");
      if (webToken === cached.accessToken) {
        logger.log("WARNING: webToken was missing in cache! Falling back to Yggdrasil accessToken. This will likely cause a 401!");
      }

      logger.log("Opening file selection dialog...");
      const { canceled, filePaths } = await dialog.showOpenDialog({
        title: 'Выберите файл скина (.png)',
        filters: [{ name: 'Изображения', extensions: ['png'] }],
        properties: ['openFile']
      });

      if (canceled || filePaths.length === 0) {
        logger.log("File selection canceled by user.");
        return { success: false, error: 'Выбор отменен', logs: logger.getLogs() };
      }
      const filePath = filePaths[0];
      logger.log("Selected file path:", filePath);
      const fileBuffer = fs.readFileSync(filePath);
      logger.log("File size read:", fileBuffer.length, "bytes");

      // 1. Upload to server (manually constructing the multipart body to avoid Axios + global Blob/FormData hanging in Node/Electron)
      const boundary = `----ElectronBoundary${Math.random().toString(36).substring(2)}`;
      const header = Buffer.from(
        `--${boundary}\r\n` +
        `Content-Disposition: form-data; name="skin"; filename="skin.png"\r\n` +
        `Content-Type: image/png\r\n\r\n`
      );
      const footer = Buffer.from(`\r\n--${boundary}--\r\n`);
      const payload = Buffer.concat([header, fileBuffer, footer]);

      logger.log(`Sending POST upload request to Web API: ${AUTH_SERVER}/api/profile/skin`);
      const responseData = await uploadFileNative(`${AUTH_SERVER}/api/profile/skin`, webToken, boundary, payload);
      logger.log("Upload response data:", responseData);
      
      const skinUrl = responseData.skin_url;

      // 2. Save locally for CustomSkinLoader
      if (clientDir && username) {
        try {
          const gameRoot = resolveClientPath(clientDir);
          const skinsDir = path.join(gameRoot, 'resourcepacks', 'skins');
          if (!fs.existsSync(skinsDir)) fs.mkdirSync(skinsDir, { recursive: true });
          fs.writeFileSync(path.join(skinsDir, `${username}.png`), fileBuffer);
          logger.log("Saved skin copy locally to resourcepacks/skins for launcher sync.");
        } catch (localErr) {
          logger.log("Failed to save skin locally (non-fatal):", localErr.message);
        }
      }

      if (skinUrl) {
        logger.log("Skin upload completed successfully with skinUrl:", skinUrl);
        return { success: true, skinUrl, logs: logger.getLogs() };
      }
      logger.log("Skin upload completed successfully.");
      return { success: true, logs: logger.getLogs() };
    } catch (err) {
      let errMsg = err.message;
      if (err.response && err.response.data) {
        const resData = err.response.data;
        errMsg = resData.errorMessage || resData.error || resData.detail || errMsg;
      }
      logger.log("upload-skin exception! Error:", errMsg, "Stack:", err.stack);
      return { success: false, error: errMsg, logs: logger.getLogs() };
    }
  });

  ipcMain.handle('upload-cape', async (event, clientDir, username) => {
    const logger = createLogger();
    logger.log("=== [upload-cape] START ===");
    logger.log(`clientDir: "${clientDir}", username: "${username}"`);
    try {
      const cacheFile = getCustomCacheFile();
      if (!fs.existsSync(cacheFile)) {
        logger.log("Cache file not found!");
        return { success: false, error: 'Вы не авторизованы', logs: logger.getLogs() };
      }
      const cached = JSON.parse(fs.readFileSync(cacheFile, 'utf8'));
      const webToken = cached.webToken || cached.accessToken;
      logger.log("Web token prefix:", webToken ? webToken.slice(0, 15) + "..." : "undefined");
      if (webToken === cached.accessToken) {
        logger.log("WARNING: webToken was missing in cache! Falling back to Yggdrasil accessToken. This will likely cause a 401!");
      }

      logger.log("Opening file selection dialog...");
      const { canceled, filePaths } = await dialog.showOpenDialog({
        title: 'Выберите файл плаща (.png)',
        filters: [{ name: 'Изображения', extensions: ['png'] }],
        properties: ['openFile']
      });

      if (canceled || filePaths.length === 0) {
        logger.log("File selection canceled by user.");
        return { success: false, error: 'Выбор отменен', logs: logger.getLogs() };
      }
      const filePath = filePaths[0];
      logger.log("Selected file path:", filePath);
      const fileBuffer = fs.readFileSync(filePath);
      logger.log("File size read:", fileBuffer.length, "bytes");

      // 1. Upload to server (manually constructing the multipart body to avoid Axios + global Blob/FormData hanging in Node/Electron)
      const boundary = `----ElectronBoundary${Math.random().toString(36).substring(2)}`;
      const header = Buffer.from(
        `--${boundary}\r\n` +
        `Content-Disposition: form-data; name="cape"; filename="cape.png"\r\n` +
        `Content-Type: image/png\r\n\r\n`
      );
      const footer = Buffer.from(`\r\n--${boundary}--\r\n`);
      const payload = Buffer.concat([header, fileBuffer, footer]);

      logger.log(`Sending POST upload request to Web API: ${AUTH_SERVER}/api/profile/cape`);
      const responseData = await uploadFileNative(`${AUTH_SERVER}/api/profile/cape`, webToken, boundary, payload);
      logger.log("Upload response data:", responseData);

      const capeUrl = responseData.cape_url;

      // 2. Save locally
      if (clientDir && username) {
        try {
          const gameRoot = resolveClientPath(clientDir);
          const skinsDir = path.join(gameRoot, 'resourcepacks', 'skins');
          if (!fs.existsSync(skinsDir)) fs.mkdirSync(skinsDir, { recursive: true });
          fs.writeFileSync(path.join(skinsDir, `${username}_cape.png`), fileBuffer);
          logger.log("Saved cape copy locally to resourcepacks/skins for launcher sync.");
        } catch (localErr) {
          logger.log("Failed to save cape locally (non-fatal):", localErr.message);
        }
      }

      if (capeUrl) {
        logger.log("Cape upload completed successfully with capeUrl:", capeUrl);
        return { success: true, capeUrl, logs: logger.getLogs() };
      }
      logger.log("Cape upload completed successfully.");
      return { success: true, logs: logger.getLogs() };
    } catch (err) {
      let errMsg = err.message;
      if (err.response && err.response.data) {
        const resData = err.response.data;
        errMsg = resData.errorMessage || resData.error || resData.detail || errMsg;
      }
      logger.log("upload-cape exception! Error:", errMsg, "Stack:", err.stack);
      return { success: false, error: errMsg, logs: logger.getLogs() };
    }
  });

  ipcMain.handle('delete-cape', async (event, clientDir, username) => {
    const logger = createLogger();
    logger.log("=== [delete-cape] START ===");
    logger.log(`clientDir: "${clientDir}", username: "${username}"`);
    try {
      const cacheFile = getCustomCacheFile();
      if (!fs.existsSync(cacheFile)) {
        logger.log("Cache file not found!");
        return { success: false, error: 'Вы не авторизованы', logs: logger.getLogs() };
      }
      const cached = JSON.parse(fs.readFileSync(cacheFile, 'utf8'));
      const webToken = cached.webToken || cached.accessToken;
      if (!webToken) {
        return { success: false, error: 'Токен веб-авторизации не найден', logs: logger.getLogs() };
      }

      logger.log(`Sending DELETE request to Web API: ${AUTH_SERVER}/api/profile/cape`);
      await axios.delete(`${AUTH_SERVER}/api/profile/cape`, {
        headers: { 'Authorization': `Bearer ${webToken}` }
      });

      // Remove local cached cape copy if present
      if (clientDir && username) {
        try {
          const gameRoot = resolveClientPath(clientDir);
          const localCapePath = path.join(gameRoot, 'resourcepacks', 'skins', `${username}_cape.png`);
          if (fs.existsSync(localCapePath)) {
            fs.unlinkSync(localCapePath);
            logger.log("Removed local cape copy from resourcepacks/skins.");
          }
        } catch (localErr) {
          logger.log("Failed to remove local cape copy (non-fatal):", localErr.message);
        }
      }

      logger.log("Cape deleted successfully.");
      return { success: true, capeUrl: null, logs: logger.getLogs() };
    } catch (err) {
      let errMsg = err.message;
      if (err.response && err.response.data) {
        const resData = err.response.data;
        errMsg = resData.errorMessage || resData.error || resData.detail || errMsg;
      }
      logger.log("delete-cape exception! Error:", errMsg);
      return { success: false, error: errMsg, logs: logger.getLogs() };
    }
  });

  ipcMain.handle('get-admin-users', async () => {
    const logger = createLogger();
    logger.log("=== [get-admin-users] START ===");
    try {
      const cacheFile = getCustomCacheFile();
      if (!fs.existsSync(cacheFile)) {
        return { success: false, error: 'Вы не авторизованы', logs: logger.getLogs() };
      }
      const cached = JSON.parse(fs.readFileSync(cacheFile, 'utf8'));
      const webToken = cached.webToken;
      if (!webToken) {
        return { success: false, error: 'Токен веб-авторизации не найден', logs: logger.getLogs() };
      }

      logger.log(`Fetching admin users from Web API: ${AUTH_SERVER}/api/admin/users`);
      const response = await axios.get(`${AUTH_SERVER}/api/admin/users`, {
        headers: { 'Authorization': `Bearer ${webToken}` }
      });

      return { success: true, users: response.data };
    } catch (err) {
      let errMsg = err.message;
      if (err.response && err.response.data) {
        const resData = err.response.data;
        errMsg = resData.errorMessage || resData.error || errMsg;
      }
      logger.log("get-admin-users failed:", errMsg);
      return { success: false, error: errMsg };
    }
  });

  ipcMain.handle('update-admin-user', async (event, id, updates) => {
    const logger = createLogger();
    logger.log(`=== [update-admin-user] START (id: ${id}) ===`);
    try {
      const cacheFile = getCustomCacheFile();
      if (!fs.existsSync(cacheFile)) {
        return { success: false, error: 'Вы не авторизованы', logs: logger.getLogs() };
      }
      const cached = JSON.parse(fs.readFileSync(cacheFile, 'utf8'));
      const webToken = cached.webToken;
      if (!webToken) {
        return { success: false, error: 'Токен веб-авторизации не найден', logs: logger.getLogs() };
      }

      logger.log(`Updating user ${id} via Web API: ${AUTH_SERVER}/api/admin/users/${id}`);
      const response = await axios.put(`${AUTH_SERVER}/api/admin/users/${id}`, updates, {
        headers: { 'Authorization': `Bearer ${webToken}` }
      });

      return { success: true, message: response.data.message };
    } catch (err) {
      let errMsg = err.message;
      if (err.response && err.response.data) {
        const resData = err.response.data;
        errMsg = resData.errorMessage || resData.error || errMsg;
      }
      logger.log("update-admin-user failed:", errMsg);
      return { success: false, error: errMsg };
    }
  });

  ipcMain.handle('delete-admin-user', async (event, id) => {
    const logger = createLogger();
    logger.log(`=== [delete-admin-user] START (id: ${id}) ===`);
    try {
      const cacheFile = getCustomCacheFile();
      if (!fs.existsSync(cacheFile)) {
        return { success: false, error: 'Вы не авторизованы', logs: logger.getLogs() };
      }
      const cached = JSON.parse(fs.readFileSync(cacheFile, 'utf8'));
      const webToken = cached.webToken;
      if (!webToken) {
        return { success: false, error: 'Токен веб-авторизации не найден', logs: logger.getLogs() };
      }

      logger.log(`Deleting user ${id} via Web API: ${AUTH_SERVER}/api/admin/users/${id}`);
      const response = await axios.delete(`${AUTH_SERVER}/api/admin/users/${id}`, {
        headers: { 'Authorization': `Bearer ${webToken}` }
      });

      return { success: true, message: response.data.message };
    } catch (err) {
      let errMsg = err.message;
      if (err.response && err.response.data) {
        const resData = err.response.data;
        errMsg = resData.errorMessage || resData.error || errMsg;
      }
      logger.log("delete-admin-user failed:", errMsg);
      return { success: false, error: errMsg };
    }
  });

  ipcMain.handle('get-badges', async () => {
    const logger = createLogger();
    logger.log("=== [get-badges] START ===");
    try {
      const cacheFile = getCustomCacheFile();
      if (fs.existsSync(cacheFile)) {
        try {
          const cached = JSON.parse(fs.readFileSync(cacheFile, 'utf8'));
          if (cached.isOffline) {
            logger.log("Offline mode: skipping badges fetch");
            return { success: true, badges: [] };
          }
        } catch (e) {}
      }
      logger.log(`Fetching badges from Web API: ${AUTH_SERVER}/api/badges`);
      const response = await axios.get(`${AUTH_SERVER}/api/badges`);
      return { success: true, badges: response.data };
    } catch (err) {
      let errMsg = err.message;
      if (err.response && err.response.data) {
        const resData = err.response.data;
        errMsg = resData.errorMessage || resData.error || errMsg;
      }
      logger.log("get-badges failed:", errMsg);
      return { success: false, error: errMsg };
    }
  });

  ipcMain.handle('create-admin-badge', async (event, badge) => {
    const logger = createLogger();
    logger.log("=== [create-admin-badge] START ===");
    try {
      const cacheFile = getCustomCacheFile();
      if (!fs.existsSync(cacheFile)) {
        return { success: false, error: 'Вы не авторизованы', logs: logger.getLogs() };
      }
      const cached = JSON.parse(fs.readFileSync(cacheFile, 'utf8'));
      const webToken = cached.webToken;
      if (!webToken) {
        return { success: false, error: 'Токен веб-авторизации не найден', logs: logger.getLogs() };
      }

      logger.log(`Creating badge via Web API: ${AUTH_SERVER}/api/admin/badges`);
      const response = await axios.post(`${AUTH_SERVER}/api/admin/badges`, badge, {
        headers: { 'Authorization': `Bearer ${webToken}` }
      });

      return { success: true, badge: response.data };
    } catch (err) {
      let errMsg = err.message;
      if (err.response && err.response.data) {
        const resData = err.response.data;
        errMsg = resData.errorMessage || resData.error || errMsg;
      }
      logger.log("create-admin-badge failed:", errMsg);
      return { success: false, error: errMsg };
    }
  });

  ipcMain.handle('update-admin-badge', async (event, id, badge) => {
    const logger = createLogger();
    logger.log(`=== [update-admin-badge] START (id: ${id}) ===`);
    try {
      const cacheFile = getCustomCacheFile();
      if (!fs.existsSync(cacheFile)) {
        return { success: false, error: 'Вы не авторизованы', logs: logger.getLogs() };
      }
      const cached = JSON.parse(fs.readFileSync(cacheFile, 'utf8'));
      const webToken = cached.webToken;
      if (!webToken) {
        return { success: false, error: 'Токен веб-авторизации не найден', logs: logger.getLogs() };
      }

      logger.log(`Updating badge ${id} via Web API: ${AUTH_SERVER}/api/admin/badges/${id}`);
      const response = await axios.put(`${AUTH_SERVER}/api/admin/badges/${id}`, badge, {
        headers: { 'Authorization': `Bearer ${webToken}` }
      });

      return { success: true, badge: response.data };
    } catch (err) {
      let errMsg = err.message;
      if (err.response && err.response.data) {
        const resData = err.response.data;
        errMsg = resData.errorMessage || resData.error || errMsg;
      }
      logger.log("update-admin-badge failed:", errMsg);
      return { success: false, error: errMsg };
    }
  });

  ipcMain.handle('delete-admin-badge', async (event, id) => {
    const logger = createLogger();
    logger.log(`=== [delete-admin-badge] START (id: ${id}) ===`);
    try {
      const cacheFile = getCustomCacheFile();
      if (!fs.existsSync(cacheFile)) {
        return { success: false, error: 'Вы не авторизованы', logs: logger.getLogs() };
      }
      const cached = JSON.parse(fs.readFileSync(cacheFile, 'utf8'));
      const webToken = cached.webToken;
      if (!webToken) {
        return { success: false, error: 'Токен веб-авторизации не найден', logs: logger.getLogs() };
      }

      logger.log(`Deleting badge ${id} via Web API: ${AUTH_SERVER}/api/admin/badges/${id}`);
      const response = await axios.delete(`${AUTH_SERVER}/api/admin/badges/${id}`, {
        headers: { 'Authorization': `Bearer ${webToken}` }
      });

      return { success: true, message: response.data.message };
    } catch (err) {
      let errMsg = err.message;
      if (err.response && err.response.data) {
        const resData = err.response.data;
        errMsg = resData.errorMessage || resData.error || errMsg;
      }
      logger.log("delete-admin-badge failed:", errMsg);
      return { success: false, error: errMsg };
    }
  });

  // --- PACK SERVER STATUS (RCON) ---
  ipcMain.handle('get-pack-server-status', async (event, packId) => {
    try {
      const cleanPackId = String(packId || '').trim();
      if (!cleanPackId) return { configured: false };
      const response = await axios.get(`${AUTH_SERVER}/api/server-status/${encodeURIComponent(cleanPackId)}`, {
        timeout: 6000,
      });
      return response.data || { configured: false };
    } catch (err) {
      return { configured: false };
    }
  });

  ipcMain.handle('get-pack-players', async (_event, packName) => {
    try {
      const cleanPackName = String(packName || '').trim();
      if (!cleanPackName) return { players: [] };
      const response = await axios.get(`${AUTH_SERVER}/api/pack-players?pack=${encodeURIComponent(cleanPackName)}`, {
        timeout: 6000,
      });
      const data = response.data;
      if (data && Array.isArray(data.players)) {
        return { players: data.players };
      }
      return { players: [] };
    } catch (err) {
      return { players: [] };
    }
  });

  ipcMain.handle('admin-get-pack-server', async (event, packId) => {
    const logger = createLogger();
    try {
      const cleanPackId = String(packId || '').trim();
      if (!cleanPackId) return { success: false, error: 'ID сборки не указан' };
      const cacheFile = getCustomCacheFile();
      if (!fs.existsSync(cacheFile)) {
        return { success: false, error: 'Вы не авторизованы' };
      }
      const cached = JSON.parse(fs.readFileSync(cacheFile, 'utf8'));
      const webToken = cached.webToken;
      if (!webToken) {
        return { success: false, error: 'Токен веб-авторизации не найден' };
      }

      const response = await axios.get(`${AUTH_SERVER}/api/admin/pack-servers/${encodeURIComponent(cleanPackId)}`, {
        headers: { 'Authorization': `Bearer ${webToken}` },
        timeout: 8000,
      });
      return { success: true, ...(response.data || {}) };
    } catch (err) {
      if (err.response && err.response.status === 404) {
        return { success: true, configured: false };
      }
      let errMsg = err.message;
      if (err.response && err.response.data) {
        const resData = err.response.data;
        errMsg = resData.errorMessage || resData.error || errMsg;
      }
      logger.log('admin-get-pack-server failed:', errMsg);
      return { success: false, error: errMsg };
    }
  });

  ipcMain.handle('admin-save-pack-server', async (event, packId, config) => {
    const logger = createLogger();
    try {
      const cleanPackId = String(packId || '').trim();
      if (!cleanPackId) return { success: false, error: 'ID сборки не указан' };
      const cacheFile = getCustomCacheFile();
      if (!fs.existsSync(cacheFile)) {
        return { success: false, error: 'Вы не авторизованы' };
      }
      const cached = JSON.parse(fs.readFileSync(cacheFile, 'utf8'));
      const webToken = cached.webToken;
      if (!webToken) {
        return { success: false, error: 'Токен веб-авторизации не найден' };
      }

      const response = await axios.put(
        `${AUTH_SERVER}/api/admin/pack-servers/${encodeURIComponent(cleanPackId)}`,
        config || {},
        {
          headers: { 'Authorization': `Bearer ${webToken}` },
          timeout: 8000,
        }
      );
      return { success: true, ...(response.data || {}) };
    } catch (err) {
      let errMsg = err.message;
      if (err.response && err.response.data) {
        const resData = err.response.data;
        errMsg = resData.errorMessage || resData.error || errMsg;
      }
      logger.log('admin-save-pack-server failed:', errMsg);
      return { success: false, error: errMsg };
    }
  });

  ipcMain.handle('admin-test-pack-server', async (event, packId, config) => {
    const logger = createLogger();
    try {
      const cleanPackId = String(packId || '').trim();
      if (!cleanPackId) return { success: false, online: false, error: 'ID сборки не указан' };
      const cacheFile = getCustomCacheFile();
      if (!fs.existsSync(cacheFile)) {
        return { success: false, online: false, error: 'Вы не авторизованы' };
      }
      const cached = JSON.parse(fs.readFileSync(cacheFile, 'utf8'));
      const webToken = cached.webToken;
      if (!webToken) {
        return { success: false, online: false, error: 'Токен веб-авторизации не найден' };
      }

      const response = await axios.post(
        `${AUTH_SERVER}/api/admin/pack-servers/${encodeURIComponent(cleanPackId)}/test`,
        config || {},
        {
          headers: { 'Authorization': `Bearer ${webToken}` },
          timeout: 10000,
        }
      );
      return response.data || { success: false, online: false, error: 'Пустой ответ от сервера' };
    } catch (err) {
      let errMsg = err.message;
      if (err.response && err.response.data) {
        const resData = err.response.data;
        errMsg = resData.errorMessage || resData.error || errMsg;
      }
      logger.log('admin-test-pack-server failed:', errMsg);
      return { success: false, online: false, error: errMsg };
    }
  });

  ipcMain.handle('admin-delete-pack-server', async (event, packId) => {
    const logger = createLogger();
    try {
      const cleanPackId = String(packId || '').trim();
      if (!cleanPackId) return { success: false, error: 'ID сборки не указан' };
      const cacheFile = getCustomCacheFile();
      if (!fs.existsSync(cacheFile)) {
        return { success: false, error: 'Вы не авторизованы' };
      }
      const cached = JSON.parse(fs.readFileSync(cacheFile, 'utf8'));
      const webToken = cached.webToken;
      if (!webToken) {
        return { success: false, error: 'Токен веб-авторизации не найден' };
      }

      const response = await axios.delete(
        `${AUTH_SERVER}/api/admin/pack-servers/${encodeURIComponent(cleanPackId)}`,
        {
          headers: { 'Authorization': `Bearer ${webToken}` },
          timeout: 8000,
        }
      );
      return { success: true, ...(response.data || {}) };
    } catch (err) {
      let errMsg = err.message;
      if (err.response && err.response.data) {
        const resData = err.response.data;
        errMsg = resData.errorMessage || resData.error || errMsg;
      }
      logger.log('admin-delete-pack-server failed:', errMsg);
      return { success: false, error: errMsg };
    }
  });

  ipcMain.handle('change-password', async (event, oldPassword, newPassword) => {
    const logger = createLogger();
    logger.log("=== [change-password] START ===");
    try {
      const cacheFile = getCustomCacheFile();
      if (!fs.existsSync(cacheFile)) {
        return { success: false, error: 'Вы не авторизованы', logs: logger.getLogs() };
      }
      const cached = JSON.parse(fs.readFileSync(cacheFile, 'utf8'));
      const webToken = cached.webToken;
      if (!webToken) {
        return { success: false, error: 'Токен веб-авторизации не найден', logs: logger.getLogs() };
      }

      logger.log(`Changing password via Web API: ${AUTH_SERVER}/api/profile/password`);
      const response = await axios.post(`${AUTH_SERVER}/api/profile/password`, { oldPassword, newPassword }, {
        headers: { 'Authorization': `Bearer ${webToken}` }
      });

      return { success: true, message: response.data.message };
    } catch (err) {
      let errMsg = err.message;
      if (err.response && err.response.data) {
        const resData = err.response.data;
        errMsg = resData.errorMessage || resData.error || errMsg;
      }
      logger.log("change-password failed:", errMsg);
      return { success: false, error: errMsg };
    }
  });

  ipcMain.handle('update-bio', async (event, bio) => {
    const logger = createLogger();
    logger.log("=== [update-bio] START ===");
    try {
      const cacheFile = getCustomCacheFile();
      if (!fs.existsSync(cacheFile)) {
        return { success: false, error: 'Вы не авторизованы', logs: logger.getLogs() };
      }
      const cached = JSON.parse(fs.readFileSync(cacheFile, 'utf8'));
      const webToken = cached.webToken;
      if (!webToken) {
        return { success: false, error: 'Токен веб-авторизации не найден', logs: logger.getLogs() };
      }

      logger.log(`Updating bio via Web API: ${AUTH_SERVER}/api/profile/bio`);
      const response = await axios.post(`${AUTH_SERVER}/api/profile/bio`, { bio }, {
        headers: { 'Authorization': `Bearer ${webToken}` }
      });

      return { success: true, message: response.data.message, bio: response.data.bio };
    } catch (err) {
      let errMsg = err.message;
      if (err.response && err.response.data) {
        const resData = err.response.data;
        errMsg = resData.errorMessage || resData.error || errMsg;
      }
      logger.log("update-bio failed:", errMsg);
      return { success: false, error: errMsg };
    }
  });

  ipcMain.handle('get-users', async () => {
    const logger = createLogger();
    logger.log("=== [get-users] START ===");
    try {
      const cacheFile = getCustomCacheFile();
      if (!fs.existsSync(cacheFile)) {
        return { success: false, error: 'NOT_AUTHORIZED', logs: logger.getLogs() };
      }
      const cached = JSON.parse(fs.readFileSync(cacheFile, 'utf8'));
      if (cached.isOffline) {
        return { success: false, error: 'OFFLINE_MODE', logs: logger.getLogs() };
      }
      const webToken = cached.webToken;
      if (!webToken || webToken === 'offline') {
        return { success: false, error: 'NOT_AUTHORIZED', logs: logger.getLogs() };
      }

      logger.log(`Fetching all users from Web API: ${AUTH_SERVER}/api/users`);
      const response = await axios.get(`${AUTH_SERVER}/api/users`, {
        headers: { 'Authorization': `Bearer ${webToken}` }
      });

      return { success: true, users: response.data };
    } catch (err) {
      let errMsg = err.message;
      if (err.response && err.response.data) {
        const resData = err.response.data;
        errMsg = resData.errorMessage || resData.error || errMsg;
      }
      if (err.response && (err.response.status === 401 || err.response.status === 403)) {
        errMsg = 'NOT_AUTHORIZED';
      }
      logger.log("get-users failed:", errMsg);
      return { success: false, error: errMsg };
    }
  });
  ipcMain.handle('get-auth-server-url', () => {
    return AUTH_SERVER;
  });

  ipcMain.handle('get-web-token', () => {
    try {
      const cacheFile = getCustomCacheFile();
      if (fs.existsSync(cacheFile)) {
        const cached = JSON.parse(fs.readFileSync(cacheFile, 'utf8'));
        return cached.webToken || null;
      }
    } catch(e) {}
    return null;
  });

  ipcMain.handle('start-google-auth', async (event, action) => {
    const logger = createLogger();
    logger.log(`=== [start-google-auth] START === Action: ${action}`);
    const http = require('http');
    const { shell } = require('electron');
    
    return new Promise((resolve) => {
      const server = http.createServer();
      
      let serverClosed = false;
      const closeServer = () => {
        if (!serverClosed) {
          server.close();
          serverClosed = true;
          logger.log("Local OAuth server closed.");
        }
      };

      const timeout = setTimeout(() => {
        closeServer();
        resolve({ success: false, error: 'Время ожидания авторизации истекло.' });
      }, 5 * 60 * 1000);

      server.on('request', async (req, res) => {
        const urlObj = new URL(req.url, `http://${req.headers.host}`);
        if (urlObj.pathname === '/auth-callback') {
          const status = urlObj.searchParams.get('status');
          const email = urlObj.searchParams.get('email');
          const errorMsg = urlObj.searchParams.get('error');

          res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
          
          if (status === 'success') {
            if (action === 'login') {
              const token = urlObj.searchParams.get('token');
              const accessToken = urlObj.searchParams.get('accessToken');
              const clientToken = urlObj.searchParams.get('clientToken');
              const username = urlObj.searchParams.get('username');
              const uuid = urlObj.searchParams.get('uuid');
              const id = parseInt(urlObj.searchParams.get('id'));
              const is_admin = parseInt(urlObj.searchParams.get('is_admin'));
              const badge = urlObj.searchParams.get('badge');

              const cacheData = {
                accessToken,
                clientToken,
                selectedProfile: { id: uuid, name: username },
                availableProfiles: [{ id: uuid, name: username }],
                webToken: token
              };

              fs.writeFileSync(getCustomCacheFile(), JSON.stringify(cacheData));
              global.launcherAuthToken = token;
              logger.log("Auth credentials written to cache file successfully via Google Auth.");
              
              resolve({
                success: true,
                id,
                name: username,
                uuid,
                accessToken,
                webToken: token,
                is_admin,
                badge
              });
            } else {
              resolve({ success: true, action: 'link', email });
            }

            res.end(`
              <html>
                <head>
                  <title>DivLauncher Authorization</title>
                  <style>
                    body {
                      background: #09090e;
                      color: #fff;
                      font-family: 'Montserrat', sans-serif;
                      display: flex;
                      align-items: center;
                      justify-content: center;
                      height: 100vh;
                      margin: 0;
                    }
                    .card {
                      background: rgba(10, 10, 16, 0.6);
                      backdrop-filter: blur(20px);
                      border: 1px solid rgba(167, 139, 250, 0.2);
                      border-radius: 20px;
                      padding: 40px;
                      text-align: center;
                      box-shadow: 0 20px 50px rgba(0,0,0,0.6);
                      max-width: 400px;
                    }
                    h1 { color: #10b981; margin-top: 0; font-size: 24px; text-transform: uppercase; letter-spacing: 2px; }
                    p { color: #a1a1aa; font-size: 14px; line-height: 1.6; }
                  </style>
                </head>
                <body>
                  <div class="card">
                    <h1>DivLauncher</h1>
                    <p>Авторизация успешно пройдена! Вы можете закрыть эту вкладку и вернуться в лаунчер.</p>
                  </div>
                </body>
              </html>
            `);
          } else {
            resolve({ success: false, error: errorMsg || 'Неизвестная ошибка Google авторизации.' });
            res.end(`
              <html>
                <head>
                  <title>DivLauncher Authorization Error</title>
                  <style>
                    body {
                      background: #09090e;
                      color: #fff;
                      font-family: 'Montserrat', sans-serif;
                      display: flex;
                      align-items: center;
                      justify-content: center;
                      height: 100vh;
                      margin: 0;
                    }
                    .card {
                      background: rgba(10, 10, 16, 0.6);
                      backdrop-filter: blur(20px);
                      border: 1px solid rgba(239, 68, 68, 0.2);
                      border-radius: 20px;
                      padding: 40px;
                      text-align: center;
                      box-shadow: 0 20px 50px rgba(0,0,0,0.6);
                      max-width: 400px;
                    }
                    h1 { color: #ef4444; margin-top: 0; font-size: 24px; text-transform: uppercase; letter-spacing: 2px; }
                    p { color: #a1a1aa; font-size: 14px; line-height: 1.6; }
                  </style>
                </head>
                <body>
                  <div class="card">
                    <h1>Ошибка авторизации</h1>
                    <p>${errorMsg || 'Что-то пошло не так при авторизации через Google.'}</p>
                  </div>
                </body>
              </html>
            `);
          }
          
          clearTimeout(timeout);
          closeServer();
        }
      });

      server.listen(0, 'localhost', () => {
        const port = server.address().port;
        logger.log(`Local OAuth loopback server listening on port ${port}`);
        
        let url = `${AUTH_SERVER}/api/auth/google?port=${port}&action=${action}`;
        if (action === 'link') {
          try {
            const cacheFile = getCustomCacheFile();
            if (fs.existsSync(cacheFile)) {
              const cached = JSON.parse(fs.readFileSync(cacheFile, 'utf8'));
              if (cached.webToken) {
                url += `&token=${cached.webToken}`;
              }
            }
          } catch (e) {
            logger.log("Error reading token for link action:", e.message);
          }
        }
        
        logger.log(`Opening browser to URL: ${url}`);
        shell.openExternal(url).catch(e => {
          logger.log("Failed to open external browser:", e.message);
          clearTimeout(timeout);
          closeServer();
          resolve({ success: false, error: 'Не удалось открыть веб-браузер: ' + e.message });
        });
      });
    });
  });

  ipcMain.handle('update-profile-customization', async (event, updates) => {
    const logger = createLogger();
    logger.log("=== [update-profile-customization] START ===");
    try {
      const cacheFile = getCustomCacheFile();
      if (!fs.existsSync(cacheFile)) {
        return { success: false, error: 'Вы не авторизованы', logs: logger.getLogs() };
      }
      const cached = JSON.parse(fs.readFileSync(cacheFile, 'utf8'));
      if (cached.isOffline) {
        return { success: true, isOffline: true };
      }
      const webToken = cached.webToken;
      if (!webToken || webToken === 'offline') {
        return { success: false, error: 'Токен веб-авторизации не найден', logs: logger.getLogs() };
      }

      logger.log(`Updating profile customization via Web API: ${AUTH_SERVER}/api/profile/customize`);
      const response = await axios.post(`${AUTH_SERVER}/api/profile/customize`, updates, {
        headers: { 'Authorization': `Bearer ${webToken}` }
      });

      return { success: true, user: response.data.user };
    } catch (err) {
      let errMsg = err.message;
      if (err.response && err.response.data) {
        const resData = err.response.data;
        errMsg = resData.errorMessage || resData.error || errMsg;
      }
      logger.log("update-profile-customization failed:", errMsg);
      return { success: false, error: errMsg };
    }
  });

  ipcMain.handle('upload-background', async (event) => {
    const logger = createLogger();
    logger.log("=== [upload-background] START ===");
    try {
      const cacheFile = getCustomCacheFile();
      if (!fs.existsSync(cacheFile)) {
        return { success: false, error: 'Вы не авторизованы', logs: logger.getLogs() };
      }
      const cached = JSON.parse(fs.readFileSync(cacheFile, 'utf8'));
      const webToken = cached.webToken;
      if (!webToken) {
        return { success: false, error: 'Токен веб-авторизации не найден', logs: logger.getLogs() };
      }

      logger.log("Opening background selection dialog...");
      const { canceled, filePaths } = await dialog.showOpenDialog({
        title: 'Выберите изображение фона профиля (PNG/JPG/GIF)',
        filters: [{ name: 'Изображения', extensions: ['png', 'jpg', 'jpeg', 'gif'] }],
        properties: ['openFile']
      });

      if (canceled || filePaths.length === 0) {
        logger.log("Background selection canceled by user.");
        return { success: false, error: 'Выбор отменен', logs: logger.getLogs() };
      }

      const filePath = filePaths[0];
      const fileBuffer = fs.readFileSync(filePath);

      const boundary = `----ElectronBoundary${Math.random().toString(36).substring(2)}`;
      const mime = filePath.toLowerCase().endsWith('.gif') ? 'image/gif' : (filePath.toLowerCase().endsWith('.png') ? 'image/png' : 'image/jpeg');
      const filename = filePath.toLowerCase().endsWith('.gif') ? 'bg.gif' : (filePath.toLowerCase().endsWith('.png') ? 'bg.png' : 'bg.jpg');
      
      const header = Buffer.from(
        `--${boundary}\r\n` +
        `Content-Disposition: form-data; name="background"; filename="${filename}"\r\n` +
        `Content-Type: ${mime}\r\n\r\n`
      );
      const footer = Buffer.from(`\r\n--${boundary}--\r\n`);
      const payload = Buffer.concat([header, fileBuffer, footer]);

      logger.log(`Uploading background image to: ${AUTH_SERVER}/api/profile/background`);
      const responseData = await uploadFileNative(`${AUTH_SERVER}/api/profile/background`, webToken, boundary, payload);
      return { success: true, profile_bg_value: responseData.profile_bg_value, logs: logger.getLogs() };
    } catch (err) {
      let errMsg = err.message;
      if (err.response && err.response.data) {
        const resData = err.response.data;
        errMsg = resData.errorMessage || resData.error || errMsg;
      }
      logger.log("upload-background failed:", errMsg);
      return { success: false, error: errMsg, logs: logger.getLogs() };
    }
  });

  ipcMain.handle('upload-avatar', async (event) => {
    const logger = createLogger();
    logger.log("=== [upload-avatar] START ===");
    try {
      const cacheFile = getCustomCacheFile();
      if (!fs.existsSync(cacheFile)) {
        return { success: false, error: 'Вы не авторизованы', logs: logger.getLogs() };
      }
      const cached = JSON.parse(fs.readFileSync(cacheFile, 'utf8'));
      const webToken = cached.webToken;
      if (!webToken) {
        return { success: false, error: 'Токен веб-авторизации не найден', logs: logger.getLogs() };
      }

      logger.log("Opening avatar selection dialog...");
      const { canceled, filePaths } = await dialog.showOpenDialog({
        title: 'Выберите изображение аватара (PNG/JPG/GIF)',
        filters: [{ name: 'Изображения', extensions: ['png', 'jpg', 'jpeg', 'gif'] }],
        properties: ['openFile']
      });

      if (canceled || filePaths.length === 0) {
        logger.log("Avatar selection canceled by user.");
        return { success: false, error: 'Выбор отменен', logs: logger.getLogs() };
      }

      const filePath = filePaths[0];
      const fileBuffer = fs.readFileSync(filePath);

      const boundary = `----ElectronBoundary${Math.random().toString(36).substring(2)}`;
      const mime = filePath.toLowerCase().endsWith('.gif') ? 'image/gif' : (filePath.toLowerCase().endsWith('.png') ? 'image/png' : 'image/jpeg');
      const filename = filePath.toLowerCase().endsWith('.gif') ? 'avatar.gif' : (filePath.toLowerCase().endsWith('.png') ? 'avatar.png' : 'avatar.jpg');
      
      const header = Buffer.from(
        `--${boundary}\r\n` +
        `Content-Disposition: form-data; name="avatar"; filename="${filename}"\r\n` +
        `Content-Type: ${mime}\r\n\r\n`
      );
      const footer = Buffer.from(`\r\n--${boundary}--\r\n`);
      const payload = Buffer.concat([header, fileBuffer, footer]);

      logger.log(`Uploading avatar image to: ${AUTH_SERVER}/api/profile/avatar`);
      const responseData = await uploadFileNative(`${AUTH_SERVER}/api/profile/avatar`, webToken, boundary, payload);
      return { success: true, avatar_url: responseData.avatar_url, logs: logger.getLogs() };
    } catch (err) {
      let errMsg = err.message;
      if (err.response && err.response.data) {
        const resData = err.response.data;
        errMsg = resData.errorMessage || resData.error || errMsg;
      }
      logger.log("upload-avatar failed:", errMsg);
      return { success: false, error: errMsg, logs: logger.getLogs() };
    }
  });

  ipcMain.handle('unlink-google', async () => {
    const logger = createLogger();
    logger.log("=== [unlink-google] START ===");
    try {
      const cacheFile = getCustomCacheFile();
      if (!fs.existsSync(cacheFile)) {
        return { success: false, error: 'Вы не авторизованы', logs: logger.getLogs() };
      }
      const cached = JSON.parse(fs.readFileSync(cacheFile, 'utf8'));
      const webToken = cached.webToken;
      if (!webToken) {
        return { success: false, error: 'Токен веб-авторизации не найден', logs: logger.getLogs() };
      }

      logger.log(`Unlinking Google via Web API: ${AUTH_SERVER}/api/profile/google/unlink`);
      const response = await axios.post(`${AUTH_SERVER}/api/profile/google/unlink`, {}, {
        headers: { 'Authorization': `Bearer ${webToken}` }
      });

      return { success: true, message: response.data.message };
    } catch (err) {
      let errMsg = err.message;
      if (err.response && err.response.data) {
        const resData = err.response.data;
        errMsg = resData.errorMessage || resData.error || errMsg;
      }
      logger.log("unlink-google failed:", errMsg);
      return { success: false, error: errMsg };
    }
  });

  const getCustomPacksFile = () => path.join(app.getPath('userData'), 'custom_modpacks.json');

  const toLocalFileUrl = (absPath) => `local-file://${String(absPath).replace(/\\/g, '/')}`;

  // Prepares a portable copy of pack metadata + extraFiles for export-worker.js,
  // ensuring all local UI media assets (even if outside clientPath) are bundled into assets/ inside the ZIP.
  const prepareExportPackMedia = (packToExport, clientPath) => {
    const exportedPack = { ...packToExport };
    const extraFiles = [];
    const claimedByLowerName = new Map();

    for (const prop of PACK_MEDIA_PROPS) {
      const rawVal = exportedPack[prop];
      if (!rawVal || typeof rawVal !== 'string' || !rawVal.trim()) continue;
      if (isRemoteOrInlineAsset(rawVal)) continue;

      const resolvedAbs = resolveLocalAssetPath(rawVal, clientPath);
      if (!resolvedAbs) {
        sysLog(`[export-media] Local asset for "${prop}" not found: ${rawVal}`);
        continue;
      }

      const baseName = path.basename(resolvedAbs);
      let destFileName = baseName;
      const lowerBase = baseName.toLowerCase();
      if (claimedByLowerName.has(lowerBase) && claimedByLowerName.get(lowerBase) !== path.resolve(resolvedAbs)) {
        destFileName = `${prop}_${baseName}`;
        let counter = 1;
        while (
          claimedByLowerName.has(destFileName.toLowerCase()) &&
          claimedByLowerName.get(destFileName.toLowerCase()) !== path.resolve(resolvedAbs)
        ) {
          destFileName = `${prop}_${counter}_${baseName}`;
          counter++;
        }
      }

      claimedByLowerName.set(destFileName.toLowerCase(), path.resolve(resolvedAbs));
      extraFiles.push({
        fullPath: resolvedAbs,
        relPath: `assets/${destFileName}`
      });
      // Use local-file://assets/<file> so both current and legacy importers resolve it cleanly
      exportedPack[prop] = `local-file://assets/${destFileName}`;
      sysLog(`[export-media] Bundled "${prop}" -> assets/${destFileName} (from ${resolvedAbs})`);
    }

    return { exportedPack, extraFiles };
  };

  // Rewrites local UI media asset paths on an imported/saved pack to point to <clientRoot>/assets/<file>,
  // copying the file into <clientRoot>/assets/ if it was found in a subfolder or external path.
  const rewritePackLocalAssets = (packObj, clientRoot, extraSearchDirs = [], { clearMissing = false } = {}) => {
    if (!packObj || !clientRoot) return;
    const assetsDir = path.join(clientRoot, 'assets');
    const claimedByLowerName = new Map();

    for (const prop of PACK_MEDIA_PROPS) {
      const val = packObj[prop];
      if (!val || typeof val !== 'string' || !val.trim()) continue;
      if (isRemoteOrInlineAsset(val)) continue;

      const foundPath = resolveLocalAssetPath(val, clientRoot, extraSearchDirs);
      if (foundPath) {
        if (!fs.existsSync(assetsDir)) {
          fs.mkdirSync(assetsDir, { recursive: true });
        }
        const baseName = path.basename(foundPath);
        let destFileName = baseName;
        const lowerBase = baseName.toLowerCase();
        if (claimedByLowerName.has(lowerBase) && claimedByLowerName.get(lowerBase) !== path.resolve(foundPath)) {
          destFileName = `${prop}_${baseName}`;
        }
        const destPath = path.join(assetsDir, destFileName);
        if (path.resolve(foundPath) !== path.resolve(destPath)) {
          try {
            fs.copyFileSync(foundPath, destPath);
          } catch (copyErr) {
            sysLog(`[rewritePackLocalAssets] Failed to copy ${foundPath} -> ${destPath}: ${copyErr.message}`);
          }
        }
        claimedByLowerName.set(destFileName.toLowerCase(), path.resolve(destPath));
        if (fs.existsSync(destPath)) {
          packObj[prop] = toLocalFileUrl(destPath);
        } else {
          packObj[prop] = toLocalFileUrl(foundPath);
        }
      } else if (clearMissing) {
        sysLog(`[rewritePackLocalAssets] Missing local asset for "${prop}": ${val}`);
        packObj[prop] = prop === 'icon' ? 'fa-solid fa-cube' : '';
      }
    }
  };

  ipcMain.handle('get-custom-packs', async () => {
    try {
      const file = getCustomPacksFile();
      if (!fs.existsSync(file)) {
        return [];
      }
      const packs = JSON.parse(fs.readFileSync(file, 'utf8'));
      let modified = false;

      packs.forEach(pack => {
        if (!pack || !pack.clientDir) return;
        const clientPath = resolveClientPath(pack.clientDir);

        PACK_MEDIA_PROPS.forEach(urlProp => {
          const val = pack[urlProp];
          if (!val || typeof val !== 'string' || !val.trim()) return;
          if (isRemoteOrInlineAsset(val)) return;

          const resolved = resolveLocalAssetPath(val, clientPath);
          if (resolved) {
            const safeUrl = toLocalFileUrl(resolved);
            if (pack[urlProp] !== safeUrl) {
              pack[urlProp] = safeUrl;
              modified = true;
            }
          }
        });
      });

      if (modified) {
        try { fs.writeFileSync(file, JSON.stringify(packs, null, 2)); } catch (_) {}
      }

      return packs;
    } catch (err) {
      console.error('Error getting custom packs:', err);
      return [];
    }
  });

  ipcMain.handle('save-custom-pack', async (event, pack) => {
    try {
      // 1. Сохраняем ассеты локально внутри папки сборки
      const clientPath = resolveClientPath(pack.clientDir);
      const assetsPath = path.join(clientPath, 'assets');
      if (!fs.existsSync(assetsPath)) {
        fs.mkdirSync(assetsPath, { recursive: true });
      }

      rewritePackLocalAssets(pack, clientPath, [], { clearMissing: false });

      // 2. Вшиваем divpack.json
      const divpackJsonPath = path.join(clientPath, 'divpack.json');
      fs.writeFileSync(divpackJsonPath, JSON.stringify(pack, null, 2));

      const file = getCustomPacksFile();
      let packs = [];
      if (fs.existsSync(file)) {
        packs = JSON.parse(fs.readFileSync(file, 'utf8'));
      }
      const existingIndex = packs.findIndex(p => p.id === pack.id);
      if (existingIndex > -1) {
        packs[existingIndex] = pack;
      } else {
        packs.push(pack);
      }
      fs.writeFileSync(file, JSON.stringify(packs, null, 2));
      return { success: true, pack };
    } catch (err) {
      console.error('Error saving custom pack:', err);
      return { success: false, error: err.message };
    }
  });

  ipcMain.handle('import-custom-pack', async (event) => {
    try {
      const { canceled, filePaths } = await dialog.showOpenDialog({
        title: 'Выберите ZIP архив сборки или divpack.json',
        properties: ['openFile'],
        filters: [
          { name: 'DivLauncher Modpack', extensions: ['zip', 'json'] }
        ]
      });

      if (canceled || filePaths.length === 0) return { success: false, error: 'Отменено' };

      const selectedPath = filePaths[0];
      let packData = null;
      let targetClientDir = null;

      if (selectedPath.endsWith('.json')) {
        const content = fs.readFileSync(selectedPath, 'utf8');
        packData = JSON.parse(content);
        if (!packData.id || !packData.clientDir) throw new Error("Неверный формат divpack.json");
        
        targetClientDir = resolveClientPath(packData.clientDir);
        const sourceDir = path.dirname(selectedPath);
        
        if (targetClientDir !== sourceDir) {
           fs.cpSync(sourceDir, targetClientDir, { recursive: true, force: true });
        }
      } else if (selectedPath.endsWith('.zip')) {
        const zip = new AdmZip(selectedPath);
        const zipEntries = zip.getEntries();
        const divpackEntry = zipEntries.find(e => e.entryName === 'divpack.json' || e.entryName.endsWith('/divpack.json'));
        if (!divpackEntry) throw new Error("В архиве не найден файл divpack.json!");
        
        const content = zip.readAsText(divpackEntry);
        packData = JSON.parse(content);
        if (!packData.id || !packData.clientDir) throw new Error("Неверный формат divpack.json");

        targetClientDir = resolveClientPath(packData.clientDir);
        
        const tempDir = path.join(app.getPath('temp'), 'divlauncher-import-' + Date.now());
        zip.extractAllTo(tempDir, true);
        
        const extractedDivpackPath = path.join(tempDir, divpackEntry.entryName);
        const sourceDir = path.dirname(extractedDivpackPath);
        
        fs.cpSync(sourceDir, targetClientDir, { recursive: true, force: true });
        fs.rmSync(tempDir, { recursive: true, force: true });
      }

      if (packData) {
        rewritePackLocalAssets(packData, targetClientDir, [], { clearMissing: true });

        fs.writeFileSync(path.join(targetClientDir, 'divpack.json'), JSON.stringify(packData, null, 2));

        const file = getCustomPacksFile();
        let packs = [];
        if (fs.existsSync(file)) {
          packs = JSON.parse(fs.readFileSync(file, 'utf8'));
        }
        const existingIndex = packs.findIndex(p => p.id === packData.id);
        if (existingIndex > -1) {
          packs[existingIndex] = packData;
        } else {
          packs.push(packData);
        }
        fs.writeFileSync(file, JSON.stringify(packs, null, 2));

        return { success: true, pack: packData };
      }
      
      throw new Error("Не удалось прочитать данные сборки.");
    } catch (err) {
      console.error('Error importing custom pack:', err);
      return { success: false, error: err.message };
    }
  });

  let activeExport = null;
  let activeImport = null;
  let activePromote = null;

  function resolvePackArg(packOrId) {
    if (packOrId && typeof packOrId === 'object' && packOrId.clientDir) {
      return packOrId;
    }
    const id = typeof packOrId === 'string' ? packOrId : (packOrId && packOrId.id);
    if (!id) return null;
    try {
      const file = getCustomPacksFile();
      if (fs.existsSync(file)) {
        const packs = JSON.parse(fs.readFileSync(file, 'utf8'));
        const found = packs.find(p => p.id === id);
        if (found) return found;
      }
    } catch {}
    return null;
  }

  ipcMain.handle('export-custom-pack', async (event, packId) => {
    try {
      const packToExport = resolvePackArg(packId);
      if (!packToExport) return { success: false, error: 'Сборка не найдена' };

      const { canceled, filePath } = await dialog.showSaveDialog({
        title: 'Экспорт сборки',
        defaultPath: `${packToExport.name || 'modpack'}.zip`,
        filters: [{ name: 'DivLauncher Modpack', extensions: ['zip'] }]
      });

      if (canceled || !filePath) return { success: false, canceled: true, error: 'Отменено' };

      const clientPath = resolveClientPath(packToExport.clientDir);
      if (!fs.existsSync(clientPath)) return { success: false, error: 'Директория клиента не найдена' };

      const { exportedPack, extraFiles } = prepareExportPackMedia(packToExport, clientPath);
      const divpackOverrideJson = JSON.stringify(exportedPack, null, 2);

      return new Promise((resolve) => {
        let settled = false;
        const finish = (res) => {
          if (settled) return;
          settled = true;
          resolve(res);
        };
        const workerPath = path.join(__dirname, 'export-worker.js');
        sysLog(`[IPC export-custom-pack] spawning worker thread for zipping. workerPath: ${workerPath}`);

        const isOfficialPack = !packToExport.isCustom;
        const defaultSelectedTopLevel = Array.from(DEFAULT_EXPORT_WHITELIST).filter(
          (name) => !(isOfficialPack && (name === 'mods' || name === 'config'))
        );

        const worker = new Worker(workerPath, {
          workerData: {
            clientPath,
            filePath,
            isOfficial: isOfficialPack,
            options: { selectedTopLevel: defaultSelectedTopLevel },
            divpackOverrideJson,
            extraFiles
          }
        });

        worker.on('message', (msg) => {
          if (msg.type === 'progress' || msg.stage === 'archiving') {
            event.sender.send('export-progress', msg);
            return;
          }
          if (msg.type === 'canceled') {
            unlinkWithRetry(filePath).finally(() => finish({ success: false, canceled: true, error: 'Отменено' }));
            return;
          }
          sysLog(`[IPC export-custom-pack] worker message: ${JSON.stringify(msg)}`);
          if (msg.success) {
            finish({ success: true, filePath });
          } else {
            unlinkWithRetry(filePath).finally(() => finish({ success: false, error: msg.error || 'Ошибка при архивации сборки' }));
          }
        });

        worker.on('error', (err) => {
          sysLog(`[IPC export-custom-pack] worker error: ${err.message}`);
          unlinkWithRetry(filePath).finally(() => finish({ success: false, error: err.message }));
        });

        worker.on('exit', (code) => {
          sysLog(`[IPC export-custom-pack] worker exited with code ${code}`);
          finish({ success: false, error: `Воркер завершился с ошибкой (код: ${code})` });
        });
      });
    } catch (err) {
      console.error('Error exporting custom pack:', err);
      return { success: false, error: err.message };
    }
  });

  ipcMain.handle('import-pack-extended', async (event, type, customMetadata = {}) => {
    if (activeImport) {
      return { success: false, error: 'Импорт уже выполняется' };
    }
    let tempDir = '';
    let failedMods = [];
    const controller = new AbortController();
    const signal = controller.signal;
    let targetClientDir = '';
    let createdTargetDir = false;

    const emitImport = (payload) => {
      const pct = typeof payload.percent === 'number' ? payload.percent : (typeof payload.progress === 'number' ? payload.progress : 0);
      const txt = payload.text || payload.message || '';
      try {
        event.sender.send('import-progress', {
          ...payload,
          percent: pct,
          progress: pct,
          text: txt,
          message: txt
        });
      } catch {}
    };

    const throwIfAborted = () => {
      if (signal.aborted) {
        const abortErr = new Error('ABORTED');
        abortErr.name = 'AbortError';
        throw abortErr;
      }
    };

    const extractWithCancel = async (zipPath, destDir) => {
      throwIfAborted();
      await extract(zipPath, {
        dir: destDir,
        onEntry: (entry) => {
          throwIfAborted();
          if (entry && entry.fileName) {
            const cleaned = entry.fileName.replace(/\\/g, '/').replace(/\/+$/, '');
            if (cleaned) {
              safeResolvePath(destDir, cleaned);
            }
          }
        }
      });
      throwIfAborted();
    };

    const ensureUniqueCustomPackIdentity = (baseId, baseClientDir) => {
      let existingPacks = [];
      try {
        const file = getCustomPacksFile();
        if (fs.existsSync(file)) {
          existingPacks = JSON.parse(fs.readFileSync(file, 'utf8'));
        }
      } catch {}
      let finalId = baseId;
      let finalDir = baseClientDir;
      const idTaken = existingPacks.some(p => p.id === finalId);
      const dirTaken = existingPacks.some(p => p.clientDir === finalDir) || fs.existsSync(resolveClientPath(finalDir));
      if (idTaken || dirTaken) {
        const suffix = Date.now().toString().slice(-6);
        finalId = `${baseId}-${suffix}`;
        finalDir = `${baseClientDir}-${suffix}`;
      }
      return { packId: finalId, clientDir: finalDir };
    };

    const rewriteLocalAssets = (packObj, clientRoot, extraDirs = []) => {
      rewritePackLocalAssets(packObj, clientRoot, extraDirs, { clearMissing: true });
    };

    const importFilterOpts = {
      includeSaves: true,
      includeScreenshots: true,
      includeResourcepacks: true,
      includeShaderpacks: true
    };

    try {
      let filters = [];
      if (type === 'modrinth') {
        filters = [{ name: 'Modrinth Modpack', extensions: ['mrpack'] }];
      } else if (type === 'curseforge' || type === 'prism' || type === 'multimc') {
        filters = [{ name: 'Minecraft Modpack Archive', extensions: ['zip'] }];
      } else if (type === 'divlauncher') {
        filters = [{ name: 'DivLauncher Pack', extensions: ['zip', 'json'] }];
      } else {
        return { success: false, error: 'Неподдерживаемый тип импорта' };
      }

      const { canceled, filePaths } = await dialog.showOpenDialog({
        title: 'Выберите файл сборки для импорта',
        properties: ['openFile'],
        filters: filters
      });

      if (canceled || filePaths.length === 0) return { success: false, canceled: true, error: 'Отменено' };
      const selectedPath = filePaths[0];

      activeImport = { controller, tempDir: '', targetClientDir: '', createdTargetDir: false };

      emitImport({ stage: 'extracting', text: 'Подготовка к распаковке...', percent: 2 });

      let packName = customMetadata.name || '';
      let mcVersion = '';
      let loaderType = 'fabric';
      let loaderVersion = 'latest';
      let packId = 'custom_pack_' + Date.now();
      let clientDir = customMetadata.clientDir || `custom-packs/${packId}`;
      targetClientDir = resolveClientPath(clientDir);
      let isImportedPackOfficial = false;
      let importedPackData = null;
      let importSourceDir = null;

      tempDir = path.join(app.getPath('temp'), 'divlauncher-import-' + Date.now());
      fs.mkdirSync(tempDir, { recursive: true });
      activeImport.tempDir = tempDir;

      if (type === 'divlauncher') {
        let packData = null;
        let sourceDir = null;

        if (selectedPath.endsWith('.json')) {
          const content = fs.readFileSync(selectedPath, 'utf8');
          packData = JSON.parse(content);
          sourceDir = path.dirname(selectedPath);
          importSourceDir = sourceDir;
        } else if (selectedPath.endsWith('.zip')) {
          await extractWithCancel(selectedPath, tempDir);

          const findDivpackJson = (dir) => {
            const direct = path.join(dir, 'divpack.json');
            if (fs.existsSync(direct)) return direct;
            for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
              if (entry.isDirectory()) {
                const nested = path.join(dir, entry.name, 'divpack.json');
                if (fs.existsSync(nested)) return nested;
              }
            }
            return null;
          };

          const extractedDivpackPath = findDivpackJson(tempDir);
          if (!extractedDivpackPath) throw new Error('В архиве не найден файл divpack.json!');
          packData = JSON.parse(fs.readFileSync(extractedDivpackPath, 'utf8'));
          sourceDir = path.dirname(extractedDivpackPath);
          importSourceDir = sourceDir;
        }

        if (!packData || !packData.id || !packData.clientDir) {
          throw new Error('Неверный формат divpack.json');
        }

        importedPackData = { ...packData };
        isImportedPackOfficial = !packData.isCustom;

        if (!isImportedPackOfficial) {
          const unique = ensureUniqueCustomPackIdentity(packData.id, packData.clientDir);
          packId = unique.packId;
          clientDir = unique.clientDir;
        } else {
          packId = packData.id;
          clientDir = packData.clientDir;
        }
        targetClientDir = resolveClientPath(clientDir);
        createdTargetDir = !fs.existsSync(targetClientDir);
        activeImport.targetClientDir = targetClientDir;
        activeImport.createdTargetDir = createdTargetDir;

        if (path.resolve(targetClientDir) !== path.resolve(sourceDir)) {
          fs.mkdirSync(targetClientDir, { recursive: true });
          emitImport({ stage: 'copying_files', text: 'Копирование файлов сборки...', percent: 15 });
          await copyDirFilteredAsync(sourceDir, targetClientDir, {
            signal,
            filterOptions: importFilterOpts,
            onProgress: (cur, tot) => {
              const hasRemote = Array.isArray(packData.remoteFiles) && packData.remoteFiles.length > 0;
              const maxPct = hasRemote ? 35 : 90;
              const pct = Math.round(15 + (cur / Math.max(1, tot)) * (maxPct - 15));
              emitImport({
                stage: 'copying_files',
                text: `Копирование файлов (${cur}/${tot})...`,
                percent: pct,
                current: cur,
                total: tot
              });
            }
          });
        }

        // Backwards compatibility: download legacy v2 remoteFiles only if missing on disk after extraction
        if (Array.isArray(packData.remoteFiles) && packData.remoteFiles.length > 0) {
          const missingRemoteFiles = packData.remoteFiles.filter((rf) => {
            if (!rf || !rf.path || !Array.isArray(rf.downloads) || !rf.downloads.length) return false;
            try {
              const destPath = safeResolvePath(targetClientDir, rf.path);
              return !fs.existsSync(destPath);
            } catch {
              return false;
            }
          });

          if (missingRemoteFiles.length > 0) {
            const totalRemote = missingRemoteFiles.length;
            let completedRemote = 0;

            emitImport({
              stage: 'downloading_mods',
              text: `Загрузка модов по ссылкам (0/${totalRemote})...`,
              percent: 38,
              current: 0,
              total: totalRemote
            });

            await runWithConcurrency(missingRemoteFiles, 5, async (rf) => {
              throwIfAborted();
              const destPath = safeResolvePath(targetClientDir, rf.path);
              if (fs.existsSync(destPath)) {
                completedRemote++;
                return;
              }
              await fs.promises.mkdir(path.dirname(destPath), { recursive: true });
              const expectedSha512 = rf.hashes?.sha512 ? String(rf.hashes.sha512).toLowerCase() : null;
              const tmpDest = `${destPath}.${Date.now()}.tmp`;

              let ok = false;
              let lastErr = null;
              for (const dlUrl of rf.downloads) {
                throwIfAborted();
                try {
                  await downloadFile(dlUrl, tmpDest, null, signal);
                  if (expectedSha512) {
                    const actualSha512 = await computeFileHash(tmpDest, 'sha512');
                    if (actualSha512 !== expectedSha512) {
                      throw new Error(`SHA-512 mismatch for ${rf.path}`);
                    }
                  }
                  try {
                    await fs.promises.rename(tmpDest, destPath);
                  } catch {
                    if (fs.existsSync(destPath)) await fs.promises.unlink(destPath);
                    await fs.promises.rename(tmpDest, destPath);
                  }
                  ok = true;
                  break;
                } catch (dlErr) {
                  lastErr = dlErr;
                  try { if (fs.existsSync(tmpDest)) fs.unlinkSync(tmpDest); } catch {}
                  if (signal.aborted || isAbortError(dlErr)) throw dlErr;
                }
              }
              if (!ok) {
                failedMods.push({
                  name: path.posix.basename(rf.path),
                  path: rf.path,
                  error: lastErr?.message || 'Ошибка загрузки файла'
                });
              }
              completedRemote++;
              const pct = Math.min(94, Math.round(38 + (completedRemote / totalRemote) * 56));
              emitImport({
                stage: 'downloading_mods',
                text: `Загрузка модов (${completedRemote}/${totalRemote}): ${path.posix.basename(rf.path)}`,
                percent: pct,
                current: completedRemote,
                total: totalRemote
              });
            }, signal);
          }
        }

        packName = packData.name;
        mcVersion = packData.mcVersion;
        loaderType = packData.loaderType;
        loaderVersion = packData.loaderVersion;
      } else if (type === 'curseforge') {
        await extractWithCancel(selectedPath, tempDir);
        const manifestPath = path.join(tempDir, 'manifest.json');
        if (!fs.existsSync(manifestPath)) {
          throw new Error('Не найден manifest.json в архиве CurseForge.');
        }

        const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
        packName = manifest.name || 'CurseForge Pack';
        mcVersion = manifest.minecraft?.version || '1.20.1';

        if (manifest.minecraft && manifest.minecraft.modLoaders && manifest.minecraft.modLoaders.length > 0) {
          const primaryLoader = manifest.minecraft.modLoaders.find(l => l.primary) || manifest.minecraft.modLoaders[0];
          const loaderId = primaryLoader.id;
          if (loaderId.startsWith('forge-')) {
            loaderType = 'forge';
            loaderVersion = loaderId.replace('forge-', '');
          } else if (loaderId.startsWith('fabric-')) {
            loaderType = 'fabric';
            loaderVersion = loaderId.replace('fabric-', '');
          } else if (loaderId.startsWith('neoforge-')) {
            loaderType = 'neoforge';
            loaderVersion = loaderId.replace('neoforge-', '');
          } else if (loaderId.startsWith('quilt-')) {
            loaderType = 'quilt';
            loaderVersion = loaderId.replace('quilt-', '');
          }
        }

        createdTargetDir = !fs.existsSync(targetClientDir);
        activeImport.targetClientDir = targetClientDir;
        activeImport.createdTargetDir = createdTargetDir;
        fs.mkdirSync(targetClientDir, { recursive: true });

        const overridesPath = path.join(tempDir, manifest.overrides || 'overrides');
        if (fs.existsSync(overridesPath)) {
          emitImport({ stage: 'copying_overrides', text: 'Копирование оверлей-файлов...', percent: 5 });
          await copyDirFilteredAsync(overridesPath, targetClientDir, { signal, filterOptions: importFilterOpts });
        }

        const files = manifest.files || [];
        const totalFiles = files.length;
        failedMods = [];

        if (totalFiles > 0) {
          const modsFolder = path.join(targetClientDir, 'mods');
          if (!fs.existsSync(modsFolder)) {
            fs.mkdirSync(modsFolder, { recursive: true });
          }

          emitImport({
            stage: 'fetching_manifest',
            text: `Запрос метаданных для ${totalFiles} модов CurseForge...`,
            percent: 8
          });

          const fileIds = files.map(f => f.fileID).filter(Boolean);
          const filesMetaMap = await fetchCurseFilesBatch(fileIds, signal);
          throwIfAborted();

          let downloadedCount = 0;
          await runWithConcurrency(files, 4, async (file) => {
            throwIfAborted();
            const fileData = filesMetaMap.get(file.fileID);
            try {
              const downloadedName = await downloadCurseModFile(fileData, file.projectID, file.fileID, modsFolder, signal);
              sysLog(`[import-pack-extended] Successfully downloaded: ${downloadedName}`);
            } catch (err) {
              if (signal.aborted || isAbortError(err)) throw err;
              sysLog(`[import-pack-extended] Error downloading mod ${file.projectID} / ${file.fileID}: ${err.message}`);
              failedMods.push({
                projectId: file.projectID,
                fileId: file.fileID,
                name: fileData?.fileName || `mod-${file.fileID}`,
                error: err.message
              });
            } finally {
              downloadedCount++;
              const percentage = Math.min(94, Math.round(10 + (downloadedCount / totalFiles) * 84));
              const currentName = fileData?.fileName || `файл ${downloadedCount}`;
              emitImport({
                stage: 'downloading_mods',
                text: `Загрузка модов (${downloadedCount}/${totalFiles}): ${currentName}`,
                percent: percentage,
                current: downloadedCount,
                total: totalFiles
              });
            }
          }, signal);
        }
      } else if (type === 'modrinth') {
        await extractWithCancel(selectedPath, tempDir);
        const indexPath = path.join(tempDir, 'modrinth.index.json');
        if (!fs.existsSync(indexPath)) {
          throw new Error('Не найден modrinth.index.json в архиве Modrinth.');
        }

        const index = JSON.parse(fs.readFileSync(indexPath, 'utf8'));
        packName = index.name || 'Modrinth Pack';
        mcVersion = index.dependencies?.minecraft || '1.20.1';

        if (index.dependencies) {
          if (index.dependencies['fabric-loader']) {
            loaderType = 'fabric';
            loaderVersion = index.dependencies['fabric-loader'];
          } else if (index.dependencies['forge']) {
            loaderType = 'forge';
            loaderVersion = index.dependencies['forge'];
          } else if (index.dependencies['neoforge']) {
            loaderType = 'neoforge';
            loaderVersion = index.dependencies['neoforge'];
          } else if (index.dependencies['quilt-loader']) {
            loaderType = 'quilt';
            loaderVersion = index.dependencies['quilt-loader'];
          }
        }

        createdTargetDir = !fs.existsSync(targetClientDir);
        activeImport.targetClientDir = targetClientDir;
        activeImport.createdTargetDir = createdTargetDir;
        fs.mkdirSync(targetClientDir, { recursive: true });

        const overridesPath = path.join(tempDir, 'overrides');
        if (fs.existsSync(overridesPath)) {
          emitImport({ stage: 'copying_overrides', text: 'Копирование оверлей-файлов...', percent: 5 });
          await copyDirFilteredAsync(overridesPath, targetClientDir, { signal, filterOptions: importFilterOpts });
        }
        const clientOverridesPath = path.join(tempDir, 'client-overrides');
        if (fs.existsSync(clientOverridesPath)) {
          emitImport({ stage: 'copying_overrides', text: 'Копирование клиентских файлов...', percent: 8 });
          await copyDirFilteredAsync(clientOverridesPath, targetClientDir, { signal, filterOptions: importFilterOpts });
        }

        const files = (index.files || []).filter(f => !f.env || f.env.client !== 'unsupported');
        const totalFiles = files.length;
        if (totalFiles > 0) {
          let downloadedCount = 0;
          await runWithConcurrency(files, 4, async (file) => {
            throwIfAborted();
            try {
              const downloadUrl = file.downloads[0];
              if (downloadUrl) {
                const dest = safeResolvePath(targetClientDir, file.path);
                await fs.promises.mkdir(path.dirname(dest), { recursive: true });
                await downloadFile(downloadUrl, dest, null, signal);
              }
            } catch (err) {
              if (signal.aborted || isAbortError(err)) throw err;
              console.error(`Ошибка при скачивании файла Modrinth ${file.path}: ${err.message}`);
              failedMods.push({ name: path.posix.basename(file.path), path: file.path, error: err.message });
            } finally {
              downloadedCount++;
              const percentage = Math.min(95, Math.round(10 + (downloadedCount / totalFiles) * 85));
              emitImport({
                stage: 'downloading_mods',
                text: `Загрузка файлов (${downloadedCount}/${totalFiles})...`,
                percent: percentage,
                current: downloadedCount,
                total: totalFiles
              });
            }
          }, signal);
        }
      } else if (type === 'prism' || type === 'multimc') {
        await extractWithCancel(selectedPath, tempDir);

        const findInstanceCfg = (dir) => {
          const items = fs.readdirSync(dir);
          for (const item of items) {
            const fullPath = path.join(dir, item);
            if (fs.statSync(fullPath).isDirectory()) {
              const found = findInstanceCfg(fullPath);
              if (found) return found;
            } else if (item === 'instance.cfg') {
              return fullPath;
            }
          }
          return null;
        };

        const instanceCfgPath = findInstanceCfg(tempDir);
        if (!instanceCfgPath) {
          throw new Error('Не найден файл instance.cfg в архиве.');
        }

        const cfgContent = fs.readFileSync(instanceCfgPath, 'utf8');
        const cfg = {};
        cfgContent.split(/\r?\n/).forEach(line => {
          const match = line.match(/^\s*([^=]+)\s*=\s*(.*)\s*$/);
          if (match) {
            cfg[match[1].trim()] = match[2].trim();
          }
        });

        packName = cfg.name || 'Imported Pack';
        mcVersion = cfg.MCVersion || cfg.IntendedVersion || '1.20.1';

        const cfgLower = cfgContent.toLowerCase();
        if (cfgLower.includes('fabric') || cfg.customLoaderName === 'Fabric') {
          loaderType = 'fabric';
        } else if (cfgLower.includes('forge') || cfg.customLoaderName === 'Forge') {
          loaderType = 'forge';
        } else if (cfgLower.includes('neoforge') || cfg.customLoaderName === 'NeoForge') {
          loaderType = 'neoforge';
        } else if (cfgLower.includes('quilt') || cfg.customLoaderName === 'Quilt') {
          loaderType = 'quilt';
        }

        const baseDir = path.dirname(instanceCfgPath);
        let mcFolder = path.join(baseDir, '.minecraft');
        if (!fs.existsSync(mcFolder)) {
          mcFolder = path.join(baseDir, 'minecraft');
        }
        if (!fs.existsSync(mcFolder)) {
          const items = fs.readdirSync(baseDir);
          for (const item of items) {
            const fullItem = path.join(baseDir, item);
            if (fs.statSync(fullItem).isDirectory() && (fs.existsSync(path.join(fullItem, 'mods')) || fs.existsSync(path.join(fullItem, 'config')))) {
              mcFolder = fullItem;
              break;
            }
          }
        }
        if (!fs.existsSync(mcFolder)) {
          throw new Error('Не найдена игровая папка (minecraft/.minecraft) внутри архива.');
        }

        createdTargetDir = !fs.existsSync(targetClientDir);
        activeImport.targetClientDir = targetClientDir;
        activeImport.createdTargetDir = createdTargetDir;
        fs.mkdirSync(targetClientDir, { recursive: true });
        emitImport({ stage: 'copying_files', text: 'Копирование игровых файлов...', percent: 40 });
        await copyDirFilteredAsync(mcFolder, targetClientDir, {
          signal,
          filterOptions: importFilterOpts,
          onProgress: (cur, tot) => {
            const pct = Math.min(93, Math.round(40 + (cur / Math.max(1, tot)) * 53));
            emitImport({ stage: 'copying_files', text: `Копирование файлов (${cur}/${tot})...`, percent: pct, current: cur, total: tot });
          }
        });
      }

      throwIfAborted();
      emitImport({ stage: 'finalizing', text: 'Сохранение сборки...', percent: 95 });

      const extraAssetSearchDirs = importSourceDir ? [importSourceDir] : [];

      if (isImportedPackOfficial && importedPackData) {
        rewriteLocalAssets(importedPackData, targetClientDir, extraAssetSearchDirs);
        fs.writeFileSync(path.join(targetClientDir, 'divpack.json'), JSON.stringify(importedPackData, null, 2));
        emitImport({ stage: 'completed', text: 'Импорт успешно завершен!', percent: 100 });
        if (tempDir && fs.existsSync(tempDir)) {
          fs.rmSync(tempDir, { recursive: true, force: true });
        }
        return { success: true, pack: importedPackData };
      }

      const { remoteFiles: _ignoredRemoteFiles, formatVersion: _ignoredFormatVersion, ...restImportedPack } = importedPackData || {};
      const newPack = {
        ...restImportedPack,
        id: packId,
        name: customMetadata?.name || packName,
        clientDir: customMetadata?.clientDir || clientDir,
        mcVersion: mcVersion,
        loaderType: loaderType,
        loaderVersion: loaderVersion || 'latest',
        icon: customMetadata?.icon || importedPackData?.icon || 'fa-solid fa-cube',
        bgImage: customMetadata?.bgImage || importedPackData?.bgImage || '',
        bgVideo: customMetadata?.bgVideo || importedPackData?.bgVideo || '',
        logo: customMetadata?.logo || importedPackData?.logo || '',
        titleColor: customMetadata?.titleColor || importedPackData?.titleColor || '#ffffff',
        description: customMetadata?.description || importedPackData?.description || '',
        isCustom: true
      };

      rewriteLocalAssets(newPack, targetClientDir, extraAssetSearchDirs);
      await resolveLoaderDetails(newPack);
      throwIfAborted();

      fs.writeFileSync(path.join(targetClientDir, 'divpack.json'), JSON.stringify(newPack, null, 2));

      const file = getCustomPacksFile();
      let packs = [];
      if (fs.existsSync(file)) {
        packs = JSON.parse(fs.readFileSync(file, 'utf8'));
      }

      const existingIndex = packs.findIndex(p => p.id === newPack.id);
      if (existingIndex > -1) {
        packs[existingIndex] = newPack;
      } else {
        packs.push(newPack);
      }
      fs.writeFileSync(file, JSON.stringify(packs, null, 2));

      emitImport({ stage: 'completed', text: 'Импорт успешно завершен!', percent: 100 });

      if (tempDir && fs.existsSync(tempDir)) {
        fs.rmSync(tempDir, { recursive: true, force: true });
      }

      if (failedMods && failedMods.length > 0) {
        emitImport({
          stage: 'completed',
          text: `Импорт завершен, но не удалось скачать ${failedMods.length} мод(ов).`,
          percent: 100,
          failedMods
        });
      }

      return {
        success: true,
        pack: newPack,
        warnings: (failedMods && failedMods.length > 0) ? failedMods : undefined
      };
    } catch (err) {
      if (tempDir && fs.existsSync(tempDir)) {
        try { fs.rmSync(tempDir, { recursive: true, force: true }); } catch {}
      }
      if (signal.aborted || isAbortError(err)) {
        if (createdTargetDir && targetClientDir && fs.existsSync(targetClientDir)) {
          try { fs.rmSync(targetClientDir, { recursive: true, force: true }); } catch {}
        }
        emitImport({ stage: 'canceled', text: 'Импорт отменён', percent: 0 });
        return { success: false, canceled: true, error: 'Отменено' };
      }
      console.error('Extended import error:', err);
      return { success: false, error: err.message };
    } finally {
      activeImport = null;
    }
  });

  ipcMain.handle('cancel-import', async () => {
    if (!activeImport) {
      return { success: false, error: 'Нет активного импорта' };
    }
    try {
      activeImport.controller.abort();
      return { success: true };
    } catch (err) {
      return { success: false, error: err.message };
    }
  });

  ipcMain.handle('scan-export-pack', async (event, packOrId, options = {}) => {
    try {
      const packToScan = resolvePackArg(packOrId);
      if (!packToScan || !packToScan.clientDir) {
        return { success: false, error: 'Сборка не найдена' };
      }
      const clientPath = resolveClientPath(packToScan.clientDir);
      if (!fs.existsSync(clientPath)) {
        return { success: true, entries: [] };
      }

      const forPromote = Boolean(options && options.forPromote);
      const isOfficial = forPromote ? false : !packToScan.isCustom;
      let topLevelItems;
      try {
        topLevelItems = fs.readdirSync(clientPath, { withFileTypes: true });
      } catch (err) {
        return { success: false, error: err.message };
      }

      const entries = [];

      const calcDirStats = (dirPath, topName) => {
        let size = 0;
        let count = 0;
        const entryFilterOpts = {
          selectedTopLevel: [topName.toLowerCase()],
          forPromote
        };

        const walk = (currentDir, relPrefix) => {
          let items;
          try {
            items = fs.readdirSync(currentDir, { withFileTypes: true });
          } catch {
            return;
          }
          for (const item of items) {
            const fullPath = path.join(currentDir, item.name);
            const relPosix = `${relPrefix}/${item.name}`;
            if (item.isDirectory()) {
              if (shouldPruneDir(relPosix, entryFilterOpts)) continue;
              walk(fullPath, relPosix);
            } else if (item.isFile()) {
              if (shouldExcludeFile(relPosix, entryFilterOpts)) continue;
              if (forPromote) {
                try {
                  if (isBlockedPath(normalizeRelPath(relPosix))) continue;
                } catch {
                  continue;
                }
              }
              try {
                size += fs.statSync(fullPath).size;
                count += 1;
              } catch {}
            }
          }
        };

        walk(dirPath, topName);
        return { size, count };
      };

      for (const item of topLevelItems) {
        const lowerName = item.name.toLowerCase();
        const fullPath = path.join(clientPath, item.name);

        if (item.isDirectory()) {
          // Skip hard-excluded engine/runtime/cache/assets directories (and packSync blocked dirs when forPromote)
          if (shouldPruneDir(item.name, { selectedTopLevel: [lowerName], forPromote })) continue;
          if (forPromote && isBlockedPath(item.name)) continue;
          const { size, count } = calcDirStats(fullPath, item.name);
          entries.push({
            name: item.name,
            isDir: true,
            size,
            count,
            defaultSelected: isDefaultExportEntry(item.name, isOfficial)
          });
        } else if (item.isFile()) {
          // Skip auto-managed & junk files (divpack.json, .divlauncher-sync.json, win_event*.txt, *.log, etc.)
          if (shouldExcludeFile(item.name, { selectedTopLevel: [lowerName], forPromote })) continue;
          if (forPromote) {
            try {
              if (isBlockedPath(normalizeRelPath(item.name))) continue;
            } catch {
              continue;
            }
          }
          let size = 0;
          try {
            size = fs.statSync(fullPath).size;
          } catch {
            continue;
          }
          entries.push({
            name: item.name,
            isDir: false,
            size,
            count: 1,
            defaultSelected: isDefaultExportEntry(item.name, isOfficial)
          });
        }
      }

      entries.sort((a, b) => {
        if (a.defaultSelected !== b.defaultSelected) {
          return a.defaultSelected ? -1 : 1;
        }
        if (a.isDir !== b.isDir) {
          return a.isDir ? -1 : 1;
        }
        if (b.size !== a.size) {
          return b.size - a.size;
        }
        return a.name.localeCompare(b.name);
      });

      return { success: true, entries };
    } catch (err) {
      return { success: false, error: err.message };
    }
  });

  ipcMain.handle('cancel-export', async () => {
    if (!activeExport) {
      return { success: false, error: 'Нет активного экспорта' };
    }
    try {
      activeExport.canceled = true;
      activeExport.controller.abort();
      if (activeExport.worker) {
        try {
          activeExport.worker.postMessage({ type: 'cancel' });
        } catch {}
        const w = activeExport.worker;
        setTimeout(() => {
          try { w.terminate(); } catch {}
        }, 1500);
      }
      return { success: true };
    } catch (err) {
      return { success: false, error: err.message };
    }
  });

  ipcMain.handle('export-pack-extended', async (event, packOrId, options = {}) => {
    if (activeExport) {
      return { success: false, error: 'Экспорт уже выполняется' };
    }
    let filePath = '';
    const controller = new AbortController();
    const signal = controller.signal;

    const emitExport = (payload) => {
      try {
        event.sender.send('export-progress', payload);
      } catch {}
    };

    try {
      const packToExport = resolvePackArg(packOrId);
      if (!packToExport) return { success: false, error: 'Сборка не найдена' };

      const saveRes = await dialog.showSaveDialog({
        title: 'Экспорт сборки',
        defaultPath: `${packToExport.name || 'modpack'}.zip`,
        filters: [{ name: 'DivLauncher Modpack', extensions: ['zip'] }]
      });

      if (saveRes.canceled || !saveRes.filePath) {
        return { success: false, canceled: true, error: 'Отменено' };
      }
      filePath = saveRes.filePath;

      const clientPath = resolveClientPath(packToExport.clientDir);
      if (!fs.existsSync(clientPath)) return { success: false, error: 'Директория клиента не найдена' };

      const isOfficial = !packToExport.isCustom;

      let selectedTopLevel;
      if (Array.isArray(options?.selectedEntries)) {
        selectedTopLevel = options.selectedEntries
          .map((e) => filterNormalizeRelPath(String(e || '')).toLowerCase().split('/')[0])
          .filter(Boolean);
      } else {
        // Legacy fallback: only default whitelist (+ any explicitly enabled optional flags)
        const fallbackSet = new Set();
        for (const name of DEFAULT_EXPORT_WHITELIST) {
          if (isOfficial && (name === 'mods' || name === 'config')) continue;
          fallbackSet.add(name);
        }
        if (options?.includeSaves) fallbackSet.add('saves');
        if (options?.includeScreenshots) fallbackSet.add('screenshots');
        if (options?.includeResourcepacks) fallbackSet.add('resourcepacks');
        if (options?.includeShaderpacks) fallbackSet.add('shaderpacks');
        selectedTopLevel = Array.from(fallbackSet);
      }
      const selectedTopLevelSet = new Set(selectedTopLevel);

      const exportOptions = {
        includeSaves: selectedTopLevelSet.has('saves'),
        includeScreenshots: selectedTopLevelSet.has('screenshots'),
        includeResourcepacks: selectedTopLevelSet.has('resourcepacks'),
        includeShaderpacks: selectedTopLevelSet.has('shaderpacks'),
        selectedTopLevel
      };

      activeExport = { controller, worker: null, filePath, canceled: false };

      if (signal.aborted || activeExport.canceled) {
        return { success: false, canceled: true, error: 'Отменено' };
      }

      const { exportedPack, extraFiles } = prepareExportPackMedia(packToExport, clientPath);
      const divpackOverrideJson = JSON.stringify(exportedPack, null, 2);

      const workerRes = await new Promise((resolve) => {
        let settled = false;
        const finish = (res) => {
          if (settled) return;
          settled = true;
          resolve(res);
        };

        const workerPath = path.join(__dirname, 'export-worker.js');
        const worker = new Worker(workerPath, {
          workerData: {
            clientPath,
            filePath,
            isOfficial,
            options: exportOptions,
            divpackOverrideJson,
            extraFiles
          }
        });

        if (activeExport) {
          activeExport.worker = worker;
          if (activeExport.canceled || signal.aborted) {
            try { worker.postMessage({ type: 'cancel' }); } catch {}
          }
        }

        worker.on('message', (msg) => {
          if (msg.type === 'progress' || msg.stage === 'archiving') {
            emitExport({
              stage: msg.stage || 'archiving',
              percent: typeof msg.percent === 'number' ? msg.percent : (msg.progress || 0),
              currentFile: msg.currentFile,
              current: msg.current,
              total: msg.total,
              text: msg.text || (msg.currentFile ? `Архивация: ${msg.currentFile}` : 'Архивация файлов...')
            });
            return;
          }
          if (msg.type === 'canceled') {
            unlinkWithRetry(filePath).finally(() => finish({ success: false, canceled: true, error: 'Отменено' }));
            return;
          }
          if (msg.success) {
            const totalSize = msg.totalBytes || (fs.existsSync(filePath) ? fs.statSync(filePath).size : 0);
            finish({
              success: true,
              filePath,
              totalSize,
              bundledCount: msg.bundledCount || 0
            });
          } else {
            unlinkWithRetry(filePath).finally(() => finish({ success: false, error: msg.error || 'Ошибка при архивации сборки' }));
          }
        });

        worker.on('error', (err) => {
          const wasCanceled = Boolean(activeExport && activeExport.canceled);
          unlinkWithRetry(filePath).finally(() => finish(
            wasCanceled
              ? { success: false, canceled: true, error: 'Отменено' }
              : { success: false, error: err.message }
          ));
        });

        worker.on('exit', (code) => {
          const wasCanceled = Boolean(activeExport && activeExport.canceled);
          if (wasCanceled) {
            unlinkWithRetry(filePath).finally(() => finish({ success: false, canceled: true, error: 'Отменено' }));
          } else {
            finish({ success: false, error: `Воркер завершился с ошибкой (код: ${code})` });
          }
        });
      });

      return workerRes;
    } catch (err) {
      if (filePath) await unlinkWithRetry(filePath);
      if (signal.aborted || isAbortError(err)) {
        return { success: false, canceled: true, error: 'Отменено' };
      }
      return { success: false, error: err.message };
    } finally {
      activeExport = null;
    }
  });

  const RETRYABLE_RM_CODES = new Set(['EBUSY', 'EPERM', 'EACCES', 'ENOTEMPTY', 'EMFILE']);

  async function removeDirRobust(targetPath, { maxAttempts = 12, delayMs = 250 } = {}) {
    if (!targetPath || !fs.existsSync(targetPath)) return;

    let lastErr = null;
    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      try {
        await fs.promises.rm(targetPath, { recursive: true, force: true, maxRetries: 2, retryDelay: 100 });
        return;
      } catch (err) {
        if (err && err.code === 'ENOENT') return;
        lastErr = err;
        if (!err || !RETRYABLE_RM_CODES.has(err.code)) {
          throw err;
        }
        if (attempt < maxAttempts) {
          if (typeof releaseLocalFileHandles === 'function') {
            try { await releaseLocalFileHandles(targetPath); } catch (_) {}
          }
          await new Promise((resolve) => setTimeout(resolve, delayMs));
        }
      }
    }

    // Fallback: attempt moving to OS Trash / Recycle Bin when Windows still reports lock/busy
    if (lastErr && RETRYABLE_RM_CODES.has(lastErr.code)) {
      try {
        await shell.trashItem(targetPath);
        if (!fs.existsSync(targetPath)) return;
      } catch (trashErr) {
        sysLog(`removeDirRobust: shell.trashItem fallback failed for ${targetPath}: ${trashErr.message}`);
      }
    }

    throw lastErr;
  }

  ipcMain.handle('delete-custom-pack', async (event, id) => {
    try {
      const file = getCustomPacksFile();
      if (fs.existsSync(file)) {
        let packs = JSON.parse(fs.readFileSync(file, 'utf8'));
        const packToDelete = packs.find(p => p.id === id);
        if (packToDelete) {
          if (isPackRunning(packToDelete)) {
            return {
              success: false,
              error: 'Нельзя удалить сборку, пока она запущена. Закройте игру и попробуйте снова.'
            };
          }

          const clientPath = packToDelete.clientDir ? resolveClientPath(packToDelete.clientDir) : null;
          const serverPath = packToDelete.serverDir ? resolveServerPath(packToDelete.serverDir) : null;

          if (typeof releaseLocalFileHandles === 'function') {
            if (clientPath) {
              try { await releaseLocalFileHandles(clientPath); } catch (_) {}
            }
            if (serverPath) {
              try { await releaseLocalFileHandles(serverPath); } catch (_) {}
            }
          }
          try {
            if (session && session.defaultSession && typeof session.defaultSession.clearCache === 'function') {
              await session.defaultSession.clearCache();
            }
          } catch (cacheErr) {
            sysLog(`delete-custom-pack: clearCache failed: ${cacheErr.message}`);
          }

          if (clientPath && fs.existsSync(clientPath)) {
            await removeDirRobust(clientPath);
          }
          if (serverPath && fs.existsSync(serverPath)) {
            await removeDirRobust(serverPath);
          }
        }
        packs = packs.filter(p => p.id !== id);
        fs.writeFileSync(file, JSON.stringify(packs, null, 2));
      }
      return { success: true };
    } catch (err) {
      console.error('Error deleting custom pack:', err);
      if (err && RETRYABLE_RM_CODES.has(err.code)) {
        return {
          success: false,
          error: 'Не удалось удалить папку сборки: файлы заняты другой программой (возможно, запущена игра или открыт проводник). Закройте их и попробуйте снова.'
        };
      }
      return { success: false, error: err.message };
    }
  });

  // --- CURSEFORGE INTEGRATION ---
  ipcMain.handle('get-installed-mods', async (event, clientDir, projectType = 'mod') => {
    if (!clientDir) return { success: false, error: "No clientDir provided" };
    try {
      let subFolder = 'mods';
      let extensionFilter = '.jar';
      if (projectType === 'resourcepack') {
        subFolder = 'resourcepacks';
        extensionFilter = '.zip';
      } else if (projectType === 'shader') {
        subFolder = 'shaderpacks';
        extensionFilter = '.zip';
      }

      const folderPath = path.resolve(resolveClientPath(clientDir), subFolder);
      if (!fs.existsSync(folderPath)) return { success: true, mods: [] };
      
      const files = fs.readdirSync(folderPath).filter(f => {
        const lower = f.toLowerCase();
        if (projectType === 'resourcepack') {
          // Resourcepacks can be zip files or folders, and can end in .disabled
          const isZip = lower.endsWith('.zip') || lower.endsWith('.zip.disabled');
          const isDir = fs.statSync(path.join(folderPath, f)).isDirectory();
          return isZip || isDir;
        }
        return lower.endsWith(extensionFilter) || lower.endsWith(extensionFilter + '.disabled');
      });
      return { success: true, mods: files };
    } catch (e) {
      return { success: false, error: e.message };
    }
  });

  ipcMain.handle('download-mod', async (event, url, clientDir, fileName, projectType = 'mod') => {
    if (!url || !clientDir || !fileName) return { success: false, error: "Invalid args" };
    try {
      let subFolder = 'mods';
      if (projectType === 'resourcepack') subFolder = 'resourcepacks';
      else if (projectType === 'shader') subFolder = 'shaderpacks';

      const folderPath = path.resolve(resolveClientPath(clientDir), subFolder);
      if (!fs.existsSync(folderPath)) fs.mkdirSync(folderPath, { recursive: true });
      const dest = path.join(folderPath, fileName);
      await downloadFile(url, dest);
      return { success: true };
    } catch (e) {
      return { success: false, error: e.message };
    }
  });

  ipcMain.handle('delete-mod', async (event, clientDir, fileName, projectType = 'mod') => {
    if (!clientDir || !fileName) return { success: false, error: "Invalid args" };
    try {
      let subFolder = 'mods';
      if (projectType === 'resourcepack') subFolder = 'resourcepacks';
      else if (projectType === 'shader') subFolder = 'shaderpacks';

      const dest = path.resolve(resolveClientPath(clientDir), subFolder, fileName);
      if (fs.existsSync(dest)) {
        const stat = fs.statSync(dest);
        if (stat.isDirectory()) {
          fs.rmSync(dest, { recursive: true, force: true });
        } else {
          fs.unlinkSync(dest);
        }
      }
      return { success: true };
    } catch (e) {
      return { success: false, error: e.message };
    }
  });

  ipcMain.handle('toggle-mod', async (event, clientDir, fileName, projectType = 'mod') => {
    if (!clientDir || !fileName) return { success: false, error: "Invalid args" };
    try {
      let subFolder = 'mods';
      if (projectType === 'resourcepack') subFolder = 'resourcepacks';
      else if (projectType === 'shader') subFolder = 'shaderpacks';

      const folderPath = path.resolve(resolveClientPath(clientDir), subFolder);
      const oldPath = path.join(folderPath, fileName);
      if (!fs.existsSync(oldPath)) return { success: false, error: "File not found" };

      let newFileName;
      if (fileName.toLowerCase().endsWith('.disabled')) {
        newFileName = fileName.substring(0, fileName.length - 9);
      } else {
        newFileName = fileName + '.disabled';
      }

      const newPath = path.join(folderPath, newFileName);
      fs.renameSync(oldPath, newPath);
      return { success: true, newFileName };
    } catch (e) {
      return { success: false, error: e.message };
    }
  });

  ipcMain.handle('translate-text', async (event, text, targetLang = 'ru') => {
    if (!text) return { success: true, text: "" };
    try {
      if (text.length < 4000) {
        const url = `https://translate.googleapis.com/translate_a/single?client=gtx&sl=auto&tl=${targetLang}&dt=t&q=${encodeURIComponent(text)}`;
        const res = await axios.get(url, { headers: { 'User-Agent': 'Mozilla/5.0' } });
        if (res.data && res.data[0]) {
          const translated = res.data[0].map(s => s[0]).join('');
          return { success: true, text: translated };
        }
        return { success: false, error: "Failed to parse translation" };
      }

      const paragraphs = text.split('\n');
      let result = [];
      let currentChunk = "";
      
      for (const p of paragraphs) {
        if ((currentChunk + p).length > 3000) {
          const url = `https://translate.googleapis.com/translate_a/single?client=gtx&sl=auto&tl=${targetLang}&dt=t&q=${encodeURIComponent(currentChunk)}`;
          const res = await axios.get(url, { headers: { 'User-Agent': 'Mozilla/5.0' } });
          if (res.data && res.data[0]) {
            result.push(res.data[0].map(s => s[0]).join(''));
          } else {
            result.push(currentChunk);
          }
          currentChunk = p + "\n";
        } else {
          currentChunk += p + "\n";
        }
      }
      
      if (currentChunk) {
        const url = `https://translate.googleapis.com/translate_a/single?client=gtx&sl=auto&tl=${targetLang}&dt=t&q=${encodeURIComponent(currentChunk)}`;
        const res = await axios.get(url, { headers: { 'User-Agent': 'Mozilla/5.0' } });
        if (res.data && res.data[0]) {
          result.push(res.data[0].map(s => s[0]).join(''));
        } else {
          result.push(currentChunk);
        }
      }

      return { success: true, text: result.join('\n') };
    } catch (e) {
      return { success: false, error: e.message };
    }
  });

  /* duplicate curse config removed
    if (process.env.CURSEFORGE_API_KEY) {
      return 'https://api.curseforge.com/v1';
    }
    return 'https://api.curse.tools/v1/cf';
  };

  const getCurseHeaders = () => {
    const headers = {
      'User-Agent': 'D1verlin/DivLauncher/1.0.0 (contact@diverlin.ru)'
    };
    if (process.env.CURSEFORGE_API_KEY) {
      headers['x-api-key'] = process.env.CURSEFORGE_API_KEY;
    }
    return headers;
  };

*/
  const getCurseLoaderId = (loader) => {
    if (!loader) return null;
    const l = loader.toLowerCase();
    if (l === 'forge') return 1;
    if (l === 'fabric') return 4;
    if (l === 'quilt') return 5;
    if (l === 'neoforge') return 6;
    return null;
  };

  const getCurseCategoryId = (categorySlug) => {
    if (!categorySlug) return undefined;
    const mapping = {
      'magic': 407,
      'technology': 406,
      'adventure': 408,
      'decoration': 409,
      'library': 421,
      'worldgen': 412,
      'optimization': 4843
    };
    return mapping[categorySlug.toLowerCase()] || undefined;
  };

  ipcMain.handle('search-curse', async (event, query, options) => {
    const { mcVersion, loader, category, limit, offset, sortField, sortOrder, author } = options || {};
    sysLog(`[IPC search-curse] query: "${query}", options: ${JSON.stringify(options)}`);
    try {
      const loaderId = getCurseLoaderId(loader);
      const categoryId = getCurseCategoryId(category);
      
      const params = {
        gameId: 432,
        classId: 6,
        index: offset || 0,
        pageSize: limit || 12
      };
      
      if (query && query.trim()) {
        params.searchFilter = query;
      } else if (author && author.trim()) {
        params.searchFilter = author.trim();
      }
      if (mcVersion) params.gameVersion = mcVersion;
      if (loaderId !== null) params.modLoaderType = loaderId;
      if (categoryId !== undefined) params.categoryId = categoryId;
      if (sortField !== undefined) params.sortField = sortField;
      if (sortOrder !== undefined) params.sortOrder = sortOrder;

      const response = await axios.get(`${getCurseBaseUrl()}/mods/search`, {
        params,
        headers: getCurseHeaders()
      });
      
      const data = response.data || {};
      const hits = (data.data || []).map(mod => ({
        project_id: mod.id,
        id: mod.id,
        slug: mod.slug,
        icon_url: mod.logo?.url || mod.logo?.thumbnailUrl || '',
        title: mod.name,
        name: mod.name,
        author: mod.authors?.[0]?.name || 'Неизвестен',
        downloads: mod.downloadCount || 0,
        description: mod.summary || '',
        categories: (mod.categories || []).map(cat => cat.name),
        websiteUrl: mod.links?.websiteUrl || `https://www.curseforge.com/minecraft/mc-mods/${mod.slug}`
      }));
      
      sysLog(`[IPC search-curse] success. Received ${hits.length} hits.`);
      return { success: true, data: { hits } };
    } catch (e) {
      sysLog(`[IPC search-curse] error: ${e.message}`);
      return { success: false, error: e.message };
    }
  });

  ipcMain.handle('get-curse-versions', async (event, modId, loaders, gameVersions) => {
    sysLog(`[IPC get-curse-versions] modId: ${modId}, loaders: ${JSON.stringify(loaders)}, gameVersions: ${JSON.stringify(gameVersions)}`);
    try {
      const loaderName = loaders && loaders[0];
      const loaderId = getCurseLoaderId(loaderName);
      const gameVersion = gameVersions && gameVersions[0];
      
      const params = {};
      if (gameVersion) params.gameVersion = gameVersion;
      if (loaderId !== null) params.modLoaderType = loaderId;
      
      const response = await axios.get(`${getCurseBaseUrl()}/mods/${modId}/files`, {
        params,
        headers: getCurseHeaders()
      });
      
      const files = response.data?.data || [];
      const mappedVersions = files.map(file => ({
        id: file.id,
        displayName: file.displayName || file.fileName,
        fileName: file.fileName,
        fileDate: file.fileDate,
        releaseType: file.releaseType, // 1 = Release, 2 = Beta, 3 = Alpha
        downloadUrl: file.downloadUrl,
        gameVersions: file.gameVersions,
        files: [
          {
            url: file.downloadUrl,
            filename: file.fileName,
            primary: true
          }
        ]
      }));
      
      sysLog(`[IPC get-curse-versions] success. Received ${mappedVersions.length} versions.`);
      return { success: true, data: mappedVersions };
    } catch (e) {
      sysLog(`[IPC get-curse-versions] error: ${e.message}`);
      return { success: false, error: e.message };
    }
  });

  ipcMain.handle('get-curse-project', async (event, modId) => {
    sysLog(`[IPC get-curse-project] modId: ${modId}`);
    try {
      const [modRes, descRes] = await Promise.all([
        axios.get(`${getCurseBaseUrl()}/mods/${modId}`, { headers: getCurseHeaders() }),
        axios.get(`${getCurseBaseUrl()}/mods/${modId}/description`, { headers: getCurseHeaders() })
      ]);
      
      const mod = modRes.data?.data || {};
      const description = descRes.data?.data || '';
      
      // Resolve dependencies asynchronously
      const dependencies = mod.dependencies || [];
      const relevantDeps = dependencies.filter(dep => dep.relationType === 3 || dep.relationType === 2).slice(0, 5);
      
      const resolvedDeps = await Promise.all(
        relevantDeps.map(async (dep) => {
          try {
            const depRes = await axios.get(`${getCurseBaseUrl()}/mods/${dep.modId}`, { headers: getCurseHeaders(), timeout: 5000 });
            const d = depRes.data?.data;
            if (d) {
              return {
                id: d.id,
                name: d.name,
                slug: d.slug,
                icon_url: d.logo?.url || d.logo?.thumbnailUrl || '',
                relationType: dep.relationType
              };
            }
          } catch (err) {
            sysLog(`[IPC get-curse-project] failed to resolve dependency ${dep.modId}: ${err.message}`);
          }
          return { id: dep.modId, name: `ID: ${dep.modId}`, relationType: dep.relationType };
        })
      );
      
      const mapped = {
        id: mod.id,
        slug: mod.slug,
        title: mod.name,
        name: mod.name,
        icon_url: mod.logo?.url || mod.logo?.thumbnailUrl || '',
        downloads: mod.downloadCount || 0,
        body: description,
        gallery: (mod.screenshots || []).map(scr => ({ url: scr.url || scr.thumbnailUrl })),
        client_side: 'optional',
        server_side: 'optional',
        websiteUrl: mod.links?.websiteUrl || `https://www.curseforge.com/minecraft/mc-mods/${mod.slug}`,
        license: { name: 'См. на CurseForge' },
        dependencies: resolvedDeps
      };
      
      sysLog(`[IPC get-curse-project] success. Resolved ${resolvedDeps.length} dependencies.`);
      return { success: true, data: mapped };
    } catch (e) {
      sysLog(`[IPC get-curse-project] error: ${e.message}`);
      return { success: false, error: e.message };
    }
  });

  ipcMain.handle('search-modrinth', async (event, query, options) => {
    const { mcVersion, loader, category, limit, offset, sortField, sortOrder, projectType = 'mod', author } = options || {};
    sysLog(`[IPC search-modrinth] query: "${query}", options: ${JSON.stringify(options)}`);
    try {
      const facets = [];
      
      // Project type filter
      facets.push([`project_type:${projectType}`]);
      
      // Game version filter
      if (mcVersion) {
        facets.push([`versions:${mcVersion}`]);
      }
      
      // Mod loader filter
      if (loader && projectType === 'mod') {
        facets.push([`categories:${loader.toLowerCase()}`]);
      }
      
      // Category filter
      if (category) {
        let cat = category.toLowerCase();
        if (cat === 'technology') cat = 'tech';
        else if (cat === 'library') cat = 'utility';
        facets.push([`categories:${cat}`]);
      }

      if (author && author.trim()) {
        facets.push([`author:${author.trim()}`]);
      }

      // Sorting
      let index = 'relevance';
      if (sortField === 'downloads') index = 'downloads';
      else if (sortField === 'updated') index = 'updated';
      else if (sortField === 'newest') index = 'newest';

      const params = {
        query: query || '',
        index: index,
        offset: offset || 0,
        limit: limit || 12
      };

      if (facets.length > 0) {
        params.facets = JSON.stringify(facets);
      }

      const response = await axios.get('https://api.modrinth.com/v2/search', {
        params,
        headers: { 'User-Agent': 'D1verlin/DivLauncher/1.0.0 (contact@diverlin.ru)' }
      });

      const data = response.data || {};
      const hits = (data.hits || []).map(hit => ({
        id: hit.project_id,
        project_id: hit.project_id,
        slug: hit.slug,
        icon_url: hit.icon_url || '',
        title: hit.title,
        name: hit.title,
        author: hit.author || 'Неизвестен',
        downloads: hit.downloads || 0,
        description: hit.description || '',
        categories: hit.categories || [],
        project_type: hit.project_type,
        websiteUrl: `https://modrinth.com/${hit.project_type === 'mod' ? 'mod' : (hit.project_type === 'resourcepack' ? 'resourcepack' : (hit.project_type === 'shader' ? 'shader' : 'mod'))}/${hit.slug}`
      }));

      sysLog(`[IPC search-modrinth] success. Received ${hits.length} hits.`);
      return { success: true, data: { hits } };
    } catch (e) {
      sysLog(`[IPC search-modrinth] error: ${e.message}`);
      return { success: false, error: e.message };
    }
  });

  ipcMain.handle('get-modrinth-versions', async (event, modId, loaders, gameVersions, projectType) => {
    sysLog(`[IPC get-modrinth-versions] modId: ${modId}, loaders: ${JSON.stringify(loaders)}, gameVersions: ${JSON.stringify(gameVersions)}, projectType: ${projectType}`);
    try {
      const normalizedType = typeof projectType === 'string' ? projectType.toLowerCase() : '';
      const isNonModAsset = normalizedType === 'shader' || normalizedType === 'resourcepack';
      const normalizedLoaders = Array.isArray(loaders)
        ? loaders.filter(Boolean).map(l => String(l).toLowerCase())
        : (typeof loaders === 'string' && loaders.trim() ? [loaders.trim().toLowerCase()] : []);
      const normalizedGameVersions = Array.isArray(gameVersions)
        ? gameVersions.filter(Boolean).map(v => String(v))
        : (typeof gameVersions === 'string' && gameVersions.trim() ? [gameVersions.trim()] : []);

      const params = {};
      if (!isNonModAsset && normalizedLoaders.length > 0) {
        params.loaders = JSON.stringify(normalizedLoaders);
      }
      if (normalizedGameVersions.length > 0) {
        params.game_versions = JSON.stringify(normalizedGameVersions);
      }

      const headers = { 'User-Agent': 'D1verlin/DivLauncher/1.0.0 (contact@diverlin.ru)' };
      let response = await axios.get(`https://api.modrinth.com/v2/project/${modId}/version`, {
        params,
        headers
      });

      let versions = response.data || [];

      // For shaders/resourcepacks (or when no loader filter was provided), fall back without strict game_versions if empty
      if (versions.length === 0 && params.game_versions && (isNonModAsset || (!normalizedType && !params.loaders))) {
        sysLog(`[IPC get-modrinth-versions] 0 versions matched game_versions=${params.game_versions} for ${modId}; retrying without game_versions filter.`);
        response = await axios.get(`https://api.modrinth.com/v2/project/${modId}/version`, {
          headers
        });
        versions = response.data || [];
      }
      const mappedVersions = versions.map(v => {
        const primaryFile = v.files.find(f => f.primary) || v.files[0];
        return {
          id: v.id,
          displayName: v.name,
          fileName: primaryFile?.filename || 'unknown.jar',
          fileDate: v.date_published,
          releaseType: v.version_type === 'release' ? 1 : v.version_type === 'beta' ? 2 : 3,
          downloadUrl: primaryFile?.url || '',
          gameVersions: v.game_versions,
          files: v.files.map(f => ({
            url: f.url,
            filename: f.filename,
            primary: f.primary
          }))
        };
      });

      sysLog(`[IPC get-modrinth-versions] success. Received ${mappedVersions.length} versions.`);
      return { success: true, data: mappedVersions };
    } catch (e) {
      sysLog(`[IPC get-modrinth-versions] error: ${e.message}`);
      return { success: false, error: e.message };
    }
  });

  ipcMain.handle('get-modrinth-project', async (event, modId) => {
    sysLog(`[IPC get-modrinth-project] modId: ${modId}`);
    try {
      const response = await axios.get(`https://api.modrinth.com/v2/project/${modId}`, {
        headers: { 'User-Agent': 'D1verlin/DivLauncher/1.0.0 (contact@diverlin.ru)' }
      });

      const project = response.data || {};
      
      let resolvedDeps = [];
      try {
        const versionsResponse = await axios.get(`https://api.modrinth.com/v2/project/${modId}/version`, {
          headers: { 'User-Agent': 'D1verlin/DivLauncher/1.0.0 (contact@diverlin.ru)' }
        });
        const latestVersion = versionsResponse.data?.[0];
        if (latestVersion && latestVersion.dependencies) {
          const deps = latestVersion.dependencies.filter(d => d.dependency_type === 'required').slice(0, 5);
          resolvedDeps = await Promise.all(
            deps.map(async (dep) => {
              if (dep.project_id) {
                try {
                  const depProjectResponse = await axios.get(`https://api.modrinth.com/v2/project/${dep.project_id}`, {
                    headers: { 'User-Agent': 'D1verlin/DivLauncher/1.0.0 (contact@diverlin.ru)' },
                    timeout: 5000
                  });
                  const d = depProjectResponse.data;
                  return {
                    id: d.id,
                    name: d.title,
                    slug: d.slug,
                    icon_url: d.icon_url || '',
                    relationType: 3
                  };
                } catch (e) {
                  return { id: dep.project_id, name: `ID: ${dep.project_id}`, relationType: 3 };
                }
              }
              return { id: dep.version_id, name: `Version ID: ${dep.version_id}`, relationType: 3 };
            })
          );
        }
      } catch (depErr) {
        sysLog(`[IPC get-modrinth-project] dependency check warning: ${depErr.message}`);
      }

      const mapped = {
        id: project.id,
        slug: project.slug,
        title: project.title,
        name: project.title,
        icon_url: project.icon_url || '',
        downloads: project.downloads || 0,
        body: project.body || '',
        gallery: (project.gallery || []).map(g => ({ url: g.url })),
        client_side: project.client_side || 'optional',
        server_side: project.server_side || 'optional',
        websiteUrl: `https://modrinth.com/${project.project_type === 'mod' ? 'mod' : (project.project_type === 'resourcepack' ? 'resourcepack' : (project.project_type === 'shader' ? 'shader' : 'mod'))}/${project.slug}`,
        license: { name: project.license?.name || 'Open Source' },
        dependencies: resolvedDeps
      };

      sysLog(`[IPC get-modrinth-project] success.`);
      return { success: true, data: mapped };
    } catch (e) {
      sysLog(`[IPC get-modrinth-project] error: ${e.message}`);
      return { success: false, error: e.message };
    }
  });

  ipcMain.on('open-external-link', (event, url) => {
    if (url && (url.startsWith('http://') || url.startsWith('https://'))) {
      shell.openExternal(url).catch(e => console.error('Failed to open external link:', e));
    }
  });

  // --- R2 ADMIN FILE MANAGER ---

  function getWebToken() {
    const cacheFile = getCustomCacheFile();
    if (!fs.existsSync(cacheFile)) return null;
    try {
      return JSON.parse(fs.readFileSync(cacheFile, 'utf8')).webToken || null;
    } catch { return null; }
  }

  // List files/folders in R2 prefix
  ipcMain.handle('r2-list-files', async (event, prefix) => {
    const token = getWebToken();
    if (!token) return { success: false, error: 'Не авторизован' };
    try {
      const resp = await axios.get(`${AUTH_SERVER}/api/admin/r2/list`, {
        params: { prefix },
        headers: { Authorization: `Bearer ${token}` }
      });
      return { success: true, ...resp.data };
    } catch (err) {
      const msg = err.response?.data?.error || err.message;
      return { success: false, error: msg };
    }
  });

  // Upload file to R2 — opens dialog if filePath not provided
  ipcMain.handle('r2-upload-file', async (event, key, filePath) => {
    const token = getWebToken();
    if (!token) return { success: false, error: 'Не авторизован' };

    let targetPath = filePath;
    let fileName = filePath ? path.basename(filePath) : null;

    // If no path provided, open file dialog
    if (!targetPath) {
      const { BrowserWindow } = require('electron');
      const focusedWindow = BrowserWindow.getFocusedWindow();
      const result = await dialog.showOpenDialog(focusedWindow, {
        title: 'Выберите файл для загрузки',
        properties: ['openFile'],
        filters: [
          { name: 'Jar файлы', extensions: ['jar'] },
          { name: 'Все файлы', extensions: ['*'] }
        ]
      });
      if (result.canceled || !result.filePaths.length) return { success: false, canceled: true };
      targetPath = result.filePaths[0];
      fileName = path.basename(targetPath);
    }

    const resolvedKey = key.endsWith('/') ? key + fileName : key;

    try {
      const publicUrl = await uploadToR2Direct(targetPath, resolvedKey, (percent) => {
        event.sender.send('r2-upload-progress', percent);
      });
      return { success: true, url: publicUrl, fileName };
    } catch (err) {
      console.error('r2-upload-file direct upload error, falling back:', err);
      try {
        const fileBuffer = fs.readFileSync(targetPath);
        const boundary = `----FormBoundary${require('crypto').randomBytes(8).toString('hex')}`;
        const CRLF = '\r\n';
        const header = Buffer.from(
          `--${boundary}${CRLF}` +
          `Content-Disposition: form-data; name="file"; filename="${fileName}"${CRLF}` +
          `Content-Type: application/octet-stream${CRLF}${CRLF}`
        );
        const footer = Buffer.from(`${CRLF}--${boundary}--${CRLF}`);
        const body = Buffer.concat([header, fileBuffer, footer]);

        const resp = await axios.post(`${AUTH_SERVER}/api/admin/r2/upload`, body, {
          params: { key: resolvedKey },
          headers: {
            Authorization: `Bearer ${token}`,
            'Content-Type': `multipart/form-data; boundary=${boundary}`,
            'Content-Length': body.length
          },
          maxContentLength: Infinity,
          maxBodyLength: Infinity,
          onUploadProgress: (progressEvent) => {
            if (progressEvent.total) {
              const percent = Math.round((progressEvent.loaded / progressEvent.total) * 100);
              event.sender.send('r2-upload-progress', percent);
            }
          }
        });
        return { success: true, ...resp.data, url: buildR2PublicUrl(resolvedKey), fileName };
      } catch (fallbackErr) {
        const msg = fallbackErr.response?.data?.error || fallbackErr.message;
        return { success: false, error: msg };
      }
    }
  });

  // Delete file from R2
  ipcMain.handle('r2-delete-file', async (event, key) => {
    const token = getWebToken();
    if (!token) return { success: false, error: 'Не авторизован' };
    try {
      const resp = await axios.delete(`${AUTH_SERVER}/api/admin/r2/delete`, {
        params: { key },
        headers: { Authorization: `Bearer ${token}` }
      });
      return { success: true, ...resp.data };
    } catch (err) {
      return { success: false, error: err.response?.data?.error || err.message };
    }
  });

  // Get mods.json from R2
  ipcMain.handle('r2-get-mods-json', async (event, key) => {
    const token = getWebToken();
    if (!token) return { success: false, error: 'Не авторизован' };
    try {
      const resp = await axios.get(`${AUTH_SERVER}/api/admin/r2/mods-json`, {
        params: { key },
        headers: { Authorization: `Bearer ${token}` }
      });
      return { success: true, data: resp.data };
    } catch (err) {
      return { success: false, error: err.response?.data?.error || err.message };
    }
  });

  // Select multiple files dialog
  ipcMain.handle('r2-select-multiple-files', async () => {
    const { BrowserWindow } = require('electron');
    const focusedWindow = BrowserWindow.getFocusedWindow();
    const result = await dialog.showOpenDialog(focusedWindow, {
      title: 'Выберите файлы для загрузки',
      properties: ['openFile', 'multiSelections'],
      filters: [
        { name: 'ZIP и Jar файлы', extensions: ['zip', 'jar'] },
        { name: 'ZIP Архивы', extensions: ['zip'] },
        { name: 'Jar файлы', extensions: ['jar'] },
        { name: 'Все файлы', extensions: ['*'] }
      ]
    });
    if (result.canceled) return [];
    return result.filePaths;
  });

  // Save mods.json to R2
  ipcMain.handle('r2-save-mods-json', async (event, key, content) => {
    const token = getWebToken();
    if (!token) return { success: false, error: 'Не авторизован' };
    try {
      const resp = await withR2Retry(
        () => axios.put(`${AUTH_SERVER}/api/admin/r2/mods-json`, content, {
          params: { key },
          headers: {
            Authorization: `Bearer ${token}`,
            'Content-Type': 'application/json'
          }
        }),
        { retries: 3, label: `r2-save-mods-json ${key}` }
      );
      return { success: true, ...resp.data };
    } catch (err) {
      return { success: false, error: extractHttpErrorMessage(err) };
    }
  });

  // --- PACK INTEGRITY, MAINTENANCE & FILES MANIFEST IPC ---

  ipcMain.handle('check-pack-integrity', async (event, pack) => {
    try {
      if (!pack || !pack.clientDir) {
        return { success: false, error: 'Не указана сборка' };
      }
      if (isPackRunning(pack)) {
        return { success: false, error: 'Невозможно проверить целостность во время работы игры. Закройте Minecraft и повторите попытку.' };
      }
      const rootDir = resolveClientPath(pack.clientDir);
      const report = await checkPackIntegrity(pack, rootDir, {
        targetSide: 'client',
        onProgress: (progress) => {
          event.sender.send('integrity-progress', progress);
        }
      });
      return { success: true, report };
    } catch (err) {
      sysLog(`[check-pack-integrity] error: ${err.message}`);
      return { success: false, error: err.message };
    }
  });

  ipcMain.handle('repair-pack-integrity', async (event, pack, options = {}) => {
    try {
      if (!pack || !pack.clientDir) {
        return { success: false, error: 'Не указана сборка' };
      }
      if (isPackRunning(pack)) {
        return { success: false, error: 'Невозможно восстановить файлы во время работы игры. Закройте Minecraft и повторите попытку.' };
      }
      const rootDir = resolveClientPath(pack.clientDir);
      const { fixRequired = true, restoreModifiedPaths = [] } = options || {};
      const res = await repairPackIntegrity(pack, rootDir, {
        fixRequired: Boolean(fixRequired),
        restoreModifiedPaths: Array.isArray(restoreModifiedPaths) ? restoreModifiedPaths : [],
        targetSide: 'client',
        onProgress: (progress) => {
          event.sender.send('integrity-progress', progress);
        }
      });
      return {
        success: true,
        repairedCount: res.repairedCount,
        deletedCount: res.deletedCount,
        failed: res.failed
      };
    } catch (err) {
      sysLog(`[repair-pack-integrity] error: ${err.message}`);
      return { success: false, error: err.message };
    }
  });

  function calcDirSize(dirPath) {
    let total = 0;
    if (!fs.existsSync(dirPath)) return 0;
    const stack = [dirPath];
    while (stack.length > 0) {
      const current = stack.pop();
      let entries;
      try {
        entries = fs.readdirSync(current, { withFileTypes: true });
      } catch {
        continue;
      }
      for (const entry of entries) {
        const full = path.join(current, entry.name);
        try {
          if (entry.isDirectory()) {
            stack.push(full);
          } else if (entry.isFile()) {
            total += fs.statSync(full).size;
          }
        } catch {}
      }
    }
    return total;
  }

  ipcMain.handle('get-pack-disk-usage', async (event, clientDir) => {
    try {
      if (!clientDir) return { success: false, error: 'Не указана папка сборки' };
      const rootDir = resolveClientPath(clientDir);
      const breakdown = {
        mods: 0,
        config: 0,
        saves: 0,
        resourcepacks: 0,
        shaderpacks: 0,
        logs: 0,
        other: 0
      };
      if (!fs.existsSync(rootDir)) {
        return { success: true, totalBytes: 0, breakdown };
      }

      const topEntries = fs.readdirSync(rootDir, { withFileTypes: true });
      for (const entry of topEntries) {
        const full = path.join(rootDir, entry.name);
        const lower = entry.name.toLowerCase();
        let size = 0;
        try {
          size = entry.isDirectory() ? calcDirSize(full) : (entry.isFile() ? fs.statSync(full).size : 0);
        } catch {}

        if (lower === 'mods') breakdown.mods += size;
        else if (lower === 'config' || lower === 'defaultconfigs') breakdown.config += size;
        else if (lower === 'saves') breakdown.saves += size;
        else if (lower === 'resourcepacks') breakdown.resourcepacks += size;
        else if (lower === 'shaderpacks') breakdown.shaderpacks += size;
        else if (lower === 'logs' || lower === 'crash-reports') breakdown.logs += size;
        else breakdown.other += size;
      }

      const totalBytes = Object.values(breakdown).reduce((acc, v) => acc + v, 0);
      return { success: true, totalBytes, breakdown };
    } catch (err) {
      return { success: false, error: err.message };
    }
  });

  ipcMain.handle('clear-pack-logs', async (event, clientDir) => {
    try {
      if (!clientDir) return { success: false, error: 'Не указана папка сборки' };
      const rootDir = resolveClientPath(clientDir);
      const targetDirs = [path.join(rootDir, 'logs'), path.join(rootDir, 'crash-reports')];
      let freedBytes = 0;
      let deletedFiles = 0;

      for (const dir of targetDirs) {
        if (!fs.existsSync(dir)) continue;
        const entries = fs.readdirSync(dir, { withFileTypes: true });
        for (const entry of entries) {
          const full = path.join(dir, entry.name);
          try {
            if (entry.isDirectory()) {
              freedBytes += calcDirSize(full);
              fs.rmSync(full, { recursive: true, force: true });
              deletedFiles++;
            } else if (entry.isFile()) {
              const size = fs.statSync(full).size;
              fs.unlinkSync(full);
              freedBytes += size;
              deletedFiles++;
            }
          } catch {}
        }
      }

      return { success: true, freedBytes, deletedFiles };
    } catch (err) {
      return { success: false, error: err.message };
    }
  });

  ipcMain.handle('backup-pack-saves', async (event, clientDir, packName) => {
    try {
      if (!clientDir) return { success: false, error: 'Не указана папка сборки' };
      const rootDir = resolveClientPath(clientDir);
      const savesDir = path.join(rootDir, 'saves');
      if (!fs.existsSync(savesDir) || fs.readdirSync(savesDir).length === 0) {
        return { success: false, error: 'Папка миров (saves) пуста или не найдена' };
      }

      const backupsDir = path.join(rootDir, 'backups');
      if (!fs.existsSync(backupsDir)) fs.mkdirSync(backupsDir, { recursive: true });

      const now = new Date();
      const pad = (n) => String(n).padStart(2, '0');
      const timestamp = `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}-${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`;
      const backupPath = path.join(backupsDir, `saves-${timestamp}.zip`);

      await new Promise((resolve, reject) => {
        const output = fs.createWriteStream(backupPath);
        const archive = archiver('zip', { zlib: { level: 6 } });
        output.on('close', resolve);
        output.on('error', reject);
        archive.on('error', reject);
        archive.pipe(output);
        archive.directory(savesDir, 'saves');
        archive.finalize();
      });

      const sizeBytes = fs.existsSync(backupPath) ? fs.statSync(backupPath).size : 0;
      return { success: true, backupPath, sizeBytes };
    } catch (err) {
      return { success: false, error: err.message };
    }
  });

  ipcMain.handle('import-pack-asset', async (event, clientDir, projectType = 'resourcepack') => {
    try {
      if (!clientDir) return { success: false, error: 'Не указана папка сборки' };
      const { BrowserWindow } = require('electron');
      const focusedWindow = BrowserWindow.getFocusedWindow();
      const isShader = projectType === 'shader' || projectType === 'shaderpacks';
      const subFolder = isShader ? 'shaderpacks' : 'resourcepacks';

      const result = await dialog.showOpenDialog(focusedWindow, {
        title: isShader ? 'Выберите ZIP-архивы шейдеров' : 'Выберите ZIP-архивы ресурспаков',
        properties: ['openFile', 'multiSelections'],
        filters: [{ name: 'ZIP архивы', extensions: ['zip'] }]
      });

      if (result.canceled || !result.filePaths.length) {
        return { success: true, canceled: true, imported: [] };
      }

      const targetDir = path.join(resolveClientPath(clientDir), subFolder);
      if (!fs.existsSync(targetDir)) fs.mkdirSync(targetDir, { recursive: true });

      const imported = [];
      for (const srcPath of result.filePaths) {
        const fileName = path.basename(srcPath);
        const destPath = path.join(targetDir, fileName);
        fs.copyFileSync(srcPath, destPath);
        imported.push(fileName);
      }

      return { success: true, canceled: false, imported };
    } catch (err) {
      return { success: false, error: err.message };
    }
  });

  ipcMain.handle('open-pack-subfolder', async (event, clientDir, subfolder) => {
    try {
      if (!clientDir) return { success: false, error: 'Не указана папка сборки' };
      const ALLOWED_SUBFOLDERS = ['mods', 'config', 'saves', 'resourcepacks', 'shaderpacks', 'logs', 'backups'];
      if (!ALLOWED_SUBFOLDERS.includes(subfolder)) {
        return { success: false, error: `Недопустимая подпапка: ${subfolder}` };
      }
      const targetDir = path.join(resolveClientPath(clientDir), subfolder);
      if (!fs.existsSync(targetDir)) fs.mkdirSync(targetDir, { recursive: true });
      await shell.openPath(targetDir);
      return { success: true, path: targetDir };
    } catch (err) {
      return { success: false, error: err.message };
    }
  });

  function extractR2KeyFromUrl(manifestUrl) {
    if (!manifestUrl || typeof manifestUrl !== 'string') return '';
    const trimmed = manifestUrl.trim();
    if (!trimmed.startsWith('http://') && !trimmed.startsWith('https://')) {
      return trimmed.replace(/^\/+/, '');
    }
    try {
      const parsed = new URL(trimmed);
      return decodeURIComponent(parsed.pathname).replace(/^\/+/, '');
    } catch {
      return trimmed.replace(/^https?:\/\/[^/]+\//i, '').replace(/^\/+/, '');
    }
  }

  ipcMain.handle('r2-get-files-manifest', async (event, payload = {}) => {
    const token = (payload && payload.token) || getWebToken();
    const manifestUrl = payload && payload.manifestUrl;
    if (!token) return { success: false, error: 'Не авторизован' };
    if (!manifestUrl) return { success: false, error: 'Не указан URL манифеста' };
    try {
      const resp = await axios.get(`${AUTH_SERVER}/api/admin/r2/files-manifest`, {
        params: { url: manifestUrl },
        headers: { Authorization: `Bearer ${token}` }
      });
      return {
        success: true,
        manifest: resp.data?.manifest || { version: 1, files: [] },
        notFound: Boolean(resp.data?.notFound)
      };
    } catch (err) {
      if (err.response?.status === 404) {
        sysLog(`[r2-get-files-manifest] Backend returned 404 for /api/admin/r2/files-manifest, falling back to direct fetch of ${manifestUrl}`);
        const trimmedUrl = String(manifestUrl).trim();
        const baseUrl = (trimmedUrl.startsWith('http://') || trimmedUrl.startsWith('https://'))
          ? trimmedUrl
          : `https://mc.diverlin.ru/${extractR2KeyFromUrl(trimmedUrl)}`;
        const sep = baseUrl.includes('?') ? '&' : '?';
        const directUrl = `${baseUrl}${sep}t=${Date.now()}`;
        try {
          const directResp = await axios.get(directUrl, { timeout: 15000 });
          let data = directResp.data;
          if (typeof data === 'string') {
            data = JSON.parse(data);
          }
          const manifest = (data && typeof data === 'object' && !Array.isArray(data))
            ? data
            : { version: 1, files: [] };
          return { success: true, manifest, notFound: false };
        } catch (directErr) {
          if (directErr.response?.status === 404) {
            return { success: true, manifest: { version: 1, files: [] }, notFound: true };
          }
          return {
            success: false,
            error: directErr.response?.data?.message || directErr.response?.data?.error || directErr.message
          };
        }
      }
      return { success: false, error: err.response?.data?.message || err.response?.data?.error || err.message };
    }
  });

  ipcMain.handle('r2-save-files-manifest', async (event, payload = {}) => {
    const token = (payload && payload.token) || getWebToken();
    const manifestUrl = payload && payload.manifestUrl;
    const manifest = payload && payload.manifest;
    const key = (payload && payload.key) || extractR2KeyFromUrl(manifestUrl);
    if (!token) return { success: false, error: 'Не авторизован' };
    if (!key) return { success: false, error: 'Не удалось определить ключ R2 для files.json' };
    try {
      const resp = await withR2Retry(
        () => axios.put(
          `${AUTH_SERVER}/api/admin/r2/files-manifest`,
          { key, url: manifestUrl, manifest },
          {
            headers: {
              Authorization: `Bearer ${token}`,
              'Content-Type': 'application/json'
            }
          }
        ),
        { retries: 3, label: `r2-save-files-manifest ${key}` }
      );
      return { success: true, ...resp.data };
    } catch (err) {
      const status = err.response?.status;
      if (status === 404 || status === 413 || !status || status >= 500) {
        sysLog(`[r2-save-files-manifest] Backend returned ${status || 'network error'} for /api/admin/r2/files-manifest (${extractHttpErrorMessage(err)}), falling back to direct R2 / /api/admin/r2/upload for key=${key}`);
        const jsonContent = typeof manifest === 'string' ? manifest : JSON.stringify(manifest, null, 2);
        const jsonBuffer = Buffer.from(jsonContent, 'utf8');
        try {
          const publicUrl = await uploadBufferToR2WithFallback(jsonBuffer, key, 'application/json', token, { retries: 3 });
          return { success: true, key, url: publicUrl };
        } catch (fallbackErr) {
          return { success: false, error: extractHttpErrorMessage(fallbackErr) };
        }
      }
      return { success: false, error: extractHttpErrorMessage(err) };
    }
  });

  ipcMain.handle('r2-select-pack-files', async (event, payload = {}) => {
    try {
      const mode = (payload && payload.mode) || 'files';
      const { BrowserWindow } = require('electron');
      const focusedWindow = BrowserWindow.getFocusedWindow();

      if (mode === 'folder') {
        const result = await dialog.showOpenDialog(focusedWindow, {
          title: 'Выберите папку сборки для загрузки',
          properties: ['openDirectory']
        });
        if (result.canceled || !result.filePaths.length) {
          return { success: true, canceled: true, baseDir: null, files: [] };
        }
        const selectedDir = result.filePaths[0];
        const folderName = path.basename(selectedDir);
        const KNOWN_PACK_SUBDIRS = new Set([
          'config', 'defaultconfigs', 'resourcepacks', 'shaderpacks',
          'kubejs', 'scripts', 'mods', 'datapacks', 'patchouli_books', 'global_packs'
        ]);
        const prefixFolder = KNOWN_PACK_SUBDIRS.has(folderName.toLowerCase()) ? folderName : '';
        const collected = [];

        function walk(currentDir, relPrefix) {
          const entries = fs.readdirSync(currentDir, { withFileTypes: true });
          for (const entry of entries) {
            const fullPath = path.join(currentDir, entry.name);
            const relPosix = relPrefix ? `${relPrefix}/${entry.name}` : entry.name;
            if (isBlockedPath(relPosix)) continue;
            if (entry.isDirectory()) {
              walk(fullPath, relPosix);
            } else if (entry.isFile()) {
              try {
                const stat = fs.statSync(fullPath);
                collected.push({
                  absolutePath: fullPath,
                  relativePath: normalizeRelPath(relPosix),
                  size: stat.size
                });
              } catch {}
            }
          }
        }

        walk(selectedDir, prefixFolder);
        return { success: true, canceled: false, baseDir: selectedDir, files: collected };
      }

      const result = await dialog.showOpenDialog(focusedWindow, {
        title: 'Выберите файлы для загрузки',
        properties: ['openFile', 'multiSelections'],
        filters: [{ name: 'Все файлы', extensions: ['*'] }]
      });
      if (result.canceled || !result.filePaths.length) {
        return { success: true, canceled: true, baseDir: null, files: [] };
      }

      const files = result.filePaths.map((fp) => ({
        absolutePath: fp,
        relativePath: path.basename(fp),
        size: fs.existsSync(fp) ? fs.statSync(fp).size : 0
      }));
      return {
        success: true,
        canceled: false,
        baseDir: path.dirname(result.filePaths[0]),
        files
      };
    } catch (err) {
      return { success: false, error: err.message };
    }
  });

  ipcMain.handle('r2-upload-pack-files', async (event, payload = {}) => {
    const token = (payload && payload.token) || getWebToken();
    if (!token) return { success: false, error: 'Не авторизован' };

    const basePrefix = String((payload && payload.basePrefix) || '').replace(/^\/+|\/+$/g, '');
    const files = Array.isArray(payload && payload.files) ? payload.files : [];
    if (files.length === 0) {
      return { success: true, uploaded: [], failed: [] };
    }

    const uploaded = [];
    const failed = [];
    const total = files.length;

    for (let i = 0; i < total; i++) {
      const item = files[i];
      const absPath = item && item.absolutePath;
      const rawRel = item && item.relativePath;

      let normRel;
      try {
        normRel = normalizeRelPath(rawRel);
      } catch (err) {
        failed.push({ path: rawRel || absPath || 'unknown', error: err.message });
        continue;
      }

      if (isBlockedPath(normRel)) {
        failed.push({ path: normRel, error: 'Файл находится в списке запрещённых путей' });
        continue;
      }

      if (!absPath || !fs.existsSync(absPath)) {
        failed.push({ path: normRel, error: 'Локальный файл не найден' });
        continue;
      }

      try {
        const sha256 = await computeFileSha256(absPath);
        const size = fs.statSync(absPath).size;
        const remoteKey = basePrefix ? `${basePrefix}/${normRel}` : normRel;
        const fileName = path.basename(absPath);

        let publicUrl = null;
        try {
          publicUrl = await uploadToR2Direct(absPath, remoteKey, (filePct) => {
            const overall = Math.round(((i + filePct / 100) / total) * 100);
            event.sender.send('r2-upload-progress', overall);
          });
        } catch (directErr) {
          sysLog(`[r2-upload-pack-files] Direct R2 upload failed for ${normRel}, falling back: ${directErr.message}`);
          const fileBuffer = fs.readFileSync(absPath);
          const boundary = `----FormBoundary${require('crypto').randomBytes(8).toString('hex')}`;
          const CRLF = '\r\n';
          const header = Buffer.from(
            `--${boundary}${CRLF}` +
            `Content-Disposition: form-data; name="file"; filename="${fileName}"${CRLF}` +
            `Content-Type: application/octet-stream${CRLF}${CRLF}`
          );
          const footer = Buffer.from(`${CRLF}--${boundary}--${CRLF}`);
          const body = Buffer.concat([header, fileBuffer, footer]);

          const resp = await axios.post(`${AUTH_SERVER}/api/admin/r2/upload`, body, {
            params: { key: remoteKey },
            headers: {
              Authorization: `Bearer ${token}`,
              'Content-Type': `multipart/form-data; boundary=${boundary}`,
              'Content-Length': body.length
            },
            maxContentLength: Infinity,
            maxBodyLength: Infinity,
            onUploadProgress: (progressEvent) => {
              if (progressEvent.total) {
                const filePct = progressEvent.loaded / progressEvent.total;
                const overall = Math.round(((i + filePct) / total) * 100);
                event.sender.send('r2-upload-progress', overall);
              }
            }
          });
          publicUrl = buildR2PublicUrl(remoteKey);
        }

        uploaded.push({
          path: normRel,
          url: publicUrl,
          sha256,
          size,
          policy: inferDefaultPolicy(normRel),
          side: inferDefaultSide(normRel)
        });
        event.sender.send('r2-upload-progress', Math.round(((i + 1) / total) * 100));
      } catch (err) {
        failed.push({ path: normRel, error: err.response?.data?.error || err.message });
      }
    }

    return { success: true, uploaded, failed };
  });

  // --- HELPER: upload file / buffer to R2 with fallback & retries ---
  async function uploadFileToR2WithFallback(absPath, remoteKey, token, { onProgress = null, signal = null, retries = 3 } = {}) {
    return await withR2Retry(async () => {
      try {
        return await uploadToR2Direct(absPath, remoteKey, onProgress);
      } catch (directErr) {
        if ((signal && signal.aborted) || isAbortError(directErr)) throw directErr;
        sysLog(`[R2 upload] Direct upload failed for ${remoteKey} (${extractHttpErrorMessage(directErr)}), falling back to backend`);
        const fileName = path.basename(remoteKey || absPath).replace(/["\r\n]/g, '_');
        const fileBuffer = fs.readFileSync(absPath);
        const contentType = inferContentType(remoteKey || absPath);
        const boundary = `----FormBoundary${crypto.randomBytes(8).toString('hex')}`;
        const CRLF = '\r\n';
        const header = Buffer.from(
          `--${boundary}${CRLF}` +
          `Content-Disposition: form-data; name="file"; filename="${fileName}"${CRLF}` +
          `Content-Type: ${contentType}${CRLF}${CRLF}`
        );
        const footer = Buffer.from(`${CRLF}--${boundary}--${CRLF}`);
        const body = Buffer.concat([header, fileBuffer, footer]);

        const resp = await axios.post(`${AUTH_SERVER}/api/admin/r2/upload`, body, {
          params: { key: remoteKey },
          headers: {
            Authorization: `Bearer ${token}`,
            'Content-Type': `multipart/form-data; boundary=${boundary}`,
            'Content-Length': body.length
          },
          maxContentLength: Infinity,
          maxBodyLength: Infinity,
          signal: signal || undefined,
          onUploadProgress: (progressEvent) => {
            if (onProgress && progressEvent.total) {
              onProgress(Math.round((progressEvent.loaded / progressEvent.total) * 100));
            }
          }
        });
        return buildR2PublicUrl(remoteKey);
      }
    }, { retries, baseDelayMs: 600, signal, label: `uploadFile ${remoteKey}` });
  }

  async function uploadBufferToR2WithFallback(buffer, remoteKey, contentType, token, { signal = null, retries = 3 } = {}) {
    return await withR2Retry(async () => {
      try {
        return await uploadBufferToR2Direct(buffer, remoteKey, contentType);
      } catch (directErr) {
        if ((signal && signal.aborted) || isAbortError(directErr)) throw directErr;
        sysLog(`[R2 upload] Direct buffer upload failed for ${remoteKey} (${extractHttpErrorMessage(directErr)}), falling back to backend`);
        const fileName = path.basename(remoteKey) || 'file.json';
        const boundary = `----FormBoundary${crypto.randomBytes(8).toString('hex')}`;
        const CRLF = '\r\n';
        const header = Buffer.from(
          `--${boundary}${CRLF}` +
          `Content-Disposition: form-data; name="file"; filename="${fileName}"${CRLF}` +
          `Content-Type: ${contentType}${CRLF}${CRLF}`
        );
        const footer = Buffer.from(`${CRLF}--${boundary}--${CRLF}`);
        const body = Buffer.concat([header, buffer, footer]);

        const resp = await axios.post(`${AUTH_SERVER}/api/admin/r2/upload`, body, {
          params: { key: remoteKey },
          headers: {
            Authorization: `Bearer ${token}`,
            'Content-Type': `multipart/form-data; boundary=${boundary}`,
            'Content-Length': body.length
          },
          maxContentLength: Infinity,
          maxBodyLength: Infinity,
          signal: signal || undefined
        });
        return buildR2PublicUrl(remoteKey);
      }
    }, { retries, baseDelayMs: 600, signal, label: `uploadBuffer ${remoteKey}` });
  }

  // --- TASK 1: ENSURE OFFICIAL PACK MANIFESTS ON R2 ---
  ipcMain.handle('r2-ensure-pack-manifests', async (event, payload = {}) => {
    const token = getWebToken();
    if (!token) return { success: false, error: 'Не авторизован' };

    const { packId, modsJsonUrl, filesManifestUrl } = payload || {};
    try {
      const resp = await axios.post(
        `${AUTH_SERVER}/api/admin/r2/ensure-pack-manifests`,
        { packId, modsJsonUrl, filesManifestUrl },
        {
          headers: {
            Authorization: `Bearer ${token}`,
            'Content-Type': 'application/json'
          },
          timeout: 20000
        }
      );
      return { success: true, ...resp.data };
    } catch (err) {
      if (err.response?.status !== 404) {
        return { success: false, error: err.response?.data?.message || err.response?.data?.error || err.message };
      }

      // 404 fallback when backend hasn't deployed /api/admin/r2/ensure-pack-manifests yet
      sysLog('[r2-ensure-pack-manifests] Backend returned 404, falling back to direct R2 / HEAD check');
      const r2Origin = 'https://mc.diverlin.ru';
      const created = { modsJson: false, filesJson: false };
      const skipped = { modsJson: false, filesJson: false };

      async function checkObjectExists(key, publicUrl) {
        try {
          const { s3, bucketName } = getR2Client();
          await s3.send(new HeadObjectCommand({ Bucket: bucketName, Key: key }));
          return true;
        } catch (s3Err) {
          if (s3Err.name === 'NotFound' || s3Err.name === 'NoSuchKey' || s3Err.$metadata?.httpStatusCode === 404) {
            return false;
          }
          // Fallback to public HTTP HEAD
          try {
            await axios.head(`${publicUrl}?t=${Date.now()}`, { timeout: 10000 });
            return true;
          } catch (httpErr) {
            if (httpErr.response?.status === 404) return false;
            throw httpErr;
          }
        }
      }

      async function ensureOne(urlStr, defaultObj) {
        if (!urlStr || typeof urlStr !== 'string' || !urlStr.trim()) {
          return 'skipped';
        }
        let parsed;
        try {
          parsed = new URL(urlStr.trim());
        } catch {
          return 'skipped';
        }
        if (parsed.origin !== r2Origin) {
          return 'skipped';
        }
        const key = extractR2KeyFromUrl(urlStr.trim());
        if (!key) return 'skipped';

        const exists = await checkObjectExists(key, urlStr.trim());
        if (exists) return 'skipped';

        const buf = Buffer.from(JSON.stringify(defaultObj, null, 2), 'utf8');
        await uploadBufferToR2WithFallback(buf, key, 'application/json', token);
        return 'created';
      }

      try {
        const modsRes = await ensureOne(modsJsonUrl, []);
        if (modsRes === 'created') created.modsJson = true;
        else skipped.modsJson = true;

        const filesRes = await ensureOne(filesManifestUrl, { version: 1, files: [] });
        if (filesRes === 'created') created.filesJson = true;
        else skipped.filesJson = true;

        return { success: true, created, skipped };
      } catch (fallbackErr) {
        return { success: false, error: fallbackErr.message };
      }
    }
  });

  // --- DELETE OFFICIAL PACK FILES ON R2 ---
  ipcMain.handle('r2-delete-pack-files', async (_event, pack) => {
    const token = getWebToken();
    if (!token) return { success: false, error: 'Не авторизован' };

    const cleanId = String(pack?.id || '').trim().toLowerCase().replace(/[^a-z0-9_-]/g, '');
    if (!cleanId || cleanId === 'updates' || cleanId === 'packs') {
      return { success: false, error: 'Некорректный ID сборки для удаления файлов на R2' };
    }

    const prefix = `DivLauncher/${cleanId}/`;
    const r2Origin = 'https://mc.diverlin.ru';
    const keys = [];

    if (pack?.packZipUrl && typeof pack.packZipUrl === 'string' && pack.packZipUrl.trim()) {
      try {
        const parsed = new URL(pack.packZipUrl.trim());
        if (parsed.origin.toLowerCase() === r2Origin) {
          const zipKey = extractR2KeyFromUrl(pack.packZipUrl.trim());
          if (zipKey && zipKey.toLowerCase() !== 'divlauncher/modpacks.json' && !zipKey.startsWith(prefix)) {
            keys.push(zipKey);
          }
        }
      } catch {
        // Ignore malformed packZipUrl
      }
    }

    try {
      const resp = await axios.post(
        `${AUTH_SERVER}/api/admin/r2/delete-prefix`,
        { prefix, keys },
        {
          headers: {
            Authorization: `Bearer ${token}`,
            'Content-Type': 'application/json'
          },
          timeout: 60000
        }
      );
      return { success: true, deletedCount: resp.data?.deletedCount ?? 0 };
    } catch (err) {
      if (err.response?.status !== 404) {
        return { success: false, error: err.response?.data?.message || err.response?.data?.error || err.message };
      }

      // 404 fallback when backend hasn't deployed /api/admin/r2/delete-prefix yet
      sysLog(`[r2-delete-pack-files] Backend returned 404 for /api/admin/r2/delete-prefix, falling back to direct R2 deletion for ${prefix}`);
      try {
        const { s3, bucketName } = getR2Client();
        const keySet = new Set();
        let continuationToken;

        do {
          const params = {
            Bucket: bucketName,
            Prefix: prefix
          };
          if (continuationToken) {
            params.ContinuationToken = continuationToken;
          }
          const data = await s3.send(new ListObjectsV2Command(params));
          if (data.Contents) {
            for (const obj of data.Contents) {
              if (obj.Key && obj.Key.toLowerCase() !== 'divlauncher/modpacks.json') {
                keySet.add(obj.Key);
              }
            }
          }
          continuationToken = data.IsTruncated ? data.NextContinuationToken : undefined;
        } while (continuationToken);

        for (const k of keys) {
          if (k && k.toLowerCase() !== 'divlauncher/modpacks.json') {
            keySet.add(k);
          }
        }

        const allKeys = Array.from(keySet);
        let deletedCount = 0;

        for (let i = 0; i < allKeys.length; i += 1000) {
          const chunk = allKeys.slice(i, i + 1000);
          const result = await s3.send(new DeleteObjectsCommand({
            Bucket: bucketName,
            Delete: {
              Objects: chunk.map(Key => ({ Key })),
              Quiet: true
            }
          }));
          const errorCount = Array.isArray(result.Errors) ? result.Errors.length : 0;
          if (errorCount > 0) {
            sysLog(`[r2-delete-pack-files] Direct DeleteObjectsCommand errors: ${JSON.stringify(result.Errors)}`);
          }
          deletedCount += chunk.length - errorCount;
        }

        return { success: true, deletedCount };
      } catch (fallbackErr) {
        return { success: false, error: fallbackErr.message || String(fallbackErr) };
      }
    }
  });

  // --- TASK 3: FILE-BASED PROMOTE CUSTOM PACK TO OFFICIAL R2 ---
  ipcMain.handle('cancel-promote', async () => {
    if (!activePromote) {
      return { success: false, error: 'Нет активной публикации' };
    }
    try {
      activePromote.controller.abort();
      return { success: true };
    } catch (err) {
      return { success: false, error: err.message };
    }
  });

  ipcMain.handle('promote-pack-to-r2', async (event, rawPayload) => {
    if (activePromote) {
      return { success: false, error: 'Публикация уже выполняется' };
    }

    const token = getWebToken();
    if (!token) return { success: false, error: 'Не авторизован' };

    const payload = (rawPayload && typeof rawPayload === 'object')
      ? rawPayload
      : { packId: rawPayload };

    const {
      packId,
      officialId,
      packName,
      version,
      description,
      skipUnchanged = true,
      selectedEntries
    } = payload;

    const controller = new AbortController();
    const signal = controller.signal;
    activePromote = { controller };

    const emitPromote = (data) => {
      try {
        event.sender.send('promote-progress', data);
      } catch {}
    };

    const throwIfAborted = () => {
      if (signal.aborted) {
        emitPromote({ stage: 'canceling', current: 0, total: 0, percent: 0, text: 'Отмена публикации...' });
        const abortErr = new Error('ABORTED');
        abortErr.name = 'AbortError';
        throw abortErr;
      }
    };

    let currentStage = 'init';
    let currentTarget = '';

    try {
      const pack = resolvePackArg(packId);
      if (!pack || !pack.clientDir) {
        return { success: false, error: 'Локальная сборка не найдена' };
      }

      const clientPath = resolveClientPath(pack.clientDir);
      if (!fs.existsSync(clientPath)) {
        return { success: false, error: 'Директория сборки не найдена' };
      }

      const cleanId = String(officialId || pack.id || '')
        .trim()
        .toLowerCase()
        .replace(/[^a-z0-9_-]/g, '');
      if (!cleanId) {
        return { success: false, error: 'Некорректный ID официальной сборки (допустимы a-z, 0-9, -, _)' };
      }

      const R2_PUBLIC_BASE = 'https://mc.diverlin.ru';
      const modsKey = `DivLauncher/${cleanId}/mods.json`;
      const filesManifestKey = `DivLauncher/${cleanId}/files.json`;
      const modsJsonUrl = `${R2_PUBLIC_BASE}/${modsKey}`;
      const filesManifestUrl = `${R2_PUBLIC_BASE}/${filesManifestKey}`;

      // Stage 1: Scan local pack directory with forPromote: true
      currentStage = 'scanning';
      currentTarget = clientPath;
      emitPromote({
        stage: 'scanning',
        current: 0,
        total: 0,
        percent: 2,
        text: 'Сканирование файлов сборки...'
      });

      const selectedTopLevel = Array.isArray(selectedEntries)
        ? selectedEntries
        : Array.from(DEFAULT_EXPORT_WHITELIST);

      const localFiles = [];
      const promoteFilterOpts = { forPromote: true, selectedTopLevel };

      function walkPack(currentDir, relPrefix) {
        throwIfAborted();
        const entries = fs.readdirSync(currentDir, { withFileTypes: true });
        for (const entry of entries) {
          const fullPath = path.join(currentDir, entry.name);
          const relPosix = relPrefix ? `${relPrefix}/${entry.name}` : entry.name;
          if (entry.isDirectory()) {
            if (shouldPruneDir(relPosix, promoteFilterOpts)) continue;
            walkPack(fullPath, relPosix);
          } else if (entry.isFile()) {
            if (shouldExcludeFile(relPosix, promoteFilterOpts)) continue;
            let normRel;
            try {
              normRel = normalizeRelPath(relPosix);
            } catch {
              continue;
            }
            if (isBlockedPath(normRel)) continue;
            try {
              const stat = fs.statSync(fullPath);
              localFiles.push({
                absPath: fullPath,
                relPath: normRel,
                size: stat.size
              });
            } catch {}
          }
        }
      }

      walkPack(clientPath, '');

      // Compute SHA-256 for each scanned file
      for (let i = 0; i < localFiles.length; i++) {
        throwIfAborted();
        const f = localFiles[i];
        f.sha256 = await computeFileSha256(f.absPath);
        if (i % 5 === 0 || i === localFiles.length - 1) {
          const pct = Math.min(18, Math.round(2 + ((i + 1) / Math.max(1, localFiles.length)) * 16));
          emitPromote({
            stage: 'scanning',
            current: i + 1,
            total: localFiles.length,
            percent: pct,
            currentFile: f.relPath,
            text: `Хэширование файлов (${i + 1}/${localFiles.length})...`
          });
        }
      }

      // Stage 2: Check remote files.json for incremental skipUnchanged
      const remoteByPath = new Map();
      if (skipUnchanged !== false) {
        throwIfAborted();
        currentStage = 'checking_remote';
        currentTarget = filesManifestUrl;
        emitPromote({
          stage: 'checking_remote',
          current: 0,
          total: localFiles.length,
          percent: 20,
          text: 'Проверка существующих файлов на R2...'
        });

        let remoteManifest = null;
        try {
          const resp = await withR2Retry(
            () => axios.get(`${AUTH_SERVER}/api/admin/r2/files-manifest`, {
              params: { url: filesManifestUrl },
              headers: { Authorization: `Bearer ${token}` },
              timeout: 15000,
              signal
            }),
            { retries: 2, baseDelayMs: 500, signal, label: `promote checking_remote ${filesManifestKey}` }
          );
          if (resp.data && resp.data.manifest && Array.isArray(resp.data.manifest.files)) {
            remoteManifest = resp.data.manifest;
          }
        } catch (err) {
          if (signal.aborted || isAbortError(err)) throw err;
          // Fallback direct public GET
          try {
            const directResp = await axios.get(`${filesManifestUrl}?t=${Date.now()}`, { timeout: 10000, signal });
            if (directResp.data && Array.isArray(directResp.data.files)) {
              remoteManifest = directResp.data;
            }
          } catch (directErr) {
            if (signal.aborted || isAbortError(directErr)) throw directErr;
          }
        }

        if (remoteManifest && Array.isArray(remoteManifest.files)) {
          for (const rf of remoteManifest.files) {
            if (rf && rf.path && rf.sha256 && rf.url) {
              try {
                const norm = normalizeRelPath(rf.path);
                remoteByPath.set(norm, rf);
              } catch {}
            }
          }
        }
      }

      const reusedEntries = [];
      const toUpload = [];
      for (const f of localFiles) {
        const remote = remoteByPath.get(f.relPath);
        if (remote && String(remote.sha256).toLowerCase() === f.sha256.toLowerCase() && remote.url) {
          const lower = f.relPath.toLowerCase();
          const isTopLevelModJar = lower.startsWith('mods/') && !lower.slice('mods/'.length).includes('/') && lower.endsWith('.jar');
          const expectedRemoteKey = isTopLevelModJar
            ? `DivLauncher/${cleanId}/mods/${path.posix.basename(f.relPath)}`
            : `DivLauncher/${cleanId}/files/${f.relPath}`;
          const unencodedExpectedUrl = `${R2_PUBLIC_BASE}/${expectedRemoteKey}`;
          const canonicalUrl = remote.url === unencodedExpectedUrl
            ? buildR2PublicUrl(expectedRemoteKey, R2_PUBLIC_BASE)
            : remote.url;
          reusedEntries.push({
            path: f.relPath,
            url: canonicalUrl,
            sha256: f.sha256,
            size: f.size,
            policy: remote.policy || inferDefaultPolicy(f.relPath),
            side: remote.side || inferDefaultSide(f.relPath)
          });
        } else {
          toUpload.push(f);
        }
      }

      // Stage 3: Upload local UI media assets (bgImage, bgVideo, icon, logo)
      throwIfAborted();
      currentStage = 'uploading_assets';
      currentTarget = '';
      emitPromote({
        stage: 'uploading_assets',
        current: 0,
        total: 4,
        percent: 23,
        skippedCount: reusedEntries.length,
        text: 'Проверка и загрузка медиа-ресурсов...'
      });

      const resolvedMedia = {
        bgImage: pack.bgImage || '',
        bgVideo: pack.bgVideo || '',
        icon: pack.icon || '',
        logo: pack.logo || ''
      };

      const mediaProps = PACK_MEDIA_PROPS;
      for (let mIdx = 0; mIdx < mediaProps.length; mIdx++) {
        throwIfAborted();
        const prop = mediaProps[mIdx];
        const rawVal = resolvedMedia[prop];
        if (!rawVal || typeof rawVal !== 'string' || !rawVal.trim()) continue;
        if (isRemoteOrInlineAsset(rawVal)) {
          continue;
        }
        const localAssetPath = resolveLocalAssetPath(rawVal, clientPath);
        if (!localAssetPath) {
          sysLog(`[promote-pack-to-r2] Local media asset for "${prop}" not found: ${rawVal}`);
          resolvedMedia[prop] = '';
          continue;
        }
        const shortHash = (await computeFileSha256(localAssetPath)).slice(0, 10);
        const ext = (path.extname(localAssetPath) || '.bin').toLowerCase().replace(/[^a-z0-9.]/g, '') || '.bin';
        const safeRemoteFileName = `${prop}-${shortHash}${ext}`;
        const assetRemoteKey = `DivLauncher/${cleanId}/assets/${safeRemoteFileName}`;
        currentTarget = assetRemoteKey;
        emitPromote({
          stage: 'uploading_assets',
          current: mIdx + 1,
          total: mediaProps.length,
          percent: 23 + Math.round(((mIdx + 1) / mediaProps.length) * 5),
          currentFile: `assets/${path.basename(localAssetPath)}`,
          skippedCount: reusedEntries.length,
          text: `Загрузка медиа: ${path.basename(localAssetPath)}`
        });
        const uploadedUrl = await uploadFileToR2WithFallback(localAssetPath, assetRemoteKey, token, { signal, retries: 3 });
        sysLog(`[promote-pack-to-r2] Uploaded "${prop}" (${localAssetPath}) -> ${uploadedUrl}`);
        resolvedMedia[prop] = uploadedUrl;
      }

      // Stage 4: Upload changed/new files with concurrency 4
      throwIfAborted();
      currentStage = 'uploading_files';
      currentTarget = '';
      const uploadedEntries = [];
      const failed = [];
      let completedUploads = 0;
      const totalUploads = toUpload.length;

      if (totalUploads > 0) {
        emitPromote({
          stage: 'uploading_files',
          current: 0,
          total: totalUploads,
          percent: 28,
          skippedCount: reusedEntries.length,
          text: `Загрузка файлов (0/${totalUploads})...`
        });

        await runWithConcurrency(toUpload, 4, async (fileItem) => {
          throwIfAborted();
          const lower = fileItem.relPath.toLowerCase();
          const isTopLevelModJar = lower.startsWith('mods/') && !lower.slice('mods/'.length).includes('/') && lower.endsWith('.jar');
          const remoteKey = isTopLevelModJar
            ? `DivLauncher/${cleanId}/mods/${path.posix.basename(fileItem.relPath)}`
            : `DivLauncher/${cleanId}/files/${fileItem.relPath}`;

          try {
            const publicUrl = await uploadFileToR2WithFallback(fileItem.absPath, remoteKey, token, { signal, retries: 3 });
            uploadedEntries.push({
              path: fileItem.relPath,
              url: publicUrl,
              sha256: fileItem.sha256,
              size: fileItem.size,
              policy: inferDefaultPolicy(fileItem.relPath),
              side: inferDefaultSide(fileItem.relPath)
            });
          } catch (uploadErr) {
            if (signal.aborted || isAbortError(uploadErr)) throw uploadErr;
            const errText = extractHttpErrorMessage(uploadErr);
            sysLog(`[promote-pack-to-r2] uploading_files failed for ${fileItem.relPath} (${remoteKey}): ${errText}`);
            failed.push({
              path: fileItem.relPath,
              error: errText
            });
          } finally {
            completedUploads++;
            const pct = Math.min(88, Math.round(28 + (completedUploads / totalUploads) * 60));
            emitPromote({
              stage: 'uploading_files',
              current: completedUploads,
              total: totalUploads,
              percent: pct,
              currentFile: fileItem.relPath,
              skippedCount: reusedEntries.length,
              text: `Загрузка файлов (${completedUploads}/${totalUploads}): ${path.posix.basename(fileItem.relPath)}`
            });
          }
        }, signal);
      }

      throwIfAborted();

      if (failed.length > 0) {
        const preview = failed.slice(0, 3).map(f => `${f.path} (${f.error})`).join('; ');
        return {
          success: false,
          stage: 'uploading_files',
          failed,
          error: `[uploading_files] Не удалось загрузить ${failed.length} файл(ов): ${preview}. Манифесты не изменены.`
        };
      }

      // Stage 5: Save mods.json and files.json
      currentStage = 'saving_manifests';
      currentTarget = modsKey;
      emitPromote({
        stage: 'saving_manifests',
        current: 0,
        total: 2,
        percent: 90,
        skippedCount: reusedEntries.length,
        text: 'Сохранение mods.json и files.json...'
      });

      const allEntries = [...reusedEntries, ...uploadedEntries].sort((a, b) => a.path.localeCompare(b.path));
      const modsUrls = allEntries
        .filter((e) => {
          const lower = e.path.toLowerCase();
          return lower.startsWith('mods/') && !lower.slice('mods/'.length).includes('/') && lower.endsWith('.jar');
        })
        .map((e) => e.url);

      const filesManifest = {
        version: 1,
        files: allEntries.map((e) => ({
          path: e.path,
          url: e.url,
          sha256: e.sha256,
          size: e.size,
          policy: e.policy || inferDefaultPolicy(e.path),
          side: e.side || inferDefaultSide(e.path)
        }))
      };

      // Save mods.json
      try {
        await withR2Retry(
          () => axios.put(`${AUTH_SERVER}/api/admin/r2/mods-json`, modsUrls, {
            params: { key: modsKey },
            headers: {
              Authorization: `Bearer ${token}`,
              'Content-Type': 'application/json'
            },
            signal
          }),
          { retries: 3, baseDelayMs: 600, signal, label: `promote PUT ${modsKey}` }
        );
      } catch (err) {
        if (signal.aborted || isAbortError(err)) throw err;
        const status = err.response?.status;
        if (status === 400 || status === 401 || status === 403) throw err;
        sysLog(`[promote-pack-to-r2] PUT /api/admin/r2/mods-json failed for ${modsKey} (${extractHttpErrorMessage(err)}), falling back to uploadBufferToR2WithFallback`);
        await uploadBufferToR2WithFallback(Buffer.from(JSON.stringify(modsUrls, null, 2), 'utf8'), modsKey, 'application/json', token, { signal, retries: 3 });
      }

      throwIfAborted();
      currentTarget = filesManifestKey;
      emitPromote({
        stage: 'saving_manifests',
        current: 1,
        total: 2,
        percent: 93,
        skippedCount: reusedEntries.length,
        text: 'Сохранение files.json...'
      });

      // Save files.json
      try {
        await withR2Retry(
          () => axios.put(
            `${AUTH_SERVER}/api/admin/r2/files-manifest`,
            { key: filesManifestKey, url: filesManifestUrl, manifest: filesManifest },
            {
              headers: {
                Authorization: `Bearer ${token}`,
                'Content-Type': 'application/json'
              },
              signal
            }
          ),
          { retries: 3, baseDelayMs: 600, signal, label: `promote PUT ${filesManifestKey}` }
        );
      } catch (err) {
        if (signal.aborted || isAbortError(err)) throw err;
        const status = err.response?.status;
        if (status === 404 || status === 413 || !status || status >= 500) {
          sysLog(`[promote-pack-to-r2] PUT /api/admin/r2/files-manifest failed for ${filesManifestKey} (${extractHttpErrorMessage(err)}), falling back to uploadBufferToR2WithFallback`);
          await uploadBufferToR2WithFallback(Buffer.from(JSON.stringify(filesManifest, null, 2), 'utf8'), filesManifestKey, 'application/json', token, { signal, retries: 3 });
        } else {
          throw err;
        }
      }

      // Stage 6: Update DivLauncher/modpacks.json catalog
      throwIfAborted();
      currentStage = 'updating_catalog';
      currentTarget = 'GET DivLauncher/modpacks.json';
      emitPromote({
        stage: 'updating_catalog',
        current: 0,
        total: 1,
        percent: 96,
        skippedCount: reusedEntries.length,
        text: 'Обновление каталога официальных сборок...'
      });

      let currentPacks = [];
      try {
        const listResp = await withR2Retry(
          () => axios.get(`${AUTH_SERVER}/api/admin/r2/mods-json`, {
            params: { key: 'DivLauncher/modpacks.json' },
            headers: { Authorization: `Bearer ${token}` },
            timeout: 15000,
            signal
          }),
          { retries: 3, baseDelayMs: 600, signal, label: 'promote GET DivLauncher/modpacks.json' }
        );
        if (Array.isArray(listResp.data)) {
          currentPacks = listResp.data;
        }
      } catch (err) {
        if (signal.aborted || isAbortError(err)) throw err;
        sysLog(`[promote-pack-to-r2] GET /api/admin/r2/mods-json for modpacks.json failed (${extractHttpErrorMessage(err)}), falling back to public GET`);
        try {
          const publicResp = await axios.get(`${R2_PUBLIC_BASE}/DivLauncher/modpacks.json?t=${Date.now()}`, { timeout: 15000, signal });
          if (Array.isArray(publicResp.data)) {
            currentPacks = publicResp.data;
          }
        } catch (publicErr) {
          if (signal.aborted || isAbortError(publicErr)) throw publicErr;
          if (publicErr.response?.status !== 404) {
            throw err;
          }
        }
      }

      const existingIdx = currentPacks.findIndex(p => p.id === cleanId);
      const existingEntry = existingIdx > -1 ? currentPacks[existingIdx] : {};

      const officialEntry = {
        ...existingEntry,
        id: cleanId,
        name: (packName || pack.name || cleanId).trim(),
        titleColor: pack.titleColor || existingEntry.titleColor || '#ffffff',
        mcVersion: pack.mcVersion,
        loaderType: pack.loaderType,
        loaderVersion: pack.loaderVersion || existingEntry.loaderVersion || 'latest',
        packVersion: version || pack.packVersion || existingEntry.packVersion || '1.0.0',
        clientDir: existingEntry.clientDir || `.${cleanId}-client`,
        serverDir: existingEntry.serverDir || `.${cleanId}-server`,
        bgImage: resolvedMedia.bgImage || existingEntry.bgImage || '',
        bgVideo: resolvedMedia.bgVideo || existingEntry.bgVideo || '',
        icon: resolvedMedia.icon || existingEntry.icon || 'fa-solid fa-cube',
        logo: resolvedMedia.logo || existingEntry.logo || '',
        useZip: false,
        packZipUrl: '',
        modsJsonUrl,
        filesManifestUrl
      };

      if (description !== undefined && String(description).trim()) {
        officialEntry.description = String(description).trim();
      } else if (pack.description) {
        officialEntry.description = pack.description;
      }
      if (pack.installerUrl) officialEntry.installerUrl = pack.installerUrl;
      if (pack.installerName) officialEntry.installerName = pack.installerName;
      if (pack.forgeUrl) officialEntry.forgeUrl = pack.forgeUrl;
      if (pack.forgeInstallerName) officialEntry.forgeInstallerName = pack.forgeInstallerName;

      if (
        officialEntry.loaderType &&
        officialEntry.loaderType !== 'vanilla' &&
        (!officialEntry.installerUrl && !officialEntry.forgeUrl)
      ) {
        try {
          await resolveLoaderDetails(officialEntry);
        } catch (loaderErr) {
          sysLog(`[promote-pack-to-r2] resolveLoaderDetails warning for ${cleanId}: ${loaderErr.message}`);
        }
      }

      if (existingIdx > -1) {
        currentPacks[existingIdx] = officialEntry;
      } else {
        currentPacks.push(officialEntry);
      }

      currentTarget = 'PUT DivLauncher/modpacks.json';
      try {
        await withR2Retry(
          () => axios.put(`${AUTH_SERVER}/api/admin/r2/mods-json`, currentPacks, {
            params: { key: 'DivLauncher/modpacks.json' },
            headers: {
              Authorization: `Bearer ${token}`,
              'Content-Type': 'application/json'
            },
            signal
          }),
          { retries: 3, baseDelayMs: 600, signal, label: 'promote PUT DivLauncher/modpacks.json' }
        );
      } catch (err) {
        if (signal.aborted || isAbortError(err)) throw err;
        const status = err.response?.status;
        if (status === 400 || status === 401 || status === 403) throw err;
        sysLog(`[promote-pack-to-r2] PUT /api/admin/r2/mods-json failed for modpacks.json (${extractHttpErrorMessage(err)}), falling back to uploadBufferToR2WithFallback`);
        await uploadBufferToR2WithFallback(Buffer.from(JSON.stringify(currentPacks, null, 2), 'utf8'), 'DivLauncher/modpacks.json', 'application/json', token, { signal, retries: 3 });
      }

      emitPromote({
        stage: 'updating_catalog',
        current: 1,
        total: 1,
        percent: 100,
        skippedCount: reusedEntries.length,
        text: 'Сборка успешно опубликована!'
      });

      return {
        success: true,
        officialId: cleanId,
        uploadedCount: uploadedEntries.length,
        skippedCount: reusedEntries.length,
        modsCount: modsUrls.length,
        filesCount: allEntries.length,
        officialEntry
      };
    } catch (err) {
      if (signal.aborted || isAbortError(err)) {
        return { success: false, canceled: true, error: 'Отменено' };
      }
      const detail = extractHttpErrorMessage(err);
      const stageLabel = currentTarget ? `${currentStage}: ${currentTarget}` : currentStage;
      sysLog(`[promote-pack-to-r2] error at [${stageLabel}]: ${detail}`);
      return { success: false, stage: currentStage, target: currentTarget, error: `[${stageLabel}] ${detail}` };
    } finally {
      activePromote = null;
    }
  });

}

setupClient.getActiveSessionContext = getActiveSessionContext;

module.exports = setupClient;
