export const DEFAULT_BG = "https://images.unsplash.com/photo-1618005182384-a83a8bd57fbe?q=80&w=1280";

function encodeLocalPathForUrl(rawPath) {
  const normalized = String(rawPath || '').replace(/\\/g, '/');
  return normalized
    .split('/')
    .map((segment, idx) => {
      // Preserve Windows drive letter (e.g. "C:") at start (or after leading slash)
      if ((idx === 0 || idx === 1) && /^[a-zA-Z]:$/.test(segment)) {
        return segment;
      }
      let decoded = segment;
      try {
        decoded = decodeURIComponent(segment);
      } catch (_) {}
      return encodeURIComponent(decoded).replace(/'/g, '%27');
    })
    .join('/');
}

export const getSafeBgUrl = (url) => {
  if (!url || typeof url !== 'string') return '';
  const trimmed = url.trim();
  if (!trimmed) return '';
  if (
    trimmed.startsWith('http://') ||
    trimmed.startsWith('https://') ||
    trimmed.startsWith('data:') ||
    trimmed.startsWith('assets/')
  ) {
    return trimmed;
  }
  if (trimmed.startsWith('file://') || trimmed.startsWith('local-file://')) {
    const stripped = trimmed.replace(/^(?:local-file|file):\/\//i, '');
    return `local-file://${encodeLocalPathForUrl(stripped)}`;
  }
  return `local-file://${encodeLocalPathForUrl(trimmed)}`;
};

export const toDisplayUrl = (url) => {
  if (!url || typeof url !== 'string') return '';
  if (url.startsWith('local-file://')) {
    return url.replace('local-file://', '');
  }
  return url;
};

export const getFilePath = (file) => {
  if (!file) return '';
  if (window.electronAPI && typeof window.electronAPI.getPathForFile === 'function') {
    const p = window.electronAPI.getPathForFile(file);
    if (p && typeof p === 'string') return p.replace(/\\/g, '/');
  }
  if (file.path && typeof file.path === 'string') {
    return file.path.replace(/\\/g, '/');
  }
  return '';
};

export const getAvatarUrl = (url) => {
  if (!url || typeof url !== 'string') return '';
  if (url.startsWith('http://') || url.startsWith('https://') || url.startsWith('data:')) {
    return url;
  }
  const AUTH_SERVER = 'https://mcauth.diverlin.ru';
  const clean = url.startsWith('/') ? url : `/${url}`;
  return `${AUTH_SERVER}${clean}`;
};
