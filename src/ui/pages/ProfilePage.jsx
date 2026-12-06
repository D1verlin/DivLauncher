import React, { useState, useEffect, useRef, useCallback } from 'react';
import { createPortal } from 'react-dom';
import * as skinview3d from 'skinview3d';
import { getBadgeStyle, getBadgeText } from '../utils/badgeHelper';
import { useTranslation } from '../utils/i18n';
import { getAvatarUrl } from '../utils/pathUtils';
import {
  GlassPanel,
  SectionHeader,
  DvButton,
  DvSegmented,
} from '../components/dv';

const PRESET_GRADIENTS = {
  'preset-1': 'linear-gradient(135deg, #1e1e2e 0%, #2a2a3c 100%)',
  'preset-2': 'linear-gradient(135deg, #0f2027 0%, #203a43 50%, #2c5364 100%)',
  'preset-3': 'linear-gradient(135deg, #1a002c 0%, #4d0066 50%, #1a002c 100%)',
  'preset-4': 'linear-gradient(135deg, #11998e 0%, #38ef7d 100%)',
  'preset-5': 'linear-gradient(135deg, #833ab4 0%, #fd1d1d 50%, #fcb045 100%)',
  'preset-6': 'linear-gradient(135deg, #000000 0%, #434343 100%)',
};

const EMOJI_CATEGORIES = [
  {
    id: 'gaming',
    labelRu: 'Игры',
    labelEn: 'Gaming',
    icon: 'fa-gamepad',
    items: ['🎮', '⚔️', '🛡️', '⛏️', '🏹', '👾', '🏆', '👑', '💎', '🔥', '⚡', '🚀', '🎯', '🎲', '🧩', '🕹️', '🧱', '🗺️'],
  },
  {
    id: 'mood',
    labelRu: 'Эмоции',
    labelEn: 'Mood',
    icon: 'fa-face-smile',
    items: ['😎', '😄', '🤩', '🥳', '😴', '🤔', '😤', '🤯', '🥶', '😈', '👻', '💀', '🤖', '👽', '🐱', '🦊', '🐺', '🐉'],
  },
  {
    id: 'vibes',
    labelRu: 'Знаки',
    labelEn: 'Vibes',
    icon: 'fa-sparkles',
    items: ['🎧', '💻', '☕', '🍕', '🌙', '🌟', '🌈', '❄️', '🍀', '🎵', '💬', '📢', '🔔', '❤️', '💜', '💚', '✨', '💯'],
  },
];

/* Portal EmojiPicker — Diverlin frosted popover with categories, hover feedback & clear action */
function EmojiPicker({ value, onChange, lang = 'ru' }) {
  const isRu = lang === 'ru';
  const [isOpen, setIsOpen] = useState(false);
  const [triggerHover, setTriggerHover] = useState(false);
  const [hoveredEmoji, setHoveredEmoji] = useState(null);
  const [category, setCategory] = useState('gaming');
  const [coords, setCoords] = useState({ top: 0, left: 0, openUp: false });
  const triggerRef = useRef(null);
  const menuRef = useRef(null);

  const POPOVER_W = 276;
  const POPOVER_H = 248;

  const toggleOpen = () => {
    if (!isOpen && triggerRef.current) {
      const rect = triggerRef.current.getBoundingClientRect();
      const spaceBelow = window.innerHeight - rect.bottom;
      const openUp = spaceBelow < POPOVER_H && rect.top > spaceBelow;
      const clampedLeft = Math.max(12, Math.min(rect.left, window.innerWidth - POPOVER_W - 12));
      setCoords({
        top: openUp ? rect.top - 8 : rect.bottom + 8,
        left: clampedLeft,
        openUp,
      });
    }
    setIsOpen(v => !v);
  };

  useEffect(() => {
    if (!isOpen) return;
    const handleOutside = (e) => {
      if (triggerRef.current?.contains(e.target) || menuRef.current?.contains(e.target)) return;
      setIsOpen(false);
    };
    const handleKey = (e) => {
      if (e.key === 'Escape') setIsOpen(false);
    };
    window.addEventListener('pointerdown', handleOutside);
    window.addEventListener('keydown', handleKey);
    return () => {
      window.removeEventListener('pointerdown', handleOutside);
      window.removeEventListener('keydown', handleKey);
    };
  }, [isOpen]);

  const activeCategory = EMOJI_CATEGORIES.find(c => c.id === category) || EMOJI_CATEGORIES[0];

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        onClick={toggleOpen}
        onMouseEnter={() => setTriggerHover(true)}
        onMouseLeave={() => setTriggerHover(false)}
        aria-label={isRu ? 'Выбрать эмодзи статуса' : 'Select status emoji'}
        aria-expanded={isOpen}
        style={{
          height: '38px',
          minWidth: '56px',
          padding: '0 10px',
          display: 'inline-flex',
          alignItems: 'center',
          justifyContent: 'center',
          gap: '6px',
          borderRadius: 'var(--dv-radius-md)',
          background: isOpen || triggerHover ? 'rgba(255, 255, 255, 0.09)' : 'var(--dl-glass-subtle)',
          border: `1px solid ${isOpen ? 'var(--dl-accent)' : triggerHover ? 'var(--dl-border-strong)' : 'var(--dl-border)'}`,
          cursor: 'pointer',
          flexShrink: 0,
          transition: 'border-color var(--dv-duration-fast) var(--dv-ease), background-color var(--dv-duration-fast) var(--dv-ease)',
        }}
      >
        <span style={{ fontSize: '17px', lineHeight: 1 }}>
          {value || <i className="fa-regular fa-face-smile" style={{ fontSize: '14px', color: 'var(--dv-text-muted)' }} />}
        </span>
        <i
          className="fa-solid fa-chevron-down"
          style={{
            fontSize: '9px',
            color: isOpen ? 'var(--dl-accent)' : 'var(--dv-text-muted)',
            transform: isOpen ? 'rotate(180deg)' : 'rotate(0deg)',
            transition: 'transform var(--dv-duration-fast) var(--dv-ease), color var(--dv-duration-fast) var(--dv-ease)',
          }}
        />
      </button>

      {isOpen &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            ref={menuRef}
            className="dl-glass-elevated"
            style={{
              position: 'fixed',
              left: coords.left,
              top: coords.openUp ? undefined : coords.top,
              bottom: coords.openUp ? window.innerHeight - coords.top : undefined,
              zIndex: 9999,
              width: `${POPOVER_W}px`,
              padding: '12px',
              display: 'flex',
              flexDirection: 'column',
              gap: '10px',
              background: 'rgba(16, 18, 26, 0.88)',
              boxShadow: 'var(--dl-specular), 0 20px 44px rgba(0, 0, 0, 0.55)',
            }}
          >
            {/* Шапка поповера */}
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px' }}>
              <span className="dl-eyebrow">{isRu ? 'Эмодзи статуса' : 'Status Emoji'}</span>
              {value && (
                <button
                  type="button"
                  onClick={() => {
                    onChange('');
                    setIsOpen(false);
                  }}
                  style={{
                    background: 'transparent',
                    border: 'none',
                    padding: '2px 6px',
                    borderRadius: 'var(--dv-radius-xs)',
                    fontSize: '11px',
                    fontWeight: 600,
                    color: 'var(--dv-text-muted)',
                    cursor: 'pointer',
                  }}
                >
                  {isRu ? 'Убрать' : 'Clear'}
                </button>
              )}
            </div>

            {/* Переключатель категорий */}
            <div
              style={{
                display: 'grid',
                gridTemplateColumns: 'repeat(3, 1fr)',
                gap: '4px',
                padding: '3px',
                borderRadius: 'var(--dv-radius-sm)',
                background: 'rgba(255, 255, 255, 0.04)',
                border: '1px solid var(--dl-border-subtle)',
              }}
            >
              {EMOJI_CATEGORIES.map((cat) => {
                const active = cat.id === activeCategory.id;
                return (
                  <button
                    key={cat.id}
                    type="button"
                    onClick={() => setCategory(cat.id)}
                    style={{
                      height: '26px',
                      borderRadius: 'var(--dv-radius-xs)',
                      border: 'none',
                      background: active ? 'var(--dl-accent)' : 'transparent',
                      color: active ? 'var(--dl-accent-fg)' : 'var(--dv-text-secondary)',
                      fontSize: '11.5px',
                      fontWeight: 600,
                      cursor: 'pointer',
                      transition: 'background-color var(--dv-duration-fast) var(--dv-ease), color var(--dv-duration-fast) var(--dv-ease)',
                    }}
                  >
                    {isRu ? cat.labelRu : cat.labelEn}
                  </button>
                );
              })}
            </div>

            {/* Сетка эмодзи 6×3 */}
            <div
              style={{
                display: 'grid',
                gridTemplateColumns: 'repeat(6, 1fr)',
                gap: '4px',
              }}
            >
              {activeCategory.items.map((emoji) => {
                const selected = value === emoji;
                const hovered = hoveredEmoji === emoji;
                return (
                  <button
                    key={emoji}
                    type="button"
                    onMouseEnter={() => setHoveredEmoji(emoji)}
                    onMouseLeave={() => setHoveredEmoji(null)}
                    onClick={() => {
                      onChange(emoji);
                      setIsOpen(false);
                    }}
                    style={{
                      height: '36px',
                      borderRadius: 'var(--dv-radius-sm)',
                      background: selected
                        ? 'var(--dl-accent-soft)'
                        : hovered
                        ? 'var(--dl-glass-hover)'
                        : 'transparent',
                      border: selected
                        ? '1px solid var(--dl-accent)'
                        : '1px solid transparent',
                      fontSize: '18px',
                      lineHeight: 1,
                      cursor: 'pointer',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      transform: hovered ? 'scale(1.14)' : 'scale(1)',
                      transition: 'transform var(--dv-duration-fast) var(--dv-ease), background-color var(--dv-duration-fast) var(--dv-ease), border-color var(--dv-duration-fast) var(--dv-ease)',
                    }}
                  >
                    {emoji}
                  </button>
                );
              })}
            </div>
          </div>,
          document.body
        )}
    </>
  );
}

function MinecraftAvatar({ skinDataUrl, size = 48 }) {
  const canvasRef = useRef(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !skinDataUrl) return;
    const ctx = canvas.getContext('2d');
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      const s = img.width / 64;
      ctx.clearRect(0, 0, size, size);
      ctx.imageSmoothingEnabled = false;
      ctx.drawImage(img, 8 * s, 8 * s, 8 * s, 8 * s, 0, 0, size, size);
      ctx.drawImage(img, 40 * s, 8 * s, 8 * s, 8 * s, 0, 0, size, size);
    };
    img.src = skinDataUrl;
  }, [skinDataUrl, size]);

  if (!skinDataUrl) {
    return (
      <div
        style={{
          width: size,
          height: size,
          borderRadius: 'var(--dv-radius-md)',
          background: 'rgba(255,255,255,0.06)',
          border: '1px solid var(--dl-border-strong)',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
        }}
      >
        <i className="fa-solid fa-user" style={{ color: 'var(--dv-text-secondary)', fontSize: size / 2.2 }} />
      </div>
    );
  }

  return (
    <canvas
      ref={canvasRef}
      width={size}
      height={size}
      style={{
        borderRadius: 'var(--dv-radius-md)',
        imageRendering: 'pixelated',
        display: 'block',
      }}
    />
  );
}

function SkinViewer({ skinDataUrl, capeDataUrl, skinVariant, width = 180, height = 250, fillContainer = false, autoRotate = true, isWalking = true }) {
  const containerRef = useRef(null);
  const canvasRef = useRef(null);
  const viewerRef = useRef(null);

  useEffect(() => {
    if (!fillContainer || !containerRef.current) return;
    const updateSize = () => {
      if (containerRef.current && viewerRef.current) {
        const { clientWidth, clientHeight } = containerRef.current;
        if (clientWidth > 0 && clientHeight > 0) {
          viewerRef.current.setSize(clientWidth, clientHeight);
        }
      }
    };
    updateSize();
    const observer = new ResizeObserver(updateSize);
    observer.observe(containerRef.current);
    return () => observer.disconnect();
  }, [fillContainer]);

  useEffect(() => {
    if (!canvasRef.current) return;
    const initialW = (fillContainer && containerRef.current?.clientWidth) ? containerRef.current.clientWidth : width;
    const initialH = (fillContainer && containerRef.current?.clientHeight) ? containerRef.current.clientHeight : height;

    const viewer = new skinview3d.SkinViewer({
      canvas: canvasRef.current,
      width: initialW || 240,
      height: initialH || 300,
    });

    viewer.autoRotate = autoRotate;
    viewer.autoRotateSpeed = 0.6;
    viewer.zoom = fillContainer ? 0.88 : 0.92;
    if (isWalking) {
      viewer.animation = new skinview3d.WalkingAnimation();
      viewer.animation.speed = 0.5;
    } else {
      viewer.animation = null;
    }
    viewer.renderer.setClearColor(0x000000, 0);

    if (skinDataUrl) viewer.loadSkin(skinDataUrl, { model: skinVariant }).catch(() => {});
    if (capeDataUrl) viewer.loadCape(capeDataUrl).catch(() => {});

    viewerRef.current = viewer;
    return () => {
      viewer.dispose();
      viewerRef.current = null;
    };
  }, []);

  useEffect(() => {
    if (viewerRef.current && !fillContainer) viewerRef.current.setSize(width, height);
  }, [width, height, fillContainer]);

  useEffect(() => {
    if (viewerRef.current) viewerRef.current.autoRotate = autoRotate;
  }, [autoRotate]);

  useEffect(() => {
    if (!viewerRef.current) return;
    if (isWalking) {
      viewerRef.current.animation = new skinview3d.WalkingAnimation();
      viewerRef.current.animation.speed = 0.5;
    } else {
      viewerRef.current.animation = null;
    }
  }, [isWalking]);

  useEffect(() => {
    if (viewerRef.current && skinDataUrl) {
      viewerRef.current.loadSkin(skinDataUrl, { model: skinVariant }).catch(() => {});
    }
  }, [skinDataUrl, skinVariant]);

  useEffect(() => {
    if (!viewerRef.current) return;
    if (capeDataUrl) viewerRef.current.loadCape(capeDataUrl).catch(() => {});
    else viewerRef.current.loadCape(null);
  }, [capeDataUrl]);

  if (fillContainer) {
    return (
      <div ref={containerRef} style={{ width: '100%', height: '100%', display: 'flex', alignItems: 'center', justifyContent: 'center', overflow: 'hidden', position: 'relative' }}>
        <canvas ref={canvasRef} style={{ display: 'block', borderRadius: 'var(--dv-radius-md)' }} />
      </div>
    );
  }

  return <canvas ref={canvasRef} style={{ display: 'block', borderRadius: 'var(--dv-radius-md)' }} />;
}

function TwoFactorSetupView({ setupData, onBack, onComplete, lang }) {
  const isRu = lang === 'ru';
  const [code, setCode] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const [copiedSecret, setCopiedSecret] = useState(false);
  const [copiedBackup, setCopiedBackup] = useState(false);

  const handleEnable = async () => {
    if (code.length !== 6) {
      setError(isRu ? 'Введите 6-значный код' : 'Enter 6-digit code');
      return;
    }
    setLoading(true);
    setError('');
    try {
      const res = await window.electronAPI.enable2FA(setupData.secret, code.trim(), setupData.backupCodes);
      if (res.success) onComplete();
      else setError(res.error || (isRu ? 'Неверный код 2FA' : 'Invalid 2FA code'));
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  };

  return (
    <GlassPanel variant="elevated" padding="18px" style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', borderBottom: '1px solid var(--dl-border)', paddingBottom: '12px' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
          <i className="fa-solid fa-qrcode" style={{ color: 'var(--dl-accent)', fontSize: '18px' }} />
          <h3 style={{ margin: 0, fontSize: '15px', fontWeight: 700, color: 'var(--dv-text-primary)' }}>
            {isRu ? 'Настройка 2FA защиты' : 'Setup Two-Factor Auth'}
          </h3>
        </div>
        <DvButton variant="ghost" size="sm" icon="fa-arrow-left" onClick={onBack}>
          {isRu ? 'Назад' : 'Back'}
        </DvButton>
      </div>

      <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
        <span className="dl-eyebrow">
          1. {isRu ? 'Отсканируйте QR-код в приложении аутентификации' : 'Scan QR code in authenticator app'}
        </span>
        <div className="dl-glass-subtle" style={{ padding: '14px', display: 'flex', gap: '16px', alignItems: 'center', flexWrap: 'wrap' }}>
          {setupData.qrCodeUrl && (
            <img src={setupData.qrCodeUrl} alt="QR Code" style={{ width: '112px', height: '112px', borderRadius: 'var(--dv-radius-md)', background: '#fff', padding: '6px', flexShrink: 0 }} />
          )}
          <div style={{ display: 'flex', flexDirection: 'column', gap: '8px', flex: 1, minWidth: '180px' }}>
            <span style={{ fontSize: '11.5px', color: 'var(--dv-text-muted)' }}>
              {isRu ? 'Ключ для ручного ввода:' : 'Manual Secret:'}
            </span>
            <div className="dl-mono" style={{ fontSize: '12px', fontWeight: 700, color: 'var(--dl-accent)', wordBreak: 'break-all', background: 'rgba(0,0,0,0.35)', padding: '8px 10px', borderRadius: 'var(--dv-radius-sm)', border: '1px solid var(--dl-border)' }}>
              {setupData.secret}
            </div>
            <DvButton
              variant="secondary"
              size="sm"
              icon={copiedSecret ? 'fa-check' : 'fa-copy'}
              onClick={() => {
                if (setupData?.secret) {
                  navigator.clipboard.writeText(setupData.secret);
                  setCopiedSecret(true);
                  setTimeout(() => setCopiedSecret(false), 2000);
                }
              }}
              style={{ width: 'fit-content' }}
            >
              {copiedSecret ? (isRu ? 'Скопировано!' : 'Copied!') : (isRu ? 'Скопировать ключ' : 'Copy key')}
            </DvButton>
          </div>
        </div>
      </div>

      <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
        <span className="dl-eyebrow">
          2. {isRu ? 'Введите 6-значный код подтверждения' : 'Enter 6-digit verification code'}
        </span>
        <input
          type="text"
          maxLength={6}
          placeholder="000000"
          value={code}
          onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))}
          className="dl-mono"
          style={{ fontSize: '18px', fontWeight: 700, letterSpacing: '8px', textAlign: 'center' }}
        />
      </div>

      {setupData.backupCodes && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <span className="dl-eyebrow">
              3. {isRu ? 'Резервные коды восстановления' : 'Backup recovery codes'}
            </span>
            <DvButton
              variant="ghost"
              size="sm"
              icon={copiedBackup ? 'fa-check' : 'fa-copy'}
              onClick={() => {
                navigator.clipboard.writeText(setupData.backupCodes.join('\n'));
                setCopiedBackup(true);
                setTimeout(() => setCopiedBackup(false), 2000);
              }}
            >
              {copiedBackup ? (isRu ? 'Скопированы!' : 'Copied!') : (isRu ? 'Скопировать все' : 'Copy all')}
            </DvButton>
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: '6px', background: 'rgba(0,0,0,0.35)', padding: '10px', borderRadius: 'var(--dv-radius-md)', border: '1px solid var(--dl-border)' }}>
            {setupData.backupCodes.map((c, i) => (
              <div key={i} className="dl-mono" style={{ fontSize: '11.5px', fontWeight: 700, color: 'var(--dv-text-primary)', textAlign: 'center' }}>
                {c}
              </div>
            ))}
          </div>
        </div>
      )}

      {error && (
        <div style={{ color: 'var(--dv-danger)', fontSize: '12.5px', fontWeight: 600, display: 'flex', alignItems: 'center', gap: '6px' }}>
          <i className="fa-solid fa-triangle-exclamation" /> {error}
        </div>
      )}

      <DvButton variant="primary" full icon="fa-shield-halved" loading={loading} onClick={handleEnable}>
        {isRu ? 'Подтвердить и включить 2FA' : 'Confirm & Enable 2FA'}
      </DvButton>
    </GlassPanel>
  );
}

function TwoFactorDisableView({ onBack, onComplete, lang }) {
  const isRu = lang === 'ru';
  const [authInput, setAuthInput] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  const handleDisable = async () => {
    if (!authInput.trim()) {
      setError(isRu ? 'Введите текущий пароль или 6-значный код' : 'Enter current password or 6-digit code');
      return;
    }
    setLoading(true);
    setError('');
    try {
      const isCode = /^\d{6}$/.test(authInput.trim());
      const res = await window.electronAPI.disable2FA(
        isCode ? null : authInput.trim(),
        isCode ? authInput.trim() : null
      );
      if (res.success) onComplete();
      else setError(res.error || (isRu ? 'Неверный пароль или код 2FA' : 'Invalid password or 2FA code'));
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  };

  return (
    <GlassPanel variant="elevated" padding="18px" style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', borderBottom: '1px solid var(--dl-border)', paddingBottom: '12px' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
          <i className="fa-solid fa-unlock" style={{ color: 'var(--dv-danger)', fontSize: '17px' }} />
          <h3 style={{ margin: 0, fontSize: '15px', fontWeight: 700, color: 'var(--dv-text-primary)' }}>
            {isRu ? 'Отключение 2FA защиты' : 'Disable 2FA Auth'}
          </h3>
        </div>
        <DvButton variant="ghost" size="sm" icon="fa-arrow-left" onClick={onBack}>
          {isRu ? 'Назад' : 'Back'}
        </DvButton>
      </div>

      <span style={{ fontSize: '12.5px', color: 'var(--dv-text-secondary)' }}>
        {isRu
          ? 'Для подтверждения введите текущий пароль от аккаунта или 6-значный код из приложения:'
          : 'To confirm disabling 2FA, enter your account password or 6-digit app code:'}
      </span>

      <input
        type="password"
        placeholder={isRu ? 'Пароль или 2FA код...' : 'Password or 2FA code...'}
        value={authInput}
        onChange={(e) => setAuthInput(e.target.value)}
      />

      {error && (
        <div style={{ color: 'var(--dv-danger)', fontSize: '12.5px', fontWeight: 600, display: 'flex', alignItems: 'center', gap: '6px' }}>
          <i className="fa-solid fa-triangle-exclamation" /> {error}
        </div>
      )}

      <DvButton variant="danger" full icon="fa-trash-can" loading={loading} onClick={handleDisable}>
        {isRu ? 'Отключить защиту 2FA' : 'Disable 2FA Protection'}
      </DvButton>
    </GlassPanel>
  );
}

export default function ProfilePage({ profile: initialProfile, isOwnProfile = true, onBack, onLogout, currentPack, onProfileUpdate, showConfirm, showAlert }) {
  const { t, lang } = useTranslation();
  const isRu = lang === 'ru';

  const [profile, setProfile] = useState(initialProfile);
  const [authServerUrl, setAuthServerUrl] = useState('https://mcauth.diverlin.ru');
  const [skinUrl, setSkinUrl] = useState(null);
  const [capeUrl, setCapeUrl] = useState(null);
  const [loading, setLoading] = useState(true);
  const [uploadStatus, setUploadStatus] = useState(null);
  const [capeDeleting, setCapeDeleting] = useState(false);
  const [copiedUuid, setCopiedUuid] = useState(false);

  useEffect(() => {
    if (window.electronAPI && window.electronAPI.getAuthServerUrl) {
      window.electronAPI.getAuthServerUrl().then(url => {
        if (url) setAuthServerUrl(url.replace(/\/$/, ''));
      });
    }
  }, []);

  const [activeTab, setActiveTab] = useState('style');
  const [studioAutoRotate, setStudioAutoRotate] = useState(true);
  const [studioIsWalking, setStudioIsWalking] = useState(true);
  const [isPreviewMode, setIsPreviewMode] = useState(false);

  const [bioText, setBioText] = useState(profile.bio || '');
  const [statusEmoji, setStatusEmoji] = useState(profile.status_emoji || '🎮');
  const [statusText, setStatusText] = useState(profile.status_text || '');
  const [profileBgType, setProfileBgType] = useState(profile.profile_bg_type || 'preset');
  const [profileBgValue, setProfileBgValue] = useState(profile.profile_bg_value || 'preset-1');
  const [avatarType, setAvatarType] = useState(profile.avatar_type || 'minecraft');
  const [avatarUrl, setAvatarUrl] = useState(profile.avatar_url || '');
  const [avatarBorderColor, setAvatarBorderColor] = useState(profile.avatar_border_color || '#a78bfa');
  const [skinVariant, setSkinVariant] = useState(profile.skin_model || 'classic');

  const [oldPassword, setOldPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [passwordStatus, setPasswordStatus] = useState(null);
  const [passwordLoading, setPasswordLoading] = useState(false);
  const [googleLoading, setGoogleLoading] = useState(false);

  const [twoFactorEnabled, setTwoFactorEnabled] = useState(!!profile.two_factor_enabled);
  const [setupData, setSetupData] = useState(null);

  const handleStart2FA = async () => {
    try {
      const res = await window.electronAPI.setup2FA();
      if (res.success) {
        setSetupData(res);
        setActiveTab('2fa_setup');
      } else {
        showAlert(t('error'), res.error || (isRu ? 'Не удалось запросить секрет 2FA' : 'Failed to initialize 2FA'));
      }
    } catch (err) {
      showAlert(t('error'), err.message);
    }
  };

  useEffect(() => {
    setProfile(initialProfile);
    setBioText(initialProfile.bio || '');
    setStatusEmoji(initialProfile.status_emoji || '🎮');
    setStatusText(initialProfile.status_text || '');
    setProfileBgType(initialProfile.profile_bg_type || 'preset');
    setProfileBgValue(initialProfile.profile_bg_value || 'preset-1');
    setAvatarType(initialProfile.avatar_type || 'minecraft');
    setAvatarUrl(initialProfile.avatar_url || '');
    setSkinVariant(initialProfile.skin_model || 'classic');
    setTwoFactorEnabled(!!initialProfile.two_factor_enabled);
    if (initialProfile.avatar_border_color) setAvatarBorderColor(initialProfile.avatar_border_color);
  }, [initialProfile]);

  const onProfileUpdateRef = useRef(onProfileUpdate);
  useEffect(() => {
    onProfileUpdateRef.current = onProfileUpdate;
  }, [onProfileUpdate]);

  const fetchUpdatedProfile = useCallback(async () => {
    if (profile.isOffline) return;
    try {
      const url = await window.electronAPI.getAuthServerUrl();
      const cacheFile = await window.electronAPI.customCheckAuth();
      if (cacheFile && cacheFile.webToken && cacheFile.webToken !== 'offline' && !cacheFile.isOffline) {
        const targetUuid = profile.uuid;
        const response = await fetch(`${url}/api/profile?uuid=${targetUuid}`, {
          headers: { Authorization: `Bearer ${cacheFile.webToken}` },
        });
        if (response.ok) {
          const updated = await response.json();
          setProfile(updated);
          setBioText(updated.bio || '');
          setStatusEmoji(updated.status_emoji || '🎮');
          setStatusText(updated.status_text || '');
          setProfileBgType(updated.profile_bg_type || 'preset');
          setProfileBgValue(updated.profile_bg_value || 'preset-1');
          setAvatarType(updated.avatar_type || 'minecraft');
          setAvatarUrl(updated.avatar_url || '');
          setSkinVariant(updated.skin_model || 'classic');
          setTwoFactorEnabled(!!updated.two_factor_enabled);
          if (updated.avatar_border_color) setAvatarBorderColor(updated.avatar_border_color);
          if (onProfileUpdateRef.current) onProfileUpdateRef.current(updated);
        }
      }
    } catch (e) {
      console.error('Failed to refresh profile:', e);
    }
  }, [profile.uuid, profile.isOffline]);

  const loadSkinData = useCallback(async () => {
    if (!profile) return;
    setLoading(true);
    try {
      const skinVal = profile.skin_url;
      const capeVal = profile.cape_url;
      if (skinVal) {
        setSkinUrl(skinVal.startsWith('http') ? skinVal : (authServerUrl + skinVal));
      } else {
        const steveResult = await window.electronAPI.getDefaultSkin();
        if (steveResult.success) setSkinUrl(steveResult.skinDataUrl);
      }

      if (capeVal) {
        setCapeUrl(capeVal.startsWith('http') ? capeVal : (authServerUrl + capeVal));
      } else {
        setCapeUrl(null);
      }
    } catch (e) {
      console.error('[ProfilePage] Error fetching skin data:', e);
    } finally {
      setLoading(false);
    }
  }, [profile.skin_url, profile.cape_url, authServerUrl]);

  useEffect(() => {
    fetchUpdatedProfile();
  }, [profile.uuid, fetchUpdatedProfile]);

  useEffect(() => {
    loadSkinData();
  }, [loadSkinData]);

  const handleUploadSkin = async () => {
    setUploadStatus(null);
    try {
      const result = await window.electronAPI.uploadSkin(currentPack?.clientDir, profile.username || profile.name);
      if (result.success) {
        setUploadStatus({ type: 'success', text: isRu ? 'Скин успешно загружен на сервер!' : 'Skin uploaded successfully!' });
        const updatedFields = { skin_url: result.skinUrl };
        setProfile(prev => ({ ...prev, ...updatedFields }));
        if (onProfileUpdate) onProfileUpdate(updatedFields);
      } else if (result.error !== 'Выбор отменен') {
        setUploadStatus({ type: 'error', text: result.error || (isRu ? 'Ошибка загрузки скина' : 'Skin upload error') });
      }
    } catch (err) {
      setUploadStatus({ type: 'error', text: err.message });
    }
  };

  const handleUploadCape = async () => {
    setUploadStatus(null);
    try {
      const result = await window.electronAPI.uploadCape(currentPack?.clientDir, profile.username || profile.name);
      if (result.success) {
        setUploadStatus({ type: 'success', text: isRu ? 'Плащ успешно загружен на сервер!' : 'Cape uploaded successfully!' });
        const updatedFields = { cape_url: result.capeUrl };
        setProfile(prev => ({ ...prev, ...updatedFields }));
        if (onProfileUpdate) onProfileUpdate(updatedFields);
      } else if (result.error !== 'Выбор отменен') {
        setUploadStatus({ type: 'error', text: result.error || (isRu ? 'Ошибка загрузки плаща' : 'Cape upload error') });
      }
    } catch (err) {
      setUploadStatus({ type: 'error', text: err.message });
    }
  };

  const handleDeleteCape = async () => {
    if ((!profile.cape_url && !capeUrl) || capeDeleting) return;
    if (showConfirm) {
      const confirmed = await showConfirm(
        isRu ? 'Удалить плащ?' : 'Delete Cape?',
        isRu ? 'Вы уверены, что хотите удалить текущий плащ? Он исчезнет из профиля и игры.' : 'Are you sure you want to remove your current cape? It will be removed from your profile and in-game.'
      );
      if (!confirmed) return;
    }
    setCapeDeleting(true);
    setUploadStatus(null);
    try {
      const result = await window.electronAPI.deleteCape(currentPack?.clientDir, profile.username || profile.name);
      if (result.success) {
        setCapeUrl(null);
        const updatedFields = { cape_url: null };
        setProfile(prev => ({ ...prev, ...updatedFields }));
        if (onProfileUpdate) onProfileUpdate(updatedFields);
        setUploadStatus({ type: 'success', text: isRu ? 'Плащ успешно удалён!' : 'Cape deleted successfully!' });
      } else {
        setUploadStatus({ type: 'error', text: result.error || (isRu ? 'Ошибка удаления плаща' : 'Cape delete error') });
      }
    } catch (err) {
      setUploadStatus({ type: 'error', text: err.message });
    } finally {
      setCapeDeleting(false);
    }
  };

  const handleCopyUuid = () => {
    navigator.clipboard.writeText(profile.uuid);
    setCopiedUuid(true);
    setTimeout(() => setCopiedUuid(false), 2000);
  };

  const saveCustomization = async (fields) => {
    try {
      const res = await window.electronAPI.updateProfileCustomization(fields);
      if (res.success) {
        setProfile(prev => ({ ...prev, ...res.user }));
        if (onProfileUpdate) onProfileUpdate(res.user);
        return true;
      } else {
        showAlert(t('error'), res.error || (isRu ? 'Ошибка обновления кастомизации' : 'Customization update failed'));
        return false;
      }
    } catch (err) {
      showAlert(t('error'), err.message);
      return false;
    }
  };

  const handleSelectPreset = async (presetId) => {
    setProfileBgType('preset');
    setProfileBgValue(presetId);
    await saveCustomization({ profile_bg_type: 'preset', profile_bg_value: presetId });
  };

  const handleUploadBackground = async () => {
    try {
      const res = await window.electronAPI.uploadBackground();
      if (res.success) {
        setProfileBgType('custom');
        setProfileBgValue(res.profile_bg_value);
        setUploadStatus({ type: 'success', text: isRu ? 'Фон профиля успешно обновлён!' : 'Profile background updated!' });
        if (onProfileUpdate) onProfileUpdate({ profile_bg_type: 'custom', profile_bg_value: res.profile_bg_value });
      } else if (res.error !== 'Выбор отменен') {
        setUploadStatus({ type: 'error', text: res.error });
      }
    } catch (err) {
      setUploadStatus({ type: 'error', text: err.message });
    }
  };

  const handleUploadAvatar = async () => {
    try {
      const res = await window.electronAPI.uploadAvatar();
      if (res.success) {
        setAvatarType('custom');
        setAvatarUrl(res.avatar_url);
        setUploadStatus({ type: 'success', text: isRu ? 'Аватар профиля успешно обновлён!' : 'Profile avatar updated!' });
        if (onProfileUpdate) onProfileUpdate({ avatar_type: 'custom', avatar_url: res.avatar_url });
      } else if (res.error !== 'Выбор отменен') {
        setUploadStatus({ type: 'error', text: res.error });
      }
    } catch (err) {
      setUploadStatus({ type: 'error', text: err.message });
    }
  };

  const handleSwitchAvatarType = async (type) => {
    setAvatarType(type);
    await saveCustomization({ avatar_type: type });
  };

  const handleToggleSkinVariant = async (targetVariant) => {
    const nextVariant = targetVariant || (skinVariant === 'classic' ? 'slim' : 'classic');
    if (nextVariant === skinVariant) return;
    setSkinVariant(nextVariant);
    await saveCustomization({ skin_model: nextVariant });
  };

  const handleSaveStatus = async () => {
    await saveCustomization({
      status_emoji: statusEmoji,
      status_text: statusText,
      bio: bioText,
      avatar_border_color: avatarBorderColor,
    });
    setUploadStatus({ type: 'success', text: isRu ? 'Профиль успешно сохранён!' : 'Profile saved successfully!' });
  };

  const handleSelectBorderColor = async (color) => {
    setAvatarBorderColor(color);
    await saveCustomization({ avatar_border_color: color });
  };

  const handleLinkGoogle = async () => {
    setGoogleLoading(true);
    try {
      const result = await window.electronAPI.startGoogleAuth('link');
      if (result.success) {
        await fetchUpdatedProfile();
        setUploadStatus({ type: 'success', text: isRu ? `Google аккаунт ${result.email} привязан!` : `Google account ${result.email} linked!` });
      } else {
        showAlert(t('error'), result.error || (isRu ? 'Ошибка привязки Google' : 'Google link error'));
      }
    } catch (e) {
      showAlert(t('error'), e.message);
    } finally {
      setGoogleLoading(false);
    }
  };

  const handleUnlinkGoogle = async () => {
    const confirmed = await showConfirm(
      isRu ? 'Отвязать Google?' : 'Unlink Google?',
      isRu ? 'Вы уверены, что хотите отвязать Google аккаунт?' : 'Are you sure you want to unlink Google account?'
    );
    if (!confirmed) return;
    setGoogleLoading(true);
    try {
      const result = await window.electronAPI.unlinkGoogle();
      if (result.success) {
        await fetchUpdatedProfile();
        setUploadStatus({ type: 'success', text: isRu ? 'Google аккаунт успешно отвязан!' : 'Google account unlinked!' });
      } else {
        showAlert(t('error'), result.error || (isRu ? 'Ошибка отвязки Google' : 'Google unlink error'));
      }
    } catch (e) {
      showAlert(t('error'), e.message);
    } finally {
      setGoogleLoading(false);
    }
  };

  const handleSavePassword = async (e) => {
    e.preventDefault();
    setPasswordStatus(null);
    if (newPassword.length < 4) {
      setPasswordStatus({ type: 'error', text: isRu ? 'Пароль должен быть не менее 4 символов' : 'Password must be at least 4 characters' });
      return;
    }
    if (newPassword !== confirmPassword) {
      setPasswordStatus({ type: 'error', text: isRu ? 'Пароли не совпадают' : 'Passwords do not match' });
      return;
    }

    setPasswordLoading(true);
    try {
      const res = await window.electronAPI.changePassword(oldPassword, newPassword);
      if (res.success) {
        setPasswordStatus({ type: 'success', text: isRu ? 'Пароль успешно изменён!' : 'Password changed successfully!' });
        setOldPassword('');
        setNewPassword('');
        setConfirmPassword('');
      } else {
        setPasswordStatus({ type: 'error', text: res.error || (isRu ? 'Ошибка смены пароля' : 'Password change error') });
      }
    } catch (err) {
      setPasswordStatus({ type: 'error', text: err.message });
    } finally {
      setPasswordLoading(false);
    }
  };

  const currentBgStyle = profileBgType === 'preset'
    ? { background: PRESET_GRADIENTS[profileBgValue] || PRESET_GRADIENTS['preset-1'] }
    : { backgroundImage: `url(${getAvatarUrl(profileBgValue)})`, backgroundSize: 'cover', backgroundPosition: 'center' };

  const finalAvatarUrl = getAvatarUrl(avatarUrl);
  const resolvedBorder = avatarBorderColor || profile.avatar_border_color || 'var(--dl-border-strong)';

  const pageTitle = isOwnProfile
    ? isPreviewMode
      ? (isRu ? 'Предпросмотр профиля' : 'Profile Preview')
      : (isRu ? 'Личный кабинет' : 'Account Panel')
    : (isRu ? 'Профиль игрока' : 'Player Profile');

  return (
    <div style={{ display: 'flex', flexDirection: 'column', height: '100%', minHeight: 0, width: '100%' }}>
      <SectionHeader
        title={pageTitle}
        actions={
          <>
            {!isOwnProfile && (
              <DvButton variant="secondary" size="sm" icon="fa-arrow-left" onClick={onBack}>
                {t('mods_back') || (isRu ? 'Назад' : 'Back')}
              </DvButton>
            )}
            {isOwnProfile && (
              <DvButton
                variant={isPreviewMode ? 'danger' : 'secondary'}
                size="sm"
                icon={isPreviewMode ? 'fa-pen-to-square' : 'fa-eye'}
                onClick={() => setIsPreviewMode(!isPreviewMode)}
              >
                {isPreviewMode
                  ? (isRu ? 'К редактору' : 'Back to Editor')
                  : (isRu ? 'Глазами игроков' : 'View as Player')}
              </DvButton>
            )}
          </>
        }
      />

      {isOwnProfile && !isPreviewMode ? (
        profile.isOffline ? (
          <div style={{ flex: 1, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
            <GlassPanel variant="glass" padding="32px" style={{ maxWidth: '420px', textAlign: 'center', display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '14px' }}>
              <div style={{ width: '52px', height: '52px', borderRadius: 'var(--dv-radius-lg)', background: 'rgba(245,166,35,0.14)', border: '1px solid rgba(245,166,35,0.32)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                <i className="fa-solid fa-wifi" style={{ color: 'var(--dv-warning)', fontSize: '20px' }} />
              </div>
              <div>
                <div className="dl-display" style={{ fontSize: '18px', color: 'var(--dv-text-primary)', marginBottom: '6px' }}>
                  {isRu ? 'Офлайн-режим' : 'Offline Mode'}
                </div>
                <div style={{ color: 'var(--dv-text-secondary)', fontSize: '12.5px', lineHeight: 1.5 }}>
                  {isRu
                    ? 'Кастомизация профиля недоступна. Войдите с учётной записью сервера.'
                    : 'Profile customization unavailable. Please login with a server account.'}
                </div>
              </div>
              <DvButton variant="danger" icon="fa-right-from-bracket" onClick={onLogout}>
                {isRu ? 'Выйти в меню авторизации' : 'Return to Login Screen'}
              </DvButton>
            </GlassPanel>
          </div>
        ) : (
          /* Двухколоночная Split Bento Studio без внешнего GlassPanel (реальный блюр на каждой карточке!) */
          <div className="dl-profile-studio" style={{ flex: 1, minHeight: 0, overflowY: 'auto', paddingRight: '2px' }}>
            {/* ЛЕВАЯ СТУДИЙНАЯ КОЛОНКА: Живая карточка идентичности + постоянный 3D скин */}
            <div style={{ display: 'flex', flexDirection: 'column', gap: '12px', minWidth: 0 }}>
              {/* Карточка паспорта */}
              <div
                style={{
                  ...currentBgStyle,
                  position: 'relative',
                  padding: '18px',
                  borderRadius: 'var(--dv-radius-lg)',
                  border: '1px solid var(--dl-border)',
                  overflow: 'hidden',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: '14px',
                  flexShrink: 0,
                }}
              >
                <div style={{ position: 'absolute', inset: 0, background: 'linear-gradient(180deg, rgba(10,10,14,0.45) 0%, rgba(10,10,14,0.88) 100%)', zIndex: 1 }} />

                <div style={{ position: 'relative', zIndex: 2, display: 'flex', alignItems: 'center', gap: '14px', minWidth: 0 }}>
                  {avatarType === 'custom' && avatarUrl ? (
                    <img
                      src={finalAvatarUrl}
                      alt="Avatar"
                      style={{
                        width: '58px',
                        height: '58px',
                        borderRadius: 'var(--dv-radius-md)',
                        objectFit: 'cover',
                        border: `2px solid ${resolvedBorder}`,
                        flexShrink: 0,
                      }}
                    />
                  ) : (
                    <div style={{ border: `2px solid ${resolvedBorder}`, borderRadius: 'var(--dv-radius-md)', padding: '2px', background: 'rgba(0,0,0,0.45)', flexShrink: 0 }}>
                      <MinecraftAvatar skinDataUrl={skinUrl} size={52} />
                    </div>
                  )}

                  <div style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', gap: '4px' }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' }}>
                      {profile.badge && <span style={getBadgeStyle(profile.badge)}>{getBadgeText(profile.badge)}</span>}
                      <span className="dl-eyebrow" style={{ color: profile.is_admin ? 'var(--dl-accent)' : 'var(--dv-text-secondary)' }}>
                        {profile.is_admin ? (isRu ? 'Администратор' : 'Admin') : (isRu ? 'Игрок' : 'Player')}
                      </span>
                    </div>
                    <div className="dl-display" style={{ fontSize: '19px', color: 'var(--dv-text-primary)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                      {profile.username || profile.name}
                    </div>
                  </div>
                </div>

                <div style={{ position: 'relative', zIndex: 2, display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px', flexWrap: 'wrap' }}>
                  <div style={{ fontSize: '12px', color: statusText ? 'var(--dv-text-primary)' : 'var(--dv-text-muted)', display: 'flex', alignItems: 'center', gap: '5px', minWidth: 0 }}>
                    <span>{statusEmoji}</span>
                    <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                      {statusText || (isRu ? 'Статус не задан' : 'No status')}
                    </span>
                  </div>

                  <button
                    type="button"
                    onClick={handleCopyUuid}
                    className="dl-glass-elevated dl-mono"
                    style={{
                      fontSize: '11px',
                      color: copiedUuid ? 'var(--dl-accent)' : 'var(--dv-text-secondary)',
                      cursor: 'pointer',
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: '5px',
                      padding: '4px 8px',
                      borderRadius: 'var(--dv-radius-sm)',
                    }}
                  >
                    <i className={`fa-solid ${copiedUuid ? 'fa-check' : 'fa-copy'}`} />
                    {copiedUuid ? (isRu ? 'Скопировано' : 'Copied') : `${(profile.uuid || '').replace(/-/g, '').substring(0, 10)}...`}
                  </button>
                </div>
              </div>

              {/* Живая 3D витрина персонажа */}
              <GlassPanel variant="glass" padding="14px" style={{ flex: 1, minHeight: '270px', display: 'flex', flexDirection: 'column', gap: '10px' }}>
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                  <span className="dl-eyebrow">{isRu ? '3D Модель' : '3D Character'}</span>
                  <span className="dl-mono" style={{ fontSize: '11px', fontWeight: 700, color: 'var(--dl-accent)' }}>
                    {skinVariant === 'classic' ? 'Steve (4px)' : 'Alex (3px)'}
                  </span>
                </div>

                <div style={{ flex: 1, minHeight: '185px', background: 'radial-gradient(circle, rgba(255,255,255,0.06) 0%, transparent 72%)', borderRadius: 'var(--dv-radius-md)', overflow: 'hidden', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                  {loading ? (
                    <i className="fa-solid fa-circle-notch fa-spin" style={{ color: 'var(--dl-accent)', fontSize: '22px' }} />
                  ) : (
                    <SkinViewer
                      skinDataUrl={skinUrl}
                      capeDataUrl={capeUrl}
                      skinVariant={skinVariant}
                      fillContainer={true}
                      autoRotate={studioAutoRotate}
                      isWalking={studioIsWalking}
                    />
                  )}
                </div>

                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '8px', flexShrink: 0 }}>
                  <DvButton
                    variant={studioAutoRotate ? 'primary' : 'secondary'}
                    size="sm"
                    icon={studioAutoRotate ? 'fa-pause' : 'fa-play'}
                    onClick={() => setStudioAutoRotate(!studioAutoRotate)}
                  >
                    {studioAutoRotate ? (isRu ? 'Вращение' : 'Rotate') : (isRu ? 'Пауза' : 'Pause')}
                  </DvButton>
                  <DvButton
                    variant={studioIsWalking ? 'primary' : 'secondary'}
                    size="sm"
                    icon="fa-person-walking"
                    onClick={() => setStudioIsWalking(!studioIsWalking)}
                  >
                    {studioIsWalking ? (isRu ? 'Идёт' : 'Walk') : (isRu ? 'Стоит' : 'Idle')}
                  </DvButton>
                </div>
              </GlassPanel>
            </div>

            {/* ПРАВАЯ МОДУЛЬНАЯ ОБЛАСТЬ: Отдельные матовые карточки */}
            <div style={{ flex: 1, minWidth: 0, minHeight: 0, display: 'flex', flexDirection: 'column', gap: '12px' }}>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: '10px', flexShrink: 0 }}>
                <DvSegmented
                  size="sm"
                  value={activeTab === '2fa_setup' || activeTab === '2fa_disable' ? 'security' : activeTab}
                  onChange={setActiveTab}
                  items={[
                    { id: 'style', label: isRu ? 'Стиль и статус' : 'Style & Status', icon: 'fa-palette' },
                    { id: 'skin', label: isRu ? 'Скин и плащ' : 'Skin & Cape', icon: 'fa-shirt' },
                    { id: 'security', label: isRu ? 'Безопасность' : 'Security', icon: 'fa-shield-halved' },
                  ]}
                />
              </div>

              {uploadStatus && (
                <GlassPanel
                  variant="elevated"
                  padding="10px 14px"
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: '8px',
                    fontSize: '12.5px',
                    fontWeight: 600,
                    flexShrink: 0,
                    borderColor: uploadStatus.type === 'error' ? 'rgba(248,113,113,0.4)' : 'var(--dl-accent-border)',
                    color: uploadStatus.type === 'error' ? 'var(--dv-danger)' : 'var(--dl-accent)',
                  }}
                >
                  <i className={`fa-solid ${uploadStatus.type === 'error' ? 'fa-circle-xmark' : 'fa-circle-check'}`} />
                  <span style={{ flex: 1 }}>{uploadStatus.text}</span>
                  <button type="button" onClick={() => setUploadStatus(null)} style={{ background: 'transparent', border: 'none', color: 'inherit', cursor: 'pointer' }}>
                    <i className="fa-solid fa-xmark" />
                  </button>
                </GlassPanel>
              )}

              <div style={{ flex: 1, minHeight: 0, overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: '12px', paddingRight: '4px' }}>
                {activeTab === '2fa_setup' && setupData && (
                  <TwoFactorSetupView
                    setupData={setupData}
                    onBack={() => setActiveTab('security')}
                    onComplete={() => {
                      setTwoFactorEnabled(true);
                      setActiveTab('security');
                      setUploadStatus({ type: 'success', text: isRu ? 'Двухфакторная аутентификация успешно включена!' : '2FA Protection enabled!' });
                    }}
                    lang={lang}
                  />
                )}

                {activeTab === '2fa_disable' && (
                  <TwoFactorDisableView
                    onBack={() => setActiveTab('security')}
                    onComplete={() => {
                      setTwoFactorEnabled(false);
                      setActiveTab('security');
                      setUploadStatus({ type: 'success', text: isRu ? 'Двухфакторная аутентификация отключена' : '2FA Protection disabled' });
                    }}
                    lang={lang}
                  />
                )}

                {activeTab === 'style' && (
                  <>
                    <GlassPanel variant="glass" padding="16px" style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
                      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: '8px' }}>
                        <span className="dl-eyebrow">{isRu ? 'Фон карточки профиля' : 'Profile Card Background'}</span>
                        <DvButton variant="secondary" size="sm" icon="fa-image" onClick={handleUploadBackground}>
                          {isRu ? 'Загрузить фон / GIF' : 'Upload Image / GIF'}
                        </DvButton>
                      </div>
                      <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px', alignItems: 'center' }}>
                        {Object.keys(PRESET_GRADIENTS).map((key) => {
                          const active = profileBgType === 'preset' && profileBgValue === key;
                          return (
                            <button
                              key={key}
                              type="button"
                              onClick={() => handleSelectPreset(key)}
                              style={{
                                width: '36px',
                                height: '36px',
                                borderRadius: 'var(--dv-radius-md)',
                                border: active ? '2px solid var(--dv-text-primary)' : '1px solid var(--dl-border-strong)',
                                background: PRESET_GRADIENTS[key],
                                cursor: 'pointer',
                              }}
                              title={key}
                            />
                          );
                        })}
                      </div>
                    </GlassPanel>

                    <GlassPanel variant="glass" padding="16px" style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
                      <span className="dl-eyebrow">{isRu ? 'Аватар и рамка' : 'Avatar & Border Color'}</span>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap' }}>
                        <DvSegmented
                          size="sm"
                          value={avatarType}
                          onChange={handleSwitchAvatarType}
                          items={[
                            { id: 'minecraft', label: isRu ? 'Голова скина' : 'Minecraft Head', icon: 'fa-cube' },
                            { id: 'custom', label: isRu ? 'Свой аватар' : 'Custom Avatar', icon: 'fa-image' },
                          ]}
                        />
                        {avatarType === 'custom' && (
                          <DvButton variant="secondary" size="sm" icon="fa-upload" onClick={handleUploadAvatar}>
                            {isRu ? 'Загрузить фото (≤2МБ)' : 'Upload (≤2MB)'}
                          </DvButton>
                        )}
                      </div>

                      <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                        {['#a78bfa', '#10b981', '#3b82f6', '#f59e0b', '#ec4899', '#ef4444', '#06b6d4', '#eab308'].map(color => (
                          <button
                            key={color}
                            type="button"
                            onClick={() => handleSelectBorderColor(color)}
                            style={{
                              width: '26px',
                              height: '26px',
                              borderRadius: '50%',
                              background: color,
                              border: avatarBorderColor === color ? '2.5px solid #fff' : '1.5px solid var(--dl-border)',
                              cursor: 'pointer',
                            }}
                          />
                        ))}
                        <div style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', marginLeft: '4px' }}>
                          <input
                            type="color"
                            value={avatarBorderColor}
                            onChange={(e) => handleSelectBorderColor(e.target.value)}
                            style={{ width: '28px', height: '28px', padding: 0, border: 'none', borderRadius: '6px', cursor: 'pointer', background: 'transparent' }}
                          />
                          <span className="dl-mono" style={{ fontSize: '12px', color: 'var(--dv-text-secondary)' }}>{avatarBorderColor}</span>
                        </div>
                      </div>
                    </GlassPanel>

                    <GlassPanel variant="glass" padding="16px" style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
                      <span className="dl-eyebrow">{isRu ? 'Статус и о себе' : 'Status & Bio'}</span>
                      <div style={{ display: 'flex', gap: '10px', alignItems: 'center' }}>
                        <EmojiPicker value={statusEmoji} onChange={setStatusEmoji} lang={lang} />
                        <input
                          type="text"
                          placeholder={isRu ? 'Чем вы сейчас занимаетесь?' : 'What are you doing now?'}
                          value={statusText}
                          onChange={(e) => setStatusText(e.target.value)}
                          maxLength={50}
                          style={{ flex: 1 }}
                        />
                      </div>
                      <textarea
                        placeholder={isRu ? 'Расскажите о себе...' : 'Write bio description...'}
                        value={bioText}
                        onChange={(e) => setBioText(e.target.value)}
                        maxLength={150}
                        style={{ minHeight: '64px', resize: 'vertical' }}
                      />
                      <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
                        <DvButton variant="primary" size="md" icon="fa-floppy-disk" onClick={handleSaveStatus}>
                          {isRu ? 'Сохранить изменения' : 'Save Style & Status'}
                        </DvButton>
                      </div>
                    </GlassPanel>
                  </>
                )}

                {activeTab === 'skin' && (
                  <>
                    <GlassPanel variant="glass" padding="16px" style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
                      <span className="dl-eyebrow">{isRu ? 'Модель рук персонажа' : 'Character Arm Model'}</span>
                      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '10px' }}>
                        {[
                          { id: 'classic', label: 'Classic (Steve)', desc: isRu ? '4px стандартные руки' : '4px classic arms', icon: 'fa-user-large' },
                          { id: 'slim', label: 'Slim (Alex)', desc: isRu ? '3px тонкие руки' : '3px slim arms', icon: 'fa-user-ninja' },
                        ].map(v => {
                          const active = skinVariant === v.id;
                          return (
                            <button
                              key={v.id}
                              type="button"
                              onClick={() => handleToggleSkinVariant(v.id)}
                              className="dl-glass-subtle"
                              style={{
                                padding: '12px',
                                borderColor: active ? 'var(--dl-accent-border)' : 'var(--dl-border)',
                                background: active ? 'var(--dl-accent-soft)' : undefined,
                                cursor: 'pointer',
                                display: 'flex',
                                alignItems: 'center',
                                gap: '10px',
                                textAlign: 'left',
                              }}
                            >
                              <div style={{
                                width: '34px',
                                height: '34px',
                                borderRadius: 'var(--dv-radius-sm)',
                                background: active ? 'var(--dl-accent)' : 'rgba(255,255,255,0.06)',
                                color: active ? 'var(--dl-accent-fg)' : 'var(--dv-text-muted)',
                                display: 'flex',
                                alignItems: 'center',
                                justifyContent: 'center',
                                flexShrink: 0,
                              }}>
                                <i className={`fa-solid ${v.icon}`} />
                              </div>
                              <div>
                                <div style={{ fontSize: '13px', fontWeight: 700, color: 'var(--dv-text-primary)' }}>{v.label}</div>
                                <div style={{ fontSize: '11px', color: 'var(--dv-text-muted)' }}>{v.desc}</div>
                              </div>
                            </button>
                          );
                        })}
                      </div>
                    </GlassPanel>

                    <GlassPanel variant="glass" padding="16px" style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '12px', flexWrap: 'wrap' }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
                        <div style={{ width: '40px', height: '40px', borderRadius: 'var(--dv-radius-md)', background: 'var(--dl-accent-soft)', border: '1px solid var(--dl-accent-border)', display: 'flex', alignItems: 'center', justifyContent: 'center', color: 'var(--dl-accent)' }}>
                          <i className="fa-solid fa-file-arrow-up" style={{ fontSize: '16px' }} />
                        </div>
                        <div>
                          <div style={{ fontSize: '13.5px', fontWeight: 700, color: 'var(--dv-text-primary)' }}>
                            {isRu ? 'Скин персонажа (PNG)' : 'Character Skin (PNG)'}
                          </div>
                          <div style={{ fontSize: '12px', color: 'var(--dv-text-muted)' }}>
                            {isRu ? 'Форматы 64x64 или 64x32 пикселя' : '64x64 or 64x32 PNG file'}
                          </div>
                        </div>
                      </div>
                      <DvButton variant="primary" size="sm" icon="fa-upload" onClick={handleUploadSkin}>
                        {isRu ? 'Загрузить скин' : 'Upload Skin'}
                      </DvButton>
                    </GlassPanel>

                    <GlassPanel variant="glass" padding="16px" style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '12px', flexWrap: 'wrap' }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
                        <div style={{ width: '40px', height: '40px', borderRadius: 'var(--dv-radius-md)', background: 'rgba(255,255,255,0.06)', border: '1px solid var(--dl-border)', display: 'flex', alignItems: 'center', justifyContent: 'center', color: 'var(--dv-text-primary)' }}>
                          <i className="fa-solid fa-vest-patches" style={{ fontSize: '16px' }} />
                        </div>
                        <div>
                          <div style={{ fontSize: '13.5px', fontWeight: 700, color: 'var(--dv-text-primary)' }}>
                            {isRu ? 'Плащ персонажа (PNG)' : 'Character Cape (PNG)'}
                          </div>
                          <div style={{ fontSize: '12px', color: 'var(--dv-text-muted)' }}>
                            {isRu ? 'Отображается за спиной в лаунчере и игре' : 'Displayed on character back'}
                          </div>
                        </div>
                      </div>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                        <DvButton variant="secondary" size="sm" icon="fa-circle-chevron-up" onClick={handleUploadCape} disabled={capeDeleting}>
                          {isRu ? 'Загрузить плащ' : 'Upload Cape'}
                        </DvButton>
                        {(profile.cape_url || capeUrl) && (
                          <DvButton
                            variant="danger"
                            size="sm"
                            icon="fa-trash-can"
                            loading={capeDeleting}
                            onClick={handleDeleteCape}
                          >
                            {isRu ? 'Удалить плащ' : 'Delete Cape'}
                          </DvButton>
                        )}
                      </div>
                    </GlassPanel>
                  </>
                )}

                {activeTab === 'security' && (
                  <>
                    <GlassPanel variant="glass" padding="16px" style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: '12px' }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
                        <i className="fa-solid fa-shield-halved" style={{ color: 'var(--dl-accent)', fontSize: '18px' }} />
                        <div>
                          <div style={{ fontSize: '13.5px', fontWeight: 700, color: 'var(--dv-text-primary)' }}>
                            {isRu ? 'Двухфакторная аутентификация (2FA)' : 'Two-Factor Authentication (2FA)'}
                          </div>
                          <div style={{ fontSize: '11.5px', color: 'var(--dv-text-muted)' }}>Google Authenticator, Authy, Yandex Key</div>
                        </div>
                      </div>

                      <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                        <span style={{
                          height: '34px',
                          padding: '0 10px',
                          borderRadius: 'var(--dv-radius-sm)',
                          fontSize: '12px',
                          fontWeight: 600,
                          display: 'inline-flex',
                          alignItems: 'center',
                          background: twoFactorEnabled ? 'var(--dl-accent-soft)' : 'rgba(255,255,255,0.05)',
                          border: `1px solid ${twoFactorEnabled ? 'var(--dl-accent-border)' : 'var(--dl-border)'}`,
                          color: twoFactorEnabled ? 'var(--dl-accent)' : 'var(--dv-text-muted)',
                        }}>
                          {twoFactorEnabled ? (isRu ? 'Подключено' : 'Enabled') : (isRu ? 'Отключено' : 'Disabled')}
                        </span>
                        {twoFactorEnabled ? (
                          <DvButton variant="danger" size="sm" icon="fa-unlock" onClick={() => setActiveTab('2fa_disable')}>
                            {isRu ? 'Отключить' : 'Disable'}
                          </DvButton>
                        ) : (
                          <DvButton variant="primary" size="sm" icon="fa-shield-halved" onClick={handleStart2FA}>
                            {isRu ? 'Настроить' : 'Setup 2FA'}
                          </DvButton>
                        )}
                      </div>
                    </GlassPanel>

                    <GlassPanel variant="glass" padding="16px" style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: '12px', borderColor: profile.google_email ? 'var(--dl-accent-border)' : 'rgba(245,166,35,0.34)' }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
                        <div style={{
                          width: '34px',
                          height: '34px',
                          borderRadius: 'var(--dv-radius-md)',
                          background: profile.google_email ? 'var(--dl-accent-soft)' : 'rgba(245,166,35,0.14)',
                          color: profile.google_email ? 'var(--dl-accent)' : 'var(--dv-warning)',
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'center',
                        }}>
                          <i className={profile.google_email ? 'fa-brands fa-google' : 'fa-solid fa-circle-exclamation'} />
                        </div>
                        <div>
                          <div className="dl-eyebrow">
                            {profile.google_email ? (isRu ? 'Google верифицирован' : 'Google Verified') : (isRu ? 'Google не привязан' : 'Not Linked')}
                          </div>
                          <div style={{ fontSize: '13px', color: 'var(--dv-text-primary)', fontWeight: 600 }}>
                            {profile.google_email || (isRu ? 'Привяжите Google для быстрого входа' : 'Link Google account')}
                          </div>
                        </div>
                      </div>

                      {profile.google_email ? (
                        <DvButton variant="danger" size="sm" loading={googleLoading} onClick={handleUnlinkGoogle}>
                          {isRu ? 'Отвязать' : 'Unlink'}
                        </DvButton>
                      ) : (
                        <DvButton variant="primary" size="sm" icon="fa-brands fa-google" loading={googleLoading} onClick={handleLinkGoogle}>
                          {isRu ? 'Привязать' : 'Link'}
                        </DvButton>
                      )}
                    </GlassPanel>

                    <GlassPanel variant="glass" padding="16px" style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
                      <span className="dl-eyebrow">{isRu ? 'Смена пароля' : 'Change Password'}</span>
                      <form onSubmit={handleSavePassword} style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
                        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: '10px' }}>
                          <input type="password" placeholder={isRu ? 'Текущий пароль' : 'Current Password'} value={oldPassword} onChange={(e) => setOldPassword(e.target.value)} required />
                          <input type="password" placeholder={isRu ? 'Новый пароль' : 'New Password'} value={newPassword} onChange={(e) => setNewPassword(e.target.value)} required />
                          <input type="password" placeholder={isRu ? 'Повторите' : 'Confirm'} value={confirmPassword} onChange={(e) => setConfirmPassword(e.target.value)} required />
                        </div>
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '12px', flexWrap: 'wrap' }}>
                          {passwordStatus ? (
                            <span style={{ fontSize: '12px', fontWeight: 600, color: passwordStatus.type === 'error' ? 'var(--dv-danger)' : 'var(--dl-accent)' }}>
                              {passwordStatus.text}
                            </span>
                          ) : <span />}
                          <DvButton type="submit" variant="secondary" size="sm" loading={passwordLoading}>
                            {isRu ? 'Обновить пароль' : 'Update Password'}
                          </DvButton>
                        </div>
                      </form>
                    </GlassPanel>

                    <GlassPanel variant="glass" padding="14px 16px" style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '12px' }}>
                      <span style={{ fontSize: '12.5px', color: 'var(--dv-text-secondary)' }}>
                        {isRu ? 'Завершить текущую сессию аккаунта на этом ПК' : 'Sign out from this device'}
                      </span>
                      <DvButton variant="danger" size="sm" icon="fa-right-from-bracket" onClick={onLogout}>
                        {isRu ? 'Выйти из аккаунта' : 'Logout'}
                      </DvButton>
                    </GlassPanel>
                  </>
                )}
              </div>
            </div>
          </div>
        )
      ) : (
        /* ПУБЛИЧНАЯ ВИТРИНА ИГРОКА */
        <div className="dl-profile-public" style={{ flex: 1, minHeight: 0, overflowY: 'auto' }}>
          <div
            style={{
              ...currentBgStyle,
              position: 'relative',
              borderRadius: 'var(--dv-radius-lg)',
              border: '1px solid var(--dl-border)',
              overflow: 'hidden',
              display: 'flex',
              flexDirection: 'column',
              padding: '28px',
              minHeight: '320px',
            }}
          >
            <div style={{ position: 'absolute', inset: 0, background: 'linear-gradient(180deg, rgba(10,10,14,0.42) 0%, rgba(10,10,14,0.88) 100%)', zIndex: 1 }} />

            <div style={{ position: 'relative', zIndex: 2, display: 'flex', flexDirection: 'column', height: '100%' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '18px' }}>
                {avatarType === 'custom' && avatarUrl ? (
                  <img
                    src={finalAvatarUrl}
                    alt="Avatar"
                    style={{
                      width: '78px',
                      height: '78px',
                      borderRadius: 'var(--dv-radius-lg)',
                      objectFit: 'cover',
                      border: `2.5px solid ${resolvedBorder}`,
                    }}
                  />
                ) : (
                  <div style={{ border: `2.5px solid ${resolvedBorder}`, borderRadius: 'var(--dv-radius-lg)', padding: '2px', background: 'rgba(0,0,0,0.45)' }}>
                    <MinecraftAvatar skinDataUrl={skinUrl} size={72} />
                  </div>
                )}

                <div style={{ display: 'flex', flexDirection: 'column', gap: '6px', minWidth: 0 }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap' }}>
                    {profile.badge && <span style={getBadgeStyle(profile.badge)}>{getBadgeText(profile.badge)}</span>}
                    <dv-blur-text
                      class="dl-page-title"
                      text={profile.username || profile.name}
                      by="chars"
                      delay="25"
                    />
                  </div>
                  <span className="dl-eyebrow" style={{ color: profile.is_admin ? 'var(--dl-accent)' : 'var(--dv-text-secondary)' }}>
                    {profile.is_admin ? (isRu ? 'Администратор сервера' : 'Server Administrator') : (isRu ? 'Игрок сообщества' : 'Community Player')}
                  </span>
                </div>
              </div>

              <div style={{ marginTop: '22px', flex: 1, display: 'flex', flexDirection: 'column', gap: '12px' }}>
                {(statusText || statusEmoji) && (
                  <GlassPanel variant="elevated" padding="12px 16px" style={{ display: 'flex', alignItems: 'center', gap: '8px', color: 'var(--dv-text-primary)', fontSize: '14px', fontWeight: 600 }}>
                    <span>{statusEmoji}</span>
                    <span>{statusText}</span>
                  </GlassPanel>
                )}

                {(bioText || profile.bio) && (
                  <GlassPanel variant="glass" padding="12px 14px" style={{ color: 'var(--dv-text-secondary)', fontSize: '13px', lineHeight: 1.55 }}>
                    {bioText || profile.bio}
                  </GlassPanel>
                )}
              </div>
            </div>
          </div>

          <GlassPanel variant="glass" padding="16px" style={{ display: 'flex', flexDirection: 'column', minHeight: '320px' }}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '8px' }}>
              <span className="dl-eyebrow">{isRu ? '3D Модель игрока' : '3D Player Model'}</span>
              <span className="dl-mono" style={{ fontSize: '11px', color: 'var(--dl-accent)' }}>
                {skinVariant === 'classic' ? 'Steve' : 'Alex'}
              </span>
            </div>
            <div style={{ flex: 1, minHeight: 0, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
              {loading ? (
                <div style={{ display: 'flex', alignItems: 'center', gap: '10px', color: 'var(--dv-text-secondary)' }}>
                  <i className="fa-solid fa-circle-notch fa-spin" style={{ color: 'var(--dl-accent)' }} />
                  <span>{isRu ? 'Загрузка модели...' : 'Loading model...'}</span>
                </div>
              ) : (
                <SkinViewer skinDataUrl={skinUrl} capeDataUrl={capeUrl} skinVariant={skinVariant} fillContainer={true} />
              )}
            </div>
          </GlassPanel>
        </div>
      )}
    </div>
  );
}
