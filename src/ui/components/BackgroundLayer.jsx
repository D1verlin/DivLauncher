import React, { useCallback, useEffect, useRef, useState } from 'react';
import { DEFAULT_BG, getSafeBgUrl } from '../utils/pathUtils';

const LAST_START_BG_KEY = 'dl_last_start_bg_pack';
const IMAGE_FADE_MS = 600;
const VIDEO_FADE_MS = 650;
const SETTLE_BUFFER_MS = 100;

export function isValidRemoteMediaUrl(url) {
  if (!url || typeof url !== 'string') return false;
  const trimmed = url.trim();
  if (!trimmed) return false;
  return /^https?:\/\//i.test(trimmed);
}

export function getEligibleOfficialBgPacks(packs, animatedBg = true) {
  if (!Array.isArray(packs)) return [];
  return packs.filter((pack) => {
    if (!pack || typeof pack !== 'object' || pack.isCustom) return false;
    const rawVideo = typeof pack.bgVideo === 'string' ? pack.bgVideo.trim() : '';
    const rawImage = typeof pack.bgImage === 'string' ? pack.bgImage.trim() : '';
    const hasVideo = animatedBg && isValidRemoteMediaUrl(rawVideo);
    const hasImage = isValidRemoteMediaUrl(rawImage) && rawImage !== DEFAULT_BG;
    return hasVideo || hasImage;
  });
}

export function pickRandomOfficialBgPack(packs, { animatedBg = true, excludeId = null } = {}) {
  const candidates = getEligibleOfficialBgPacks(packs, animatedBg);
  if (candidates.length === 0) return null;
  if (candidates.length === 1) return candidates[0];

  let lastId = excludeId;
  if (!lastId) {
    try {
      lastId = sessionStorage.getItem(LAST_START_BG_KEY);
    } catch (_) {}
  }

  const pool = lastId ? candidates.filter((p) => p.id !== lastId) : candidates;
  const source = pool.length > 0 ? pool : candidates;
  const chosen = source[Math.floor(Math.random() * source.length)];

  try {
    if (chosen?.id) sessionStorage.setItem(LAST_START_BG_KEY, chosen.id);
  } catch (_) {}

  return chosen;
}

function BgDefault({ layerId, layerGen, visible, onReady }) {
  useEffect(() => {
    onReady(layerId, layerGen, IMAGE_FADE_MS);
  }, [layerId, layerGen, onReady]);

  return (
    <div
      style={{
        position: 'absolute',
        inset: 0,
        background: `url('${DEFAULT_BG}') center / cover no-repeat`,
        opacity: visible ? 1 : 0,
        transition: `opacity ${IMAGE_FADE_MS}ms ease`,
      }}
    />
  );
}

function BgImage({ layerId, layerGen, src, visible, onReady, onError }) {
  const imgRef = useRef(null);
  const readyCalledRef = useRef(false);

  useEffect(() => {
    readyCalledRef.current = false;
    const imgEl = imgRef.current;
    if (imgEl && imgEl.complete && imgEl.naturalWidth > 0) {
      readyCalledRef.current = true;
      onReady(layerId, layerGen, IMAGE_FADE_MS);
    }
  }, [src, layerId, layerGen, onReady]);

  const handleLoad = () => {
    if (readyCalledRef.current) return;
    readyCalledRef.current = true;
    onReady(layerId, layerGen, IMAGE_FADE_MS);
  };

  return (
    <img
      ref={imgRef}
      src={src}
      alt=""
      aria-hidden="true"
      onLoad={handleLoad}
      onError={() => onError(layerId, layerGen)}
      style={{
        position: 'absolute',
        inset: 0,
        width: '100%',
        height: '100%',
        objectFit: 'cover',
        opacity: visible ? 1 : 0,
        transition: `opacity ${IMAGE_FADE_MS}ms ease`,
      }}
    />
  );
}

function BgVideo({ layerId, layerGen, src, poster, visible, onReady, onError }) {
  const videoRef = useRef(null);
  const readyCalledRef = useRef(false);
  const unmountingRef = useRef(false);

  // Release media element & underlying file handle ONLY on actual unmount
  useEffect(() => {
    unmountingRef.current = false;
    return () => {
      unmountingRef.current = true;
      const videoEl = videoRef.current;
      if (videoEl) {
        try {
          videoEl.pause();
          videoEl.removeAttribute('src');
          videoEl.load();
        } catch (_) {}
      }
    };
  }, []);

  useEffect(() => {
    readyCalledRef.current = false;
    const videoEl = videoRef.current;
    if (videoEl && videoEl.readyState >= 2) {
      readyCalledRef.current = true;
      try {
        videoEl.play?.().catch(() => {});
      } catch (_) {}
      onReady(layerId, layerGen, VIDEO_FADE_MS);
    }
  }, [src, layerId, layerGen, onReady]);

  const handleReady = () => {
    if (unmountingRef.current || readyCalledRef.current) return;
    readyCalledRef.current = true;
    try {
      videoRef.current?.play?.().catch(() => {});
    } catch (_) {}
    onReady(layerId, layerGen, VIDEO_FADE_MS);
  };

  const handleError = () => {
    if (unmountingRef.current) return;
    onError(layerId, layerGen);
  };

  return (
    <video
      ref={videoRef}
      src={src}
      poster={poster || undefined}
      autoPlay
      loop
      muted
      playsInline
      onLoadedData={handleReady}
      onCanPlay={handleReady}
      onPlaying={handleReady}
      onError={handleError}
      style={{
        position: 'absolute',
        inset: 0,
        width: '100%',
        height: '100%',
        objectFit: 'cover',
        opacity: visible ? 1 : 0,
        transition: `opacity ${VIDEO_FADE_MS}ms ease`,
      }}
    />
  );
}

function doesLayerMatchPack(layer, targetPack) {
  if (!layer || !layer.url || !targetPack) return false;
  const rawVideo = typeof targetPack.bgVideo === 'string' ? targetPack.bgVideo.trim() : '';
  const rawImage = typeof targetPack.bgImage === 'string' ? targetPack.bgImage.trim() : '';
  const targetVideoUrl = rawVideo ? getSafeBgUrl(rawVideo) : '';
  const targetImageUrl = rawImage ? getSafeBgUrl(rawImage) : '';

  if ((targetVideoUrl && layer.url === targetVideoUrl) || (targetImageUrl && layer.url === targetImageUrl)) {
    return true;
  }

  const clientDir = typeof targetPack.clientDir === 'string' ? targetPack.clientDir.trim() : '';
  if (clientDir && layer.url.startsWith('local-file://')) {
    let decoded = layer.url;
    try {
      decoded = decodeURIComponent(layer.url);
    } catch (_) {}
    const normUrl = decoded.replace(/\\/g, '/').toLowerCase();
    const normDir = clientDir.replace(/\\/g, '/').replace(/^\/+|\/+$/g, '').toLowerCase();
    if (normDir && normUrl.includes(`/${normDir}/`)) {
      return true;
    }
  }

  return false;
}

/**
 * Fixed full-window background layer.
 * Keeps the static DEFAULT_BG underneath for instant first paint & offline fallback.
 * When switching between modpacks, keeps the previously committed background visible at
 * opacity: 1 underneath while the incoming pack's image/video loads on top and crossfades in,
 * then prunes old layers (releasing <video> file handles cleanly on unmount).
 */
export default function BackgroundLayer({ pack, animatedBg = true, isStartScreen = false, purgePack = null }) {
  const rawVideo = typeof pack?.bgVideo === 'string' ? pack.bgVideo.trim() : '';
  const rawImage = typeof pack?.bgImage === 'string' ? pack.bgImage.trim() : '';

  const videoUrl = animatedBg && rawVideo ? getSafeBgUrl(rawVideo) : '';
  const imageUrl = rawImage && rawImage !== DEFAULT_BG ? getSafeBgUrl(rawImage) : '';

  const [layers, setLayers] = useState([]);

  const nextIdRef = useRef(1);
  const genRef = useRef(0);
  const timersRef = useRef(new Map());
  const rafsRef = useRef(new Map());

  const clearLayerHandles = useCallback((layerId) => {
    const rafId = rafsRef.current.get(layerId);
    if (rafId) {
      cancelAnimationFrame(rafId);
      rafsRef.current.delete(layerId);
    }
    const timerId = timersRef.current.get(layerId);
    if (timerId) {
      clearTimeout(timerId);
      timersRef.current.delete(layerId);
    }
  }, []);

  useEffect(() => {
    return () => {
      for (const rafId of rafsRef.current.values()) {
        cancelAnimationFrame(rafId);
      }
      rafsRef.current.clear();
      for (const timerId of timersRef.current.values()) {
        clearTimeout(timerId);
      }
      timersRef.current.clear();
    };
  }, []);

  const markLayerReady = useCallback(
    (layerId, layerGen, fadeMs) => {
      if (layerGen !== genRef.current) return;

      const prevRaf = rafsRef.current.get(layerId);
      if (prevRaf) cancelAnimationFrame(prevRaf);

      const rafId = requestAnimationFrame(() => {
        rafsRef.current.delete(layerId);
        if (layerGen !== genRef.current) return;

        setLayers((prev) => {
          const idx = prev.findIndex((l) => l.id === layerId);
          if (idx === -1 || prev[idx].visible) return prev;
          const next = prev.slice();
          next[idx] = { ...next[idx], visible: true };
          return next;
        });

        const prevTimer = timersRef.current.get(layerId);
        if (prevTimer) clearTimeout(prevTimer);

        const timerId = setTimeout(() => {
          timersRef.current.delete(layerId);
          setLayers((prev) => {
            const idx = prev.findIndex((l) => l.id === layerId);
            if (idx === -1) return prev;
            if (prev[idx].type === 'default' && idx === prev.length - 1) {
              return [];
            }
            const kept = prev.slice(idx);
            kept[0] = { ...kept[0], settled: true };
            return kept;
          });
        }, fadeMs + SETTLE_BUFFER_MS);

        timersRef.current.set(layerId, timerId);
      });

      rafsRef.current.set(layerId, rafId);
    },
    []
  );

  const handleLayerError = useCallback(
    (layerId, layerGen) => {
      clearLayerHandles(layerId);
      if (layerGen !== genRef.current) return;

      const fallbackId = nextIdRef.current++;

      setLayers((prev) => {
        const next = prev.filter((l) => l.id !== layerId);
        const hasCurrentGenLayer = next.some((l) => l.gen === layerGen);
        if (!hasCurrentGenLayer && next.length > 0) {
          return [
            ...next,
            {
              id: fallbackId,
              type: 'default',
              url: '',
              gen: layerGen,
              visible: false,
              settled: false,
            },
          ];
        }
        return next;
      });
    },
    [clearLayerHandles]
  );

  useEffect(() => {
    if (!purgePack) return;
    setLayers((prev) => {
      let changed = false;
      const kept = prev.filter((l) => {
        if (doesLayerMatchPack(l, purgePack)) {
          clearLayerHandles(l.id);
          changed = true;
          return false;
        }
        return true;
      });
      return changed ? kept : prev;
    });
  }, [purgePack, clearLayerHandles]);

  useEffect(() => {
    const gen = ++genRef.current;

    const imgId = nextIdRef.current++;
    const vidId = nextIdRef.current++;
    const defId = nextIdRef.current++;

    setLayers((prev) => {
      // Keep only already-visible layers from earlier packs so switching never flashes DEFAULT_BG;
      // exclude any layer belonging to a pack currently being deleted so its file handle is released immediately.
      const committed = prev
        .filter((l) => l.visible && !doesLayerMatchPack(l, purgePack))
        .slice(-2);
      const topCommitted = committed.length > 0 ? committed[committed.length - 1] : null;

      // Target has no custom image or video -> transition smoothly to DEFAULT_BG
      if (!imageUrl && !videoUrl) {
        if (committed.length === 0) return [];
        if (topCommitted.type === 'default') {
          return committed.map((l, i) => (i === committed.length - 1 ? { ...l, gen } : l));
        }
        return [
          ...committed,
          { id: defId, type: 'default', url: '', gen, visible: false, settled: false },
        ];
      }

      // Top committed layer already matches the highest-priority target media
      if (videoUrl && topCommitted?.type === 'video' && topCommitted.url === videoUrl) {
        return committed.map((l, i) => (i === committed.length - 1 ? { ...l, gen } : l));
      }
      if (!videoUrl && imageUrl && topCommitted?.type === 'image' && topCommitted.url === imageUrl) {
        return committed.map((l, i) => (i === committed.length - 1 ? { ...l, gen } : l));
      }

      const incoming = [];
      const imageAlreadyTop =
        Boolean(imageUrl) && topCommitted?.type === 'image' && topCommitted.url === imageUrl;

      if (imageUrl && !imageAlreadyTop) {
        incoming.push({
          id: imgId,
          type: 'image',
          url: imageUrl,
          gen,
          visible: false,
          settled: false,
        });
      }

      if (videoUrl) {
        incoming.push({
          id: vidId,
          type: 'video',
          url: videoUrl,
          poster: imageUrl || '',
          gen,
          visible: false,
          settled: false,
        });
      }

      const updatedCommitted = imageAlreadyTop
        ? committed.map((l, i) => (i === committed.length - 1 ? { ...l, gen } : l))
        : committed;

      return [...updatedCommitted, ...incoming];
    });
  }, [imageUrl, videoUrl, purgePack]);

  return (
    <div
      className="dl-bg-layer"
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 0,
        pointerEvents: 'none',
        borderRadius: 'var(--dv-radius-lg)',
        overflow: 'hidden',
        backgroundColor: '#0a0a0c',
      }}
    >
      {/* Instant static fallback underneath for cold start & empty/failed media */}
      <div
        style={{
          position: 'absolute',
          inset: 0,
          background: `url('${DEFAULT_BG}') center / cover no-repeat`,
        }}
      />

      {/* Ordered background media stack: committed layer(s) stay visible underneath while incoming loads & crossfades in */}
      {layers.map((layer) => {
        if (layer.type === 'default') {
          return (
            <BgDefault
              key={layer.id}
              layerId={layer.id}
              layerGen={layer.gen}
              visible={layer.visible}
              onReady={markLayerReady}
            />
          );
        }
        if (layer.type === 'image') {
          return (
            <BgImage
              key={layer.id}
              layerId={layer.id}
              layerGen={layer.gen}
              src={layer.url}
              visible={layer.visible}
              onReady={markLayerReady}
              onError={handleLayerError}
            />
          );
        }
        return (
          <BgVideo
            key={layer.id}
            layerId={layer.id}
            layerGen={layer.gen}
            src={layer.url}
            poster={layer.poster}
            visible={layer.visible}
            onReady={markLayerReady}
            onError={handleLayerError}
          />
        );
      })}

      {/* Global user-configurable dark scrim */}
      <div style={{ position: 'absolute', inset: 0, background: 'var(--dl-scrim)' }} />

      {/* Subtle directional vignette on the start/login screen so branding & glass card stay crisp over bright media */}
      {isStartScreen && (
        <div
          style={{
            position: 'absolute',
            inset: 0,
            background:
              'linear-gradient(105deg, rgba(10, 10, 14, 0.56) 0%, rgba(10, 10, 14, 0.22) 55%, rgba(10, 10, 14, 0.40) 100%)',
          }}
        />
      )}
    </div>
  );
}
