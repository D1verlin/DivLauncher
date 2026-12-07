import React, { useState, useEffect, useRef } from 'react';
import { useTranslation } from '../utils/i18n';
import {
  GlassPanel,
  SectionHeader,
  DvButton,
  DvToggle,
  DvSegmented,
  Divider,
  ACCENT_PRESETS,
  PACK_TITLE_EFFECTS,
  PackTitleText,
  getSavedAccentPreset,
  applyAccentPreset,
  getSavedBgDim,
  applyBgDim,
  getSavedPackTitleEffect,
  applyPackTitleEffect,
} from '../components/dv';

function SettingRow({ title, desc, control }) {
  return (
    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '16px', padding: '10px 0' }}>
      <div style={{ minWidth: 0 }}>
        <div style={{ fontSize: '13.5px', fontWeight: 600, color: 'var(--dv-text-primary)' }}>{title}</div>
        {desc && <div style={{ fontSize: '12px', color: 'var(--dv-text-secondary)', marginTop: '2px', lineHeight: 1.45 }}>{desc}</div>}
      </div>
      {control}
    </div>
  );
}

export default function SettingsPage({ currentPack, showConfirm, showAlert }) {
  const { lang, setLang, t } = useTranslation();
  const [activeTab, setActiveTab] = useState('general');
  const [isSaved, setIsSaved] = useState(false);

  // 2FA Security states (встроено в вкладку без модальных окон)
  const [twoFactorEnabled, setTwoFactorEnabled] = useState(false);
  const [twoFactorMode, setTwoFactorMode] = useState('idle'); // 'idle' | 'setup' | 'disable'
  const [setupData, setSetupData] = useState(null);
  const [twoFactorCode, setTwoFactorCode] = useState('');
  const [twoFactorDisableInput, setTwoFactorDisableInput] = useState('');
  const [twoFactorError, setTwoFactorError] = useState('');
  const [twoFactorLoading, setTwoFactorLoading] = useState(false);
  const [copiedSecret, setCopiedSecret] = useState(false);

  // Password Change states
  const [oldPassword, setOldPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [pwdError, setPwdError] = useState('');
  const [pwdSuccess, setPwdSuccess] = useState('');
  const [pwdLoading, setPwdLoading] = useState(false);

  // Interface Settings
  const DEFAULT_MENU_CONFIG = { builds: true, client: true, server: true, users: true, chat: true, profile: true };
  const getInitialMenuConfig = () => {
    try {
      const saved = localStorage.getItem('launcher_menu_config');
      return saved ? { ...DEFAULT_MENU_CONFIG, ...JSON.parse(saved) } : DEFAULT_MENU_CONFIG;
    } catch (_) {
      return DEFAULT_MENU_CONFIG;
    }
  };
  const [accentPreset, setAccentPreset] = useState(() => getSavedAccentPreset());
  const [bgDim, setBgDim] = useState(() => getSavedBgDim());
  const [packTitleEffect, setPackTitleEffect] = useState(() => getSavedPackTitleEffect());
  const [menuConfig, setMenuConfig] = useState(getInitialMenuConfig);
  const [animatedBg, setAnimatedBg] = useState(localStorage.getItem('launcher_animated_bg') !== 'false');
  const [showPackPlayers, setShowPackPlayers] = useState(localStorage.getItem('launcher_show_pack_players') !== 'false');

  // Game Settings
  const [ram, setRam] = useState(localStorage.getItem('launcher_ram') || '4');
  const [maxRam, setMaxRam] = useState(16);
  const [buildsDir, setBuildsDir] = useState(localStorage.getItem('launcher_builds_dir') || '');
  const [defaultBuildsDir, setDefaultBuildsDir] = useState('');
  const [winWidth, setWinWidth] = useState(localStorage.getItem('launcher_win_width') || '1280');
  const [winHeight, setWinHeight] = useState(localStorage.getItem('launcher_win_height') || '720');
  const [fullscreen, setFullscreen] = useState(localStorage.getItem('launcher_fullscreen') === 'true');
  const [afterLaunchMode, setAfterLaunchMode] = useState(() => {
    const saved = localStorage.getItem('launcher_after_launch');
    return ['tray', 'close', 'keep'].includes(saved) ? saved : 'tray';
  });

  // Java Settings
  const [clientJava, setClientJava] = useState(localStorage.getItem('launcher_client_java') || '');
  const [serverJava, setServerJava] = useState(localStorage.getItem('launcher_server_java') || '');

  // Network Settings
  const [mode, setMode] = useState(localStorage.getItem('launcher_mode') || 'host');
  const [ip, setIp] = useState(localStorage.getItem('launcher_server_ip') || '');
  const importRef = useRef(null);

  useEffect(() => {
    if (window.electronAPI?.customCheckAuth) {
      window.electronAPI.customCheckAuth().then(prof => {
        if (prof && prof.two_factor_enabled) setTwoFactorEnabled(true);
      }).catch(() => {});
    }
  }, []);

  useEffect(() => {
    if (window.electronAPI) {
      if (window.electronAPI.getBuildsDir) {
        window.electronAPI.getBuildsDir().then(dir => setBuildsDir(dir || ''));
      }
      if (window.electronAPI.getDefaultBuildsDir) {
        window.electronAPI.getDefaultBuildsDir().then(dir => setDefaultBuildsDir(dir || ''));
      }
      if (window.electronAPI.getSystemMemory) {
        window.electronAPI.getSystemMemory().then(sysMem => {
          if (sysMem && sysMem > 2) {
            const calculatedMax = Math.max(2, Math.min(64, sysMem - 1));
            setMaxRam(calculatedMax);
            const currentRamNum = parseInt(ram, 10);
            if (currentRamNum > calculatedMax) setRam(String(calculatedMax));
          }
        });
      }
    }
  }, [ram]);

  useEffect(() => {
    localStorage.setItem('launcher_ram', ram);
    localStorage.setItem('launcher_win_width', winWidth);
    localStorage.setItem('launcher_win_height', winHeight);
    localStorage.setItem('launcher_fullscreen', String(fullscreen));
    localStorage.setItem('launcher_after_launch', afterLaunchMode);
    localStorage.setItem('launcher_client_java', clientJava);
    localStorage.setItem('launcher_server_java', serverJava);
    localStorage.setItem('launcher_mode', mode);
    localStorage.setItem('launcher_server_ip', ip);
    window.dispatchEvent(new Event('settings-changed'));
  }, [ram, winWidth, winHeight, fullscreen, afterLaunchMode, clientJava, serverJava, mode, ip]);

  const handleSaveExplicit = () => {
    localStorage.setItem('launcher_ram', ram);
    localStorage.setItem('launcher_win_width', winWidth);
    localStorage.setItem('launcher_win_height', winHeight);
    localStorage.setItem('launcher_fullscreen', String(fullscreen));
    localStorage.setItem('launcher_after_launch', afterLaunchMode);
    localStorage.setItem('launcher_client_java', clientJava);
    localStorage.setItem('launcher_server_java', serverJava);
    localStorage.setItem('launcher_mode', mode);
    localStorage.setItem('launcher_server_ip', ip);
    localStorage.setItem('launcher_menu_config', JSON.stringify(menuConfig));
    applyAccentPreset(accentPreset);
    applyBgDim(bgDim);
    applyPackTitleEffect(packTitleEffect);
    localStorage.setItem('launcher_animated_bg', String(animatedBg));
    localStorage.setItem('launcher_show_pack_players', String(showPackPlayers));
    window.dispatchEvent(new Event('settings-changed'));

    setIsSaved(true);
    setTimeout(() => setIsSaved(false), 2000);
  };

  const handleBrowseBuildsDir = async () => {
    if (window.electronAPI?.selectFolder) {
      const selected = await window.electronAPI.selectFolder();
      if (selected) {
        const saved = await window.electronAPI.setBuildsDir(selected);
        setBuildsDir(saved);
        localStorage.setItem('launcher_builds_dir', saved);
      }
    }
  };

  const handleResetBuildsDir = async () => {
    if (window.electronAPI?.getDefaultBuildsDir) {
      const def = await window.electronAPI.getDefaultBuildsDir();
      const saved = await window.electronAPI.setBuildsDir(def);
      setBuildsDir(saved);
      localStorage.setItem('launcher_builds_dir', saved);
    }
  };

  const handleStart2FA = async () => {
    setTwoFactorError('');
    try {
      const res = await window.electronAPI.setup2FA();
      if (res.success) {
        setSetupData(res);
        setTwoFactorCode('');
        setTwoFactorMode('setup');
      } else {
        showAlert?.(t('error'), res.error || (lang === 'ru' ? 'Не удалось запросить секрет 2FA' : 'Failed to setup 2FA'), 'error');
      }
    } catch (err) {
      showAlert?.(t('error'), err.message, 'error');
    }
  };

  const handleEnable2FA = async () => {
    if (!twoFactorCode || twoFactorCode.trim().length !== 6) {
      setTwoFactorError(lang === 'ru' ? 'Введите 6-значный код из приложения' : 'Enter 6-digit code from app');
      return;
    }
    setTwoFactorLoading(true);
    setTwoFactorError('');
    try {
      const res = await window.electronAPI.enable2FA(setupData.secret, twoFactorCode.trim(), setupData.backupCodes);
      if (res.success) {
        setTwoFactorEnabled(true);
        setTwoFactorMode('idle');
        setSetupData(null);
        showAlert?.(lang === 'ru' ? 'Готово' : 'Done', lang === 'ru' ? 'Двухфакторная аутентификация включена' : '2FA enabled', 'success');
      } else {
        setTwoFactorError(res.error || (lang === 'ru' ? 'Неверный код 2FA' : 'Invalid 2FA code'));
      }
    } catch (err) {
      setTwoFactorError(err.message);
    } finally {
      setTwoFactorLoading(false);
    }
  };

  const handleDisable2FA = async () => {
    if (!twoFactorDisableInput) {
      setTwoFactorError(lang === 'ru' ? 'Введите пароль или код' : 'Enter password or code');
      return;
    }
    setTwoFactorLoading(true);
    setTwoFactorError('');
    try {
      const res = await window.electronAPI.disable2FA(twoFactorDisableInput);
      if (res.success) {
        setTwoFactorEnabled(false);
        setTwoFactorMode('idle');
        setTwoFactorDisableInput('');
        showAlert?.(lang === 'ru' ? 'Готово' : 'Done', lang === 'ru' ? 'Двухфакторная аутентификация отключена' : '2FA disabled', 'info');
      } else {
        setTwoFactorError(res.error || (lang === 'ru' ? 'Неверный пароль или код' : 'Invalid password or code'));
      }
    } catch (err) {
      setTwoFactorError(err.message);
    } finally {
      setTwoFactorLoading(false);
    }
  };

  const handleChangePassword = async () => {
    setPwdError('');
    setPwdSuccess('');
    if (!oldPassword || !newPassword || !confirmPassword) {
      setPwdError(lang === 'ru' ? 'Заполните все поля' : 'Fill all fields');
      return;
    }
    if (newPassword !== confirmPassword) {
      setPwdError(lang === 'ru' ? 'Новые пароли не совпадают' : 'New passwords do not match');
      return;
    }
    if (newPassword.length < 4) {
      setPwdError(lang === 'ru' ? 'Пароль должен быть не менее 4 символов' : 'Password must be at least 4 chars');
      return;
    }
    setPwdLoading(true);
    try {
      const res = await window.electronAPI.changePassword(oldPassword, newPassword);
      if (res.success || res.message) {
        setPwdSuccess(lang === 'ru' ? 'Пароль успешно изменён' : 'Password changed successfully');
        setOldPassword('');
        setNewPassword('');
        setConfirmPassword('');
      } else {
        setPwdError(res.error || (lang === 'ru' ? 'Не удалось изменить пароль' : 'Failed to change password'));
      }
    } catch (err) {
      setPwdError(err.message);
    } finally {
      setPwdLoading(false);
    }
  };

  const handleAccentChange = (presetId) => {
    const applied = applyAccentPreset(presetId);
    setAccentPreset(applied);
    window.dispatchEvent(new Event('settings-changed'));
  };

  const handleBgDimChange = (value) => {
    const applied = applyBgDim(value);
    setBgDim(applied);
    window.dispatchEvent(new Event('settings-changed'));
  };

  const handlePackTitleEffectChange = (effectId) => {
    const applied = applyPackTitleEffect(effectId);
    setPackTitleEffect(applied);
    window.dispatchEvent(new Event('settings-changed'));
  };

  const handleToggleMenuItem = (key) => {
    const updated = { ...menuConfig, [key]: !menuConfig[key] };
    setMenuConfig(updated);
    localStorage.setItem('launcher_menu_config', JSON.stringify(updated));
    window.dispatchEvent(new Event('settings-changed'));
  };

  const handleExport = () => {
    const data = { ram, winWidth, winHeight, fullscreen, afterLaunchMode, clientJava, serverJava, mode, ip, menuConfig, accentPreset, bgDim, packTitleEffect, animatedBg, showPackPlayers };
    const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'divlauncher-settings.json';
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleImport = (e) => {
    const file = e.target.files[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = (ev) => {
      try {
        const d = JSON.parse(ev.target.result);
        if (d.ram) setRam(d.ram);
        if (d.winWidth) setWinWidth(d.winWidth);
        if (d.winHeight) setWinHeight(d.winHeight);
        if (d.fullscreen !== undefined) setFullscreen(d.fullscreen);
        if (['tray', 'close', 'keep'].includes(d.afterLaunchMode)) setAfterLaunchMode(d.afterLaunchMode);
        if (d.clientJava !== undefined) setClientJava(d.clientJava);
        if (d.serverJava !== undefined) setServerJava(d.serverJava);
        if (d.mode) setMode(d.mode);
        if (d.ip !== undefined) setIp(d.ip);
        if (d.accentPreset || d.accentColor) handleAccentChange(d.accentPreset || d.accentColor);
        if (d.bgDim !== undefined) handleBgDimChange(d.bgDim);
        if (d.packTitleEffect) handlePackTitleEffectChange(d.packTitleEffect);
        if (d.animatedBg !== undefined) {
          setAnimatedBg(d.animatedBg);
          localStorage.setItem('launcher_animated_bg', String(d.animatedBg));
        }
        if (d.showPackPlayers !== undefined) {
          setShowPackPlayers(d.showPackPlayers);
          localStorage.setItem('launcher_show_pack_players', String(d.showPackPlayers));
        }
        if (d.menuConfig) {
          setMenuConfig(d.menuConfig);
          localStorage.setItem('launcher_menu_config', JSON.stringify(d.menuConfig));
        }
        showAlert?.(lang === 'ru' ? 'Настройки импортированы' : 'Settings imported', '', 'success');
      } catch {}
    };
    reader.readAsText(file);
    e.target.value = '';
  };

  const handleResetAll = async () => {
    const confirmed = await showConfirm?.(
      lang === 'ru' ? 'Сбросить все настройки?' : 'Reset All Settings?',
      lang === 'ru' ? 'Это действие вернёт лаунчер к заводским параметрам.' : 'This will restore all default launcher settings.'
    );
    if (confirmed) {
      localStorage.clear();
      window.location.reload();
    }
  };

  const TABS = [
    { id: 'general',   label: lang === 'ru' ? 'Общие'          : 'General',      icon: 'fa-sliders' },
    { id: 'game',      label: lang === 'ru' ? 'Игра'           : 'Game',         icon: 'fa-gamepad' },
    { id: 'interface', label: lang === 'ru' ? 'Интерфейс'      : 'Interface',    icon: 'fa-palette' },
    { id: 'java',      label: 'Java',                                            icon: 'fa-mug-hot' },
    { id: 'network',   label: lang === 'ru' ? 'Сеть'           : 'Network',      icon: 'fa-tower-broadcast' },
    { id: 'security',  label: lang === 'ru' ? 'Безопасность'   : 'Security',     icon: 'fa-shield-halved' },
    { id: 'misc',      label: lang === 'ru' ? 'Данные и сброс' : 'Data & Reset', icon: 'fa-rotate-left' },
  ];

  const MENU_ITEMS = [
    { id: 'server',  label: lang === 'ru' ? 'Сервер'  : 'Server',  icon: 'fa-server' },
    { id: 'users',   label: lang === 'ru' ? 'Игроки'  : 'Users',   icon: 'fa-users' },
    { id: 'chat',    label: lang === 'ru' ? 'Чат'     : 'Chat',    icon: 'fa-comments' },
    { id: 'profile', label: lang === 'ru' ? 'Профиль' : 'Profile', icon: 'fa-circle-user' },
  ];

  const sectionTitleStyle = { fontSize: '14px', fontWeight: 700, color: 'var(--dv-text-primary)', marginBottom: '4px' };
  const sectionDescStyle = { fontSize: '12px', color: 'var(--dv-text-secondary)', marginBottom: '12px', lineHeight: 1.45 };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', flex: 1, minHeight: 0, width: '100%' }}>
      <SectionHeader
        title={t('settings_title')}
        subtitle={lang === 'ru' ? 'Параметры запуска, интерфейса и безопасности' : 'Launch, appearance, and security settings'}
        actions={
          <DvButton
            variant={isSaved ? 'secondary' : 'primary'}
            size="sm"
            icon={isSaved ? 'fa-check' : 'fa-floppy-disk'}
            onClick={handleSaveExplicit}
          >
            {isSaved ? (lang === 'ru' ? 'Сохранено' : 'Saved') : (lang === 'ru' ? 'Сохранить' : 'Save')}
          </DvButton>
        }
      />

      <div style={{ flex: 1, display: 'grid', gridTemplateColumns: '196px 1fr', gap: '16px', minHeight: 0 }}>
        {/* Левая колонка разделов */}
        <GlassPanel variant="glass" padding="10px" style={{ display: 'flex', flexDirection: 'column', gap: '4px', overflowY: 'auto' }}>
          {TABS.map(tab => {
            const active = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveTab(tab.id)}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: '10px',
                  padding: '9px 12px',
                  borderRadius: 'var(--dv-radius-md)',
                  border: 'none',
                  background: active ? 'var(--dl-accent)' : 'transparent',
                  color: active ? 'var(--dl-accent-fg)' : 'var(--dv-text-secondary)',
                  fontSize: '13px',
                  fontWeight: active ? 600 : 500,
                  cursor: 'pointer',
                  textAlign: 'left',
                  transition: 'background-color var(--dv-duration-fast) var(--dv-ease), color var(--dv-duration-fast) var(--dv-ease)',
                }}
              >
                <i className={`fa-solid ${tab.icon}`} style={{ width: '15px', textAlign: 'center', fontSize: '12.5px' }} />
                <span>{tab.label}</span>
              </button>
            );
          })}
        </GlassPanel>

        {/* Правая колонка: единая полупрозрачная панель активного раздела без вложенных карточек */}
        <GlassPanel variant="glass" padding="20px 22px" style={{ overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: '4px' }}>
          {/* ОБЩИЕ */}
          {activeTab === 'general' && (
            <>
              <div style={sectionTitleStyle}>{t('settings_lang')}</div>
              <div style={sectionDescStyle}>{lang === 'ru' ? 'Язык отображения интерфейса лаунчера' : 'Preferred application display language'}</div>
              <DvSegmented
                value={lang}
                onChange={setLang}
                items={[
                  { id: 'ru', label: 'Русский (RU)' },
                  { id: 'en', label: 'English (EN)' },
                ]}
                style={{ alignSelf: 'flex-start' }}
              />

              <Divider spacing={18} />

              <div style={sectionTitleStyle}>{lang === 'ru' ? 'Папка для сборок' : 'Builds Folder'}</div>
              <div style={sectionDescStyle}>{lang === 'ru' ? 'Каталог хранения клиентов и данных модов' : 'Directory where game clients and mod data are stored'}</div>
              <div style={{ display: 'flex', gap: '8px', alignItems: 'center' }}>
                <input type="text" readOnly value={buildsDir} className="dl-mono" style={{ flex: 1, cursor: 'default' }} />
                <DvButton variant="secondary" icon="fa-folder-open" onClick={handleBrowseBuildsDir}>
                  {lang === 'ru' ? 'Обзор' : 'Browse'}
                </DvButton>
                {defaultBuildsDir && buildsDir !== defaultBuildsDir && (
                  <DvButton variant="ghost" onClick={handleResetBuildsDir}>
                    {lang === 'ru' ? 'Сбросить' : 'Reset'}
                  </DvButton>
                )}
              </div>

              <Divider spacing={18} />

              <SettingRow
                title={lang === 'ru' ? 'Анимированный видео-фон' : 'Animated Video Background'}
                desc={lang === 'ru' ? 'Воспроизводить видео-фоны сборок в лаунчере' : 'Play video wallpapers for modpacks'}
                control={
                  <DvToggle
                    checked={animatedBg}
                    label="Анимированный видео-фон"
                    onChange={(val) => {
                      setAnimatedBg(val);
                      localStorage.setItem('launcher_animated_bg', String(val));
                      window.dispatchEvent(new Event('settings-changed'));
                    }}
                  />
                }
              />

              <Divider spacing={8} />

              <SettingRow
                title={lang === 'ru' ? 'Показывать, кто играет в сборку' : 'Show who is playing this pack'}
                desc={lang === 'ru' ? 'Отображать на странице сборки панель игроков, которые сейчас в игре' : 'Display a panel of players currently playing this modpack'}
                control={
                  <DvToggle
                    checked={showPackPlayers}
                    label={lang === 'ru' ? 'Показывать, кто играет в сборку' : 'Show who is playing this pack'}
                    onChange={(val) => {
                      setShowPackPlayers(val);
                      localStorage.setItem('launcher_show_pack_players', String(val));
                      window.dispatchEvent(new Event('settings-changed'));
                    }}
                  />
                }
              />
            </>
          )}

          {/* ИГРА */}
          {activeTab === 'game' && (
            <>
              <div style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', marginBottom: '4px' }}>
                <div style={sectionTitleStyle}>{t('settings_ram')}</div>
                <span className="dl-mono" style={{ fontSize: '18px', fontWeight: 700, color: 'var(--dl-accent)' }}>
                  {ram} {lang === 'ru' ? 'ГБ' : 'GB'}
                </span>
              </div>
              <div style={sectionDescStyle}>{lang === 'ru' ? 'Количество оперативной памяти для Minecraft' : 'Memory allocation dedicated for Minecraft'}</div>

              <input type="range" min="2" max={maxRam} step="1" value={ram} onChange={e => setRam(e.target.value)} />

              <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap', marginTop: '10px' }}>
                {['2', '4', '6', '8', '12', '16', '24', '32', '48', '64'].filter(v => parseInt(v, 10) <= maxRam).map(v => (
                  <DvButton
                    key={v}
                    variant={ram === v ? 'primary' : 'secondary'}
                    size="sm"
                    className="dl-mono"
                    onClick={() => setRam(v)}
                  >
                    {v} {lang === 'ru' ? 'ГБ' : 'GB'}
                  </DvButton>
                ))}
              </div>

              <Divider spacing={18} />

              <div style={sectionTitleStyle}>{t('settings_window')}</div>
              <SettingRow
                title={t('settings_fullscreen')}
                desc={lang === 'ru' ? 'Запускать игру сразу на весь экран' : 'Launch game directly in fullscreen mode'}
                control={<DvToggle checked={fullscreen} label={t('settings_fullscreen')} onChange={setFullscreen} />}
              />

              {!fullscreen && (
                <div style={{ display: 'flex', flexDirection: 'column', gap: '10px', marginTop: '8px' }}>
                  <div style={{ display: 'grid', gridTemplateColumns: '1fr 20px 1fr', gap: '8px', alignItems: 'end' }}>
                    <div>
                      <label style={{ display: 'block', fontSize: '12px', color: 'var(--dv-text-secondary)', marginBottom: '5px' }}>{t('settings_width')}</label>
                      <input type="number" className="dl-mono" value={winWidth} onChange={e => setWinWidth(e.target.value)} placeholder="1280" />
                    </div>
                    <div style={{ textAlign: 'center', color: 'var(--dv-text-muted)', paddingBottom: '8px' }}>×</div>
                    <div>
                      <label style={{ display: 'block', fontSize: '12px', color: 'var(--dv-text-secondary)', marginBottom: '5px' }}>{t('settings_height')}</label>
                      <input type="number" className="dl-mono" value={winHeight} onChange={e => setWinHeight(e.target.value)} placeholder="720" />
                    </div>
                  </div>
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px' }}>
                    {[{ l: '1280×720', w: '1280', h: '720' }, { l: '1920×1080', w: '1920', h: '1080' }, { l: '2560×1440', w: '2560', h: '1440' }].map(r => (
                      <DvButton
                        key={r.l}
                        variant={winWidth === r.w && winHeight === r.h ? 'primary' : 'secondary'}
                        size="sm"
                        className="dl-mono"
                        onClick={() => { setWinWidth(r.w); setWinHeight(r.h); }}
                      >
                        {r.l}
                      </DvButton>
                    ))}
                  </div>
                </div>
              )}

              <Divider spacing={18} />

              <div style={sectionTitleStyle}>
                {lang === 'ru' ? 'Поведение после запуска игры' : 'Behavior after game launch'}
              </div>
              <div style={sectionDescStyle}>
                {lang === 'ru'
                  ? 'Выберите, что делать с окном лаунчера после старта Minecraft для экономии оперативной памяти'
                  : 'Choose what happens to the launcher window after Minecraft starts to save RAM'}
              </div>

              <div
                role="radiogroup"
                aria-label={lang === 'ru' ? 'Поведение после запуска игры' : 'Behavior after game launch'}
                style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}
              >
                {[
                  {
                    id: 'tray',
                    icon: 'fa-window-minimize',
                    title: lang === 'ru' ? 'Выгружать в трей (рекомендуется)' : 'Unload to tray (recommended)',
                    desc: lang === 'ru'
                      ? 'Уничтожает окно интерфейса (−85–90% ОЗУ), сохраняет время в игре, Discord RPC, статус «В игре» и авто-возврат после выхода.'
                      : 'Destroys the UI window (−85–90% RAM), preserves playtime tracking, Discord RPC, In-Game status, and auto-reopens on exit.',
                  },
                  {
                    id: 'close',
                    icon: 'fa-power-off',
                    title: lang === 'ru' ? 'Полностью закрывать лаунчер' : 'Close launcher completely',
                    desc: lang === 'ru'
                      ? '0 МБ ОЗУ во время игры. Время в игре, Discord RPC и авто-возврат не работают (при запущенном локальном сервере лаунчер автоматически уйдёт в трей).'
                      : '0 MB RAM while playing. Playtime tracking, Discord RPC, and auto-reopen do not work (automatically falls back to tray if a local server is running).',
                  },
                  {
                    id: 'keep',
                    icon: 'fa-window-maximize',
                    title: lang === 'ru' ? 'Оставлять открытым' : 'Keep open',
                    desc: lang === 'ru'
                      ? 'Окно лаунчера остаётся открытым во время игры.'
                      : 'The launcher window stays open while playing.',
                  },
                ].map((opt) => {
                  const active = afterLaunchMode === opt.id;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      role="radio"
                      aria-checked={active}
                      onClick={() => setAfterLaunchMode(opt.id)}
                      className="dl-glass-subtle"
                      style={{
                        display: 'flex',
                        alignItems: 'flex-start',
                        gap: '12px',
                        padding: '12px 14px',
                        borderRadius: 'var(--dv-radius-md)',
                        border: active ? '1px solid var(--dl-accent)' : '1px solid var(--dl-border)',
                        background: active ? 'var(--dl-accent-soft)' : undefined,
                        textAlign: 'left',
                        cursor: 'pointer',
                        width: '100%',
                        transition: 'border-color var(--dv-duration-fast) var(--dv-ease), background-color var(--dv-duration-fast) var(--dv-ease)',
                      }}
                    >
                      <span
                        style={{
                          width: '16px',
                          height: '16px',
                          borderRadius: '50%',
                          border: active ? '2px solid var(--dl-accent)' : '2px solid var(--dv-text-muted)',
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'center',
                          flexShrink: 0,
                          marginTop: '2px',
                        }}
                      >
                        {active && (
                          <span
                            style={{
                              width: '8px',
                              height: '8px',
                              borderRadius: '50%',
                              background: 'var(--dl-accent)',
                            }}
                          />
                        )}
                      </span>
                      <div style={{ minWidth: 0, flex: 1 }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: '8px', fontSize: '13.5px', fontWeight: 600, color: 'var(--dv-text-primary)' }}>
                          <i
                            className={`fa-solid ${opt.icon}`}
                            style={{ fontSize: '12px', color: active ? 'var(--dl-accent)' : 'var(--dv-text-muted)', width: '14px', textAlign: 'center' }}
                          />
                          <span>{opt.title}</span>
                        </div>
                        <div style={{ fontSize: '12px', color: 'var(--dv-text-secondary)', marginTop: '4px', lineHeight: 1.45 }}>
                          {opt.desc}
                        </div>
                      </div>
                    </button>
                  );
                })}
              </div>
            </>
          )}

          {/* ИНТЕРФЕЙС */}
          {activeTab === 'interface' && (
            <>
              <div style={sectionTitleStyle}>{lang === 'ru' ? 'Акцентный пресет Diverlin' : 'Diverlin Accent Preset'}</div>
              <div style={sectionDescStyle}>{lang === 'ru' ? '7 официальных акцентных пресетов тёмной темы' : '7 official dark theme accent presets'}</div>

              <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px' }}>
                {ACCENT_PRESETS.map((preset) => {
                  const active = accentPreset === preset.id;
                  return (
                    <button
                      key={preset.id}
                      type="button"
                      onClick={() => handleAccentChange(preset.id)}
                      className="dl-glass-subtle"
                      style={{
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: '8px',
                        padding: '8px 12px',
                        borderRadius: 'var(--dv-radius-md)',
                        border: active ? '1px solid var(--dl-accent)' : '1px solid var(--dl-border)',
                        color: active ? 'var(--dv-text-primary)' : 'var(--dv-text-secondary)',
                        fontSize: '12.5px',
                        fontWeight: active ? 600 : 500,
                        cursor: 'pointer',
                      }}
                    >
                      <span
                        style={{
                          width: '12px',
                          height: '12px',
                          borderRadius: '3px',
                          background: preset.swatch,
                          border: '1px solid rgba(255,255,255,0.2)',
                          flexShrink: 0,
                        }}
                      />
                      <span>{lang === 'ru' ? preset.labelRu : preset.labelEn}</span>
                    </button>
                  );
                })}
              </div>

              <Divider spacing={18} />

              <div style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', gap: '12px', marginBottom: '4px' }}>
                <div style={{ ...sectionTitleStyle, marginBottom: 0 }}>
                  {lang === 'ru' ? 'Затемнение фона' : 'Background Dimming'}
                </div>
                <span className="dl-mono" style={{ fontSize: '13px', fontWeight: 700, color: 'var(--dl-accent)' }}>
                  {bgDim}%
                </span>
              </div>
              <div style={sectionDescStyle}>
                {lang === 'ru'
                  ? 'Степень затемнения фонового изображения и видео (0% — без затемнения, 100% — полностью тёмный фон)'
                  : 'Darkening level over background image and video (0% — none, 100% — solid dark)'}
              </div>

              <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
                <input
                  type="range"
                  min="0"
                  max="100"
                  step="1"
                  value={bgDim}
                  onChange={e => handleBgDimChange(e.target.value)}
                />
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px' }}>
                  {[0, 25, 50, 75, 100].map(val => (
                    <DvButton
                      key={val}
                      variant={bgDim === val ? 'primary' : 'secondary'}
                      size="sm"
                      className="dl-mono"
                      onClick={() => handleBgDimChange(val)}
                    >
                      {val}%
                    </DvButton>
                  ))}
                </div>
              </div>

              <Divider spacing={18} />

              <div style={sectionTitleStyle}>{lang === 'ru' ? 'Эффект названия сборки' : 'Pack Title Text Effect'}</div>
              <div style={sectionDescStyle}>
                {lang === 'ru'
                  ? 'Анимированный текстовый компонент Diverlin UI Kit на странице сборки'
                  : 'Animated Diverlin UI Kit text component displayed on the pack page'}
              </div>

              <div
                className="dl-glass-subtle"
                style={{
                  padding: '14px 16px',
                  marginBottom: '10px',
                  minHeight: '58px',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: '12px',
                  overflow: 'hidden',
                }}
              >
                <PackTitleText
                  text={currentPack?.name || 'DivLauncher'}
                  effect={packTitleEffect}
                  preview
                />
                <span className="dl-mono" style={{ fontSize: '11px', color: 'var(--dv-text-muted)', flexShrink: 0 }}>
                  {PACK_TITLE_EFFECTS.find(e => e.id === packTitleEffect)?.tag}
                </span>
              </div>

              <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px' }}>
                {PACK_TITLE_EFFECTS.map(eff => {
                  const active = packTitleEffect === eff.id;
                  return (
                    <DvButton
                      key={eff.id}
                      variant={active ? 'primary' : 'secondary'}
                      size="sm"
                      onClick={() => handlePackTitleEffectChange(eff.id)}
                    >
                      {lang === 'ru' ? eff.labelRu : eff.labelEn}
                    </DvButton>
                  );
                })}
              </div>

              <Divider spacing={18} />

              <div style={sectionTitleStyle}>{lang === 'ru' ? 'Разделы боковой панели' : 'Sidebar Navigation Items'}</div>
              <div style={sectionDescStyle}>{lang === 'ru' ? 'Показать или скрыть разделы в левом меню' : 'Show or hide sections in the left navigation rail'}</div>

              {MENU_ITEMS.map((item, idx) => (
                <div key={item.id} style={{ borderBottom: idx < MENU_ITEMS.length - 1 ? '1px solid var(--dl-border)' : 'none' }}>
                  <SettingRow
                    title={
                      <span style={{ display: 'inline-flex', alignItems: 'center', gap: '8px' }}>
                        <i className={`fa-solid ${item.icon}`} style={{ width: '15px', color: 'var(--dv-text-muted)', fontSize: '12.5px' }} />
                        {item.label}
                      </span>
                    }
                    control={
                      <DvToggle
                        checked={menuConfig[item.id] !== false}
                        label={item.label}
                        onChange={() => handleToggleMenuItem(item.id)}
                      />
                    }
                  />
                </div>
              ))}
            </>
          )}

          {/* JAVA */}
          {activeTab === 'java' && (
            <>
              <div style={sectionTitleStyle}>{t('settings_java_client')}</div>
              <div style={sectionDescStyle}>{lang === 'ru' ? 'Путь к javaw.exe для запуска клиента игры' : 'Path to javaw executable for game client'}</div>
              <input
                type="text"
                className="dl-mono"
                value={clientJava}
                onChange={e => setClientJava(e.target.value)}
                placeholder={t('settings_java_placeholder')}
                spellCheck="false"
              />
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginTop: '8px', fontSize: '12px', color: 'var(--dv-text-secondary)' }}>
                <i className="fa-solid fa-circle-info" style={{ color: 'var(--dv-info)' }} />
                <span>{t('settings_java_info')}</span>
              </div>

              <Divider spacing={18} />

              <div style={sectionTitleStyle}>{t('settings_java_server')}</div>
              <div style={sectionDescStyle}>{lang === 'ru' ? 'Путь к Java для запуска локального сервера' : 'Path to Java executable for local server'}</div>
              <input
                type="text"
                className="dl-mono"
                value={serverJava}
                onChange={e => setServerJava(e.target.value)}
                placeholder={t('settings_java_placeholder')}
                spellCheck="false"
              />
            </>
          )}

          {/* СЕТЬ */}
          {activeTab === 'network' && (
            <>
              <div style={sectionTitleStyle}>{t('settings_network_mode')}</div>
              <div style={sectionDescStyle}>{lang === 'ru' ? 'Роль лаунчера при игре по локальной сети' : 'Client network mode for local multiplayer'}</div>

              <DvSegmented
                value={mode}
                onChange={setMode}
                items={[
                  { id: 'host', icon: 'fa-house-signal', label: t('settings_mode_host') },
                  { id: 'connect', icon: 'fa-plug-circle-bolt', label: t('settings_mode_connect') },
                ]}
                style={{ alignSelf: 'flex-start' }}
              />

              {mode === 'connect' ? (
                <div style={{ marginTop: '14px' }}>
                  <label style={{ display: 'block', fontSize: '12px', color: 'var(--dv-text-secondary)', marginBottom: '6px' }}>{t('settings_server_ip')}</label>
                  <input type="text" className="dl-mono" value={ip} onChange={e => setIp(e.target.value)} placeholder={t('settings_ip_placeholder')} />
                </div>
              ) : (
                <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginTop: '14px', fontSize: '12px', color: 'var(--dv-text-secondary)' }}>
                  <i className="fa-solid fa-circle-info" style={{ color: 'var(--dv-info)' }} />
                  <span>{t('settings_host_info')}</span>
                </div>
              )}
            </>
          )}

          {/* БЕЗОПАСНОСТЬ (2FA встроено прямо в раздел — 0 модальных окон) */}
          {activeTab === 'security' && (
            <>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '12px' }}>
                <div>
                  <div style={sectionTitleStyle}>{lang === 'ru' ? 'Двухфакторная аутентификация (2FA)' : 'Two-Factor Authentication (2FA)'}</div>
                  <div style={{ ...sectionDescStyle, marginBottom: 0 }}>
                    {lang === 'ru' ? 'Защита аккаунта одноразовыми кодами' : 'Account protection with authenticator passcodes'}
                  </div>
                </div>
                <span style={{ fontSize: '12px', fontWeight: 700, color: twoFactorEnabled ? 'var(--dv-success)' : 'var(--dv-text-muted)' }}>
                  {twoFactorEnabled ? (lang === 'ru' ? 'Включена' : 'Enabled') : (lang === 'ru' ? 'Отключена' : 'Disabled')}
                </span>
              </div>

              {twoFactorMode === 'idle' && (
                <div style={{ marginTop: '12px' }}>
                  {twoFactorEnabled ? (
                    <DvButton variant="danger" size="sm" icon="fa-unlock" onClick={() => { setTwoFactorError(''); setTwoFactorDisableInput(''); setTwoFactorMode('disable'); }}>
                      {lang === 'ru' ? 'Отключить 2FA' : 'Disable 2FA'}
                    </DvButton>
                  ) : (
                    <DvButton variant="primary" size="sm" icon="fa-shield-halved" onClick={handleStart2FA}>
                      {lang === 'ru' ? 'Настроить 2FA' : 'Enable 2FA'}
                    </DvButton>
                  )}
                </div>
              )}

              {twoFactorMode === 'setup' && setupData && (
                <div className="dl-glass-subtle" style={{ marginTop: '12px', padding: '14px', display: 'flex', flexDirection: 'column', gap: '12px' }}>
                  <div style={{ display: 'flex', gap: '14px', alignItems: 'center' }}>
                    {setupData.qrCodeUrl && (
                      <img src={setupData.qrCodeUrl} alt="QR Code" style={{ width: '104px', height: '104px', borderRadius: 'var(--dv-radius-md)', background: '#fff', padding: '4px', flexShrink: 0 }} />
                    )}
                    <div style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', gap: '8px' }}>
                      <div style={{ fontSize: '12px', color: 'var(--dv-text-secondary)' }}>
                        {lang === 'ru' ? '1. Отсканируйте QR-код или скопируйте ключ:' : '1. Scan QR code or copy manual secret:'}
                      </div>
                      <div className="dl-mono" style={{ fontSize: '12px', color: 'var(--dv-text-primary)', wordBreak: 'break-all' }}>
                        {setupData.secret}
                      </div>
                      <DvButton
                        variant="secondary"
                        size="sm"
                        icon={copiedSecret ? 'fa-check' : 'fa-copy'}
                        onClick={() => {
                          navigator.clipboard.writeText(setupData.secret);
                          setCopiedSecret(true);
                          setTimeout(() => setCopiedSecret(false), 2000);
                        }}
                        style={{ alignSelf: 'flex-start' }}
                      >
                        {copiedSecret ? (lang === 'ru' ? 'Скопировано' : 'Copied') : (lang === 'ru' ? 'Копировать ключ' : 'Copy secret')}
                      </DvButton>
                    </div>
                  </div>

                  <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                    <input
                      type="text"
                      maxLength={6}
                      placeholder="000000"
                      value={twoFactorCode}
                      onChange={e => setTwoFactorCode(e.target.value.replace(/\D/g, ''))}
                      className="dl-mono"
                      style={{ width: '150px', textAlign: 'center', letterSpacing: '0.2em', fontWeight: 700 }}
                    />
                    <DvButton variant="primary" loading={twoFactorLoading} onClick={handleEnable2FA}>
                      {lang === 'ru' ? 'Подтвердить' : 'Confirm'}
                    </DvButton>
                    <DvButton variant="ghost" onClick={() => setTwoFactorMode('idle')}>
                      {t('cancel')}
                    </DvButton>
                  </div>

                  {twoFactorError && (
                    <div style={{ fontSize: '12px', color: 'var(--dv-danger)' }}>{twoFactorError}</div>
                  )}
                </div>
              )}

              {twoFactorMode === 'disable' && (
                <div className="dl-glass-subtle" style={{ marginTop: '12px', padding: '14px', display: 'flex', flexDirection: 'column', gap: '10px' }}>
                  <div style={{ fontSize: '12px', color: 'var(--dv-text-secondary)' }}>
                    {lang === 'ru' ? 'Введите пароль или 6-значный код 2FA для отключения:' : 'Enter password or 6-digit code to disable:'}
                  </div>
                  <div style={{ display: 'flex', gap: '8px', alignItems: 'center' }}>
                    <input
                      type="password"
                      placeholder={lang === 'ru' ? 'Пароль или 2FA код' : 'Password or code'}
                      value={twoFactorDisableInput}
                      onChange={e => setTwoFactorDisableInput(e.target.value)}
                      style={{ maxWidth: '240px' }}
                    />
                    <DvButton variant="danger" loading={twoFactorLoading} onClick={handleDisable2FA}>
                      {lang === 'ru' ? 'Отключить' : 'Disable'}
                    </DvButton>
                    <DvButton variant="ghost" onClick={() => setTwoFactorMode('idle')}>
                      {t('cancel')}
                    </DvButton>
                  </div>
                  {twoFactorError && (
                    <div style={{ fontSize: '12px', color: 'var(--dv-danger)' }}>{twoFactorError}</div>
                  )}
                </div>
              )}

              <Divider spacing={18} />

              <div style={sectionTitleStyle}>{lang === 'ru' ? 'Смена пароля' : 'Change Password'}</div>
              <div style={sectionDescStyle}>{lang === 'ru' ? 'Обновление пароля вашей учётной записи' : 'Update your account password'}</div>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(170px, 1fr))', gap: '10px', marginBottom: '10px' }}>
                <input type="password" placeholder={lang === 'ru' ? 'Старый пароль' : 'Old password'} value={oldPassword} onChange={e => setOldPassword(e.target.value)} />
                <input type="password" placeholder={lang === 'ru' ? 'Новый пароль' : 'New password'} value={newPassword} onChange={e => setNewPassword(e.target.value)} />
                <input type="password" placeholder={lang === 'ru' ? 'Подтверждение' : 'Confirm'} value={confirmPassword} onChange={e => setConfirmPassword(e.target.value)} />
              </div>
              {pwdError && <div style={{ fontSize: '12px', color: 'var(--dv-danger)', marginBottom: '8px' }}>{pwdError}</div>}
              {pwdSuccess && <div style={{ fontSize: '12px', color: 'var(--dv-success)', marginBottom: '8px' }}>{pwdSuccess}</div>}
              <div>
                <DvButton variant="secondary" size="sm" loading={pwdLoading} onClick={handleChangePassword}>
                  {lang === 'ru' ? 'Обновить пароль' : 'Update Password'}
                </DvButton>
              </div>
            </>
          )}

          {/* ДАННЫЕ И СБРОС */}
          {activeTab === 'misc' && (
            <>
              <div style={sectionTitleStyle}>{t('settings_profile_config')}</div>
              <div style={sectionDescStyle}>{lang === 'ru' ? 'Экспорт и импорт конфигурации лаунчера в JSON' : 'Export or import launcher configuration as JSON'}</div>
              <div style={{ display: 'flex', gap: '8px', alignItems: 'center' }}>
                <DvButton variant="secondary" size="sm" icon="fa-file-export" onClick={handleExport}>
                  {t('settings_export')}
                </DvButton>
                <DvButton variant="secondary" size="sm" icon="fa-file-import" onClick={() => importRef.current?.click()}>
                  {t('settings_import')}
                </DvButton>
                <input ref={importRef} type="file" accept=".json" style={{ display: 'none' }} onChange={handleImport} />
              </div>

              <Divider spacing={18} />

              <div style={{ ...sectionTitleStyle, color: 'var(--dv-danger)' }}>{lang === 'ru' ? 'Опасная зона' : 'Danger Zone'}</div>
              <div style={sectionDescStyle}>{lang === 'ru' ? 'Полный сброс локальных настроек к заводским параметрам' : 'Clear all local storage and revert to factory defaults'}</div>
              <div>
                <DvButton variant="danger" size="sm" icon="fa-trash-can" onClick={handleResetAll}>
                  {t('settings_reset_all')}
                </DvButton>
              </div>
            </>
          )}
        </GlassPanel>
      </div>
    </div>
  );
}
