const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const { pipeline } = require('stream/promises');
const axios = require('axios');

const BASELINE_FILENAME = '.divlauncher-sync.json';
const DEFAULT_CONCURRENCY = 5;
const USER_AGENT = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36';

const CLIENT_ONLY_MOD_KEYWORDS = [
  'embeddium',
  'rubidium',
  'entity_texture_features',
  'echo_compass',
  'crashassistant',
  'crash_assistant',
  'jei-',
  'journeymap',
  'oculus',
  'client'
];

const BLOCKED_PREFIXES = [
  'saves/',
  'logs/',
  'screenshots/',
  'crash-reports/',
  'backups/'
];

const BLOCKED_EXACT = new Set([
  'saves',
  'logs',
  'screenshots',
  'crash-reports',
  'backups',
  'customskinloader/customskinloader.json',
  BASELINE_FILENAME
]);

/**
 * Normalizes a relative file path to POSIX format ('/') and rejects unsafe paths.
 * Throws an Error on traversal, absolute paths, Windows drive letters, or null bytes.
 */
function normalizeRelPath(rawPath) {
  if (typeof rawPath !== 'string' || !rawPath.trim()) {
    throw new Error('Relative path must be a non-empty string');
  }
  if (rawPath.includes('\0')) {
    throw new Error(`Invalid null byte in path: ${rawPath}`);
  }

  let normalized = rawPath.replace(/\\/g, '/');

  if (normalized.startsWith('/') || /^[a-zA-Z]:/.test(normalized)) {
    throw new Error(`Absolute or drive-qualified path is not allowed: ${rawPath}`);
  }

  while (normalized.startsWith('./')) {
    normalized = normalized.slice(2);
  }

  normalized = normalized.replace(/\/+/g, '/').replace(/\/+$/, '');
  if (!normalized) {
    throw new Error(`Empty normalized path from: ${rawPath}`);
  }

  const segments = normalized.split('/');
  for (const seg of segments) {
    if (!seg || seg === '.' || seg === '..') {
      throw new Error(`Unsafe path segment "${seg}" in path: ${rawPath}`);
    }
  }

  return normalized;
}

/**
 * Resolves a normalized relative path inside rootDir and verifies it does not escape rootDir.
 */
function safeResolvePath(rootDir, relPath) {
  const norm = normalizeRelPath(relPath);
  const resolvedRoot = path.resolve(rootDir);
  const resolvedTarget = path.resolve(resolvedRoot, norm);
  const rel = path.relative(resolvedRoot, resolvedTarget);
  if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) {
    throw new Error(`Resolved path escapes root directory: ${relPath}`);
  }
  return resolvedTarget;
}

/**
 * Returns true if the relative path is in the sync blocklist (user saves, logs, CSL config, etc.)
 * or is invalid/unsafe.
 */
function isBlockedPath(relPath) {
  let norm;
  try {
    norm = normalizeRelPath(relPath);
  } catch {
    return true;
  }
  const lower = norm.toLowerCase();
  if (BLOCKED_EXACT.has(lower)) return true;
  return BLOCKED_PREFIXES.some((prefix) => lower.startsWith(prefix));
}

/**
 * Infers default sync policy from normalized relative path.
 * mods/** -> 'strict', everything else -> 'preserve'.
 */
function inferDefaultPolicy(relPath) {
  const norm = normalizeRelPath(relPath).toLowerCase();
  if (norm.startsWith('mods/')) return 'strict';
  return 'preserve';
}

/**
 * Infers default side from normalized relative path.
 * options.txt, shaderpacks/**, resourcepacks/** -> 'client'; everything else -> 'both'.
 */
function inferDefaultSide(relPath) {
  const norm = normalizeRelPath(relPath).toLowerCase();
  if (
    norm === 'options.txt' ||
    norm.startsWith('shaderpacks/') ||
    norm.startsWith('resourcepacks/')
  ) {
    return 'client';
  }
  return 'both';
}

function isClientOnlyModFilename(relPath) {
  const base = path.posix.basename(String(relPath || '')).toLowerCase();
  return CLIENT_ONLY_MOD_KEYWORDS.some((kw) => base.includes(kw));
}

function shouldIncludeForSide(entry, targetSide = 'client') {
  const side = entry.side || inferDefaultSide(entry.path);
  if (targetSide === 'server') {
    if (side !== 'server' && side !== 'both') return false;
    const lowerPath = entry.path.toLowerCase();
    if (lowerPath.startsWith('mods/') && entry.explicitSide !== 'server') {
      if (isClientOnlyModFilename(entry.path)) return false;
    }
    return true;
  }
  return side === 'client' || side === 'both';
}

/**
 * Merges files.json manifest and legacy mods.json URL array, deduplicating by normalized POSIX path.
 * files.json entries take precedence over legacy mods.json entries.
 */
function mergeManifests(filesManifest, modsUrls) {
  const byPath = new Map();

  if (Array.isArray(modsUrls)) {
    for (const rawUrl of modsUrls) {
      if (typeof rawUrl !== 'string' || !rawUrl.trim()) continue;
      const url = rawUrl.trim();
      let filename;
      try {
        const cleanUrl = url.split('?')[0].split('#')[0];
        filename = decodeURIComponent(cleanUrl.split('/').pop() || '');
      } catch {
        filename = url.split('/').pop() || '';
      }
      if (!filename) continue;
      let relPath;
      try {
        relPath = normalizeRelPath(`mods/${filename}`);
      } catch {
        continue;
      }
      if (isBlockedPath(relPath)) continue;
      byPath.set(relPath, {
        path: relPath,
        url,
        sha256: null,
        size: null,
        policy: 'strict',
        side: 'both',
        explicitSide: null,
        source: 'modsJson'
      });
    }
  }

  const rawFiles = filesManifest && Array.isArray(filesManifest.files) ? filesManifest.files : [];
  for (const item of rawFiles) {
    if (!item || typeof item !== 'object') continue;
    if (typeof item.path !== 'string' || typeof item.url !== 'string' || !item.url.trim()) continue;

    let relPath;
    try {
      relPath = normalizeRelPath(item.path);
    } catch {
      continue;
    }
    if (isBlockedPath(relPath)) continue;

    const policy = item.policy === 'strict' || item.policy === 'preserve'
      ? item.policy
      : inferDefaultPolicy(relPath);
    const explicitSide = item.side === 'client' || item.side === 'server' || item.side === 'both'
      ? item.side
      : null;
    const side = explicitSide || inferDefaultSide(relPath);
    const sha256 = typeof item.sha256 === 'string' && item.sha256.trim()
      ? item.sha256.trim().toLowerCase()
      : null;
    const size = typeof item.size === 'number' && Number.isFinite(item.size) && item.size >= 0
      ? item.size
      : null;

    byPath.set(relPath, {
      path: relPath,
      url: item.url.trim(),
      sha256,
      size,
      policy,
      side,
      explicitSide,
      source: 'filesManifest'
    });
  }

  return Array.from(byPath.values());
}

function appendCacheBust(url) {
  const sep = url.includes('?') ? '&' : '?';
  return `${url}${sep}t=${Date.now()}`;
}

async function loadPackManifest(pack, { targetSide = 'client', timeout = 30000 } = {}) {
  const hasFilesUrl = Boolean(pack && pack.filesManifestUrl);
  const hasModsUrl = Boolean(pack && pack.modsJsonUrl);
  if (!hasFilesUrl && !hasModsUrl) {
    return { hasManifest: false, entries: [], allEntries: [] };
  }

  let filesManifest = null;
  let modsUrls = null;

  if (hasFilesUrl) {
    try {
      const res = await axios.get(appendCacheBust(pack.filesManifestUrl), {
        timeout,
        headers: { 'User-Agent': USER_AGENT },
        proxy: false
      });
      if (res.data && typeof res.data === 'object') {
        filesManifest = res.data;
      }
    } catch (err) {
      const status = err.response && err.response.status;
      if (status === 404 && hasModsUrl) {
        filesManifest = null;
      } else {
        const statusInfo = status ? `HTTP ${status}` : err.message;
        throw new Error(`Не удалось получить манифест файлов (${pack.filesManifestUrl}): ${statusInfo}`);
      }
    }
  }

  if (hasModsUrl) {
    try {
      const res = await axios.get(appendCacheBust(pack.modsJsonUrl), {
        timeout,
        headers: { 'User-Agent': USER_AGENT },
        proxy: false
      });
      if (Array.isArray(res.data)) {
        modsUrls = res.data;
      }
    } catch (err) {
      if (!filesManifest) {
        const status = err.response && err.response.status;
        const statusInfo = status ? `HTTP ${status}` : err.message;
        throw new Error(`Не удалось получить список модов (${pack.modsJsonUrl}): ${statusInfo}`);
      }
    }
  }

  const allEntries = mergeManifests(filesManifest, modsUrls);
  const entries = allEntries.filter((entry) => shouldIncludeForSide(entry, targetSide));

  return { hasManifest: true, entries, allEntries };
}

function computeFileSha256(filePath) {
  return new Promise((resolve, reject) => {
    const hash = crypto.createHash('sha256');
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

function readBaseline(rootDir) {
  const baselinePath = path.join(rootDir, BASELINE_FILENAME);
  try {
    if (fs.existsSync(baselinePath)) {
      const parsed = JSON.parse(fs.readFileSync(baselinePath, 'utf8'));
      if (parsed && typeof parsed === 'object' && parsed.files && typeof parsed.files === 'object') {
        return { version: 1, files: { ...parsed.files } };
      }
    }
  } catch {
    // Ignore corrupted baseline; will be rebuilt cleanly
  }
  return { version: 1, files: {} };
}

function writeBaseline(rootDir, baseline) {
  if (!fs.existsSync(rootDir)) {
    fs.mkdirSync(rootDir, { recursive: true });
  }
  const baselinePath = path.join(rootDir, BASELINE_FILENAME);
  const tmpPath = `${baselinePath}.${process.pid}.${Date.now()}.tmp`;
  const payload = {
    version: 1,
    files: baseline && baseline.files ? baseline.files : {}
  };
  fs.writeFileSync(tmpPath, JSON.stringify(payload, null, 2), 'utf8');
  try {
    fs.renameSync(tmpPath, baselinePath);
  } catch {
    try {
      if (fs.existsSync(baselinePath)) fs.unlinkSync(baselinePath);
      fs.renameSync(tmpPath, baselinePath);
    } catch (err) {
      try { if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath); } catch {}
      throw err;
    }
  }
}

/**
 * Encodes each path segment of a raw HTTP(S) URL using encodeURIComponent.
 * Used as a 404 fallback for manifests published with unencoded R2 keys
 * containing literal '%2B', '%20', '%5B', '#', '?', etc.
 */
function encodeRawUrlPathSegments(rawUrl) {
  if (typeof rawUrl !== 'string') return rawUrl;
  const match = rawUrl.match(/^(https?:\/\/[^/]+)\/(.+)$/i);
  if (!match) return rawUrl;
  const [, origin, rawPath] = match;
  const encodedPath = rawPath
    .split('/')
    .map((segment) => encodeURIComponent(segment))
    .join('/');
  return `${origin}/${encodedPath}`;
}

async function downloadFileAtomicOnce(url, destPath, expectedSha256 = null) {
  const parentDir = path.dirname(destPath);
  if (!fs.existsSync(parentDir)) {
    fs.mkdirSync(parentDir, { recursive: true });
  }

  const tmpPath = `${destPath}.${process.pid}.${Date.now()}.${Math.random().toString(36).slice(2, 8)}.tmp`;
  const hash = crypto.createHash('sha256');
  let bytesWritten = 0;

  try {
    const response = await axios({
      method: 'GET',
      url,
      responseType: 'stream',
      timeout: 45000,
      headers: { 'User-Agent': USER_AGENT },
      proxy: false
    });

    response.data.on('data', (chunk) => {
      hash.update(chunk);
      bytesWritten += chunk.length;
    });

    const writer = fs.createWriteStream(tmpPath);
    await pipeline(response.data, writer);

    const actualSha256 = hash.digest('hex');
    if (expectedSha256 && actualSha256 !== expectedSha256.toLowerCase()) {
      throw new Error(`SHA-256 mismatch (expected ${expectedSha256.slice(0, 12)}, got ${actualSha256.slice(0, 12)})`);
    }

    try {
      await fs.promises.rename(tmpPath, destPath);
    } catch {
      if (fs.existsSync(destPath)) {
        await fs.promises.unlink(destPath);
      }
      await fs.promises.rename(tmpPath, destPath);
    }

    return { sha256: actualSha256, size: bytesWritten };
  } catch (err) {
    try {
      if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath);
    } catch {}
    throw err;
  }
}

async function downloadFileAtomic(url, destPath, expectedSha256 = null, relPath = null) {
  try {
    return await downloadFileAtomicOnce(url, destPath, expectedSha256);
  } catch (err) {
    const status = err && err.response && err.response.status;
    if (status === 404) {
      const encodedUrl = encodeRawUrlPathSegments(url);
      if (encodedUrl && encodedUrl !== url) {
        try {
          return await downloadFileAtomicOnce(encodedUrl, destPath, expectedSha256);
        } catch (retryErr) {
          const retryStatus = retryErr && retryErr.response && retryErr.response.status;
          const statusPart = retryStatus ? `HTTP ${retryStatus}` : (retryErr.code || retryErr.message);
          const label = relPath ? `${relPath} (${url})` : url;
          const wrapped = new Error(`Не удалось скачать файл ${label}: ${statusPart}`);
          wrapped.status = retryStatus || status;
          wrapped.url = url;
          wrapped.relPath = relPath;
          wrapped.cause = retryErr;
          throw wrapped;
        }
      }
    }
    const statusPart = status ? `HTTP ${status}` : (err.code || err.message);
    const label = relPath ? `${relPath} (${url})` : url;
    const wrapped = new Error(`Не удалось скачать файл ${label}: ${statusPart}`);
    wrapped.status = status;
    wrapped.url = url;
    wrapped.relPath = relPath;
    wrapped.cause = err;
    throw wrapped;
  }
}

async function runWithConcurrency(items, concurrency, workerFn) {
  if (!items.length) return [];
  const limit = Math.max(1, Math.min(concurrency || DEFAULT_CONCURRENCY, items.length));
  const results = new Array(items.length);
  let nextIndex = 0;

  async function worker() {
    while (true) {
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

function getUnexpectedModFiles(rootDir, entries, hasModsManifest) {
  const modsDir = path.join(rootDir, 'mods');
  if (!fs.existsSync(modsDir)) return [];

  const managesMods = hasModsManifest || entries.some((e) => e.path.toLowerCase().startsWith('mods/'));
  if (!managesMods) return [];

  const expectedModNames = new Set();
  for (const entry of entries) {
    if (entry.path.toLowerCase().startsWith('mods/')) {
      const sub = entry.path.slice('mods/'.length);
      if (!sub.includes('/')) {
        expectedModNames.add(sub);
      }
    }
  }

  const unexpected = [];
  for (const file of fs.readdirSync(modsDir)) {
    if (!file.toLowerCase().endsWith('.jar')) continue;
    if (!expectedModNames.has(file)) {
      unexpected.push(`mods/${file}`);
    }
  }
  return unexpected;
}

/**
 * Synchronizes an official modpack using Option A smart baseline semantics.
 */
async function syncOfficialPack(pack, rootDir, { targetSide = 'client', onProgress, concurrency = DEFAULT_CONCURRENCY } = {}) {
  const emit = (payload) => {
    if (typeof onProgress === 'function') {
      try { onProgress(payload); } catch {}
    }
  };

  emit({ phase: 'sync', current: 0, total: 0, percent: 0, detail: 'Загрузка манифеста сборки...' });
  const { hasManifest, entries } = await loadPackManifest(pack, { targetSide });
  if (!hasManifest) {
    return { synced: false, downloaded: 0, updated: 0, deleted: 0, preserved: 0, total: 0 };
  }

  if (!fs.existsSync(rootDir)) {
    fs.mkdirSync(rootDir, { recursive: true });
  }

  const baseline = readBaseline(rootDir);
  const toDownload = [];
  let preservedCount = 0;

  // 1. Delete unexpected strict .jar files in mods/
  const unexpectedMods = getUnexpectedModFiles(rootDir, entries, Boolean(pack.modsJsonUrl));
  let deletedCount = 0;
  for (const relPath of unexpectedMods) {
    try {
      const absPath = safeResolvePath(rootDir, relPath);
      if (fs.existsSync(absPath)) {
        fs.unlinkSync(absPath);
        deletedCount++;
      }
      delete baseline.files[relPath];
    } catch {
      // Non-fatal cleanup error
    }
  }

  // 2. Scan manifest entries and decide actions
  const totalScan = entries.length;
  for (let i = 0; i < entries.length; i++) {
    const entry = entries[i];
    const absPath = safeResolvePath(rootDir, entry.path);
    const exists = fs.existsSync(absPath);

    if (entry.policy === 'strict') {
      if (!exists) {
        toDownload.push({ entry, absPath, reason: 'missing' });
      } else if (entry.sha256) {
        const localSha256 = await computeFileSha256(absPath);
        if (localSha256 !== entry.sha256) {
          toDownload.push({ entry, absPath, reason: 'corrupted' });
        } else {
          const stat = fs.statSync(absPath);
          baseline.files[entry.path] = { sha256: localSha256, size: stat.size, policy: 'strict' };
        }
      }
    } else {
      // preserve policy
      if (!exists) {
        toDownload.push({ entry, absPath, reason: 'missing' });
      } else {
        const stat = fs.statSync(absPath);
        const localSha256 = await computeFileSha256(absPath);
        const base = baseline.files[entry.path];

        if (entry.sha256 && localSha256 === entry.sha256) {
          baseline.files[entry.path] = { sha256: localSha256, size: stat.size, policy: 'preserve' };
        } else if (
          base &&
          base.sha256 &&
          localSha256 === base.sha256 &&
          entry.sha256 &&
          entry.sha256 !== base.sha256
        ) {
          toDownload.push({ entry, absPath, reason: 'update' });
        } else {
          // User modified locally or pre-existing file without baseline -> preserve
          preservedCount++;
        }
      }
    }

    if (totalScan > 0 && (i % 10 === 0 || i === totalScan - 1)) {
      const scanPct = Math.round(((i + 1) / totalScan) * (toDownload.length > 0 ? 15 : 100));
      emit({
        phase: 'sync',
        current: i + 1,
        total: totalScan,
        percent: scanPct,
        detail: `Проверка файлов (${i + 1}/${totalScan})...`
      });
    }
  }

  // 3. Download missing/corrupted/updated files with bounded concurrency
  let downloadedCount = 0;
  let updatedCount = 0;
  let completedDownloads = 0;
  const totalDownloads = toDownload.length;

  if (totalDownloads > 0) {
    await runWithConcurrency(toDownload, concurrency, async ({ entry, absPath, reason }) => {
      const result = await downloadFileAtomic(entry.url, absPath, entry.sha256, entry.path);
      baseline.files[entry.path] = {
        sha256: result.sha256,
        size: result.size,
        policy: entry.policy
      };
      if (reason === 'update') {
        updatedCount++;
      } else {
        downloadedCount++;
      }
      completedDownloads++;
      const pct = Math.round((completedDownloads / totalDownloads) * 100);
      emit({
        phase: 'sync',
        current: completedDownloads,
        total: totalDownloads,
        percent: pct,
        detail: `Файл ${completedDownloads}/${totalDownloads}: ${path.posix.basename(entry.path)}`
      });
    });
  }

  writeBaseline(rootDir, baseline);

  return {
    synced: true,
    downloaded: downloadedCount,
    updated: updatedCount,
    deleted: deletedCount,
    preserved: preservedCount,
    total: entries.length
  };
}

/**
 * Read-only integrity scan of an official modpack.
 */
async function checkPackIntegrity(pack, rootDir, { targetSide = 'client', onProgress } = {}) {
  const emit = (payload) => {
    if (typeof onProgress === 'function') {
      try { onProgress(payload); } catch {}
    }
  };

  emit({ phase: 'scan', current: 0, total: 0, percent: 0, detail: 'Загрузка манифеста сборки...' });
  const { hasManifest, entries } = await loadPackManifest(pack, { targetSide });
  if (!hasManifest) {
    return {
      totalCount: 0,
      okCount: 0,
      missing: [],
      corrupted: [],
      unexpectedStrict: [],
      modifiedPreserve: [],
      hasManifest: false
    };
  }

  const missing = [];
  const corrupted = [];
  const modifiedPreserve = [];
  let okCount = 0;
  const total = entries.length;

  for (let i = 0; i < total; i++) {
    const entry = entries[i];
    const absPath = safeResolvePath(rootDir, entry.path);
    const exists = fs.existsSync(absPath);

    if (!exists) {
      missing.push({
        path: entry.path,
        size: entry.size,
        policy: entry.policy,
        sha256: entry.sha256
      });
    } else {
      const stat = fs.statSync(absPath);
      if (entry.sha256) {
        const localSha256 = await computeFileSha256(absPath);
        if (localSha256 === entry.sha256) {
          okCount++;
        } else if (entry.policy === 'strict') {
          corrupted.push({
            path: entry.path,
            size: entry.size,
            localSize: stat.size,
            policy: entry.policy,
            sha256: entry.sha256,
            localSha256
          });
        } else {
          modifiedPreserve.push({
            path: entry.path,
            size: entry.size,
            localSize: stat.size,
            policy: entry.policy,
            sha256: entry.sha256,
            localSha256
          });
        }
      } else if (entry.size !== null && stat.size !== entry.size) {
        if (entry.policy === 'strict') {
          corrupted.push({
            path: entry.path,
            size: entry.size,
            localSize: stat.size,
            policy: entry.policy,
            sha256: null,
            localSha256: null
          });
        } else {
          modifiedPreserve.push({
            path: entry.path,
            size: entry.size,
            localSize: stat.size,
            policy: entry.policy,
            sha256: null,
            localSha256: null
          });
        }
      } else {
        okCount++;
      }
    }

    const percent = total > 0 ? Math.round(((i + 1) / total) * 100) : 100;
    emit({
      phase: 'scan',
      current: i + 1,
      total,
      percent,
      detail: entry.path
    });
  }

  const unexpectedStrict = getUnexpectedModFiles(rootDir, entries, Boolean(pack.modsJsonUrl));

  return {
    totalCount: total,
    okCount,
    missing,
    corrupted,
    unexpectedStrict,
    modifiedPreserve,
    hasManifest: true
  };
}

/**
 * Repairs an official modpack based on user selection.
 * Restores missing/corrupted and deletes unexpectedStrict if fixRequired=true,
 * and overwrites ONLY modifiedPreserve paths explicitly listed in restoreModifiedPaths.
 */
async function repairPackIntegrity(
  pack,
  rootDir,
  {
    fixRequired = true,
    restoreModifiedPaths = [],
    targetSide = 'client',
    onProgress,
    concurrency = DEFAULT_CONCURRENCY
  } = {}
) {
  const emit = (payload) => {
    if (typeof onProgress === 'function') {
      try { onProgress(payload); } catch {}
    }
  };

  emit({ phase: 'repair', current: 0, total: 0, percent: 0, detail: 'Подготовка к восстановлению...' });
  const { hasManifest, entries } = await loadPackManifest(pack, { targetSide });
  if (!hasManifest) {
    return { repairedCount: 0, deletedCount: 0, failed: [] };
  }

  if (!fs.existsSync(rootDir)) {
    fs.mkdirSync(rootDir, { recursive: true });
  }

  const entryMap = new Map(entries.map((e) => [e.path, e]));
  const report = await checkPackIntegrity(pack, rootDir, { targetSide });

  const downloadSet = new Map();
  if (fixRequired) {
    for (const item of [...report.missing, ...report.corrupted]) {
      const entry = entryMap.get(item.path);
      if (entry) downloadSet.set(entry.path, entry);
    }
  }

  if (Array.isArray(restoreModifiedPaths)) {
    for (const rawPath of restoreModifiedPaths) {
      let norm;
      try {
        norm = normalizeRelPath(rawPath);
      } catch {
        continue;
      }
      const entry = entryMap.get(norm);
      if (entry) downloadSet.set(entry.path, entry);
    }
  }

  const toDownload = Array.from(downloadSet.values());
  const toDelete = fixRequired ? report.unexpectedStrict : [];
  const totalOps = toDownload.length + toDelete.length;

  const baseline = readBaseline(rootDir);
  let repairedCount = 0;
  let deletedCount = 0;
  let completedOps = 0;
  const failed = [];

  for (const relPath of toDelete) {
    try {
      const absPath = safeResolvePath(rootDir, relPath);
      if (fs.existsSync(absPath)) {
        fs.unlinkSync(absPath);
        deletedCount++;
      }
      delete baseline.files[relPath];
    } catch (err) {
      failed.push({ path: relPath, error: err.message });
    }
    completedOps++;
    emit({
      phase: 'repair',
      current: completedOps,
      total: totalOps,
      percent: totalOps > 0 ? Math.round((completedOps / totalOps) * 100) : 100,
      detail: `Удаление: ${relPath}`
    });
  }

  await runWithConcurrency(toDownload, concurrency, async (entry) => {
    try {
      const absPath = safeResolvePath(rootDir, entry.path);
      const res = await downloadFileAtomic(entry.url, absPath, entry.sha256, entry.path);
      baseline.files[entry.path] = {
        sha256: res.sha256,
        size: res.size,
        policy: entry.policy
      };
      repairedCount++;
    } catch (err) {
      failed.push({ path: entry.path, error: err.message });
    } finally {
      completedOps++;
      emit({
        phase: 'repair',
        current: completedOps,
        total: totalOps,
        percent: totalOps > 0 ? Math.round((completedOps / totalOps) * 100) : 100,
        detail: `Восстановление: ${entry.path}`
      });
    }
  });

  writeBaseline(rootDir, baseline);

  return { repairedCount, deletedCount, failed };
}

module.exports = {
  BASELINE_FILENAME,
  CLIENT_ONLY_MOD_KEYWORDS,
  BLOCKED_PREFIXES,
  normalizeRelPath,
  safeResolvePath,
  isBlockedPath,
  inferDefaultPolicy,
  inferDefaultSide,
  isClientOnlyModFilename,
  shouldIncludeForSide,
  mergeManifests,
  loadPackManifest,
  computeFileSha256,
  readBaseline,
  writeBaseline,
  downloadFileAtomic,
  syncOfficialPack,
  checkPackIntegrity,
  repairPackIntegrity
};
