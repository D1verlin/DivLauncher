import React, { useEffect, useRef } from 'react';

const DEFAULT_API_BASE = 'https://mcauth.diverlin.ru';

// 8x8 pixel-art Steve head palette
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

const STEVE_GRID = [
  'HHHHHHHH',
  'HhHHHHhH',
  'HSSSSSSH',
  'SSSSSSSS',
  'SWESSEWS',
  'sSSNNSSs',
  'sSBBBBss',
  'sSBbbBss',
];

function drawFallbackSteve(ctx, size) {
  ctx.imageSmoothingEnabled = false;
  ctx.clearRect(0, 0, size, size);
  const cell = size / 8;
  for (let row = 0; row < 8; row++) {
    const line = STEVE_GRID[row];
    for (let col = 0; col < 8; col++) {
      ctx.fillStyle = STEVE_PALETTE[line[col]] || '#C69674';
      const x = Math.floor(col * cell);
      const y = Math.floor(row * cell);
      const w = Math.ceil((col + 1) * cell) - x;
      const h = Math.ceil((row + 1) * cell) - y;
      ctx.fillRect(x, y, w, h);
    }
  }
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

export default function MinecraftHead({
  username = '',
  skinUrl = null,
  size = 22,
  apiBaseUrl = DEFAULT_API_BASE,
  className = '',
  style = {},
}) {
  const canvasRef = useRef(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    drawFallbackSteve(ctx, size);

    const resolvedUrl = resolveSkinUrl(skinUrl, apiBaseUrl);
    if (!resolvedUrl) return;

    let cancelled = false;
    const img = new Image();
    img.crossOrigin = 'anonymous';

    img.onload = () => {
      if (cancelled || !canvasRef.current) return;
      const c = canvasRef.current.getContext('2d');
      if (!c) return;
      try {
        const s = Math.max(1, Math.floor(img.width / 64));
        c.imageSmoothingEnabled = false;
        c.clearRect(0, 0, size, size);
        // Base face (8, 8, 8, 8)
        c.drawImage(img, 8 * s, 8 * s, 8 * s, 8 * s, 0, 0, size, size);
        // Hat / overlay layer (40, 8, 8, 8)
        if (img.width >= 48 * s && img.height >= 16 * s) {
          c.drawImage(img, 40 * s, 8 * s, 8 * s, 8 * s, 0, 0, size, size);
        }
      } catch {
        drawFallbackSteve(c, size);
      }
    };

    img.onerror = () => {
      if (cancelled || !canvasRef.current) return;
      const c = canvasRef.current.getContext('2d');
      if (c) drawFallbackSteve(c, size);
    };

    img.src = resolvedUrl;

    return () => {
      cancelled = true;
    };
  }, [skinUrl, size, apiBaseUrl]);

  return (
    <canvas
      ref={canvasRef}
      width={size}
      height={size}
      title={username || undefined}
      aria-label={username || 'Player head'}
      className={className}
      style={{
        width: `${size}px`,
        height: `${size}px`,
        borderRadius: '4px',
        imageRendering: 'pixelated',
        display: 'block',
        flexShrink: 0,
        background: 'rgba(255, 255, 255, 0.06)',
        ...style,
      }}
    />
  );
}
