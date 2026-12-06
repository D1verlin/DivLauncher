import React, { useEffect, useRef, useState } from 'react';
import { DEFAULT_BG, getSafeBgUrl } from '../utils/pathUtils';

const LAST_START_BG_KEY = 'dl_last_start_bg_pack';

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

/**
 * Fixed full-window background layer.
 * Keeps the static DEFAULT_BG underneath for instant first paint & offline fallback,
 * then smoothly crossfades in the active pack's image and/or video with graceful error fallback.
 */
export default function BackgroundLayer({ pack, animatedBg = true, isStartScreen = false }) {
  const rawVideo = typeof pack?.bgVideo === 'string' ? pack.bgVideo.trim() : '';
  const rawImage = typeof pack?.bgImage === 'string' ? pack.bgImage.trim() : '';

  const videoUrl = animatedBg && rawVideo ? getSafeBgUrl(rawVideo) : '';
  const imageUrl = rawImage && rawImage !== DEFAULT_BG ? getSafeBgUrl(rawImage) : '';

  const [imageReady, setImageReady] = useState(false);
  const [imageFailed, setImageFailed] = useState(false);
  const [videoReady, setVideoReady] = useState(false);
  const [videoFailed, setVideoFailed] = useState(false);

  const imgRef = useRef(null);
  const videoRef = useRef(null);

  useEffect(() => {
    setImageFailed(false);
    if (!imageUrl) {
      setImageReady(false);
      return;
    }
    if (imgRef.current && imgRef.current.complete && imgRef.current.naturalWidth > 0) {
      setImageReady(true);
    } else {
      setImageReady(false);
    }
  }, [imageUrl]);

  useEffect(() => {
    setVideoFailed(false);
    setVideoReady(false);
    return () => {
      const videoEl = videoRef.current;
      if (videoEl) {
        try {
          videoEl.pause();
          videoEl.removeAttribute('src');
          videoEl.load();
        } catch (_) {}
      }
    };
  }, [videoUrl]);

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
      {/* Instant static fallback underneath */}
      <div
        style={{
          position: 'absolute',
          inset: 0,
          background: `url('${DEFAULT_BG}') center / cover no-repeat`,
        }}
      />

      {/* Official / active pack image (also acts as smooth poster & video error fallback) */}
      {imageUrl && !imageFailed && (
        <img
          ref={imgRef}
          key={imageUrl}
          src={imageUrl}
          alt=""
          aria-hidden="true"
          onLoad={() => setImageReady(true)}
          onError={() => {
            setImageFailed(true);
            setImageReady(false);
          }}
          style={{
            position: 'absolute',
            inset: 0,
            width: '100%',
            height: '100%',
            objectFit: 'cover',
            opacity: imageReady ? 1 : 0,
            transition: 'opacity 600ms ease',
          }}
        />
      )}

      {/* Official / active pack video (crossfades in once playable; falls back to image/default on error) */}
      {videoUrl && !videoFailed && (
        <video
          ref={videoRef}
          key={videoUrl}
          src={videoUrl}
          poster={imageUrl && !imageFailed ? imageUrl : undefined}
          autoPlay
          loop
          muted
          playsInline
          onLoadedData={() => setVideoReady(true)}
          onCanPlay={() => setVideoReady(true)}
          onError={() => {
            setVideoFailed(true);
            setVideoReady(false);
          }}
          style={{
            position: 'absolute',
            inset: 0,
            width: '100%',
            height: '100%',
            objectFit: 'cover',
            opacity: videoReady ? 1 : 0,
            transition: 'opacity 650ms ease',
          }}
        />
      )}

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
