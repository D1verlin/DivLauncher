const { parentPort, workerData } = require('worker_threads');
const fs = require('fs');
const path = require('path');
const archiver = require('archiver');
const {
  normalizeRelPath,
  shouldPruneDir,
  shouldExcludeFile,
  isStoreOnlyFile,
} = require('./packFilter');

let canceled = false;
let settled = false;
let archive = null;
let output = null;

function postFinal(payload) {
  if (settled) return;
  settled = true;
  try {
    parentPort.postMessage(payload);
  } catch (_) {}
}

function handleCancel() {
  if (canceled) return;
  canceled = true;
  try {
    if (archive) archive.abort();
  } catch (_) {}
  try {
    if (output) output.destroy();
  } catch (_) {}
  postFinal({ type: 'canceled', success: false, canceled: true, error: 'Отменено' });
}

if (parentPort) {
  parentPort.on('message', (msg) => {
    if (msg && msg.type === 'cancel') {
      handleCancel();
    }
  });
}

try {
  const {
    clientPath,
    filePath,
    isOfficial = false,
    options = {},
    excludeRelPaths,
    divpackOverrideJson,
    extraFiles,
  } = workerData || {};

  if (!clientPath || !filePath) {
    throw new Error('clientPath or filePath is missing in workerData');
  }

  // Normalize excludeRelPaths into a Set of lowercase POSIX paths
  const excludeSet = new Set();
  if (excludeRelPaths) {
    const iterable = excludeRelPaths instanceof Set ? excludeRelPaths : Array.isArray(excludeRelPaths) ? excludeRelPaths : [];
    for (const p of iterable) {
      const norm = normalizeRelPath(p).toLowerCase();
      if (norm) excludeSet.add(norm);
    }
  }

  // Normalize selectedTopLevel into a Set of lowercase top-level entry names (if provided)
  let selectedTopLevelSet = null;
  if (options.selectedTopLevel !== undefined && options.selectedTopLevel !== null) {
    selectedTopLevelSet = new Set();
    const selIter = options.selectedTopLevel instanceof Set
      ? options.selectedTopLevel
      : Array.isArray(options.selectedTopLevel)
        ? options.selectedTopLevel
        : [];
    for (const item of selIter) {
      const norm = normalizeRelPath(String(item || '')).toLowerCase();
      if (norm) selectedTopLevelSet.add(norm.split('/')[0]);
    }
  }

  const filterOptions = {
    isOfficial: Boolean(isOfficial),
    includeSaves: Boolean(options.includeSaves),
    includeScreenshots: Boolean(options.includeScreenshots),
    includeResourcepacks: Boolean(options.includeResourcepacks),
    includeShaderpacks: Boolean(options.includeShaderpacks),
    forPromote: Boolean(options.forPromote),
    excludeRelPaths: excludeSet,
    ...(selectedTopLevelSet !== null ? { selectedTopLevel: selectedTopLevelSet } : {}),
  };

  const hasDivpackOverride = divpackOverrideJson !== undefined && divpackOverrideJson !== null;

  // Collect files with directory pruning BEFORE recursing
  const filesToArchive = [];
  const collectFiles = (dirPath, zipPrefix = '') => {
    if (canceled || !fs.existsSync(dirPath)) return;
    let items;
    try {
      items = fs.readdirSync(dirPath, { withFileTypes: true });
    } catch (_) {
      return;
    }
    for (const item of items) {
      if (canceled) return;
      const fullPath = path.join(dirPath, item.name);
      const relPath = normalizeRelPath(zipPrefix ? `${zipPrefix}/${item.name}` : item.name);
      if (!relPath) continue;

      if (item.isDirectory()) {
        if (shouldPruneDir(relPath, filterOptions)) {
          continue;
        }
        collectFiles(fullPath, relPath);
      } else if (item.isFile()) {
        if (hasDivpackOverride && relPath.toLowerCase() === 'divpack.json') {
          continue;
        }
        if (shouldExcludeFile(relPath, filterOptions)) {
          continue;
        }
        filesToArchive.push({ fullPath, relPath });
      }
    }
  };

  collectFiles(clientPath);

  // Merge explicit extraFiles (e.g. local UI media assets that may live outside clientPath)
  // Deduplicate by lowercase normalized relPath so we never produce duplicate ZIP entries.
  if (!canceled && Array.isArray(extraFiles) && extraFiles.length > 0) {
    const existingIndexByRel = new Map();
    for (let i = 0; i < filesToArchive.length; i++) {
      existingIndexByRel.set(filesToArchive[i].relPath.toLowerCase(), i);
    }
    for (const extra of extraFiles) {
      if (!extra || !extra.fullPath || !extra.relPath) continue;
      if (!fs.existsSync(extra.fullPath)) continue;
      const normRel = normalizeRelPath(extra.relPath);
      if (!normRel) continue;
      const key = normRel.toLowerCase();
      const idx = existingIndexByRel.get(key);
      if (idx !== undefined) {
        filesToArchive[idx] = { fullPath: extra.fullPath, relPath: normRel };
      } else {
        existingIndexByRel.set(key, filesToArchive.length);
        filesToArchive.push({ fullPath: extra.fullPath, relPath: normRel });
      }
    }
  }

  if (canceled) {
    handleCancel();
  } else {
    const totalEntries = filesToArchive.length + (hasDivpackOverride ? 1 : 0);
    let processedEntries = 0;
    let lastCurrentFile = '';
    let lastProgressSentAt = 0;

    output = fs.createWriteStream(filePath);
    archive = archiver('zip', {
      zlib: { level: 6 },
      forceZip64: true,
    });

    output.on('close', () => {
      if (canceled) {
        postFinal({ type: 'canceled', success: false, canceled: true, error: 'Отменено' });
        return;
      }
      postFinal({
        type: 'done',
        success: true,
        totalBytes: archive.pointer(),
        bundledCount: totalEntries,
      });
    });

    output.on('error', (err) => {
      if (canceled) return;
      postFinal({ type: 'error', success: false, error: err.message });
    });

    archive.on('warning', (err) => {
      if (canceled) return;
      if (err.code === 'ENOENT') {
        console.warn('Archiver warning:', err);
      } else {
        postFinal({ type: 'error', success: false, error: err.message });
      }
    });

    archive.on('error', (err) => {
      if (canceled) return;
      postFinal({ type: 'error', success: false, error: err.message });
    });

    archive.on('entry', (entryData) => {
      if (canceled) return;
      processedEntries++;
      lastCurrentFile = entryData && entryData.name ? entryData.name : lastCurrentFile;
    });

    archive.on('progress', (data) => {
      if (canceled) return;
      const now = Date.now();
      const totalBytes = data.fs.totalBytes || 0;
      const processedBytes = data.fs.processedBytes || 0;
      const current = data.entries.processed || processedEntries;
      const total = Math.max(totalEntries, data.entries.total || 0);

      let percent = 0;
      if (totalBytes > 0) {
        percent = Math.min(99, Math.round((processedBytes / totalBytes) * 100));
      } else if (total > 0) {
        percent = Math.min(99, Math.round((current / total) * 100));
      }

      if (now - lastProgressSentAt >= 60 || percent >= 99) {
        lastProgressSentAt = now;
        parentPort.postMessage({
          type: 'progress',
          stage: 'archiving',
          percent,
          progress: percent,
          currentFile: lastCurrentFile,
          current,
          total,
          processedBytes,
          totalBytes,
          entries: data.entries,
        });
      }
    });

    archive.pipe(output);

    if (hasDivpackOverride) {
      const jsonContent = typeof divpackOverrideJson === 'string'
        ? divpackOverrideJson
        : JSON.stringify(divpackOverrideJson, null, 2);
      archive.append(jsonContent, { name: 'divpack.json' });
    }

    for (const file of filesToArchive) {
      if (canceled) break;
      const store = isStoreOnlyFile(file.relPath);
      archive.file(file.fullPath, { name: file.relPath, store });
    }

    if (canceled) {
      handleCancel();
    } else {
      archive.finalize();
    }
  }
} catch (err) {
  if (!canceled) {
    postFinal({ type: 'error', success: false, error: err.message });
  }
}
