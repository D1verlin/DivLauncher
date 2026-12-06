const fs = require('fs');
const path = require('path');

const PACK_MEDIA_PROPS = ['bgImage', 'bgVideo', 'icon', 'logo'];

const OPTIONAL_CATEGORIES = ['saves', 'screenshots', 'resourcepacks', 'shaderpacks'];

// Hard-excluded engine, runtime, cache, and Minecraft assets directories.
// Never shown in the Export Picker and never exported or promoted.
// Note: custom pack UI media (icon/bgImage/bgVideo/logo) is bundled separately via extraFiles.
const ALWAYS_EXCLUDED_DIRS = new Set([
  // Minecraft engine / runtime / vanilla assets
  'versions',
  'libraries',
  'runtime',
  'natives',
  'bin',
  'assets',
  // Logs, crash reports, debug, temp
  'logs',
  'crash-reports',
  'debug',
  'temp',
  'downloads',
  'telemetry',
  // Loader & mod caches / generated data
  '.fabric',
  '.mixin.out',
  '.connector',
  '.cache',
  'cache',
  'cachedimages',
  'webcache',
  'webcache2',
  'customskinloader/caches',
]);

// Top-level entries checked ON by default in the Export Picker.
const DEFAULT_EXPORT_WHITELIST = new Set([
  // Dirs
  'mods',
  'config',
  'defaultconfigs',
  'kubejs',
  'scripts',
  'datapacks',
  'global_packs',
  'patchouli_books',
  'openloader',
  'paxi',
  // Files
  'options.txt',
  'servers.dat',
]);

const ALWAYS_EXCLUDED_FILES = new Set([
  '.divlauncher-sync.json',
  'divpack.json',
  'pack_version.txt',
  'patchouli_data.json',
  'usercache.json',
  'usernamecache.json',
  'realms_persistence.json',
  'launcher_accounts.json',
  'launcher_profiles.json',
  'command_history.txt',
  'update.zip',
  '.ds_store',
  'thumbs.db',
  'desktop.ini',
]);

const PROMOTE_BLOCKED_DIRS = new Set([
  'saves',
  'logs',
  'screenshots',
  'crash-reports',
  'backups',
]);

const PROMOTE_EXCLUDED_FILES = new Set([
  'divpack.json',
  'pack_version.txt',
  'servers.dat',
  'servers.dat_old',
  'customskinloader/customskinloader.json',
]);

const STORE_ONLY_EXTENSIONS = new Set([
  '.jar',
  '.zip',
  '.png',
  '.jpg',
  '.jpeg',
  '.webp',
  '.ogg',
  '.mp3',
  '.mp4',
  '.webm',
  '.gz',
  '.xz',
  '.7z',
]);

/**
 * Normalizes a relative path to forward slashes with no leading `./` or `/` and no trailing `/`.
 */
function normalizeRelPath(relPath) {
  if (typeof relPath !== 'string') return '';
  let norm = relPath.replace(/\\/g, '/').trim();
  while (norm.startsWith('./')) {
    norm = norm.slice(2);
  }
  norm = norm.replace(/^\/+/, '').replace(/\/+/g, '/').replace(/\/+$/, '');
  return norm;
}

/**
 * Returns true if the given top-level entry name should be checked ON by default in the Export Picker.
 */
function isDefaultExportEntry(name, isOfficial = false) {
  if (!name || typeof name !== 'string') return false;
  const lower = normalizeRelPath(name).toLowerCase();
  if (!lower) return false;
  if (isOfficial && (lower === 'mods' || lower === 'config')) {
    return false;
  }
  return DEFAULT_EXPORT_WHITELIST.has(lower);
}

/**
 * Normalizes options.selectedTopLevel (Array or Set of top-level entry names) into a lowercase Set.
 * Returns null if selectedTopLevel is not provided.
 */
function toSelectedTopLevelSet(selectedTopLevel) {
  if (selectedTopLevel === undefined || selectedTopLevel === null) return null;
  if (selectedTopLevel instanceof Set) {
    const out = new Set();
    for (const item of selectedTopLevel) {
      const norm = normalizeRelPath(String(item || '')).toLowerCase();
      if (norm) out.add(norm.split('/')[0]);
    }
    return out;
  }
  if (Array.isArray(selectedTopLevel)) {
    const out = new Set();
    for (const item of selectedTopLevel) {
      const norm = normalizeRelPath(String(item || '')).toLowerCase();
      if (norm) out.add(norm.split('/')[0]);
    }
    return out;
  }
  return null;
}

/**
 * Returns true if a normalized lowercase directory path matches backup/mod-junk patterns
 * (excluded for promote and default-unchecked in Export Picker).
 */
function isBackupOrJunkDir(lowerPath) {
  const segments = lowerPath.split('/');
  const top = segments[0];
  if (
    top === 'simplebackups' ||
    top === 'backups' ||
    /backup/i.test(top) ||
    top === 'xaero' ||
    top.startsWith('xaerowaypoints') ||
    top.startsWith('xaeroworldmap') ||
    top === 'journeymap' ||
    top === 'local' ||
    top.startsWith('scratch_') ||
    top === 'distant_horizons_server_data' ||
    top === 'replay_recordings'
  ) {
    return true;
  }
  for (let i = 1; i < segments.length; i++) {
    const seg = segments[i];
    if (seg === 'simplebackups' || seg === 'backups') return true;
  }
  return false;
}

/**
 * Returns true if the given relative directory path should be pruned (skipped before recursing).
 */
function shouldPruneDir(relPath, options = {}) {
  const norm = normalizeRelPath(relPath);
  if (!norm) return false;
  const lower = norm.toLowerCase();

  // Check exact match or nested prefix against ALWAYS_EXCLUDED_DIRS (hard-excluded engine/runtime/cache/assets)
  if (ALWAYS_EXCLUDED_DIRS.has(lower)) return true;
  for (const excluded of ALWAYS_EXCLUDED_DIRS) {
    if (lower.startsWith(`${excluded}/`)) return true;
  }

  // For official R2 promote: ALWAYS prune packSync.js blocked directories
  // (saves, logs, screenshots, crash-reports, backups) even if listed in selectedTopLevel.
  if (options.forPromote) {
    const topLevel = lower.split('/')[0];
    if (PROMOTE_BLOCKED_DIRS.has(topLevel)) {
      return true;
    }
  }

  // Explicit Export / Promote Picker allowlist: ONLY include top-level entries the user checked.
  const selectedSet = toSelectedTopLevelSet(options.selectedTopLevel);
  if (selectedSet !== null) {
    const topLevel = lower.split('/')[0];
    if (!selectedSet.has(topLevel)) return true;
    return false;
  }

  // Without explicit selectedTopLevel: exclude backup/mod-junk directories
  if (isBackupOrJunkDir(lower)) {
    return true;
  }

  if (options.forPromote) {
    // Blocked dirs already pruned above
    return false;
  }

  // Official pack export excludes mods & config (synced from server)
  if (options.isOfficial) {
    if (
      lower === 'mods' || lower.startsWith('mods/') ||
      lower === 'config' || lower.startsWith('config/')
    ) {
      return true;
    }
  }

  // Optional user categories (excluded unless explicitly enabled)
  if (!options.includeSaves && (lower === 'saves' || lower.startsWith('saves/'))) return true;
  if (!options.includeScreenshots && (lower === 'screenshots' || lower.startsWith('screenshots/'))) return true;
  if (!options.includeResourcepacks && (lower === 'resourcepacks' || lower.startsWith('resourcepacks/'))) return true;
  if (!options.includeShaderpacks && (lower === 'shaderpacks' || lower.startsWith('shaderpacks/'))) return true;

  return false;
}

/**
 * Returns true if the given relative file path should be excluded.
 */
function shouldExcludeFile(relPath, options = {}) {
  const norm = normalizeRelPath(relPath);
  if (!norm) return true;
  const lower = norm.toLowerCase();
  const segments = lower.split('/');

  // Explicit Export Picker allowlist: exclude any top-level entry not checked by user
  const selectedSet = toSelectedTopLevelSet(options.selectedTopLevel);
  if (selectedSet !== null) {
    if (!selectedSet.has(segments[0])) return true;
  }

  // Check parent directories for pruning
  for (let i = 1; i < segments.length; i++) {
    const parentPath = segments.slice(0, i).join('/');
    if (shouldPruneDir(parentPath, options)) {
      return true;
    }
  }

  const baseName = segments[segments.length - 1];

  // Always excluded exact files (by full relPath or basename)
  if (ALWAYS_EXCLUDED_FILES.has(lower) || ALWAYS_EXCLUDED_FILES.has(baseName)) {
    return true;
  }

  // Ephemeral / log / temp / crash / telemetry file patterns
  if (
    baseName.endsWith('.log') ||
    baseName.endsWith('.tmp') ||
    /^hs_err_pid\d+\.log$/i.test(baseName) ||
    /^win_event.*\.txt$/i.test(baseName)
  ) {
    return true;
  }

  if (options.forPromote) {
    if (PROMOTE_EXCLUDED_FILES.has(lower) || PROMOTE_EXCLUDED_FILES.has(baseName)) {
      return true;
    }
    if (baseName.endsWith('.disabled')) {
      return true;
    }
  }

  // Explicit exclusion set (e.g. Modrinth-matched remote files during smart export)
  if (options.excludeRelPaths) {
    if (options.excludeRelPaths instanceof Set) {
      if (options.excludeRelPaths.has(lower)) return true;
    } else if (Array.isArray(options.excludeRelPaths)) {
      if (options.excludeRelPaths.some((p) => normalizeRelPath(p).toLowerCase() === lower)) {
        return true;
      }
    }
  }

  return false;
}

/**
 * Returns true if the file is already compressed and should be stored without deflate re-compression.
 */
function isStoreOnlyFile(relPath) {
  const norm = normalizeRelPath(relPath);
  if (!norm) return false;
  const ext = path.posix.extname(norm).toLowerCase();
  return STORE_ONLY_EXTENSIONS.has(ext);
}

/**
 * Returns true if the asset reference is remote, inline data URI, or a FontAwesome icon class.
 */
function isRemoteOrInlineAsset(val) {
  if (!val || typeof val !== 'string') return false;
  const trimmed = val.trim();
  if (!trimmed) return false;
  const lower = trimmed.toLowerCase();
  return (
    lower.startsWith('http://') ||
    lower.startsWith('https://') ||
    lower.startsWith('data:') ||
    lower.startsWith('fa-') ||
    /^fa[srldb]?\s+fa-/i.test(trimmed)
  );
}

/**
 * Strips protocol prefixes (local-file://, file://), decodes percent-encoding,
 * and normalizes Windows drive prefixes (/C:/, C|/, C/...) into a filesystem path string.
 */
function decodeLocalAssetUrl(rawVal) {
  if (!rawVal || typeof rawVal !== 'string') return '';
  let stripped = rawVal.trim().replace(/^(?:local-file|file):\/\//i, '');
  let decoded = stripped;
  try {
    decoded = decodeURIComponent(stripped);
  } catch (_) {
    try {
      decoded = decodeURI(stripped);
    } catch (_) {}
  }

  // Normalize Windows drive prefixes just like src/main.js local-file:// handler
  if (/^\/[a-zA-Z][:|]/.test(decoded)) {
    decoded = decoded.slice(1);
  }
  decoded = decoded.replace(/^([a-zA-Z])\|/, '$1:');
  if (/^[a-zA-Z]\/[^:]/.test(decoded)) {
    decoded = `${decoded.charAt(0)}:/${decoded.slice(2)}`;
  }

  return decoded;
}

/**
 * Resolves a pack media reference (local-file://, file:///, raw absolute path, or relative assets/ path)
 * to an existing local file path on disk, checking clientPath/assets and fallback locations.
 * Returns null for remote/inline/FA references or if no matching file exists.
 */
function resolveLocalAssetPath(rawVal, clientPath = '', extraSearchDirs = []) {
  if (!rawVal || typeof rawVal !== 'string') return null;
  const trimmed = rawVal.trim();
  if (!trimmed || isRemoteOrInlineAsset(trimmed)) return null;

  const decodedFull = decodeLocalAssetUrl(trimmed);
  const rawStripped = trimmed.replace(/^(?:local-file|file):\/\//i, '');

  // Also prepare a version with query/hash stripped (for URLs like ...png?t=123),
  // while keeping the unstripped version first because filenames can contain '#'.
  const variants = [decodedFull];
  const noQueryOrHash = decodedFull.split(/[?#]/)[0];
  if (noQueryOrHash && noQueryOrHash !== decodedFull) {
    variants.push(noQueryOrHash);
  }

  const isExistingFile = (p) => {
    if (!p) return false;
    try {
      return fs.existsSync(p) && fs.statSync(p).isFile();
    } catch (_) {
      return false;
    }
  };

  const searchRoots = [];
  if (clientPath) searchRoots.push(clientPath);
  if (Array.isArray(extraSearchDirs)) {
    for (const d of extraSearchDirs) {
      if (d && !searchRoots.includes(d)) searchRoots.push(d);
    }
  }

  // 1. Relative paths inside clientPath / searchRoots (e.g. "assets/bg.png", "divpack_assets/icon.png")
  for (const variant of variants) {
    const cleanRel = variant.replace(/\\/g, '/').replace(/^\/+/, '');
    const looksAbsolute = /^[a-zA-Z]:\//.test(cleanRel) || variant.startsWith('/') || variant.startsWith('\\\\');
    if (!looksAbsolute && cleanRel) {
      for (const root of searchRoots) {
        const candidate = path.join(root, cleanRel);
        if (isExistingFile(candidate)) return path.resolve(candidate);
      }
    }
  }

  // 2. Direct path on disk (works for files inside OR outside clientPath)
  for (const variant of variants) {
    const normalized = path.normalize(variant);
    if (isExistingFile(normalized)) return path.resolve(normalized);
  }

  // 3. Fallback: look by basename inside <root>/assets and <root>/divpack_assets
  const baseNames = new Set();
  for (const variant of variants) {
    const bn = path.basename(variant.replace(/\\/g, '/'));
    if (bn && bn !== '.' && bn !== '..') baseNames.add(bn);
  }
  const rawBn = path.basename(rawStripped.replace(/\\/g, '/').split(/[?#]/)[0]);
  if (rawBn && rawBn !== '.' && rawBn !== '..') baseNames.add(rawBn);

  for (const root of searchRoots) {
    for (const bn of baseNames) {
      const inAssets = path.join(root, 'assets', bn);
      if (isExistingFile(inAssets)) return path.resolve(inAssets);
      const inDivpackAssets = path.join(root, 'divpack_assets', bn);
      if (isExistingFile(inDivpackAssets)) return path.resolve(inDivpackAssets);
    }
  }

  return null;
}

/**
 * Infers an appropriate HTTP Content-Type from a file path or R2 key.
 */
function inferContentType(filePathOrKey) {
  const ext = path.extname(String(filePathOrKey || '')).toLowerCase();
  switch (ext) {
    case '.png': return 'image/png';
    case '.jpg':
    case '.jpeg': return 'image/jpeg';
    case '.webp': return 'image/webp';
    case '.gif': return 'image/gif';
    case '.svg': return 'image/svg+xml';
    case '.ico': return 'image/x-icon';
    case '.bmp': return 'image/bmp';
    case '.avif': return 'image/avif';
    case '.mp4': return 'video/mp4';
    case '.webm': return 'video/webm';
    case '.mov': return 'video/quicktime';
    case '.ogg': return 'audio/ogg';
    case '.mp3': return 'audio/mpeg';
    case '.json': return 'application/json';
    case '.zip': return 'application/zip';
    case '.jar': return 'application/java-archive';
    case '.txt': return 'text/plain; charset=utf-8';
    default: return 'application/octet-stream';
  }
}

module.exports = {
  ALWAYS_EXCLUDED_DIRS,
  ALWAYS_EXCLUDED_FILES,
  PROMOTE_BLOCKED_DIRS,
  PROMOTE_EXCLUDED_FILES,
  DEFAULT_EXPORT_WHITELIST,
  OPTIONAL_CATEGORIES,
  STORE_ONLY_EXTENSIONS,
  PACK_MEDIA_PROPS,
  normalizeRelPath,
  isDefaultExportEntry,
  isBackupOrJunkDir,
  shouldPruneDir,
  shouldExcludeFile,
  isStoreOnlyFile,
  isRemoteOrInlineAsset,
  decodeLocalAssetUrl,
  resolveLocalAssetPath,
  inferContentType,
};
