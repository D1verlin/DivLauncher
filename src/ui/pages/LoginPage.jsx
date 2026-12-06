import React, { useState } from 'react';
import { motion } from 'framer-motion';
import { useTranslation } from '../utils/i18n';
import { GlassPanel, DvButton, Divider } from '../components/dv';
import appIcon from '../../../icon.png';

function SmoothReveal({ show, children }) {
  return (
    <div
      style={{
        display: 'grid',
        gridTemplateRows: show ? '1fr' : '0fr',
        opacity: show ? 1 : 0,
        marginTop: show ? '13px' : '0px',
        pointerEvents: show ? 'auto' : 'none',
        transition:
          'grid-template-rows 220ms var(--dv-ease), opacity 180ms var(--dv-ease), margin-top 220ms var(--dv-ease)',
      }}
      aria-hidden={!show}
    >
      <div style={{ overflow: 'hidden' }}>{children}</div>
    </div>
  );
}

export default function LoginPage({ onLoginSuccess, onShowUpdatePage, bgPack, onShuffleBg }) {
  const { lang, t } = useTranslation();
  const [loginMode, setLoginMode] = useState('login'); // 'login' | 'register' | 'offline'
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');

  const [loading, setLoading] = useState(false);
  const [message, setMessage] = useState(null);
  const [twoFactorRequired, setTwoFactorRequired] = useState(false);
  const [twoFactorCode, setTwoFactorCode] = useState('');

  const resetTwoFactor = () => {
    setTwoFactorRequired(false);
    setTwoFactorCode('');
  };

  const handleAction = async (e) => {
    if (e) e.preventDefault();
    setMessage(null);

    if (username.trim().length < 3) {
      setMessage({ type: 'error', text: t('login_err_username_len') });
      return;
    }

    if (loginMode === 'offline') {
      setLoading(true);
      try {
        const result = await window.electronAPI.customOfflineLogin(username.trim());
        if (result.logs && Array.isArray(result.logs)) {
          result.logs.forEach(l => console.log("%c[MAIN] " + l, "color: #10b981; font-weight: 500;"));
        }
        if (result.success) {
          onLoginSuccess(result);
        } else {
          setMessage({ type: 'error', text: result.error || 'Ошибка входа в офлайн-режим' });
        }
      } catch (err) {
        setMessage({ type: 'error', text: err.message });
      } finally {
        setLoading(false);
      }
      return;
    }

    if (password.length < 4) {
      setMessage({ type: 'error', text: t('login_err_password_len') });
      return;
    }

    if (loginMode === 'register') {
      if (password !== confirmPassword) {
        setMessage({ type: 'error', text: t('login_err_password_match') });
        return;
      }

      setLoading(true);
      try {
        const result = await window.electronAPI.customRegister(username, password);
        if (result.logs && Array.isArray(result.logs)) {
          result.logs.forEach(l => console.log("%c[MAIN] " + l, "color: #10b981; font-weight: 500;"));
        }
        if (result.success) {
          setMessage({ type: 'success', text: t('login_success_reg') });
          setLoginMode('login');
          setPassword('');
          setConfirmPassword('');
          resetTwoFactor();
        } else {
          setMessage({ type: 'error', text: result.error || t('login_err_reg') });
        }
      } catch (err) {
        setMessage({ type: 'error', text: err.message });
      } finally {
        setLoading(false);
      }
    } else {
      setLoading(true);
      try {
        const result = await window.electronAPI.customLogin(username, password, twoFactorCode);
        if (result.logs && Array.isArray(result.logs)) {
          result.logs.forEach(l => console.log("%c[MAIN] " + l, "color: #10b981; font-weight: 500;"));
        }
        if (result.requires_2fa) {
          setTwoFactorRequired(true);
          setMessage({ type: 'info', text: result.message || t('login_2fa_subtitle') });
          setLoading(false);
          return;
        }
        if (result.success) {
          onLoginSuccess({
            ...result,
            id: result.id,
            name: result.name,
            uuid: result.uuid,
            accessToken: result.accessToken,
            webToken: result.webToken,
            is_admin: result.is_admin,
            badge: result.badge,
            two_factor_enabled: result.two_factor_enabled,
          });
        } else {
          setMessage({ type: 'error', text: result.error || t('login_err_login') });
        }
      } catch (err) {
        setMessage({ type: 'error', text: err.message });
      } finally {
        setLoading(false);
      }
    }
  };

  const handleGoogleLogin = async () => {
    setMessage(null);
    setLoading(true);
    try {
      const result = await window.electronAPI.startGoogleAuth('login');
      if (result.success) {
        onLoginSuccess({
          ...result,
          id: result.id,
          name: result.name,
          uuid: result.uuid,
          accessToken: result.accessToken,
          webToken: result.webToken,
          is_admin: result.is_admin,
          badge: result.badge,
        });
      } else {
        setMessage({ type: 'error', text: result.error || 'Не удалось войти через Google' });
      }
    } catch (err) {
      setMessage({ type: 'error', text: err.message });
    } finally {
      setLoading(false);
    }
  };

  const getSubmitButtonIcon = () => {
    if (loginMode === 'register') return 'fa-user-plus';
    if (loginMode === 'offline') return 'fa-wifi';
    return 'fa-right-to-bracket';
  };

  const getSubmitButtonText = () => {
    if (loginMode === 'register') return t('login_register_btn');
    if (loginMode === 'offline') return t('login_offline_btn');
    return t('login_submit_btn');
  };

  const fieldLabelStyle = {
    display: 'block',
    color: 'var(--dv-text-secondary)',
    fontSize: '12px',
    fontWeight: 600,
    marginBottom: '6px',
  };

  const messageColor =
    message?.type === 'error'
      ? 'var(--dv-danger)'
      : message?.type === 'success'
      ? 'var(--dv-success)'
      : 'var(--dv-info)';

  const messageIcon =
    message?.type === 'error'
      ? 'fa-circle-xmark'
      : message?.type === 'success'
      ? 'fa-circle-check'
      : 'fa-circle-info';

  const isRu = lang === 'ru';

  const modeTabs = [
    { id: 'login', label: t('login_btn_tab') },
    { id: 'register', label: t('login_reg_tab') },
    { id: 'offline', label: t('login_offline_tab') },
  ];

  const showPassword = loginMode === 'login' || loginMode === 'register';
  const showConfirm = loginMode === 'register';
  const showGoogle = loginMode !== 'offline';

  const cardHeading =
    loginMode === 'register'
      ? (isRu ? 'Создание аккаунта' : 'Create Account')
      : loginMode === 'offline'
      ? (isRu ? 'Офлайн-режим' : 'Offline Mode')
      : (isRu ? 'Добро пожаловать' : 'Welcome Back');

  const cardSubtitle =
    loginMode === 'register'
      ? (isRu ? 'Зарегистрируйте профиль для синхронизации сборок и скинов' : 'Register to sync modpacks and skins')
      : loginMode === 'offline'
      ? (isRu ? 'Локальный запуск без подключения к серверу авторизации' : 'Play locally without signing in')
      : (isRu ? 'Войдите в аккаунт Diverlin, чтобы продолжить' : 'Sign in to your Diverlin account to continue');

  return (
    <div
      style={{
        display: 'grid',
        gridTemplateColumns: '1fr minmax(350px, 410px)',
        gap: 'clamp(20px, 4vw, 48px)',
        alignItems: 'center',
        width: '100%',
        height: '100%',
        padding: 'clamp(16px, 3vw, 32px) clamp(24px, 5vw, 56px)',
      }}
    >
      {/* Левая колонка: по центру крупная иконка рядом с названием, описанием и тегами */}
      <div style={{ display: 'flex', flexDirection: 'column', justifyContent: 'space-between', height: '100%', padding: '12px 0' }}>
        <div />

        <div style={{ display: 'flex', flexDirection: 'column', gap: '16px', maxWidth: '460px' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '18px' }}>
            <img
              src={appIcon}
              alt="DivLauncher"
              style={{
                width: '64px',
                height: '64px',
                objectFit: 'contain',
                display: 'block',
                flexShrink: 0,
                filter: 'drop-shadow(0 6px 18px rgba(0, 0, 0, 0.55))',
              }}
            />
            <dv-blur-text
              class="dl-hero-title"
              text="DivLauncher"
              by="chars"
              delay="28"
              style={{ '--dv-text-h2': 'clamp(34px, 4vw, 46px)' }}
            />
          </div>

          <p
            style={{
              fontSize: '14px',
              color: 'var(--dv-text-secondary)',
              lineHeight: 1.6,
              margin: 0,
            }}
          >
            {isRu
              ? 'Единый лаунчер для официальных и пользовательских сборок Minecraft с синхронизацией модов, скинами и встроенным чатом.'
              : 'Unified launcher for official and custom Minecraft modpacks with mod sync, skins, and built-in chat.'}
          </p>

          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px', marginTop: '4px' }}>
            {[
              { icon: 'fa-cubes', label: isRu ? 'Облачные сборки' : 'Cloud Modpacks' },
              { icon: 'fa-bolt', label: isRu ? 'Синхронизация R2' : 'R2 Sync' },
              { icon: 'fa-shield-halved', label: isRu ? '2FA Защита' : '2FA Security' },
            ].map((item) => (
              <span
                key={item.label}
                className="dl-glass"
                style={{
                  height: '30px',
                  padding: '0 11px',
                  borderRadius: 'var(--dv-radius-sm)',
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '7px',
                  fontSize: '11.5px',
                  fontWeight: 600,
                  color: 'var(--dv-text-secondary)',
                }}
              >
                <i className={`fa-solid ${item.icon}`} style={{ fontSize: '10.5px', color: 'var(--dl-accent)' }} />
                <span>{item.label}</span>
              </span>
            ))}
          </div>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: '8px' }}>
          {onShowUpdatePage && (
            <DvButton variant="secondary" size="sm" icon="fa-arrows-rotate" onClick={onShowUpdatePage}>
              {isRu ? 'Обновления лаунчера' : 'Launcher Updates'}
            </DvButton>
          )}
          {bgPack?.name && (
            <button
              type="button"
              className="dl-glass"
              onClick={onShuffleBg}
              disabled={!onShuffleBg}
              title={
                onShuffleBg
                  ? (isRu ? 'Сменить фон на другую официальную сборку' : 'Switch to another official modpack background')
                  : undefined
              }
              style={{
                height: '32px',
                padding: '0 11px',
                borderRadius: 'var(--dv-radius-sm)',
                display: 'inline-flex',
                alignItems: 'center',
                gap: '7px',
                fontSize: '11.5px',
                fontWeight: 600,
                color: 'var(--dv-text-secondary)',
                cursor: onShuffleBg ? 'pointer' : 'default',
                transition: 'border-color var(--dv-duration-fast) var(--dv-ease), color var(--dv-duration-fast) var(--dv-ease)',
              }}
            >
              <i
                className={`fa-solid ${bgPack.bgVideo ? 'fa-film' : 'fa-image'}`}
                style={{ fontSize: '10.5px', color: 'var(--dl-accent)' }}
              />
              <span>{bgPack.name}</span>
              {onShuffleBg && (
                <i
                  className="fa-solid fa-shuffle"
                  style={{ fontSize: '10px', color: 'var(--dv-text-muted)', marginLeft: '2px' }}
                />
              )}
            </button>
          )}
        </div>
      </div>

      {/* Правая стеклянная карточка авторизации с плавным изменением высоты */}
      <GlassPanel
        variant="elevated"
        padding="26px"
        style={{
          width: '100%',
          display: 'flex',
          flexDirection: 'column',
          gap: '16px',
        }}
      >
        {!twoFactorRequired ? (
          <>
            {/* Ровная 3-колоночная панель переключения режимов со скользящим индикатором */}
            <div
              role="tablist"
              className="dl-glass-subtle"
              style={{
                display: 'grid',
                gridTemplateColumns: 'repeat(3, 1fr)',
                gap: '4px',
                padding: '4px',
                borderRadius: 'var(--dv-radius-md)',
              }}
            >
              {modeTabs.map((tab) => {
                const active = loginMode === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    onClick={() => {
                      setLoginMode(tab.id);
                      setMessage(null);
                      resetTwoFactor();
                    }}
                    style={{
                      position: 'relative',
                      height: '32px',
                      borderRadius: 'var(--dv-radius-sm)',
                      border: 'none',
                      background: 'transparent',
                      color: active ? 'var(--dl-accent-fg)' : 'var(--dv-text-secondary)',
                      fontSize: '12.5px',
                      fontWeight: 600,
                      cursor: 'pointer',
                      display: 'inline-flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      transition: 'color var(--dv-duration-fast) var(--dv-ease)',
                    }}
                  >
                    {active && (
                      <motion.span
                        layoutId="login-mode-pill"
                        transition={{ type: 'spring', stiffness: 460, damping: 36 }}
                        style={{
                          position: 'absolute',
                          inset: 0,
                          borderRadius: 'var(--dv-radius-sm)',
                          background: 'var(--dl-accent)',
                          zIndex: 0,
                        }}
                      />
                    )}
                    <span style={{ position: 'relative', zIndex: 1 }}>{tab.label}</span>
                  </button>
                );
              })}
            </div>

            <div>
              <h2 className="dl-display" style={{ fontSize: '20px', color: 'var(--dv-text-primary)', margin: '0 0 4px 0' }}>
                {cardHeading}
              </h2>
              <p style={{ fontSize: '12.5px', color: 'var(--dv-text-secondary)', margin: 0, lineHeight: 1.45 }}>
                {cardSubtitle}
              </p>
            </div>

            <form onSubmit={handleAction} style={{ display: 'flex', flexDirection: 'column' }}>
              <div>
                <label style={fieldLabelStyle}>{t('login_username_label')}</label>
                <input
                  type="text"
                  placeholder={t('login_username_placeholder')}
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                  required
                />
              </div>

              <SmoothReveal show={showPassword}>
                <div>
                  <label style={fieldLabelStyle}>{t('login_password_label')}</label>
                  <input
                    type="password"
                    placeholder={t('login_password_placeholder')}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    disabled={!showPassword}
                    required={showPassword}
                    tabIndex={showPassword ? 0 : -1}
                  />
                </div>
              </SmoothReveal>

              <SmoothReveal show={showConfirm}>
                <div>
                  <label style={fieldLabelStyle}>{t('login_confirm_label')}</label>
                  <input
                    type="password"
                    placeholder={t('login_confirm_placeholder')}
                    value={confirmPassword}
                    onChange={(e) => setConfirmPassword(e.target.value)}
                    disabled={!showConfirm}
                    required={showConfirm}
                    tabIndex={showConfirm ? 0 : -1}
                  />
                </div>
              </SmoothReveal>

              {message && (
                <div
                  className="dl-glass-subtle"
                  style={{
                    marginTop: '13px',
                    padding: '10px 12px',
                    display: 'flex',
                    alignItems: 'center',
                    gap: '8px',
                    fontSize: '12px',
                    color: messageColor,
                    lineHeight: 1.4,
                  }}
                >
                  <i className={`fa-solid ${messageIcon}`} style={{ fontSize: '13px', flexShrink: 0 }} />
                  <span>{message.text}</span>
                </div>
              )}

              <div style={{ marginTop: '16px' }}>
                <DvButton
                  type="submit"
                  variant="primary"
                  size="lg"
                  full
                  loading={loading}
                  icon={getSubmitButtonIcon()}
                >
                  {loading ? t('login_loading') : getSubmitButtonText()}
                </DvButton>
              </div>

              <SmoothReveal show={showGoogle}>
                <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                    <Divider spacing={0} style={{ flex: 1 }} />
                    <span style={{ fontSize: '11.5px', color: 'var(--dv-text-muted)' }}>
                      {isRu ? 'или' : 'or'}
                    </span>
                    <Divider spacing={0} style={{ flex: 1 }} />
                  </div>

                  <DvButton
                    type="button"
                    variant="secondary"
                    size="lg"
                    full
                    disabled={loading || !showGoogle}
                    tabIndex={showGoogle ? 0 : -1}
                    icon="fa-brands fa-google"
                    onClick={handleGoogleLogin}
                  >
                    {isRu ? 'Войти через Google' : 'Continue with Google'}
                  </DvButton>
                </div>
              </SmoothReveal>
            </form>
          </>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
            <div>
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px', color: 'var(--dl-accent)', fontSize: '12px', fontWeight: 600, marginBottom: '6px' }}>
                <i className="fa-solid fa-shield-halved" />
                <span>{t('login_2fa_badge')}</span>
              </div>
              <h2 className="dl-display" style={{ fontSize: '20px', margin: '0 0 6px 0', color: 'var(--dv-text-primary)' }}>
                {t('login_2fa_title')}
              </h2>
              <p style={{ fontSize: '12.5px', color: 'var(--dv-text-secondary)', margin: 0, lineHeight: 1.45 }}>
                {t('login_2fa_subtitle')}
              </p>
            </div>

            <form onSubmit={handleAction} style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
              <div>
                <label style={fieldLabelStyle}>{t('login_2fa_label')}</label>
                <input
                  autoFocus
                  type="text"
                  maxLength={9}
                  placeholder={t('login_2fa_placeholder')}
                  value={twoFactorCode}
                  onChange={(e) =>
                    setTwoFactorCode(e.target.value.toUpperCase().replace(/[^A-Z0-9-]/g, '').slice(0, 9))
                  }
                  className="dl-mono"
                  style={{
                    textAlign: 'center',
                    fontSize: '20px',
                    fontWeight: 700,
                    letterSpacing: '0.2em',
                    height: '46px',
                  }}
                  required
                />
              </div>

              {message && (
                <div
                  className="dl-glass-subtle"
                  style={{
                    padding: '10px 12px',
                    display: 'flex',
                    alignItems: 'center',
                    gap: '8px',
                    fontSize: '12px',
                    color: messageColor,
                  }}
                >
                  <i className={`fa-solid ${messageIcon}`} style={{ fontSize: '13px', flexShrink: 0 }} />
                  <span>{message.text}</span>
                </div>
              )}

              <div style={{ display: 'flex', flexDirection: 'column', gap: '8px', marginTop: '4px' }}>
                <DvButton type="submit" variant="primary" size="lg" full loading={loading} icon="fa-check">
                  {loading ? t('login_loading') : t('login_2fa_confirm_btn')}
                </DvButton>
                <DvButton
                  type="button"
                  variant="ghost"
                  full
                  disabled={loading}
                  icon="fa-arrow-left"
                  onClick={() => {
                    resetTwoFactor();
                    setMessage(null);
                  }}
                >
                  {t('login_2fa_back_btn')}
                </DvButton>
              </div>
            </form>
          </div>
        )}
      </GlassPanel>
    </div>
  );
}
