import React, { useState, useEffect, useRef } from 'react';
import { getBadgeStyle, getUserTheme } from '../utils/badgeHelper';
import { useTranslation } from '../utils/i18n';
import { getAvatarUrl } from '../utils/pathUtils';
import AdminModpacksSection from './AdminModpacksSection';
import {
  GlassPanel,
  SectionHeader,
  Divider,
  DvButton,
  DvIconButton,
  DvSegmented,
  DvSearchInput,
  DvSelect,
  DvToggle,
} from '../components/dv';

function MinecraftAvatar({ skinDataUrl, size = 36, authServerUrl, borderColor = 'var(--dl-border-strong)' }) {
  const canvasRef = useRef(null);
  const [useFallback, setUseFallback] = useState(false);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');

    if (!skinDataUrl || useFallback) {
      ctx.fillStyle = 'rgba(255, 255, 255, 0.05)';
      ctx.fillRect(0, 0, size, size);
      ctx.fillStyle = '#a1a1aa';
      ctx.font = `600 ${Math.round(size / 2.2)}px sans-serif`;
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
      style={{
        borderRadius: 'var(--dv-radius-sm)',
        imageRendering: 'pixelated',
        border: `1.5px solid ${borderColor}`,
        display: 'block',
        flexShrink: 0,
      }}
    />
  );
}

function SummaryCard({ title, value, icon, accent = 'var(--dl-accent)' }) {
  return (
    <dv-spotlight-card padding="sm" size="180" style={{ display: 'block' }}>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '10px', padding: '2px 4px' }}>
        <div style={{ minWidth: 0 }}>
          <div className="dl-eyebrow" style={{ marginBottom: '4px', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
            {title}
          </div>
          <div className="dl-display dl-mono" style={{ fontSize: '21px', color: 'var(--dv-text-primary)' }}>
            {value}
          </div>
        </div>
        <div
          style={{
            width: '36px',
            height: '36px',
            borderRadius: 'var(--dv-radius-md)',
            background: 'rgba(255, 255, 255, 0.06)',
            border: '1px solid var(--dl-border)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            flexShrink: 0,
          }}
        >
          <i className={`fa-solid ${icon}`} style={{ color: accent, fontSize: '14px' }} />
        </div>
      </div>
    </dv-spotlight-card>
  );
}

function QuickCopyButton({ text }) {
  const { lang } = useTranslation();
  const [copied, setCopied] = useState(false);

  const handleCopy = (e) => {
    e.stopPropagation();
    navigator.clipboard.writeText(text);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  return (
    <DvIconButton
      icon={copied ? 'fa-check' : 'fa-copy'}
      label={lang === 'ru' ? 'Копировать UUID' : 'Copy UUID'}
      variant="secondary"
      active={copied}
      size={32}
      onClick={handleCopy}
    />
  );
}

const labelStyle = {
  display: 'block',
  color: 'var(--dv-text-secondary)',
  fontSize: '11.5px',
  fontWeight: 600,
  marginBottom: '6px',
};

export default function AdminPage({ profile, active, onProfileUpdate, onModpacksUpdate, onManageMods, badges = [], onBadgesUpdate, showConfirm, showAlert }) {
  const { lang } = useTranslation();
  const isRu = lang === 'ru';

  const [adminTab, setAdminTab] = useState('users');
  const [users, setUsers] = useState([]);
  const [searchQuery, setSearchQuery] = useState('');
  const [listFilter, setListFilter] = useState('all');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);

  const [selectedUser, setSelectedUser] = useState(null);
  const [showCreateModal, setShowCreateModal] = useState(false);

  const [badgeVal, setBadgeVal] = useState('');
  const [isAdminVal, setIsAdminVal] = useState(false);
  const [createUsername, setCreateUsername] = useState('');
  const [createPassword, setCreatePassword] = useState('');

  const [editingBadge, setEditingBadge] = useState(null);
  const [showBadgeModal, setShowBadgeModal] = useState(false);
  const [badgeCode, setBadgeCode] = useState('');
  const [badgeText, setBadgeText] = useState('');
  const [badgeGradStart, setBadgeGradStart] = useState('#a78bfa');
  const [badgeGradEnd, setBadgeGradEnd] = useState('#10b981');
  const [badgeBorder, setBadgeBorder] = useState('rgba(167, 139, 250, 0.35)');
  const [badgeLpGroup, setBadgeLpGroup] = useState('');
  const [badgeLpPrefix, setBadgeLpPrefix] = useState('');
  const [badgeLpPriority, setBadgeLpPriority] = useState('80');

  const [actionLoading, setActionLoading] = useState(false);
  const [createError, setCreateError] = useState(null);
  const [authServerUrl, setAuthServerUrl] = useState('https://mcauth.diverlin.ru');

  const handleOpenCreateBadge = () => {
    setEditingBadge(null);
    setBadgeCode('');
    setBadgeText('');
    setBadgeGradStart('#a78bfa');
    setBadgeGradEnd('#10b981');
    setBadgeBorder('rgba(167, 139, 250, 0.35)');
    setBadgeLpGroup('');
    setBadgeLpPrefix('');
    setBadgeLpPriority('80');
    setShowBadgeModal(true);
  };

  const handleOpenEditBadge = (b) => {
    setEditingBadge(b);
    setBadgeCode(b.code);
    setBadgeText(b.text);
    setBadgeGradStart(b.gradient_start);
    setBadgeGradEnd(b.gradient_end);
    setBadgeBorder(b.border_color);
    setBadgeLpGroup(b.lp_group || '');
    setBadgeLpPrefix(b.lp_prefix || '');
    setBadgeLpPriority(b.lp_priority ? b.lp_priority.toString() : '80');
    setShowBadgeModal(true);
  };

  const handleSaveBadge = async (e) => {
    e.preventDefault();
    if (!badgeCode.trim() || !badgeText.trim() || !badgeGradStart.trim() || !badgeGradEnd.trim() || !badgeBorder.trim()) return;
    setActionLoading(true);
    try {
      const badgeData = {
        code: badgeCode.toUpperCase().trim(),
        text: badgeText.trim(),
        gradient_start: badgeGradStart.trim(),
        gradient_end: badgeGradEnd.trim(),
        border_color: badgeBorder.trim(),
        lp_group: badgeLpGroup.trim() || null,
        lp_prefix: badgeLpPrefix.trim() || null,
        lp_priority: parseInt(badgeLpPriority, 10) || 80,
      };
      const res = editingBadge
        ? await window.electronAPI.updateAdminBadge(editingBadge.id, badgeData)
        : await window.electronAPI.createAdminBadge(badgeData);

      if (res.success) {
        if (onBadgesUpdate) onBadgesUpdate();
        setShowBadgeModal(false);
        setEditingBadge(null);
      } else {
        showAlert(isRu ? 'Ошибка' : 'Error', res.error || (isRu ? 'Ошибка сохранения бейджа' : 'Error saving badge'));
      }
    } catch (err) {
      showAlert(isRu ? 'Ошибка' : 'Error', err.message);
    } finally {
      setActionLoading(false);
    }
  };

  const handleDeleteBadge = async (b) => {
    const confirmMsg = isRu
      ? `Вы уверены, что хотите удалить бейдж "${b.text}"? Он будет снят со всех игроков.`
      : `Are you sure you want to delete badge "${b.text}"? It will be removed from all players.`;

    const confirmed = await showConfirm(isRu ? 'Удалить бейдж?' : 'Delete Badge?', confirmMsg);
    if (!confirmed) return;
    setActionLoading(true);
    try {
      const res = await window.electronAPI.deleteAdminBadge(b.id);
      if (res.success) {
        if (onBadgesUpdate) onBadgesUpdate();
      } else {
        showAlert(isRu ? 'Ошибка' : 'Error', res.error || 'Error deleting badge');
      }
    } catch (err) {
      showAlert(isRu ? 'Ошибка' : 'Error', err.message);
    } finally {
      setActionLoading(false);
    }
  };

  const fetchUsers = async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await window.electronAPI.getAdminUsers();
      if (res.success) {
        setUsers(res.users || []);
      } else {
        setError(res.error || (isRu ? 'Не удалось загрузить список пользователей' : 'Failed to load users list'));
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

  const handleOpenEdit = (user) => {
    setShowCreateModal(false);
    setSelectedUser(user);
    setBadgeVal(user.badge || '');
    setIsAdminVal(user.is_admin === 1);
  };

  const handleCloseEdit = () => {
    setSelectedUser(null);
  };

  const handleSaveUser = async (e) => {
    e.preventDefault();
    if (!selectedUser) return;
    setActionLoading(true);
    try {
      const res = await window.electronAPI.updateAdminUser(selectedUser.id, {
        is_admin: isAdminVal ? 1 : 0,
        badge: badgeVal.trim() || null,
      });

      if (res.success) {
        setUsers(prev => prev.map(u => (u.id === selectedUser.id ? { ...u, is_admin: isAdminVal ? 1 : 0, badge: badgeVal.trim() || null } : u)));
        if (selectedUser.id === profile.id && onProfileUpdate) {
          onProfileUpdate({
            is_admin: isAdminVal ? 1 : 0,
            badge: badgeVal.trim() || null,
          });
        }
        handleCloseEdit();
      } else {
        showAlert(isRu ? 'Ошибка' : 'Error', res.error || (isRu ? 'Ошибка при обновлении пользователя' : 'Error updating user'));
      }
    } catch (err) {
      showAlert(isRu ? 'Ошибка' : 'Error', err.message);
    } finally {
      setActionLoading(false);
    }
  };

  const handleDeleteUser = async (user) => {
    if (user.id === profile.id) {
      showAlert(isRu ? 'Ошибка' : 'Error', isRu ? 'Вы не можете удалить самого себя!' : 'You cannot delete yourself!');
      return;
    }
    const confirmed = await showConfirm(
      isRu ? 'Удалить пользователя?' : 'Delete User?',
      isRu ? `Вы действительно хотите удалить пользователя ${user.username}?` : `Are you sure you want to delete user ${user.username}?`
    );
    if (!confirmed) return;

    setActionLoading(true);
    try {
      const res = await window.electronAPI.deleteAdminUser(user.id);
      if (res.success) {
        setUsers(prev => prev.filter(u => u.id !== user.id));
      } else {
        showAlert(isRu ? 'Ошибка' : 'Error', res.error || (isRu ? 'Ошибка при удалении пользователя' : 'Error deleting user'));
      }
    } catch (err) {
      showAlert(isRu ? 'Ошибка' : 'Error', err.message);
    } finally {
      setActionLoading(false);
    }
  };

  const handleCreateUser = async (e) => {
    e.preventDefault();
    if (!createUsername.trim() || !createPassword.trim()) {
      setCreateError(isRu ? 'Заполните все поля' : 'Please fill in all fields');
      return;
    }
    if (createPassword.length < 4) {
      setCreateError(isRu ? 'Пароль должен быть не менее 4 символов' : 'Password must be at least 4 characters');
      return;
    }

    setActionLoading(true);
    setCreateError(null);
    try {
      const res = await window.electronAPI.customRegister(createUsername.trim(), createPassword);
      if (res.success) {
        await fetchUsers();
        setCreateUsername('');
        setCreatePassword('');
        setShowCreateModal(false);
      } else {
        setCreateError(res.error || (isRu ? 'Ошибка создания пользователя' : 'Error creating user'));
      }
    } catch (err) {
      setCreateError(err.message);
    } finally {
      setActionLoading(false);
    }
  };

  const totalCount = users.length;
  const adminCount = users.filter(u => u.is_admin === 1).length;
  const badgedCount = users.filter(u => u.badge).length;
  const regularCount = users.filter(u => !u.is_admin && !u.badge).length;

  const filteredUsers = users.filter(u => {
    const matchesSearch = u.username.toLowerCase().includes(searchQuery.toLowerCase()) ||
      (u.uuid && u.uuid.toLowerCase().includes(searchQuery.toLowerCase()));
    if (!matchesSearch) return false;
    if (listFilter === 'admins') return u.is_admin === 1;
    if (listFilter === 'badged') return !!u.badge;
    if (listFilter === 'citizens') return !u.is_admin && !u.badge;
    return true;
  });

  const badgeOptions = [
    { value: '', label: isRu ? 'Без бейджа' : 'No Badge' },
    ...badges.map(b => ({ value: b.code, label: `${b.text} (${b.code})` })),
  ];

  const livePreviewBadgeStyle = {
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
    padding: '4px 12px',
    borderRadius: 'var(--dv-radius-sm)',
    background: `linear-gradient(135deg, ${badgeGradStart || '#a78bfa'}, ${badgeGradEnd || '#10b981'})`,
    border: `1px solid ${badgeBorder || 'rgba(255,255,255,0.2)'}`,
    color: '#ffffff',
    fontSize: '12px',
    fontWeight: 700,
    letterSpacing: '0.04em',
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', height: '100%', minHeight: 0, width: '100%' }}>
      <SectionHeader
        title={isRu ? 'Админ-панель' : 'Admin Panel'}
        actions={
          <>
            <DvSegmented
              size="sm"
              value={adminTab}
              onChange={(val) => {
                setAdminTab(val);
                setSelectedUser(null);
                setShowCreateModal(false);
                setShowBadgeModal(false);
              }}
              items={[
                { id: 'users', label: isRu ? 'Игроки' : 'Players', icon: 'fa-users' },
                { id: 'packs', label: isRu ? 'Сборки' : 'Packs', icon: 'fa-cubes' },
                { id: 'badges', label: isRu ? 'Бейджи' : 'Badges', icon: 'fa-tag' },
              ]}
            />
            {adminTab === 'users' && (
              <>
                <DvButton
                  variant="primary"
                  size="sm"
                  icon="fa-user-plus"
                  onClick={() => {
                    setSelectedUser(null);
                    setCreateError(null);
                    setShowCreateModal(v => !v);
                  }}
                >
                  {isRu ? 'Создать игрока' : 'Create Player'}
                </DvButton>
                <DvIconButton
                  icon={loading ? 'fa-arrows-rotate fa-spin' : 'fa-arrows-rotate'}
                  label={isRu ? 'Обновить' : 'Refresh'}
                  variant="secondary"
                  size={34}
                  disabled={loading}
                  onClick={fetchUsers}
                />
              </>
            )}
          </>
        }
      />

      {adminTab === 'users' ? (
        <div style={{ flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column', gap: '12px' }}>
          {!loading && !error && (
            <div className="dl-kpi-grid" style={{ flexShrink: 0 }}>
              <SummaryCard title={isRu ? 'Аккаунты' : 'Accounts'} value={totalCount} icon="fa-users" accent="var(--dv-info)" />
              <SummaryCard title={isRu ? 'Админы' : 'Admins'} value={adminCount} icon="fa-shield-halved" accent="var(--dv-danger)" />
              <SummaryCard title={isRu ? 'С бейджами' : 'Badged'} value={badgedCount} icon="fa-gem" accent="var(--dv-warning)" />
              <SummaryCard title={isRu ? 'Игроки' : 'Players'} value={regularCount} icon="fa-user" accent="var(--dv-success)" />
            </div>
          )}

          {/* Встроенная форма редактирования игрока */}
          {selectedUser && (
            <GlassPanel variant="elevated" padding="16px" style={{ flexShrink: 0 }}>
              <form onSubmit={handleSaveUser} style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', borderBottom: '1px solid var(--dl-border)', paddingBottom: '10px', flexWrap: 'wrap', gap: '8px' }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                    <i className="fa-solid fa-user-pen" style={{ color: 'var(--dl-accent)' }} />
                    <span style={{ fontSize: '14px', fontWeight: 700, color: 'var(--dv-text-primary)' }}>
                      {isRu ? 'Редактирование' : 'Edit Player'}:
                    </span>
                    <span className="dl-mono" style={{ fontSize: '13px', color: 'var(--dl-accent)', fontWeight: 700 }}>
                      {selectedUser.username}
                    </span>
                  </div>
                  <div style={{ display: 'flex', gap: '8px' }}>
                    <DvButton variant="ghost" size="sm" onClick={handleCloseEdit} disabled={actionLoading}>
                      {isRu ? 'Отмена' : 'Cancel'}
                    </DvButton>
                    <DvButton type="submit" variant="primary" size="sm" icon="fa-check" loading={actionLoading}>
                      {isRu ? 'Сохранить' : 'Save'}
                    </DvButton>
                  </div>
                </div>

                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: '14px', alignItems: 'center' }}>
                  <div>
                    <label style={labelStyle}>
                      {isRu ? 'Бейдж (префикс перед ником)' : 'Badge (prefix before nickname)'}
                    </label>
                    <DvSelect value={badgeVal} options={badgeOptions} onChange={setBadgeVal} />
                  </div>
                  <div style={{ paddingTop: '18px', display: 'flex', alignItems: 'center', gap: '10px' }}>
                    <DvToggle
                      checked={isAdminVal}
                      onChange={setIsAdminVal}
                      label={isRu ? 'Права администратора' : 'Administrator rights'}
                    />
                    <span style={{ fontSize: '13px', fontWeight: 600, color: 'var(--dv-text-primary)' }}>
                      {isRu ? 'Права администратора' : 'Administrator rights'}
                    </span>
                  </div>
                </div>
              </form>
            </GlassPanel>
          )}

          {/* Встроенная форма создания игрока */}
          {showCreateModal && (
            <GlassPanel variant="elevated" padding="16px" style={{ flexShrink: 0 }}>
              <form onSubmit={handleCreateUser} style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', borderBottom: '1px solid var(--dl-border)', paddingBottom: '10px', flexWrap: 'wrap', gap: '8px' }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                    <i className="fa-solid fa-user-plus" style={{ color: 'var(--dl-accent)' }} />
                    <span style={{ fontSize: '14px', fontWeight: 700, color: 'var(--dv-text-primary)' }}>
                      {isRu ? 'Новый аккаунт игрока' : 'Create Player Account'}
                    </span>
                  </div>
                  <div style={{ display: 'flex', gap: '8px' }}>
                    <DvButton variant="ghost" size="sm" onClick={() => setShowCreateModal(false)} disabled={actionLoading}>
                      {isRu ? 'Отмена' : 'Cancel'}
                    </DvButton>
                    <DvButton type="submit" variant="primary" size="sm" icon="fa-plus" loading={actionLoading}>
                      {isRu ? 'Создать' : 'Create'}
                    </DvButton>
                  </div>
                </div>

                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: '12px' }}>
                  <div>
                    <label style={labelStyle}>{isRu ? 'Никнейм игрока' : 'Player Username'}</label>
                    <input
                      type="text"
                      placeholder={isRu ? 'Введите ник...' : 'Enter username...'}
                      value={createUsername}
                      onChange={(e) => setCreateUsername(e.target.value)}
                      required
                    />
                  </div>
                  <div>
                    <label style={labelStyle}>{isRu ? 'Пароль' : 'Password'}</label>
                    <input
                      type="password"
                      placeholder={isRu ? 'Минимум 4 символа' : 'Minimum 4 characters'}
                      value={createPassword}
                      onChange={(e) => setCreatePassword(e.target.value)}
                      required
                    />
                  </div>
                </div>

                {createError && (
                  <div style={{ color: 'var(--dv-danger)', fontSize: '12px', fontWeight: 600, display: 'flex', alignItems: 'center', gap: '6px' }}>
                    <i className="fa-solid fa-circle-exclamation" />
                    <span>{createError}</span>
                  </div>
                )}
              </form>
            </GlassPanel>
          )}

          {/* Отдельная матовая полоса поиска и фильтров */}
          <GlassPanel variant="glass" padding="10px 14px" style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '10px', flexWrap: 'wrap', flexShrink: 0 }}>
            <DvSearchInput
              value={searchQuery}
              onChange={setSearchQuery}
              placeholder={isRu ? 'Поиск по нику или UUID...' : 'Search by nickname or UUID...'}
              width="250px"
            />
            <DvSegmented
              size="sm"
              value={listFilter}
              onChange={setListFilter}
              items={[
                { id: 'all', label: isRu ? 'Все' : 'All', icon: 'fa-globe' },
                { id: 'admins', label: isRu ? 'Админы' : 'Admins', icon: 'fa-shield-halved' },
                { id: 'badged', label: isRu ? 'Бейджи' : 'Badged', icon: 'fa-gem' },
                { id: 'citizens', label: isRu ? 'Игроки' : 'Players', icon: 'fa-user' },
              ]}
            />
          </GlassPanel>

          {/* Отдельные матовые строки игроков (прямо поверх фона — реальный блюр на каждой!) */}
          <div style={{ flex: 1, minHeight: 0, overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: '8px', paddingRight: '4px' }}>
            {loading ? (
              <div style={{ flex: 1, display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '10px', color: 'var(--dv-text-secondary)' }}>
                <i className="fa-solid fa-circle-notch fa-spin" style={{ color: 'var(--dl-accent)' }} />
                <span style={{ fontSize: '13px' }}>{isRu ? 'Загрузка списка пользователей...' : 'Loading users list...'}</span>
              </div>
            ) : error ? (
              <GlassPanel variant="glass" padding="28px" style={{ margin: 'auto', textAlign: 'center', display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '10px', color: 'var(--dv-danger)' }}>
                <i className="fa-solid fa-triangle-exclamation" style={{ fontSize: '26px' }} />
                <span style={{ fontSize: '13px', fontWeight: 600 }}>{error}</span>
              </GlassPanel>
            ) : filteredUsers.length === 0 ? (
              <GlassPanel variant="glass" padding="28px" style={{ margin: 'auto', color: 'var(--dv-text-muted)', fontSize: '13px' }}>
                {isRu ? 'Пользователи не найдены' : 'No users found'}
              </GlassPanel>
            ) : (
              filteredUsers.map(user => {
                const theme = getUserTheme(user, lang);
                const isEditingThis = selectedUser?.id === user.id;
                return (
                  <GlassPanel
                    key={user.id}
                    variant={isEditingThis ? 'elevated' : 'glass'}
                    padding="10px 14px"
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: '12px',
                      borderColor: isEditingThis ? 'var(--dl-accent-border)' : undefined,
                    }}
                  >
                    {user.avatar_type === 'custom' && user.avatar_url ? (
                      <img
                        src={getAvatarUrl(user.avatar_url)}
                        alt="Avatar"
                        style={{
                          width: '38px',
                          height: '38px',
                          borderRadius: 'var(--dv-radius-sm)',
                          border: `1.5px solid ${theme.color}`,
                          display: 'block',
                          objectFit: 'cover',
                          flexShrink: 0,
                        }}
                      />
                    ) : (
                      <MinecraftAvatar
                        skinDataUrl={user.skin_url}
                        size={38}
                        authServerUrl={authServerUrl}
                        borderColor={theme.color}
                      />
                    )}

                    <div style={{ flex: 1, minWidth: 0 }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                        {user.badge && <span style={getBadgeStyle(user.badge)}>{user.badge}</span>}
                        <span style={{ fontSize: '14px', fontWeight: 700, color: 'var(--dv-text-primary)' }}>
                          {user.username}
                        </span>
                        {(!user.badge || theme.label.toUpperCase().trim() !== user.badge.toUpperCase().trim()) && (
                          <span style={{
                            fontSize: '10.5px',
                            fontWeight: 700,
                            color: theme.color,
                            background: 'rgba(255,255,255,0.06)',
                            border: '1px solid var(--dl-border)',
                            padding: '1px 8px',
                            borderRadius: 'var(--dv-radius-sm)',
                          }}>
                            {theme.label}
                          </span>
                        )}
                      </div>
                      <div className="dl-mono" style={{ fontSize: '11px', color: 'var(--dv-text-muted)', marginTop: '2px', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                        UUID: {user.uuid}
                      </div>
                    </div>

                    <div style={{ display: 'flex', gap: '6px', flexShrink: 0 }}>
                      <QuickCopyButton text={user.uuid} />
                      <DvIconButton
                        icon="fa-pen"
                        label={isRu ? 'Редактировать' : 'Edit'}
                        variant="secondary"
                        active={isEditingThis}
                        size={32}
                        onClick={() => handleOpenEdit(user)}
                      />
                      <DvIconButton
                        icon="fa-trash-can"
                        label={isRu ? 'Удалить' : 'Delete'}
                        danger
                        variant="secondary"
                        size={32}
                        onClick={() => handleDeleteUser(user)}
                      />
                    </div>
                  </GlassPanel>
                );
              })
            )}
          </div>
        </div>
      ) : adminTab === 'packs' ? (
        <AdminModpacksSection
          onModpacksUpdate={onModpacksUpdate}
          onManageMods={onManageMods}
          showConfirm={showConfirm}
          showAlert={showAlert}
        />
      ) : (
        /* ВКЛАДКА БЕЙДЖЕЙ: Модульные матовые карточки без внешнего гигантского контейнера */
        <div style={{ flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column', gap: '12px' }}>
          <GlassPanel variant="glass" padding="12px 16px" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '12px', flexWrap: 'wrap', flexShrink: 0 }}>
            <div>
              <div className="dl-eyebrow">{showBadgeModal ? (editingBadge ? (isRu ? 'Редактор бейджа' : 'Edit Badge') : (isRu ? 'Новый бейдж' : 'New Badge')) : (isRu ? 'Каталог бейджей' : 'Badges Catalog')}</div>
              <div style={{ fontSize: '12.5px', color: 'var(--dv-text-secondary)', marginTop: '2px' }}>
                {isRu ? 'Создавайте кастомные бейджи и настраивайте синхронизацию с LuckPerms' : 'Create custom badges and configure LuckPerms server sync'}
              </div>
            </div>
            {showBadgeModal ? (
              <DvButton variant="ghost" size="sm" icon="fa-arrow-left" onClick={() => setShowBadgeModal(false)}>
                {isRu ? 'К списку' : 'Back to list'}
              </DvButton>
            ) : (
              <DvButton variant="primary" size="sm" icon="fa-plus" onClick={handleOpenCreateBadge}>
                {isRu ? 'Создать бейдж' : 'Create Badge'}
              </DvButton>
            )}
          </GlassPanel>

          {showBadgeModal ? (
            <GlassPanel variant="elevated" padding="18px" style={{ flex: 1, minHeight: 0, overflowY: 'auto' }}>
              <form onSubmit={handleSaveBadge} style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
                {/* Живое превью бейджа */}
                <div className="dl-glass-subtle" style={{ padding: '12px 14px', display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '12px', flexWrap: 'wrap' }}>
                  <span className="dl-eyebrow">{isRu ? 'Живое превью' : 'Live Preview'}</span>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                    <span style={livePreviewBadgeStyle}>{badgeText || badgeCode || 'VIP'}</span>
                    <span style={{ fontSize: '14px', fontWeight: 700, color: 'var(--dv-text-primary)' }}>
                      {profile?.username || 'Player'}
                    </span>
                  </div>
                </div>

                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(210px, 1fr))', gap: '12px' }}>
                  <div>
                    <label style={labelStyle}>{isRu ? 'Код бейджа (латиница)' : 'Badge Code (English)'}</label>
                    <input
                      type="text"
                      placeholder="VIP"
                      value={badgeCode}
                      onChange={(e) => setBadgeCode(e.target.value.toUpperCase().replace(/[^A-Z0-9_]/g, ''))}
                      disabled={!!editingBadge}
                      className="dl-mono"
                      required
                    />
                  </div>
                  <div>
                    <label style={labelStyle}>{isRu ? 'Отображаемый текст' : 'Display Text'}</label>
                    <input
                      type="text"
                      placeholder="VIP"
                      value={badgeText}
                      onChange={(e) => setBadgeText(e.target.value)}
                      required
                    />
                  </div>
                </div>

                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: '12px' }}>
                  <div>
                    <label style={labelStyle}>{isRu ? 'Начало градиента' : 'Gradient Start'}</label>
                    <div style={{ display: 'flex', gap: '8px', alignItems: 'center' }}>
                      <input
                        type="color"
                        value={badgeGradStart}
                        onChange={(e) => {
                          setBadgeGradStart(e.target.value);
                          const hex = e.target.value;
                          const r = parseInt(hex.slice(1, 3), 16);
                          const g = parseInt(hex.slice(3, 5), 16);
                          const b = parseInt(hex.slice(5, 7), 16);
                          setBadgeBorder(`rgba(${r}, ${g}, ${b}, 0.35)`);
                        }}
                        style={{ width: '38px', height: '38px', padding: 0, border: 'none', background: 'transparent', cursor: 'pointer', flexShrink: 0 }}
                      />
                      <input type="text" value={badgeGradStart} onChange={(e) => setBadgeGradStart(e.target.value)} className="dl-mono" required />
                    </div>
                  </div>

                  <div>
                    <label style={labelStyle}>{isRu ? 'Конец градиента' : 'Gradient End'}</label>
                    <div style={{ display: 'flex', gap: '8px', alignItems: 'center' }}>
                      <input
                        type="color"
                        value={badgeGradEnd}
                        onChange={(e) => setBadgeGradEnd(e.target.value)}
                        style={{ width: '38px', height: '38px', padding: 0, border: 'none', background: 'transparent', cursor: 'pointer', flexShrink: 0 }}
                      />
                      <input type="text" value={badgeGradEnd} onChange={(e) => setBadgeGradEnd(e.target.value)} className="dl-mono" required />
                    </div>
                  </div>

                  <div>
                    <label style={labelStyle}>{isRu ? 'Цвет рамки (CSS)' : 'Border Color (CSS)'}</label>
                    <input
                      type="text"
                      placeholder="rgba(255,255,255,0.15)"
                      value={badgeBorder}
                      onChange={(e) => setBadgeBorder(e.target.value)}
                      className="dl-mono"
                      required
                    />
                  </div>
                </div>

                <Divider spacing={2} />

                <span className="dl-eyebrow" style={{ color: 'var(--dl-accent)' }}>
                  {isRu ? 'Синхронизация с сервером (LuckPerms)' : 'Server Sync Settings (LuckPerms)'}
                </span>

                <div style={{ display: 'grid', gridTemplateColumns: badgeLpGroup ? '1fr 1.2fr 0.7fr' : '1fr', gap: '12px' }}>
                  <div>
                    <label style={labelStyle}>
                      {isRu ? 'Группа LuckPerms (пусто = без синхронизации)' : 'LuckPerms Group (empty = no sync)'}
                    </label>
                    <input
                      type="text"
                      placeholder="vip"
                      value={badgeLpGroup}
                      onChange={(e) => setBadgeLpGroup(e.target.value.toLowerCase().replace(/[^a-z0-9_-]/g, ''))}
                      className="dl-mono"
                    />
                  </div>

                  {badgeLpGroup && (
                    <>
                      <div>
                        <label style={labelStyle}>{isRu ? 'Префикс в Minecraft' : 'Minecraft Prefix'}</label>
                        <input
                          type="text"
                          placeholder="&#0096c7&l[VIP]&r "
                          value={badgeLpPrefix}
                          onChange={(e) => setBadgeLpPrefix(e.target.value)}
                          className="dl-mono"
                        />
                      </div>
                      <div>
                        <label style={labelStyle}>{isRu ? 'Приоритет' : 'Priority'}</label>
                        <input
                          type="number"
                          value={badgeLpPriority}
                          onChange={(e) => setBadgeLpPriority(e.target.value)}
                          min="0"
                          max="1000"
                          className="dl-mono"
                        />
                      </div>
                    </>
                  )}
                </div>

                <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '10px', paddingTop: '12px', borderTop: '1px solid var(--dl-border)' }}>
                  <DvButton variant="ghost" onClick={() => setShowBadgeModal(false)} disabled={actionLoading}>
                    {isRu ? 'Отмена' : 'Cancel'}
                  </DvButton>
                  <DvButton type="submit" variant="primary" icon="fa-floppy-disk" loading={actionLoading}>
                    {isRu ? 'Сохранить бейдж' : 'Save Badge'}
                  </DvButton>
                </div>
              </form>
            </GlassPanel>
          ) : (
            <div style={{ flex: 1, minHeight: 0, overflowY: 'auto', paddingRight: '4px' }}>
              {badges.length === 0 ? (
                <GlassPanel variant="glass" padding="32px" style={{ textAlign: 'center', maxWidth: '380px', margin: '36px auto', color: 'var(--dv-text-muted)', fontSize: '13px' }}>
                  {isRu ? 'Нет созданных бейджей' : 'No badges created'}
                </GlassPanel>
              ) : (
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(270px, 1fr))', gap: '12px', paddingBottom: '8px' }}>
                  {badges.map(b => (
                    <dv-spotlight-card key={b.id} padding="md" size="220" style={{ display: 'block' }}>
                      <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '8px' }}>
                          <div style={{ display: 'flex', gap: '8px', alignItems: 'center' }}>
                            <span style={getBadgeStyle(b.code)}>{b.text}</span>
                            <span className="dl-mono" style={{ fontSize: '11px', color: 'var(--dv-text-muted)' }}>({b.code})</span>
                          </div>
                          <div style={{ display: 'flex', gap: '6px' }}>
                            <DvIconButton icon="fa-pencil" label={isRu ? 'Редактировать' : 'Edit'} variant="secondary" size={32} onClick={() => handleOpenEditBadge(b)} />
                            <DvIconButton icon="fa-trash-can" label={isRu ? 'Удалить' : 'Delete'} danger variant="secondary" size={32} onClick={() => handleDeleteBadge(b)} />
                          </div>
                        </div>

                        <div style={{ display: 'flex', flexDirection: 'column', gap: '6px', fontSize: '12px', color: 'var(--dv-text-secondary)' }}>
                          <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                            <span>{isRu ? 'Градиент:' : 'Gradient:'}</span>
                            <span className="dl-mono" style={{ fontWeight: 600, color: 'var(--dv-text-primary)' }}>
                              <span style={{ color: b.gradient_start }}>■</span> {b.gradient_start} → <span style={{ color: b.gradient_end }}>■</span> {b.gradient_end}
                            </span>
                          </div>
                          <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                            <span>{isRu ? 'Рамка:' : 'Border:'}</span>
                            <span className="dl-mono" style={{ fontWeight: 600, color: 'var(--dv-text-primary)' }}>{b.border_color}</span>
                          </div>
                          <div style={{ display: 'flex', justifyContent: 'space-between', borderTop: '1px solid var(--dl-border)', paddingTop: '6px', marginTop: '2px' }}>
                            <span>{isRu ? 'Группа LuckPerms:' : 'LuckPerms Group:'}</span>
                            <span className="dl-mono" style={{ fontWeight: 700, color: b.lp_group ? 'var(--dl-accent)' : 'var(--dv-text-muted)' }}>
                              {b.lp_group || (isRu ? 'Нет' : 'None')}
                            </span>
                          </div>
                          {b.lp_group && (
                            <>
                              <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                                <span>{isRu ? 'Префикс:' : 'Prefix:'}</span>
                                <span className="dl-mono" style={{ fontWeight: 600, color: 'var(--dv-text-primary)' }}>{b.lp_prefix || (isRu ? 'Пусто' : 'Empty')}</span>
                              </div>
                              <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                                <span>{isRu ? 'Приоритет:' : 'Priority:'}</span>
                                <span className="dl-mono" style={{ fontWeight: 600, color: 'var(--dv-text-primary)' }}>{b.lp_priority}</span>
                              </div>
                            </>
                          )}
                        </div>
                      </div>
                    </dv-spotlight-card>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
