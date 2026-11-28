export const ACCENT_PRESETS = [
  { id: 'mono',    labelRu: 'Монохром',  labelEn: 'Mono',    swatch: '#f4f4f6' },
  { id: 'cobalt',  labelRu: 'Кобальт',   labelEn: 'Cobalt',  swatch: '#3b82f6' },
  { id: 'emerald', labelRu: 'Изумруд',   labelEn: 'Emerald', swatch: '#10b981' },
  { id: 'amber',   labelRu: 'Янтарь',    labelEn: 'Amber',   swatch: '#f59e0b' },
  { id: 'rose',    labelRu: 'Роза',      labelEn: 'Rose',    swatch: '#f43f5e' },
  { id: 'violet',  labelRu: 'Фиолет',    labelEn: 'Violet',  swatch: '#8b5cf6' },
  { id: 'sunset',  labelRu: 'Закат',     labelEn: 'Sunset',  swatch: '#f97316' },
];

const VALID_IDS = new Set(ACCENT_PRESETS.map(p => p.id));

const LEGACY_HEX_MAP = {
  '#3b82f6': 'cobalt',
  '#10b981': 'emerald',
  '#f59e0b': 'amber',
  '#f43f5e': 'rose',
  '#ef4444': 'rose',
  '#8b5cf6': 'violet',
  '#a78bfa': 'violet',
  '#6366f1': 'violet',
  '#f97316': 'sunset',
  '#ffffff': 'mono',
  '#f4f4f6': 'mono',
};

export function resolveAccentPreset(raw) {
  if (!raw) return 'mono';
  const normalized = String(raw).trim().toLowerCase();
  if (VALID_IDS.has(normalized)) return normalized;
  if (LEGACY_HEX_MAP[normalized]) return LEGACY_HEX_MAP[normalized];
  return 'mono';
}

export function getSavedAccentPreset() {
  const savedPreset = localStorage.getItem('launcher_accent_preset');
  if (savedPreset && VALID_IDS.has(savedPreset)) return savedPreset;
  const legacyHex = localStorage.getItem('launcher_accent_color');
  if (legacyHex) return resolveAccentPreset(legacyHex);
  return 'mono';
}

export function applyAccentPreset(presetId) {
  const id = resolveAccentPreset(presetId);
  const preset = ACCENT_PRESETS.find(p => p.id === id) || ACCENT_PRESETS[0];
  document.documentElement.setAttribute('data-theme', 'dark');
  document.documentElement.setAttribute('data-accent', id);
  localStorage.setItem('launcher_accent_preset', id);
  localStorage.setItem('launcher_accent_color', preset.swatch);
  return id;
}

export const DEFAULT_BG_DIM = 50;

export const PACK_TITLE_EFFECTS = [
  { id: 'blur',      labelRu: 'Размытие',    labelEn: 'Blur Text',      tag: 'dv-blur-text' },
  { id: 'split',     labelRu: 'Появление',   labelEn: 'Split Text',     tag: 'dv-split-text' },
  { id: 'shiny',     labelRu: 'Блик',        labelEn: 'Shiny Text',     tag: 'dv-shiny-text' },
  { id: 'decrypted', labelRu: 'Дешифровка',  labelEn: 'Decrypted Text', tag: 'dv-decrypted-text' },
  { id: 'rolling',   labelRu: 'Прокрутка',   labelEn: 'Rolling Text',   tag: 'dv-rolling-text' },
  { id: 'echo',      labelRu: 'Эхо-глубина', labelEn: 'Echo Depth',     tag: 'dv-echo-text' },
  { id: 'pressure',  labelRu: 'Волна',       labelEn: 'Text Pressure',  tag: 'dv-text-pressure' },
];

const VALID_TITLE_EFFECTS = new Set(PACK_TITLE_EFFECTS.map(e => e.id));
export const DEFAULT_PACK_TITLE_EFFECT = 'blur';

export function resolvePackTitleEffect(raw) {
  if (!raw) return DEFAULT_PACK_TITLE_EFFECT;
  const normalized = String(raw).trim().toLowerCase();
  return VALID_TITLE_EFFECTS.has(normalized) ? normalized : DEFAULT_PACK_TITLE_EFFECT;
}

export function getSavedPackTitleEffect() {
  return resolvePackTitleEffect(localStorage.getItem('launcher_pack_title_effect'));
}

export function applyPackTitleEffect(effectId) {
  const id = resolvePackTitleEffect(effectId);
  localStorage.setItem('launcher_pack_title_effect', id);
  return id;
}

export function clampBgDim(raw) {
  if (raw === null || raw === undefined || raw === '') return DEFAULT_BG_DIM;
  const num = Number(raw);
  if (Number.isNaN(num)) return DEFAULT_BG_DIM;
  return Math.max(0, Math.min(100, Math.round(num)));
}

export function getSavedBgDim() {
  return clampBgDim(localStorage.getItem('launcher_bg_dim'));
}

export function applyBgDim(percent) {
  const dim = clampBgDim(percent);
  const alpha = (dim / 100).toFixed(2);
  document.documentElement.style.setProperty(
    '--dl-scrim',
    `linear-gradient(180deg, rgba(10, 10, 14, ${alpha}) 0%, rgba(10, 10, 14, ${alpha}) 100%)`
  );
  localStorage.setItem('launcher_bg_dim', String(dim));
  return dim;
}

export function initLauncherTheme() {
  const preset = getSavedAccentPreset();
  document.documentElement.setAttribute('data-theme', 'dark');
  document.documentElement.setAttribute('data-accent', preset);
  applyBgDim(getSavedBgDim());
  return preset;
}
