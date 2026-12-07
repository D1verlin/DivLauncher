import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';

const DEFAULT_API_BASE = 'https://mcauth.diverlin.ru';

const STEVE_PALETTE = {
  H: '#3B2618', // hair dark
  h: '#4B3120', // hair light
  S: '#C69674', // skin base
  s: '#B88462', // skin shade
  W: '#FFFFFF', // eye white
  E: '#4E3E8C', // eye iris
  N: '#A87250', // nose
  B: '#6B4226', // beard / mouth dark
  b: '#8C5A3C', // mouth light
};

const STEVE_FACES_GRID = {
  front: [
    'HHHHHHHH',
    'HhHHHHhH',
    'HSSSSSSH',
    'SSSSSSSS',
    'SWESSEWS',
    'sSSNNSSs',
    'sSBBBBss',
    'sSBbbBss',
  ],
  top: [
    'HhHHHHhH',
    'HHHHhHHH',
    'HHhHHHHH',
    'HHHHHHhH',
    'HhHHHHHH',
    'HHHHhHHH',
    'HHhHHHhH',
    'HHHHHHHH',
  ],
  back: [
    'HHHHHHHH',
    'HhHHHHhH',
    'HHHHhHHH',
    'HHhHHHHH',
    'HHHHHHHH',
    'HhHHHHhH',
    'HssSSssH',
    'ssSSSSss',
  ],
  right: [
    'HHHHHHHH',
    'HhHHHHhH',
    'HHHHHHhH',
    'HHHHHSSS',
    'HHHSSSSS',
    'HHsSSSSs',
    'HssSSSSs',
    'ssSSSSss',
  ],
  left: [
    'HHHHHHHH',
    'HhHHHHhH',
    'HhHHHHHH',
    'SSSHHHHH',
    'SSSSSHHH',
    'sSSSSsHH',
    'sSSSSssH',
    'ssSSSSss',
  ],
  bottom: [
    'sSSSSSSs',
    'SSSSSSSS',
    'SSssssSS',
    'SssssssS',
    'SssssssS',
    'SSssssSS',
    'SSSSSSSS',
    'sSSSSSSs',
  ],
};

function renderGridToDataUrl(grid) {
  const canvas = document.createElement('canvas');
  canvas.width = 8;
  canvas.height = 8;
  const ctx = canvas.getContext('2d');
  if (!ctx) return '';
  ctx.imageSmoothingEnabled = false;
  for (let row = 0; row < 8; row++) {
    const line = grid[row];
    for (let col = 0; col < 8; col++) {
      ctx.fillStyle = STEVE_PALETTE[line[col]] || '#C69674';
      ctx.fillRect(col, row, 1, 1);
    }
  }
  return canvas.toDataURL('image/png');
}

let cachedSteveFallback = null;
function getSteveFallbackFaces() {
  if (cachedSteveFallback) return cachedSteveFallback;
  if (typeof document === 'undefined') {
    return { base: {}, hat: null };
  }
  cachedSteveFallback = {
    base: {
      front: renderGridToDataUrl(STEVE_FACES_GRID.front),
      back: renderGridToDataUrl(STEVE_FACES_GRID.back),
      right: renderGridToDataUrl(STEVE_FACES_GRID.right),
      left: renderGridToDataUrl(STEVE_FACES_GRID.left),
      top: renderGridToDataUrl(STEVE_FACES_GRID.top),
      bottom: renderGridToDataUrl(STEVE_FACES_GRID.bottom),
    },
    hat: null,
  };
  return cachedSteveFallback;
}

function resolveSkinUrl(skinUrl, apiBaseUrl) {
  if (!skinUrl || typeof skinUrl !== 'string') return null;
  const trimmed = skinUrl.trim();
  if (!trimmed) return null;
  if (/^(https?:\/\/|data:)/i.test(trimmed)) return trimmed;
  const base = (apiBaseUrl || DEFAULT_API_BASE).replace(/\/+$/, '');
  const path = trimmed.startsWith('/') ? trimmed : `/${trimmed}`;
  return `${base}${path}`;
}

function extractFace(img, sx, sy, sizePx, outSize, checkAlpha = false) {
  const canvas = document.createElement('canvas');
  canvas.width = outSize;
  canvas.height = outSize;
  const ctx = canvas.getContext('2d', checkAlpha ? { willReadFrequently: true } : undefined);
  if (!ctx) return null;
  ctx.imageSmoothingEnabled = false;
  ctx.clearRect(0, 0, outSize, outSize);
  ctx.drawImage(img, sx, sy, sizePx, sizePx, 0, 0, outSize, outSize);

  if (checkAlpha) {
    try {
      const data = ctx.getImageData(0, 0, outSize, outSize).data;
      let hasVisiblePixel = false;
      for (let i = 3; i < data.length; i += 4) {
        if (data[i] > 0) {
          hasVisiblePixel = true;
          break;
        }
      }
      if (!hasVisiblePixel) return null;
    } catch {
      return null;
    }
  }

  return canvas.toDataURL('image/png');
}

const skinFacesCache = new Map();
const skinFacesPending = new Map();

function loadSkinFaces(resolvedUrl) {
  if (skinFacesCache.has(resolvedUrl)) {
    return Promise.resolve(skinFacesCache.get(resolvedUrl));
  }
  if (skinFacesPending.has(resolvedUrl)) {
    return skinFacesPending.get(resolvedUrl);
  }

  const promise = new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';

    img.onload = () => {
      try {
        const s = Math.max(1, Math.floor(img.width / 64));
        const faceSrcSize = 8 * s;
        const outSize = Math.min(faceSrcSize, 32);

        const base = {
          front: extractFace(img, 8 * s, 8 * s, faceSrcSize, outSize, false),
          back: extractFace(img, 24 * s, 8 * s, faceSrcSize, outSize, false),
          right: extractFace(img, 0, 8 * s, faceSrcSize, outSize, false),
          left: extractFace(img, 16 * s, 8 * s, faceSrcSize, outSize, false),
          top: extractFace(img, 8 * s, 0, faceSrcSize, outSize, false),
          bottom: extractFace(img, 16 * s, 0, faceSrcSize, outSize, false),
        };

        let hat = null;
        if (img.width >= 64 * s && img.height >= 16 * s) {
          const hatFaces = {
            front: extractFace(img, 40 * s, 8 * s, faceSrcSize, outSize, true),
            back: extractFace(img, 56 * s, 8 * s, faceSrcSize, outSize, true),
            right: extractFace(img, 32 * s, 8 * s, faceSrcSize, outSize, true),
            left: extractFace(img, 48 * s, 8 * s, faceSrcSize, outSize, true),
            top: extractFace(img, 40 * s, 0, faceSrcSize, outSize, true),
            bottom: extractFace(img, 48 * s, 0, faceSrcSize, outSize, true),
          };
          if (Object.values(hatFaces).some(Boolean)) {
            hat = hatFaces;
          }
        }

        const result = { base, hat };
        skinFacesCache.set(resolvedUrl, result);
        skinFacesPending.delete(resolvedUrl);
        resolve(result);
      } catch {
        const fallback = getSteveFallbackFaces();
        skinFacesPending.delete(resolvedUrl);
        resolve(fallback);
      }
    };

    img.onerror = () => {
      skinFacesPending.delete(resolvedUrl);
      resolve(getSteveFallbackFaces());
    };

    img.src = resolvedUrl;
  });

  skinFacesPending.set(resolvedUrl, promise);
  return promise;
}

const FACE_CONFIG = [
  { key: 'front', transform: (h) => `rotateY(0deg) translateZ(${h}px)`, brightness: 1.0 },
  { key: 'back', transform: (h) => `rotateY(180deg) translateZ(${h}px)`, brightness: 0.86 },
  { key: 'right', transform: (h) => `rotateY(-90deg) translateZ(${h}px)`, brightness: 0.91 },
  { key: 'left', transform: (h) => `rotateY(90deg) translateZ(${h}px)`, brightness: 0.93 },
  { key: 'top', transform: (h) => `rotateX(90deg) translateZ(${h}px)`, brightness: 1.06 },
  { key: 'bottom', transform: (h) => `rotateX(-90deg) translateZ(${h}px)`, brightness: 0.78 },
];

export default function MinecraftHead3D({
  username = '',
  skinUrl = null,
  size = 32,
  index = 0,
  apiBaseUrl = DEFAULT_API_BASE,
  className = '',
  style = {},
  onClick = null,
}) {
  const resolvedUrl = resolveSkinUrl(skinUrl, apiBaseUrl);
  const [faces, setFaces] = useState(() => {
    if (resolvedUrl && skinFacesCache.has(resolvedUrl)) {
      return skinFacesCache.get(resolvedUrl);
    }
    return getSteveFallbackFaces();
  });

  const [hovered, setHovered] = useState(false);
  const [tooltipCoords, setTooltipCoords] = useState({ top: 0, left: 0 });
  const itemRef = useRef(null);

  useEffect(() => {
    if (!resolvedUrl) {
      setFaces(getSteveFallbackFaces());
      return undefined;
    }

    if (skinFacesCache.has(resolvedUrl)) {
      setFaces(skinFacesCache.get(resolvedUrl));
      return undefined;
    }

    let cancelled = false;
    loadSkinFaces(resolvedUrl).then((loaded) => {
      if (!cancelled) setFaces(loaded);
    });
    return () => {
      cancelled = true;
    };
  }, [resolvedUrl]);

  const showTooltip = () => {
    if (itemRef.current) {
      const rect = itemRef.current.getBoundingClientRect();
      const clampedLeft = Math.max(24, Math.min(window.innerWidth - 24, rect.left + rect.width / 2));
      setTooltipCoords({
        top: rect.top - 8,
        left: clampedLeft,
      });
    }
    setHovered(true);
  };

  const hideTooltip = () => setHovered(false);

  const handleClick = (e) => {
    hideTooltip();
    if (onClick) onClick(e);
  };

  const handleKeyDown = (e) => {
    if (!onClick) return;
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      hideTooltip();
      onClick(e);
    }
  };

  const cubeSize = Math.round(size * 0.82);
  const half = cubeSize / 2;
  const slotSize = size + 8;
  const delaySec = -((index * 1.37) % 8.5);

  return (
    <div
      ref={itemRef}
      tabIndex={0}
      role={onClick ? 'button' : 'img'}
      aria-label={username || 'Player head'}
      className={`dl-head3d-item ${className}`}
      onMouseEnter={showTooltip}
      onMouseLeave={hideTooltip}
      onFocus={showTooltip}
      onBlur={hideTooltip}
      onClick={onClick ? handleClick : undefined}
      onKeyDown={onClick ? handleKeyDown : undefined}
      style={{
        width: `${slotSize}px`,
        height: `${slotSize}px`,
        cursor: onClick ? 'pointer' : 'default',
        ...style,
      }}
    >
      <div
        className="dl-head3d-scale"
        style={{
          width: `${cubeSize}px`,
          height: `${cubeSize}px`,
          perspective: `${cubeSize * 5.5}px`,
        }}
      >
        <div
          className="dl-head3d-cube"
          style={{
            width: `${cubeSize}px`,
            height: `${cubeSize}px`,
            animationDelay: `${delaySec.toFixed(2)}s`,
          }}
        >
          {FACE_CONFIG.map(({ key, transform, brightness }) => (
            <div
              key={key}
              className="dl-head3d-face"
              style={{
                backgroundImage: faces.base?.[key] ? `url(${faces.base[key]})` : undefined,
                transform: transform(half),
                filter: `brightness(${brightness})`,
              }}
            />
          ))}

          {faces.hat && (
            <div className="dl-head3d-hat">
              {FACE_CONFIG.map(({ key, transform, brightness }) =>
                faces.hat[key] ? (
                  <div
                    key={`hat-${key}`}
                    className="dl-head3d-face dl-head3d-hat-face"
                    style={{
                      backgroundImage: `url(${faces.hat[key]})`,
                      transform: transform(half),
                      filter: `brightness(${brightness})`,
                    }}
                  />
                ) : null
              )}
            </div>
          )}
        </div>
      </div>

      {hovered &&
        username &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            className="dl-glass-elevated dl-head3d-tooltip dl-mono"
            style={{
              top: tooltipCoords.top,
              left: tooltipCoords.left,
            }}
          >
            {username}
          </div>,
          document.body
        )}
    </div>
  );
}
