import React, { useState } from 'react';
import { useTranslation } from '../utils/i18n';
import { GlassPanel, DvButton, DvSegmented, Divider } from '../components/dv';

export default function LoginPage({ onLoginSuccess, onShowUpdatePage }) {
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

  return (
    <div
      style={{
        display: 'grid',
        gridTemplateColumns: '1fr minmax(330px, 400px)',
        gap: 'clamp(16px, 3vw, 32px)',
        alignItems: 'center',
        width: '100%',
        height: '100%',
        padding: 'clamp(16px, 3vw, 32px) clamp(20px, 4vw, 48px)',
      }}
    >
      {/* Левая открытая колонка поверх фона */}
      <div style={{ display: 'flex', flexDirection: 'column', justifyContent: 'space-between', height: '100%', padding: '20px 0' }}>
        <div style={{ marginTop: 'auto', marginBottom: 'auto' }}>
          <dv-blur-text
            class="dl-hero-title"
            text="DivLauncher"
            by="chars"
            delay="32"
            style={{ '--dv-text-h2': '42px', marginBottom: '12px' }}
          />
          <p
            style={{
              fontSize: '14px',
              color: 'var(--dv-text-secondary)',
              maxWidth: '380px',
              lineHeight: 1.55,
              margin: '10px 0 0 0',
            }}
          >
            {t('login_title')}
          </p>
        </div>

        {onShowUpdatePage && (
          <div>
            <DvButton variant="secondary" size="sm" icon="fa-arrows-rotate" onClick={onShowUpdatePage}>
              {lang === 'ru' ? 'Обновления лаунчера' : 'Launcher Updates'}
            </DvButton>
          </div>
        )}
      </div>

      {/* Правая стеклянная панель с фиксированной минимальной высотой (ноль скачков между режимами!) */}
      <GlassPanel
        variant="glass"
        padding="24px"
        style={{
          width: '100%',
          minHeight: '440px',
          display: 'flex',
          flexDirection: 'column',
          justifyContent: 'space-between',
        }}
      >
        {!twoFactorRequired ? (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '16px', flex: 1 }}>
            <DvSegmented
              value={loginMode}
              onChange={(mode) => {
                setLoginMode(mode);
                setMessage(null);
                resetTwoFactor();
              }}
              items={[
                { id: 'login', label: t('login_btn_tab') },
                { id: 'register', label: t('login_reg_tab') },
                { id: 'offline', label: t('login_offline_tab') },
              ]}
              style={{ width: '100%', justifyContent: 'space-between' }}
            />

            <form onSubmit={handleAction} style={{ display: 'flex', flexDirection: 'column', gap: '14px', flex: 1 }}>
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

              {(loginMode === 'login' || loginMode === 'register') && (
                <div>
                  <label style={fieldLabelStyle}>{t('login_password_label')}</label>
                  <input
                    type="password"
                    placeholder={t('login_password_placeholder')}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    required
                  />
                </div>
              )}

              {loginMode === 'register' && (
                <div>
                  <label style={fieldLabelStyle}>{t('login_confirm_label')}</label>
                  <input
                    type="password"
                    placeholder={t('login_confirm_placeholder')}
                    value={confirmPassword}
                    onChange={(e) => setConfirmPassword(e.target.value)}
                    required
                  />
                </div>
              )}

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
                    lineHeight: 1.4,
                  }}
                >
                  <i className={`fa-solid ${messageIcon}`} style={{ fontSize: '13px', flexShrink: 0 }} />
                  <span>{message.text}</span>
                </div>
              )}

              <div style={{ marginTop: 'auto', display: 'flex', flexDirection: 'column', gap: '10px', paddingTop: '6px' }}>
                <dv-magnetic strength="0.18" style={{ display: 'block', width: '100%' }}>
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
                </dv-magnetic>

                {loginMode !== 'offline' && (
                  <>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                      <Divider spacing={0} style={{ flex: 1 }} />
                      <span style={{ fontSize: '11.5px', color: 'var(--dv-text-muted)' }}>
                        {lang === 'ru' ? 'или' : 'or'}
                      </span>
                      <Divider spacing={0} style={{ flex: 1 }} />
                    </div>

                    <DvButton
                      type="button"
                      variant="secondary"
                      full
                      disabled={loading}
                      icon="fa-brands fa-google"
                      onClick={handleGoogleLogin}
                    >
                      {lang === 'ru' ? 'Войти через Google' : 'Continue with Google'}
                    </DvButton>
                  </>
                )}
              </div>
            </form>
          </div>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '16px', flex: 1 }}>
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

            <form onSubmit={handleAction} style={{ display: 'flex', flexDirection: 'column', gap: '14px', flex: 1 }}>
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
                    padding: '12px',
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

              <div style={{ marginTop: 'auto', display: 'flex', flexDirection: 'column', gap: '8px' }}>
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
