export const DEFAULT_PACK_SETTINGS = {
  useCustomRam: false,
  ram: '4',
  minRam: '2',
  useCustomJava: false,
  javaPath: '',
  jvmArgs: '',
  useCustomWindow: false,
  width: '1280',
  height: '720',
  fullscreen: false,
  useCustomQuickPlay: false,
  playMode: 'host',
  serverIp: '',
};

export const JVM_PRESETS = [
  {
    id: 'default',
    labelRu: 'Стандартные',
    labelEn: 'Default',
    args: '',
  },
  {
    id: 'g1gc',
    labelRu: 'G1GC Оптимизация',
    labelEn: 'G1GC Optimized',
    args: '-XX:+UseG1GC -XX:+ParallelRefProcEnabled -XX:MaxGCPauseMillis=200 -XX:+UnlockExperimentalVMOptions -XX:+DisableExplicitGC -XX:G1NewSizePercent=30 -XX:G1MaxNewSizePercent=40 -XX:G1HeapRegionSize=8M -XX:G1ReservePercent=20 -XX:InitiatingHeapOccupancyPercent=15',
  },
  {
    id: 'zgc',
    labelRu: 'ZGC (Java 21+)',
    labelEn: 'ZGC (Java 21+)',
    args: '-XX:+UseZGC -XX:+ZGenerational -XX:+AlwaysPreTouch -XX:+DisableExplicitGC',
  },
];

function getStorageKey(packId) {
  return `pack_settings_${packId}`;
}

export function getPackSettings(packId) {
  if (!packId) return { ...DEFAULT_PACK_SETTINGS };
  try {
    const raw = localStorage.getItem(getStorageKey(packId));
    if (!raw) return { ...DEFAULT_PACK_SETTINGS };
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return { ...DEFAULT_PACK_SETTINGS };
    return { ...DEFAULT_PACK_SETTINGS, ...parsed };
  } catch {
    return { ...DEFAULT_PACK_SETTINGS };
  }
}

export function savePackSettings(packId, partial) {
  if (!packId) return { ...DEFAULT_PACK_SETTINGS };
  const current = getPackSettings(packId);
  const next = { ...current, ...partial };
  try {
    localStorage.setItem(getStorageKey(packId), JSON.stringify(next));
    window.dispatchEvent(new Event('settings-changed'));
  } catch (err) {
    console.error('Failed to save pack settings:', err);
  }
  return next;
}

export function resetPackSettings(packId) {
  if (!packId) return { ...DEFAULT_PACK_SETTINGS };
  try {
    localStorage.removeItem(getStorageKey(packId));
    window.dispatchEvent(new Event('settings-changed'));
  } catch (err) {
    console.error('Failed to reset pack settings:', err);
  }
  return { ...DEFAULT_PACK_SETTINGS };
}

export function getEffectivePackSettings(packId) {
  const packCfg = getPackSettings(packId);

  const globalRam = localStorage.getItem('launcher_ram') || '4';
  const globalJava = localStorage.getItem('launcher_client_java') || '';
  const globalWidth = localStorage.getItem('launcher_win_width') || '1280';
  const globalHeight = localStorage.getItem('launcher_win_height') || '720';
  const globalFullscreen = localStorage.getItem('launcher_fullscreen') === 'true';
  const globalPlayMode = localStorage.getItem('launcher_mode') || 'host';
  const globalServerIp = localStorage.getItem('launcher_server_ip') || '';

  const effectiveRam = packCfg.useCustomRam ? (String(packCfg.ram || globalRam)) : globalRam;
  const parsedMax = parseInt(effectiveRam, 10) || 4;
  const rawMin = packCfg.useCustomRam ? (parseInt(packCfg.minRam, 10) || 2) : 2;
  const clampedMin = Math.max(1, Math.min(rawMin, parsedMax));

  return {
    ram: String(parsedMax),
    minRam: String(clampedMin),
    javaPath: packCfg.useCustomJava ? (packCfg.javaPath || '') : globalJava,
    jvmArgs: (packCfg.jvmArgs || '').trim(),
    width: packCfg.useCustomWindow ? String(packCfg.width || globalWidth) : globalWidth,
    height: packCfg.useCustomWindow ? String(packCfg.height || globalHeight) : globalHeight,
    fullscreen: packCfg.useCustomWindow ? Boolean(packCfg.fullscreen) : globalFullscreen,
    playMode: packCfg.useCustomQuickPlay ? (packCfg.playMode || globalPlayMode) : globalPlayMode,
    serverIp: packCfg.useCustomQuickPlay ? (packCfg.serverIp || '') : globalServerIp,
    hasOverrides: Boolean(
      packCfg.useCustomRam ||
      packCfg.useCustomJava ||
      (packCfg.jvmArgs && packCfg.jvmArgs.trim()) ||
      packCfg.useCustomWindow ||
      packCfg.useCustomQuickPlay
    ),
  };
}
