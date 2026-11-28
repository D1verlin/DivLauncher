import React, { useState, useEffect, useRef } from 'react';
import { getBadgeStyle, getBadgeText } from '../utils/badgeHelper';
import { useTranslation } from '../utils/i18n';
import { getAvatarUrl } from '../utils/pathUtils';
import { GlassPanel, SectionHeader, DvButton, DvSearchInput } from '../components/dv';

function MinecraftAvatar({ skinDataUrl, size = 48, authServerUrl }) {
  const canvasRef = useRef(null);
  const [useFallback, setUseFallback] = useState(false);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');

    if (!skinDataUrl || useFallback) {
      ctx.fillStyle = 'rgba(255, 255, 255, 0.04)';
      ctx.fillRect(0, 0, size, size);
      ctx.fillStyle = '#8a8a96';
      ctx.font = `${size / 2.2}px Onest, sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('?', size / 2, size / 2);
      return;
    }

    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      const s = img.width / 64;
      ctx.clearRect(0, 0, size, size);
      ctx.imageSmoothingEnabled = false;
      ctx.drawImage(img, 8 * s, 8 * s, 8 * s, 8 * s, 0, 0, size, size);
      ctx.drawImage(img, 40 * s, 8 * s, 8 * s, 8 * s, 0, 0, size, size);
    };
    img.onerror = () => setUseFallback(true);

    if (skinDataUrl.startsWith('/')) {
      const base = authServerUrl || 'https://mcauth.diverlin.ru';
      img.src = `${base}${skinDataUrl}`;
    } else {
      img.src = skinDataUrl;
    }
  }, [skinDataUrl, size, useFallback, authServerUrl]);

  return (
    <canvas
      ref={canvasRef}
      width={size}
      height={size}
      style={{ imageRendering: 'pixelated', display: 'block', borderRadius: 'var(--dv-radius-sm)' }}
    />
  );
}

function PlayerCard({ user, authServerUrl, onViewProfile, lang }) {
  const isPlaying = user.current_activity === 'playing';
  const isOnline = user.current_activity === 'online' || user.current_activity === 'launcher';

  const statusColor = isPlaying
    ? 'var(--dl-accent)'
    : isOnline
    ? 'var(--dv-success)'
    : 'var(--dv-text-muted)';

  const statusLabel = isPlaying
    ? (user.current_game ? `${lang === 'ru' ? 'Играет в ' : 'Playing '}${user.current_game}` : (lang === 'ru' ? 'В игре' : 'In game'))
    : isOnline
    ? (lang === 'ru' ? 'В сети' : 'Online')
    : (lang === 'ru' ? 'Офлайн' : 'Offline');

  return (
    <dv-spotlight-card padding="md" size="220" style={{ display: 'block', height: '100%' }}>
      <button
        type="button"
        onClick={() => onViewProfile && onViewProfile(user)}
        style={{
          width: '100%',
          height: '100%',
          padding: 0,
          margin: 0,
          background: 'transparent',
          border: 'none',
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'flex-start',
          gap: '12px',
          cursor: 'pointer',
          textAlign: 'left',
          color: 'inherit',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: '12px', width: '100%', minWidth: 0 }}>
          <div
            style={{
              width: '48px',
              height: '48px',
              borderRadius: 'var(--dv-radius-md)',
              border: `1.5px solid ${user.avatar_border_color || 'var(--dl-border-strong)'}`,
              overflow: 'hidden',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              background: 'var(--dl-glass-subtle)',
              flexShrink: 0,
            }}
          >
            {user.avatar_type === 'custom' && user.avatar_url ? (
              <img src={getAvatarUrl(user.avatar_url)} alt={user.username} style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
            ) : (
              <MinecraftAvatar skinDataUrl={user.skin_url} size={46} authServerUrl={authServerUrl} />
            )}
          </div>

          <div style={{ flex: 1, minWidth: 0 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
              <span style={{ fontSize: '14px', fontWeight: 700, color: 'var(--dv-text-primary)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                {user.username}
              </span>
            </div>
            <div style={{ display: 'flex', alignItems: 'center', gap: '6px', marginTop: '3px', fontSize: '11.5px', color: statusColor, fontWeight: 600 }}>
              <i className={`fa-solid ${isPlaying ? 'fa-gamepad' : 'fa-circle'}`} style={{ fontSize: isPlaying ? '10px' : '6px' }} />
              <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{statusLabel}</span>
            </div>
          </div>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', width: '100%', gap: '8px', fontSize: '11.5px', color: 'var(--dv-text-muted)' }}>
          <span>{user.is_admin ? (lang === 'ru' ? 'Администратор' : 'Admin') : (lang === 'ru' ? 'Игрок' : 'Player')}</span>
          {user.badge && <span style={getBadgeStyle(user.badge)}>{getBadgeText(user.badge)}</span>}
        </div>

        {user.status_text && (
          <div
            style={{
              width: '100%',
              fontSize: '12px',
              color: 'var(--dv-text-secondary)',
              whiteSpace: 'nowrap',
              overflow: 'hidden',
              textOverflow: 'ellipsis',
              paddingTop: '8px',
              borderTop: '1px solid var(--dl-border)',
            }}
          >
            {user.status_text}
          </div>
        )}
      </button>
    </dv-spotlight-card>
  );
}

export default function UsersPage({ onViewProfile, active }) {
  const { lang } = useTranslation();
  const [users, setUsers] = useState([]);
  const [searchQuery, setSearchQuery] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [authServerUrl, setAuthServerUrl] = useState('https://mcauth.diverlin.ru');

  const fetchUsers = async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await window.electronAPI.getUsers();
      if (res.success) {
        setUsers(res.users || []);
      } else {
        setError(res.error || (lang === 'ru' ? 'Не удалось загрузить список игроков' : 'Failed to load players list'));
      }
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (active) fetchUsers();
  }, [active]);

  useEffect(() => {
    if (window.electronAPI.getAuthServerUrl) {
      window.electronAPI.getAuthServerUrl().then(url => {
        if (url) setAuthServerUrl(url);
      });
    }
  }, []);

  const filteredUsers = users.filter(u =>
    u.username.toLowerCase().includes(searchQuery.trim().toLowerCase())
  );

  return (
    <div style={{ display: 'flex', flexDirection: 'column', height: '100%', minHeight: 0, width: '100%' }} className="tab-enter">
      <SectionHeader
        title={lang === 'ru' ? 'Игроки' : 'Players'}
        subtitle={!loading && !error ? `${filteredUsers.length} ${lang === 'ru' ? 'в каталоге' : 'total'}` : undefined}
        actions={
          <>
            <DvSearchInput
              value={searchQuery}
              onChange={setSearchQuery}
              placeholder={lang === 'ru' ? 'Поиск по нику...' : 'Search nickname...'}
              width="220px"
            />
            <DvButton variant="secondary" size="sm" icon="fa-arrows-rotate" loading={loading} onClick={fetchUsers}>
              {lang === 'ru' ? 'Обновить' : 'Refresh'}
            </DvButton>
          </>
        }
      />

      <div style={{ flex: 1, minHeight: 0, overflowY: 'auto', paddingRight: '4px' }}>
        {loading ? (
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', height: '100%', gap: '10px', color: 'var(--dv-text-secondary)' }}>
            <i className="fa-solid fa-circle-notch fa-spin" />
            <span>{lang === 'ru' ? 'Загрузка игроков...' : 'Loading players...'}</span>
          </div>
        ) : error ? (
          <GlassPanel variant="glass" padding="28px" style={{ maxWidth: '420px', margin: '48px auto', textAlign: 'center', display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '12px' }}>
            <i className={`fa-solid ${error === 'OFFLINE_MODE' ? 'fa-wifi' : error === 'NOT_AUTHORIZED' ? 'fa-lock' : 'fa-triangle-exclamation'}`} style={{ fontSize: '26px', color: 'var(--dv-warning)' }} />
            <div style={{ fontSize: '15px', fontWeight: 700, color: 'var(--dv-text-primary)' }}>
              {error === 'OFFLINE_MODE'
                ? (lang === 'ru' ? 'Офлайн-режим' : 'Offline Mode')
                : error === 'NOT_AUTHORIZED'
                ? (lang === 'ru' ? 'Требуется авторизация' : 'Authorization Required')
                : (lang === 'ru' ? 'Ошибка загрузки' : 'Failed to load players')}
            </div>
            <div style={{ fontSize: '12.5px', color: 'var(--dv-text-secondary)', lineHeight: 1.5 }}>
              {error === 'OFFLINE_MODE'
                ? (lang === 'ru' ? 'Список игроков доступен при входе в онлайн-аккаунт.' : 'Player list is available with online sign-in.')
                : error === 'NOT_AUTHORIZED'
                ? (lang === 'ru' ? 'Войдите в аккаунт для просмотра игроков.' : 'Sign in to view players.')
                : error}
            </div>
            <DvButton variant="secondary" size="sm" onClick={fetchUsers}>
              {lang === 'ru' ? 'Повторить' : 'Try Again'}
            </DvButton>
          </GlassPanel>
        ) : filteredUsers.length === 0 ? (
          <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', height: '100%', gap: '10px', color: 'var(--dv-text-muted)' }}>
            <i className="fa-solid fa-user-slash" style={{ fontSize: '26px' }} />
            <span style={{ fontSize: '13.5px' }}>{lang === 'ru' ? 'Игроки не найдены' : 'No players found'}</span>
          </div>
        ) : (
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(220px, 1fr))', gap: '12px', paddingBottom: '16px' }}>
            {filteredUsers.map(user => (
              <PlayerCard
                key={user.username}
                user={user}
                authServerUrl={authServerUrl}
                onViewProfile={onViewProfile}
                lang={lang}
              />
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
