import React, { useState, useEffect, useCallback, useRef } from 'react';
import { motion } from 'framer-motion';
import ClientPage from './pages/ClientPage';
import ServerPage from './pages/ServerPage';
import SettingsPage from './pages/SettingsPage';
import LoginPage from './pages/LoginPage';
import ProfilePage from './pages/ProfilePage';
import AdminPage from './pages/AdminPage';
import UsersPage from './pages/UsersPage';
import BuildsPage from './pages/BuildsPage';
import CreatePackPage from './pages/CreatePackPage';
import ModsPage from './pages/ModsPage';
import ImportExportPage from './pages/ImportExportPage';
import OfficialBuildManagerPage from './pages/OfficialBuildManagerPage';
import UpdatePage from './pages/UpdatePage';
import ChatPage from './pages/ChatPage';
import PackSettingsPage from './pages/PackSettingsPage';
import InitialPathModal from './components/InitialPathModal';
import PromotePackModal from './components/PromotePackModal';
import BackgroundLayer, {
  getEligibleOfficialBgPacks,
  pickRandomOfficialBgPack,
} from './components/BackgroundLayer';
import {
  ToastStack,
  InlineConfirmBar,
  DvButton,
  DvTooltip,
  detectAlertType,
  initLauncherTheme,
} from './components/dv';
import { getAvatarUrl } from './utils/pathUtils';
import { useTranslation } from './utils/i18n';
import { setLoadedBadges } from './utils/badgeHelper';
import appIcon from '../../icon.png';

const MODPACKS_URL = "https://mc.diverlin.ru/DivLauncher/modpacks.json";
const MAX_SERVER_LOG_LINES = 500;

// --- ВСТРОЕННАЯ ВЕРХНЯЯ ПАНЕЛЬ ОКНА (В ПОТОКЕ — НИЧЕГО НЕ ПЕРЕКРЫВАЕТ) ---
function TopWindowBar({ isMaximized = false }) {
  return (
    <header
      style={{
        height: '36px',
        flexShrink: 0,
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'flex-end',
        padding: '8px 14px 0 18px',
        WebkitAppRegion: 'drag',
        position: 'relative',
        zIndex: 50,
      }}
    >
      <div
        className="dl-glass-elevated"
        style={{
          WebkitAppRegion: 'no-drag',
          display: 'inline-flex',
          alignItems: 'stretch',
          height: '28px',
          gap: 0,
          padding: 0,
          borderRadius: 'var(--dv-radius-md)',
          overflow: 'hidden',
        }}
      >
        <button
          type="button"
          aria-label="Свернуть окно"
          className="dl-win-btn"
          onClick={() => window.electronAPI.minimizeWindow()}
        >
          <i className="fa-solid fa-minus" />
        </button>
        <button
          type="button"
          aria-label={isMaximized ? 'Восстановить окно' : 'Развернуть окно'}
          className="dl-win-btn"
          onClick={() => window.electronAPI.toggleMaximizeWindow?.()}
        >
          <i className={isMaximized ? 'fa-regular fa-window-restore' : 'fa-regular fa-square'} style={{ fontSize: '10.5px' }} />
        </button>
        <button
          type="button"
          aria-label="Закрыть окно"
          className="dl-win-btn dl-win-btn-close"
          onClick={() => window.electronAPI.closeWindow()}
        >
          <i className="fa-solid fa-xmark" />
        </button>
      </div>
    </header>
  );
}

// --- ОСНОВНОЕ ПРИЛОНИЕ ---
export default function App() {
  const { lang, t } = useTranslation();
  const [isMaximized, setIsMaximized] = useState(false);
  const [currentPage, setCurrentPage] = useState('builds');
  const [packSettingsTab, setPackSettingsTab] = useState('launch');
  const [modsInitialProjectType, setModsInitialProjectType] = useState(null);
  const [forceModsCatalog, setForceModsCatalog] = useState(false);
  const [viewedProfile, setViewedProfile] = useState(null);
  const [profileReturnPage, setProfileReturnPage] = useState('users');
  const [editingPack, setEditingPack] = useState(null);
  const [promotingPack, setPromotingPack] = useState(null);
  const [importExportTab, setImportExportTab] = useState('import');
  const [importExportPackId, setImportExportPackId] = useState('');
  const [modpacks, setModpacks] = useState([]);
  const [officialPacks, setOfficialPacks] = useState([]);
  const [startBgPack, setStartBgPack] = useState(null);
  const [currentPack, setCurrentPack] = useState(null);
  const [purgingPack, setPurgingPack] = useState(null);
  const [loadingError, setLoadingError] = useState(null);
  const [showInitialPathModal, setShowInitialPathModal] = useState(false);

  // Auth States
  const [profile, setProfile] = useState(null);
  const [profileCache, setProfileCache] = useState({});
  const [authLoading, setAuthLoading] = useState(true);
  const [badges, setBadges] = useState([]);

  useEffect(() => {
    const buildsDir = localStorage.getItem('launcher_builds_dir');
    if (!buildsDir) {
      setShowInitialPathModal(true);
    }
  }, []);

  // Menu Config & Accent Preset State
  const DEFAULT_MENU = { builds: true, client: true, server: true, users: true, chat: true, profile: true };
  const [menuConfig, setMenuConfig] = useState(() => {
    try {
      const saved = localStorage.getItem('launcher_menu_config');
      return saved ? { ...DEFAULT_MENU, ...JSON.parse(saved) } : DEFAULT_MENU;
    } catch (_) { return DEFAULT_MENU; }
  });
  const [unreadChatCount, setUnreadChatCount] = useState(0);

  useEffect(() => {
    document.getElementById('root')?.setAttribute('data-maximized', isMaximized ? 'true' : 'false');
  }, [isMaximized]);

  useEffect(() => {
    const unsub = window.electronAPI?.onMaximizeChange?.((max) => setIsMaximized(!!max));
    return () => {
      if (typeof unsub === 'function') unsub();
    };
  }, []);

  useEffect(() => {
    const handleSettingsChange = () => {
      try {
        const saved = localStorage.getItem('launcher_menu_config');
        if (saved) setMenuConfig({ ...DEFAULT_MENU, ...JSON.parse(saved) });
      } catch (_) {}
      initLauncherTheme();
    };
    window.addEventListener('settings-changed', handleSettingsChange);
    return () => window.removeEventListener('settings-changed', handleSettingsChange);
  }, []);

  // Poll unread chat count
  useEffect(() => {
    if (!profile || profile.isOffline) return;

    const fetchUnread = async () => {
      try {
        if (!window.electronAPI?.getWebToken) return;
        const token = await window.electronAPI.getWebToken();
        if (!token) return;
        const res = await fetch('https://mcauth.diverlin.ru/api/chat/unread-count', {
          headers: { Authorization: `Bearer ${token}` }
        });
        if (res.ok) {
          const data = await res.json();
          setUnreadChatCount(data.unread || 0);
        }
      } catch (_) {}
    };

    fetchUnread();
    const interval = setInterval(fetchUnread, 12000);
    return () => clearInterval(interval);
  }, [profile]);

  const [launchError, setLaunchError] = useState(null);

  const [serverLogs, setServerLogs] = useState(lang === 'ru' ? 'Ожидание загрузки сборок...\n' : 'Waiting for builds to load...\n');
  const [isServerRunning, setIsServerRunning] = useState(false);
  const [serverPlayers, setServerPlayers] = useState([]);

  // Animated background toggle
  const [animatedBg, setAnimatedBg] = useState(localStorage.getItem('launcher_animated_bg') !== 'false');

  // --- CLIENT GAME EXECUTION LIFTED STATE & EFFECTS ---
  const [isPlaying, setIsPlaying] = useState(false);
  const [isLaunching, setIsLaunching] = useState(false);
  const [isUpdating, setIsUpdating] = useState(false);
  const [downloadProgress, setDownloadProgress] = useState(0);
  const [clientStatus, setClientStatus] = useState('');
  const [clientConsoleLogs, setClientConsoleLogs] = useState([]);
  const [runningPackId, setRunningPackId] = useState(null);
  const [runningPackNameFallback, setRunningPackNameFallback] = useState('');
  const [playtime, setPlaytime] = useState(0);

  const currentPackRef = useRef(currentPack);
  const runningPackIdRef = useRef(null);
  const isLaunchingRef = useRef(false);
  const fullLogsRef = useRef([]);
  const sessionStartRef = useRef(null);
  const sessionTickedMsRef = useRef(0);
  const suppressOfflineOnUnloadRef = useRef(false);
  const restoredServerLogsRef = useRef(false);
  const profileRef = useRef(profile);
  const isPlayingRef = useRef(false);

  useEffect(() => { isPlayingRef.current = isPlaying; }, [isPlaying]);
  useEffect(() => { currentPackRef.current = currentPack; }, [currentPack]);
  useEffect(() => { profileRef.current = profile; }, [profile]);
  useEffect(() => { runningPackIdRef.current = runningPackId; }, [runningPackId]);
  useEffect(() => { isLaunchingRef.current = isLaunching; }, [isLaunching]);

  useEffect(() => {
    if (currentPack) {
      const savedTime = parseInt(localStorage.getItem(`playtime_${currentPack.id}`) || '0', 10) || 0;
      if (runningPackId && currentPack.id === runningPackId) {
        setPlaytime(prev => Math.max(prev, savedTime));
      } else {
        setPlaytime(savedTime);
      }
    }
  }, [currentPack, runningPackId]);

  useEffect(() => {
    if (!runningPackId && currentPack) {
      const installedVersion = localStorage.getItem(`installed_v_${currentPack.id}`);
      const isZipPack = currentPack.useZip && currentPack.packVersion;
      const needsInstall = isZipPack && !installedVersion;
      const needsUpdate = isZipPack && installedVersion && (currentPack.packVersion !== installedVersion);

      let initialStatus = t('client_ready');
      if (needsInstall) initialStatus = `${t('client_needs_install')}${currentPack.packVersion}`;
      else if (needsUpdate) initialStatus = `${t('client_needs_update')}${currentPack.packVersion}`;

      setClientStatus(initialStatus);
      setClientConsoleLogs([]);
      setDownloadProgress(0);
    }
  }, [currentPack, runningPackId, lang, t]);

  useEffect(() => {
    let interval;
    if (isPlaying && runningPackId && sessionStartRef.current) {
      interval = setInterval(() => {
        if (!sessionStartRef.current || typeof sessionStartRef.current !== 'number') return;
        const now = Date.now();
        const playedMs = now - sessionStartRef.current;
        if (playedMs <= 0 || playedMs > 24 * 60 * 60 * 1000) {
          sessionStartRef.current = now;
          return;
        }
        const saved = parseInt(localStorage.getItem(`playtime_${runningPackId}`) || '0', 10) || 0;
        const newTotal = saved + playedMs;
        localStorage.setItem(`playtime_${runningPackId}`, String(newTotal));
        sessionTickedMsRef.current += playedMs;
        if (currentPackRef.current && currentPackRef.current.id === runningPackId) {
          setPlaytime(newTotal);
        }
        sessionStartRef.current = now;
      }, 60000);
    }
    return () => clearInterval(interval);
  }, [isPlaying, runningPackId]);

  useEffect(() => {
    if (!window.electronAPI) return;

    if (window.electronAPI.onDownloadProgress) {
      window.electronAPI.onDownloadProgress((event, percent) => {
        setDownloadProgress(percent);
        setClientStatus(`${t('client_updating')} (${percent}%)`);
      });
    }

    if (window.electronAPI.onUpdateDone) {
      window.electronAPI.onUpdateDone(() => {
        if (currentPackRef.current) {
          localStorage.setItem(`installed_v_${currentPackRef.current.id}`, currentPackRef.current.packVersion);
          if (!isLaunchingRef.current) {
            setIsUpdating(false);
            setClientStatus(lang === 'ru' ? 'Сборка успешно установлена!' : 'Modpack installed successfully!');
          }
        }
      });
    }

    window.electronAPI.onProgress((event, msg) => {
      if (typeof msg === 'string' && msg.startsWith('[LOG]')) {
        const cleanMsg = msg.replace('[LOG]', '').trim();
        if (cleanMsg) {
          const lines = cleanMsg.split('\n').map(l => l.trim()).filter(l => l);
          fullLogsRef.current.push(...lines);
          setClientConsoleLogs(prev => [...prev, ...lines].slice(-6));

          const isGameStarted = lines.some(l =>
            l.includes('Setting user:') ||
            l.includes('LWJGL') ||
            l.includes('OpenAL') ||
            l.includes('Minecraft Version:') ||
            l.includes('Backend library') ||
            l.includes('Completely loaded') ||
            l.includes('Starting minecraft')
          );

          if (isLaunchingRef.current && isGameStarted) {
            setIsLaunching(false);
            setIsPlaying(true);
            setClientStatus(t('client_playing'));
            sessionStartRef.current = Date.now();
            sessionTickedMsRef.current = 0;

            if (currentPackRef.current && window.electronAPI.setDiscordPlaying) {
              window.electronAPI.setDiscordPlaying(currentPackRef.current.name, profileRef.current?.name, !!profileRef.current?.isOffline, lang);
            }
            updateOnlineActivity('playing', currentPackRef.current ? currentPackRef.current.name : 'Minecraft');
          }
        }
        return;
      }

      if (typeof msg === 'object' && msg !== null) {
        setClientStatus(msg);
      } else if (typeof msg === 'string') {
        setClientStatus(msg);
        if (msg.includes('Запуск Minecraft...') || msg.includes('Launching Minecraft...')) {
          setClientConsoleLogs(lang === 'ru'
            ? ["Инициализация движка...", "Передача управления Java..."]
            : ["Initializing engine...", "Handing over to Java..."]
          );
        }
      }
    });

    window.electronAPI.onError((event, msg) => {
      setClientStatus(`${t('error')}: ${msg}`);
      fullLogsRef.current.push(`[ERROR] ${lang === 'ru' ? 'Ошибка запуска' : 'Launch error'}: ${msg}`);
      setLaunchError(msg);
      setIsLaunching(false);
      setIsPlaying(false);
      setIsUpdating(false);
      updateOnlineActivity('online', null);
    });

    window.electronAPI.onClosed((event, payload) => {
      const hasPayload = payload && typeof payload === 'object';
      const targetPackId = (hasPayload && payload.packId) || runningPackIdRef.current;

      if (targetPackId) {
        if (hasPayload && typeof payload.elapsedSec === 'number' && payload.elapsedSec > 0) {
          const totalSessionMs = Math.floor(payload.elapsedSec * 1000);
          const alreadyAddedMs = sessionTickedMsRef.current || 0;
          const remainingMs = Math.max(0, totalSessionMs - alreadyAddedMs);
          if (remainingMs > 0) {
            const saved = parseInt(localStorage.getItem(`playtime_${targetPackId}`) || '0', 10) || 0;
            const newTotal = saved + remainingMs;
            localStorage.setItem(`playtime_${targetPackId}`, String(newTotal));
            if (currentPackRef.current && currentPackRef.current.id === targetPackId) {
              setPlaytime(newTotal);
            }
          }
        } else if (sessionStartRef.current && typeof sessionStartRef.current === 'number' && sessionStartRef.current > 0) {
          const now = Date.now();
          const playedMs = now - sessionStartRef.current;
          if (playedMs > 0 && playedMs <= 24 * 60 * 60 * 1000) {
            const saved = parseInt(localStorage.getItem(`playtime_${targetPackId}`) || '0', 10) || 0;
            const newTotal = saved + playedMs;
            localStorage.setItem(`playtime_${targetPackId}`, String(newTotal));
            if (currentPackRef.current && currentPackRef.current.id === targetPackId) {
              setPlaytime(newTotal);
            }
          }
        }
      }
      sessionStartRef.current = null;
      sessionTickedMsRef.current = 0;

      if (hasPayload && payload.code !== 0 && payload.code !== null && payload.code !== undefined) {
        const displayName = payload.packName || currentPackRef.current?.name || 'Minecraft';
        showAlert(
          lang === 'ru' ? 'Аварийное завершение игры' : 'Game Crashed',
          lang === 'ru'
            ? `Игра «${displayName}» завершилась с ошибкой (код ${payload.code})`
            : `Game "${displayName}" exited with error (code ${payload.code})`,
          'error'
        );
      }

      setClientStatus(t('client_closed'));
      setIsLaunching(false);
      setIsPlaying(false);
      setIsUpdating(false);
      setClientConsoleLogs([]);
      setRunningPackId(null);
      setRunningPackNameFallback('');

      if (window.electronAPI.setDiscordIdle) {
        window.electronAPI.setDiscordIdle(profileRef.current?.name, !!profileRef.current?.isOffline, lang);
      }
      updateOnlineActivity('online', null);
    });

    return () => {
      window.electronAPI.removeAllListeners?.('download-progress');
      window.electronAPI.removeAllListeners?.('update-done');
      window.electronAPI.removeAllListeners?.('launch-progress');
      window.electronAPI.removeAllListeners?.('launch-error');
      window.electronAPI.removeAllListeners?.('launch-closed');
    };
  }, [lang, t]);

  const handleLaunchGame = (pack, options) => {
    setLaunchError(null);
    setIsLaunching(true);
    setIsPlaying(false);
    setRunningPackId(pack.id);
    setRunningPackNameFallback(pack.name || '');
    sessionStartRef.current = null;
    sessionTickedMsRef.current = 0;
    setClientStatus(t('client_launching'));
    fullLogsRef.current = [t('client_launching')];
    setClientConsoleLogs([t('client_launching')]);
    const afterLaunchMode = localStorage.getItem('launcher_after_launch') || 'tray';
    window.electronAPI.launchGame({
      ...options,
      afterLaunchMode,
      lang,
    });
  };

  const handleKillGame = () => {
    window.electronAPI.killGame();
  };

  const handleUpdatePack = (pack) => {
    setLaunchError(null);
    setIsUpdating(true);
    setRunningPackId(pack.id);
    const installedVersion = localStorage.getItem(`installed_v_${pack.id}`);
    const needsInstall = pack.useZip && !installedVersion;
    setClientStatus(needsInstall ? t('client_updating') : t('client_launching'));
    window.electronAPI.updatePack(pack);
  };

  const handleExportLogs = () => {
    if (fullLogsRef.current.length === 0) return;
    const blob = new Blob([fullLogsRef.current.join('\n')], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `client_log_${currentPackRef.current?.id || 'game'}.txt`;
    link.click();
    URL.revokeObjectURL(url);
  };

  // --- НЕБЛОКИРУЮЩИЕ УВЕДОМЛЕНИЯ (ТОСТЫ) И ВСТРОЕННОЕ ПОДТВЕРЖДЕНИЕ ---
  const [confirmState, setConfirmState] = useState(null);
  const [toasts, setToasts] = useState([]);

  const dismissToast = useCallback((id) => {
    setToasts(prev => prev.filter(item => item.id !== id));
  }, []);

  const showConfirm = useCallback((title, message) => {
    return new Promise((resolve) => {
      setConfirmState({
        title,
        message,
        onConfirm: () => { setConfirmState(null); resolve(true); },
        onCancel: () => { setConfirmState(null); resolve(false); },
      });
    });
  }, []);

  const showAlert = useCallback((title, message, explicitType) => {
    const id = `${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
    const type = detectAlertType(title, message, explicitType);
    setToasts(prev => [...prev.slice(-3), { id, title, message, type }]);
    setTimeout(() => {
      setToasts(prev => prev.filter(item => item.id !== id));
    }, 4500);
  }, []);

  const handleOpenUserProfile = useCallback(async (player) => {
    if (!player || !player.name) return;
    if (profile?.isOffline) {
      showAlert(
        lang === 'ru' ? 'Офлайн-режим' : 'Offline Mode',
        lang === 'ru' ? 'Просмотр профилей доступен только при онлайн-входе.' : 'Viewing profiles is only available when signed in online.',
        'info'
      );
      return;
    }

    const ownName = (profile?.username || profile?.name || '').toLowerCase();
    const targetName = String(player.name).toLowerCase();
    if ((player.id != null && profile?.id != null && player.id === profile.id) || (ownName && targetName === ownName)) {
      setViewedProfile(null);
      setProfileReturnPage('client');
      setCurrentPage('profile');
      return;
    }

    try {
      const res = await window.electronAPI?.getUsers?.();
      if (res?.success && Array.isArray(res.users)) {
        const found = res.users.find(
          (u) =>
            (player.id != null && u.id === player.id) ||
            (u.username && u.username.toLowerCase() === targetName)
        );
        if (found) {
          setViewedProfile({ ...found, name: found.username });
          setProfileReturnPage('client');
          setCurrentPage('profile');
          return;
        }
      }
    } catch (err) {
      console.error('Failed to resolve player profile:', err);
    }

    showAlert(
      lang === 'ru' ? 'Профиль не найден' : 'Profile not found',
      lang === 'ru'
        ? `Игрок «${player.name}» не зарегистрирован в лаунчере.`
        : `Player "${player.name}" is not registered in the launcher.`,
      'info'
    );
  }, [profile, lang, showAlert]);

  const handleLogout = async () => {
    if (window.electronAPI?.customLogout) {
      await window.electronAPI.customLogout();
    }
    window.electronAPI?.setAuthToken?.('');
    setProfile(null);
    localStorage.removeItem('launcher_username');
    setCurrentPage('client');
    setStartBgPack((prev) =>
      pickRandomOfficialBgPack(officialPacks, { animatedBg, excludeId: prev?.id }) || prev
    );
  };

  useEffect(() => {
    if (window.electronAPI?.customCheckAuth) {
      window.electronAPI.customCheckAuth()
        .then(prof => {
          if (prof) {
            if (prof.logs && Array.isArray(prof.logs)) {
              prof.logs.forEach(l => console.log("%c[MAIN] " + l, "color: #3b82f6; font-weight: 500;"));
            }
            const mappedProf = { ...prof, name: prof.name };
            setProfile(mappedProf);
            setProfileCache(prev => ({ ...prev, [prof.uuid]: mappedProf }));
            localStorage.setItem('launcher_username', prof.name);
            if (prof.webToken) window.electronAPI?.setAuthToken?.(prof.webToken);
            if (prof.newToken) window.electronAPI?.setAuthToken?.(prof.newToken);
          }
        })
        .catch(err => console.error("Session check error:", err))
        .finally(() => setAuthLoading(false));
    } else {
      setAuthLoading(false);
    }
  }, []);

  const updateOnlineActivity = useCallback(async (activity, gameName = null) => {
    try {
      if (!window.electronAPI?.updateProfileCustomization) return;
      if (profileRef.current?.isOffline) return;
      await window.electronAPI.updateProfileCustomization({
        current_activity: activity,
        current_game: gameName
      });
    } catch (e) {
      console.error('Failed to update online activity:', e);
    }
  }, []);

  useEffect(() => {
    if (window.electronAPI?.setDiscordIdle) {
      if (profile) {
        window.electronAPI.setDiscordIdle(profile.name, !!profile.isOffline, lang);
      } else {
        window.electronAPI.setDiscordIdle(null, false, lang);
      }
    }
    if (profile && !profile.isOffline) {
      updateOnlineActivity('online', null);
    }
  }, [profile, lang, updateOnlineActivity]);

  useEffect(() => {
    if (!profile || profile.isOffline) return;
    const interval = setInterval(() => {
      if (isPlayingRef.current) {
        updateOnlineActivity('playing', currentPackRef.current ? currentPackRef.current.name : 'Minecraft');
      } else {
        updateOnlineActivity('online', null);
      }
    }, 3 * 60 * 1000);
    return () => clearInterval(interval);
  }, [profile, updateOnlineActivity]);

  useEffect(() => {
    const unsub = window.electronAPI?.onEnteringTrayMode?.(() => {
      suppressOfflineOnUnloadRef.current = true;
    });
    return () => {
      if (typeof unsub === 'function') unsub();
    };
  }, []);

  useEffect(() => {
    if (!window.electronAPI?.getRuntimeState) return;
    let cancelled = false;
    window.electronAPI.getRuntimeState()
      .then((state) => {
        if (cancelled || !state) return;

        if (state.pendingPlaytimeDeltas && typeof state.pendingPlaytimeDeltas === 'object') {
          for (const [packId, deltaSec] of Object.entries(state.pendingPlaytimeDeltas)) {
            const sec = Number(deltaSec);
            if (!packId || !Number.isFinite(sec) || sec <= 0) continue;
            const deltaMs = Math.floor(sec * 1000);
            const saved = parseInt(localStorage.getItem(`playtime_${packId}`) || '0', 10) || 0;
            const newTotal = saved + deltaMs;
            localStorage.setItem(`playtime_${packId}`, String(newTotal));
            if (currentPackRef.current && currentPackRef.current.id === packId) {
              setPlaytime(newTotal);
            }
          }
        }

        if (state.runningGame && state.runningGame.packId) {
          const { packId, packName, startedAt } = state.runningGame;
          setRunningPackId(packId);
          setRunningPackNameFallback(packName || '');
          setIsLaunching(false);
          setIsPlaying(true);
          setClientStatus(t('client_playing'));
          sessionStartRef.current = typeof startedAt === 'number' && startedAt > 0 ? startedAt : Date.now();
          sessionTickedMsRef.current = 0;
          const saved = parseInt(localStorage.getItem(`playtime_${packId}`) || '0', 10) || 0;
          if (currentPackRef.current && currentPackRef.current.id === packId) {
            setPlaytime(saved);
          }
        }

        if (state.runningServer) {
          setIsServerRunning(true);
        }
        if (Array.isArray(state.serverLogs) && state.serverLogs.length > 0) {
          restoredServerLogsRef.current = true;
          setServerLogs(state.serverLogs.slice(-MAX_SERVER_LOG_LINES).join('\n') + '\n');
        }

        if (state.pendingCrash) {
          const { packName, code } = state.pendingCrash;
          const displayName = packName || 'Minecraft';
          showAlert(
            lang === 'ru' ? 'Аварийное завершение игры' : 'Game Crashed',
            lang === 'ru'
              ? `Игра «${displayName}» завершилась с ошибкой (код ${code})`
              : `Game "${displayName}" exited with error (code ${code})`,
            'error'
          );
        }
      })
      .catch((err) => {
        console.error('Failed to get runtime state:', err);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    const handleBeforeUnload = () => {
      if (suppressOfflineOnUnloadRef.current) return;
      if (profileRef.current && !profileRef.current.isOffline) {
        updateOnlineActivity('offline', null);
      }
    };
    window.addEventListener('beforeunload', handleBeforeUnload);
    return () => window.removeEventListener('beforeunload', handleBeforeUnload);
  }, [updateOnlineActivity]);

  const fetchBadges = useCallback(() => {
    if (window.electronAPI?.getBadges) {
      window.electronAPI.getBadges().then(res => {
        if (res.success && Array.isArray(res.badges)) {
          setBadges(res.badges);
          setLoadedBadges(res.badges);
        }
      }).catch(err => console.error("Failed to fetch badges:", err));
    }
  }, []);

  useEffect(() => {
    fetchBadges();
  }, [profile, fetchBadges]);

  useEffect(() => {
    const handleSettingsUpdate = () => {
      setAnimatedBg(localStorage.getItem('launcher_animated_bg') !== 'false');
    };
    window.addEventListener('settings-changed', handleSettingsUpdate);
    return () => window.removeEventListener('settings-changed', handleSettingsUpdate);
  }, []);

  // Загружаем официальные сборки сразу при старте (до авторизации) для случайного фона стартового экрана
  useEffect(() => {
    let cancelled = false;
    fetch(`${MODPACKS_URL}?t=${Date.now()}`, { cache: 'no-store' })
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (cancelled || !Array.isArray(data)) return;
        setOfficialPacks(data);
        setStartBgPack((prev) =>
          prev ||
          pickRandomOfficialBgPack(data, {
            animatedBg: localStorage.getItem('launcher_animated_bg') !== 'false',
          })
        );
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, []);

  const eligibleStartBgCount = getEligibleOfficialBgPacks(officialPacks, animatedBg).length;
  const handleShuffleStartBg = useCallback(() => {
    setStartBgPack((prev) =>
      pickRandomOfficialBgPack(officialPacks, { animatedBg, excludeId: prev?.id }) || prev
    );
  }, [officialPacks, animatedBg]);

  const fetchModpacks = () => {
    setLoadingError(null);
    if (profile?.isOffline) {
      if (window.electronAPI && window.electronAPI.getCustomPacks) {
        window.electronAPI.getCustomPacks()
          .then(localData => {
            if (localData.length > 0) {
              setModpacks(localData);
              const savedPackId = localStorage.getItem('launcher_last_pack');
              const lastPack = localData.find(p => p.id === savedPackId);
              const packToSelect = lastPack || localData[0];
              setCurrentPack(packToSelect);
              if (!restoredServerLogsRef.current) {
                setServerLogs(lang === 'ru' ? `Оффлайн. Выбрана локальная сборка: ${packToSelect.name}.\n` : `Offline. Local pack selected: ${packToSelect.name}.\n`);
              }
            } else {
              setModpacks([]);
              setCurrentPack(null);
              setCurrentPage('builds');
            }
          })
          .catch(() => {
            setModpacks([]);
            setCurrentPack(null);
            setCurrentPage('builds');
          });
      } else {
        setModpacks([]);
        setCurrentPack(null);
        setCurrentPage('builds');
      }
      return;
    }

    fetch(`${MODPACKS_URL}?t=${new Date().getTime()}`, { cache: 'no-store' })
      .then(res => {
        if (!res.ok) throw new Error(`HTTP Error: ${res.status}`);
        return res.json();
      })
      .then(async remoteData => {
        if (Array.isArray(remoteData)) {
          setOfficialPacks(remoteData);
          setStartBgPack((prev) => prev || pickRandomOfficialBgPack(remoteData, { animatedBg }));
        }
        let localData = [];
        if (window.electronAPI && window.electronAPI.getCustomPacks) {
          try {
            localData = await window.electronAPI.getCustomPacks();
          } catch (e) {
            console.error("Failed to load local custom packs:", e);
          }
        }
        const combinedData = [...remoteData, ...localData];
        setModpacks(combinedData);
        if (combinedData.length > 0) {
          const savedPackId = localStorage.getItem('launcher_last_pack');
          const lastPack = combinedData.find(p => p.id === savedPackId);
          const packToSelect = lastPack || combinedData[0];

          setCurrentPack(packToSelect);
          if (!restoredServerLogsRef.current) {
            setServerLogs(lang === 'ru' ? `Выбрана сборка: ${packToSelect.name}. Сервер готов к запуску...\n` : `Pack selected: ${packToSelect.name}. Server ready to launch...\n`);
          }
        } else {
          setCurrentPage('builds');
        }
      })
      .catch(err => {
        if (window.electronAPI && window.electronAPI.getCustomPacks) {
          window.electronAPI.getCustomPacks()
            .then(localData => {
              if (localData.length > 0) {
                setModpacks(localData);
                const savedPackId = localStorage.getItem('launcher_last_pack');
                const lastPack = localData.find(p => p.id === savedPackId);
                const packToSelect = lastPack || localData[0];
                setCurrentPack(packToSelect);
                setServerLogs(lang === 'ru' ? `Оффлайн. Выбрана локальная сборка: ${packToSelect.name}.\n` : `Offline. Local pack selected: ${packToSelect.name}.\n`);
              } else {
                setCurrentPage('builds');
              }
            })
            .catch(() => {
              setCurrentPage('builds');
            });
        } else {
          setLoadingError(err.message);
        }
      });
  };

  const handleCreateCustomPack = async (newPack) => {
    if (window.electronAPI && window.electronAPI.saveCustomPack) {
      const result = await window.electronAPI.saveCustomPack(newPack);
      if (result.success) {
        const savedPack = result.pack || newPack;
        localStorage.setItem('launcher_last_pack', savedPack.id);
        setCurrentPack(savedPack);
        fetchModpacks();
        setServerLogs(lang === 'ru' ? `Сборка сохранена: ${newPack.name}...\n` : `Pack saved: ${newPack.name}...\n`);
        setEditingPack(null);
        setCurrentPage('builds');
        return true;
      } else {
        showAlert(lang === 'ru' ? 'Ошибка сохранения' : 'Save Error', result.error || (lang === 'ru' ? 'Не удалось сохранить сборку.' : 'Failed to save the pack.'), 'error');
        return false;
      }
    }
    return false;
  };

  const handleDeleteCustomPack = async (id) => {
    if (window.electronAPI && window.electronAPI.deleteCustomPack) {
      const confirmed = await showConfirm(
        lang === 'ru' ? 'Удалить сборку?' : 'Delete Pack?',
        lang === 'ru' ? 'Все файлы и моды этой сборки будут безвозвратно удалены!' : 'All files and mods for this pack will be permanently deleted!'
      );
      if (confirmed) {
        const prevModpacks = modpacks;
        const prevCurrentPack = currentPack;
        const prevLastPackId = localStorage.getItem('launcher_last_pack');
        const packToDelete = modpacks.find(p => p.id === id) || (currentPack?.id === id ? currentPack : null);
        const remainingPacks = modpacks.filter(p => p.id !== id);

        // Immediately unmount the pack's card & purge its background layer so Chromium releases local-file:// handles
        setPurgingPack(packToDelete);
        setModpacks(remainingPacks);
        if (currentPack?.id === id) {
          if (remainingPacks.length > 0) {
            const nextPack = remainingPacks[0];
            setCurrentPack(nextPack);
            localStorage.setItem('launcher_last_pack', nextPack.id);
          } else {
            setCurrentPack(null);
            localStorage.removeItem('launcher_last_pack');
          }
        }

        // Wait briefly for Chromium media/image pipelines to release Windows file handles
        await new Promise((resolve) => setTimeout(resolve, 350));

        try {
          const result = await window.electronAPI.deleteCustomPack(id);
          if (result?.success) {
            fetchModpacks();
          } else {
            // Restore UI state cleanly if deletion failed
            setModpacks(prevModpacks);
            setCurrentPack(prevCurrentPack);
            if (prevLastPackId) {
              localStorage.setItem('launcher_last_pack', prevLastPackId);
            } else {
              localStorage.removeItem('launcher_last_pack');
            }
            showAlert(
              lang === 'ru' ? 'Ошибка удаления' : 'Delete Error',
              result?.error || (lang === 'ru' ? 'Не удалось удалить сборку.' : 'Failed to delete the pack.'),
              'error'
            );
          }
        } finally {
          setPurgingPack(null);
        }
      }
    }
  };

  const handlePackUpdate = (updatedPack) => {
    setCurrentPack(updatedPack);
    setModpacks(prev => prev.map(p => p.id === updatedPack.id ? updatedPack : p));
  };

  useEffect(() => {
    const serverLogHandler = (e, data) => setServerLogs(prev => {
      const lines = (prev + data).split('\n');
      return lines.slice(-MAX_SERVER_LOG_LINES).join('\n');
    });
    const serverStatusHandler = (e, status) => setIsServerRunning(status === 'starting');
    const serverPlayersHandler = (e, playerList) => setServerPlayers(playerList);

    window.electronAPI.onServerLog(serverLogHandler);
    window.electronAPI.onServerStatus(serverStatusHandler);
    window.electronAPI.onServerPlayers(serverPlayersHandler);

    return () => {
      window.electronAPI.removeAllListeners?.('server-log');
      window.electronAPI.removeAllListeners?.('server-status');
      window.electronAPI.removeAllListeners?.('server-players');
    };
  }, []);

  useEffect(() => {
    if (!authLoading) {
      fetchModpacks();
    }
  }, [profile, authLoading]);

  const isStartScreen = !profile;
  const activeBgPack = isStartScreen ? startBgPack : currentPack;

  // Фиксированный фоновый слой — НЕ создает backdrop root для дочерних панелей!
  const renderBackgroundLayer = () => (
    <BackgroundLayer
      pack={activeBgPack}
      animatedBg={animatedBg}
      isStartScreen={isStartScreen}
      purgePack={purgingPack}
    />
  );

  // Экран первичной настройки папки сборок
  if (showInitialPathModal) {
    return (
      <div style={{ display: 'flex', flexDirection: 'column', width: '100%', height: '100vh', position: 'relative' }}>
        {renderBackgroundLayer()}
        <TopWindowBar isMaximized={isMaximized} />
        <div style={{ flex: 1, minHeight: 0, display: 'flex', position: 'relative', zIndex: 10 }}>
          <InitialPathModal isOpen={true} onClose={() => setShowInitialPathModal(false)} />
        </div>
      </div>
    );
  }

  // Экран загрузки / ошибки сети
  if (!currentPack && !profile?.isOffline) {
    return (
      <div style={{ display: 'flex', flexDirection: 'column', width: '100%', height: '100vh', position: 'relative', color: 'var(--dv-text-primary)' }}>
        {renderBackgroundLayer()}
        <TopWindowBar isMaximized={isMaximized} />
        <div style={{ flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', padding: '24px', position: 'relative', zIndex: 10 }}>
          {loadingError ? (
            <div className="dl-glass" style={{ padding: '28px', textAlign: 'center', maxWidth: '380px' }}>
              <i className="fa-solid fa-triangle-exclamation" style={{ fontSize: '32px', color: 'var(--dv-danger)', marginBottom: '12px' }} />
              <h2 className="dl-display" style={{ fontSize: '20px', marginBottom: '8px' }}>
                {lang === 'ru' ? 'Связь потеряна' : 'Connection Lost'}
              </h2>
              <p style={{ color: 'var(--dv-text-secondary)', fontSize: '13px', marginBottom: '18px', lineHeight: 1.5 }}>
                {lang === 'ru' ? 'Не удалось загрузить данные лаунчера.' : 'Failed to load launcher data.'}
                <br />
                <span className="dl-mono" style={{ fontSize: '11.5px', color: 'var(--dv-text-muted)' }}>{loadingError}</span>
              </p>
              <DvButton variant="primary" icon="fa-rotate-right" onClick={fetchModpacks}>
                {lang === 'ru' ? 'Повторить попытку' : 'Retry'}
              </DvButton>
            </div>
          ) : (
            <div style={{ textAlign: 'center', display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '12px' }}>
              <i className="fa-solid fa-circle-notch fa-spin" style={{ fontSize: '26px', color: 'var(--dl-accent)' }} />
              <div style={{ fontSize: '13px', fontWeight: 600, color: 'var(--dv-text-secondary)' }}>
                {lang === 'ru' ? 'Подключение к серверу...' : 'Connecting...'}
              </div>
            </div>
          )}
        </div>
      </div>
    );
  }

  if (authLoading) {
    return (
      <div style={{ display: 'flex', flexDirection: 'column', width: '100%', height: '100vh', position: 'relative', color: 'var(--dv-text-primary)' }}>
        {renderBackgroundLayer()}
        <TopWindowBar isMaximized={isMaximized} />
        <div style={{ flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: '12px', position: 'relative', zIndex: 10 }}>
          <i className="fa-solid fa-circle-notch fa-spin" style={{ fontSize: '26px', color: 'var(--dl-accent)' }} />
          <div style={{ fontSize: '13px', fontWeight: 600, color: 'var(--dv-text-secondary)' }}>
            {lang === 'ru' ? 'Проверка сессии...' : 'Checking session...'}
          </div>
        </div>
      </div>
    );
  }

  if (!profile) {
    if (currentPage === 'update') {
      return (
        <div style={{ display: 'flex', flexDirection: 'column', width: '100%', height: '100vh', position: 'relative' }}>
          {renderBackgroundLayer()}
          <TopWindowBar isMaximized={isMaximized} />
          <div style={{ flex: 1, minHeight: 0, padding: '8px 24px 20px 24px', position: 'relative', zIndex: 10, display: 'flex', flexDirection: 'column' }}>
            <UpdatePage onBack={() => setCurrentPage('client')} />
          </div>
        </div>
      );
    }

    return (
      <div style={{ display: 'flex', flexDirection: 'column', width: '100%', height: '100vh', position: 'relative' }}>
        {renderBackgroundLayer()}
        <TopWindowBar isMaximized={isMaximized} />
        <div style={{ flex: 1, minHeight: 0, position: 'relative', zIndex: 10, display: 'flex' }}>
          <LoginPage
            onLoginSuccess={(prof) => {
              setProfile(prof);
              setProfileCache(prev => ({ ...prev, [prof.uuid]: prof }));
              localStorage.setItem('launcher_username', prof.name);
              if (prof.webToken) window.electronAPI?.setAuthToken?.(prof.webToken);
              if (prof.newToken) window.electronAPI?.setAuthToken?.(prof.newToken);
            }}
            onShowUpdatePage={() => setCurrentPage('update')}
            bgPack={startBgPack}
            onShuffleBg={eligibleStartBgCount > 1 ? handleShuffleStartBg : undefined}
          />
        </div>
      </div>
    );
  }

  // Рендер активной страницы
  const renderPage = () => {
    if (!currentPack && currentPage !== 'builds' && currentPage !== 'create-pack' && currentPage !== 'import-export' && currentPage !== 'settings' && currentPage !== 'update') {
      return (
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', height: '100%', flexDirection: 'column', gap: '14px' }}>
          <i className="fa-solid fa-layer-group" style={{ fontSize: '36px', color: 'var(--dv-text-muted)' }} />
          <div style={{ color: 'var(--dv-text-secondary)', fontSize: '13.5px', fontWeight: 500 }}>
            {lang === 'ru' ? 'Выберите сборку на странице сборок' : 'Please select a pack on the builds page'}
          </div>
          <DvButton variant="primary" onClick={() => setCurrentPage('builds')}>
            {lang === 'ru' ? 'Перейти к сборкам' : 'Go to Builds'}
          </DvButton>
        </div>
      );
    }

    switch (currentPage) {
      case 'update':
        return <UpdatePage onBack={() => setCurrentPage('client')} />;
      case 'promote-pack':
        return (
          <PromotePackModal
            isOpen={true}
            pack={promotingPack}
            onClose={() => {
              setPromotingPack(null);
              setCurrentPage('builds');
            }}
            onSuccess={() => {
              fetchModpacks();
            }}
          />
        );
      case 'builds':
        return (
          <BuildsPage
            modpacks={modpacks}
            currentPack={currentPack}
            profile={profile}
            fetchModpacks={fetchModpacks}
            onSelect={(pack) => {
              setCurrentPack(pack);
              localStorage.setItem('launcher_last_pack', pack.id);
              setServerLogs(lang === 'ru' ? `Выбрана сборка: ${pack.name}. Сервер готов...\n` : `Pack selected: ${pack.name}. Server ready...\n`);
              setCurrentPage('client');
            }}
            onDelete={handleDeleteCustomPack}
            onExport={(packId) => {
              setImportExportTab('export');
              setImportExportPackId(packId || '');
              setCurrentPage('import-export');
            }}
            onPromote={(pack) => {
              setPromotingPack(pack);
              setCurrentPage('promote-pack');
            }}
            onOpenPackSettings={(pack, tab = 'launch') => {
              setCurrentPack(pack);
              localStorage.setItem('launcher_last_pack', pack.id);
              setPackSettingsTab(tab);
              setCurrentPage('pack-settings');
            }}
            onEdit={(pack) => {
              setEditingPack(pack);
              setCurrentPage('create-pack');
            }}
            onCreateClick={() => {
              setEditingPack(null);
              setCurrentPage('create-pack');
            }}
            onImportClick={() => {
              setImportExportTab('import');
              setImportExportPackId('');
              setCurrentPage('import-export');
            }}
          />
        );
      case 'import-export':
        return (
          <ImportExportPage
            onBack={() => setCurrentPage('builds')}
            modpacks={modpacks}
            fetchModpacks={fetchModpacks}
            initialTab={importExportTab}
            initialExportPackId={importExportPackId}
          />
        );
      case 'create-pack':
        return (
          <CreatePackPage
            isActive={true}
            editPack={editingPack}
            onCreate={(pack) => {
              handleCreateCustomPack(pack);
            }}
            onBack={() => {
              setEditingPack(null);
              setCurrentPage('builds');
            }}
          />
        );
      case 'client':
        return (
          <ClientPage
            openSettings={() => setCurrentPage('settings')}
            openPackSettings={(tab = 'launch') => {
              setPackSettingsTab(typeof tab === 'string' ? tab : 'launch');
              setCurrentPage('pack-settings');
            }}
            openMods={() => {
              setModsInitialProjectType(null);
              setForceModsCatalog(false);
              setCurrentPage('mods');
            }}
            currentPack={currentPack}
            isPlaying={isPlaying}
            isLaunching={isLaunching}
            isUpdating={isUpdating}
            downloadProgress={downloadProgress}
            clientStatus={clientStatus}
            clientConsoleLogs={clientConsoleLogs}
            runningPackId={runningPackId}
            playtime={playtime}
            onLaunchGame={handleLaunchGame}
            onKillGame={handleKillGame}
            onUpdatePack={handleUpdatePack}
            onPlaytimeChange={setPlaytime}
            onExportLogs={handleExportLogs}
            setClientStatus={setClientStatus}
            runningPackName={modpacks.find(p => p.id === runningPackId)?.name || runningPackNameFallback || ''}
            showConfirm={showConfirm}
            showAlert={showAlert}
            launchError={launchError}
            onClearLaunchError={() => setLaunchError(null)}
            onOpenUserProfile={handleOpenUserProfile}
          />
        );
      case 'pack-settings':
        return (
          <PackSettingsPage
            currentPack={currentPack}
            initialTab={packSettingsTab}
            isBusy={isLaunching || isUpdating}
            isPlaying={isPlaying}
            onBack={() => setCurrentPage('client')}
            onOpenCatalog={(type) => {
              setModsInitialProjectType(type || 'shader');
              setForceModsCatalog(true);
              setCurrentPage('mods');
            }}
            showConfirm={showConfirm}
            showAlert={showAlert}
          />
        );
      case 'mods':
        if (!forceModsCatalog && !currentPack.isCustom && profile && profile.is_admin === 1) {
          return (
            <OfficialBuildManagerPage
              currentPack={currentPack}
              onBack={() => setCurrentPage('client')}
            />
          );
        }
        return (
          <ModsPage
            currentPack={currentPack}
            initialProjectType={modsInitialProjectType}
            onBack={() => {
              const fromCatalog = forceModsCatalog;
              setForceModsCatalog(false);
              setModsInitialProjectType(null);
              setCurrentPage(fromCatalog ? 'pack-settings' : 'client');
            }}
            showConfirm={showConfirm}
            showAlert={showAlert}
          />
        );
      case 'server':
        return <ServerPage logs={serverLogs} isRunning={isServerRunning} players={serverPlayers} currentPack={currentPack} onPackUpdate={handlePackUpdate} showConfirm={showConfirm} showAlert={showAlert} />;
      case 'users':
        return (
          <UsersPage
            active={true}
            onViewProfile={(user) => {
              setViewedProfile({ ...user, name: user.username });
              setProfileReturnPage('users');
              setCurrentPage('profile');
            }}
          />
        );
      case 'chat':
        return <ChatPage profile={profile} />;
      case 'profile': {
        const targetProfile = viewedProfile
          ? (profileCache[viewedProfile.uuid] || viewedProfile)
          : (profileCache[profile.uuid] || profile);
        return (
          <ProfilePage
            profile={targetProfile}
            isOwnProfile={!viewedProfile || viewedProfile.uuid === profile.uuid}
            onBack={() => {
              setCurrentPage(profileReturnPage || 'users');
              setViewedProfile(null);
            }}
            onLogout={handleLogout}
            currentPack={currentPack}
            modpacks={modpacks}
            onProfileUpdate={(updatedData) => {
              if (viewedProfile && viewedProfile.uuid !== profile.uuid) {
                setProfileCache(prev => ({
                  ...prev,
                  [viewedProfile.uuid]: { ...(prev[viewedProfile.uuid] || viewedProfile), ...updatedData }
                }));
              } else {
                setProfile(prev => ({ ...prev, ...updatedData }));
                setProfileCache(prev => ({
                  ...prev,
                  [profile.uuid]: { ...(prev[profile.uuid] || profile), ...updatedData }
                }));
              }
            }}
            showConfirm={showConfirm}
            showAlert={showAlert}
          />
        );
      }
      case 'settings':
        return <SettingsPage currentPack={currentPack} showConfirm={showConfirm} showAlert={showAlert} />;
      case 'admin':
        return profile && profile.is_admin === 1 ? (
          <AdminPage
            active={true}
            profile={profile}
            onProfileUpdate={(updatedFields) => {
              setProfile(prev => ({ ...prev, ...updatedFields }));
            }}
            onModpacksUpdate={fetchModpacks}
            onManageMods={(pack) => {
              setCurrentPack(pack);
              setForceModsCatalog(false);
              setModsInitialProjectType(null);
              setCurrentPage('mods');
            }}
            badges={badges}
            onBadgesUpdate={fetchBadges}
            showConfirm={showConfirm}
            showAlert={showAlert}
          />
        ) : null;
      default:
        return null;
    }
  };

  const isBuildsActive = currentPage === 'builds' || currentPage === 'create-pack' || currentPage === 'import-export' || currentPage === 'promote-pack';
  const isClientActive = currentPage === 'client' || currentPage === 'mods' || currentPage === 'pack-settings';

  const hasSecondaryGroup =
    (!profile?.isOffline && (menuConfig.users !== false || menuConfig.chat !== false)) ||
    (profile && profile.is_admin === 1);

  return (
    <div style={{ display: 'flex', width: '100%', height: '100vh', position: 'relative' }}>
      {renderBackgroundLayer()}

      {/* ПРИСТЫКОВАННЫЙ ЛЕВЫЙ САЙДБАР (68px, 100vh, прижат к левому/верхнему/нижнему краям) */}
      <nav
        aria-label="Основная навигация"
        className="dl-glass-sidebar dl-sidebar-frame"
        style={{
          width: '68px',
          minWidth: '68px',
          height: '100vh',
          borderRadius: 'var(--dv-radius-lg) 0 0 var(--dv-radius-lg)',
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          padding: '12px 0',
          position: 'relative',
          zIndex: 30,
          flexShrink: 0,
        }}
      >
        {/* Верх: иконка приложения без фоновой подложки (drag-зона) */}
        <div
          style={{
            WebkitAppRegion: 'drag',
            width: '38px',
            height: '38px',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            marginBottom: '14px',
            flexShrink: 0,
          }}
        >
          <img
            src={appIcon}
            alt="DivLauncher"
            style={{
              width: '34px',
              height: '34px',
              objectFit: 'contain',
              display: 'block',
              filter: 'drop-shadow(0 2px 8px rgba(0, 0, 0, 0.45))',
            }}
          />
        </div>

        {/* Центр: Play + разделитель + Community / Admin */}
        <div style={{ display: 'flex', flexDirection: 'column', gap: '6px', alignItems: 'center', width: '100%' }}>
          {menuConfig.builds !== false && (
            <NavButton
              icon="fa-layer-group"
              active={isBuildsActive}
              onClick={() => { setViewedProfile(null); setCurrentPage('builds'); }}
              title={t('tab_builds')}
            />
          )}
          {menuConfig.client !== false && (
            <NavButton
              icon="fa-gamepad"
              active={isClientActive}
              onClick={() => { setViewedProfile(null); setCurrentPage('client'); }}
              title={t('client_play')}
              statusColor={isPlaying ? 'var(--dv-success)' : isLaunching ? 'var(--dv-info)' : null}
            />
          )}
          {menuConfig.server !== false && (
            <NavButton
              icon="fa-server"
              active={currentPage === 'server'}
              onClick={() => { setViewedProfile(null); setCurrentPage('server'); }}
              title={t('tab_server')}
              statusColor={isServerRunning ? 'var(--dv-success)' : null}
            />
          )}

          {hasSecondaryGroup && (
            <div style={{ width: '28px', height: '1px', background: 'var(--dl-border)', margin: '4px 0' }} />
          )}

          {!profile?.isOffline && (
            <>
              {menuConfig.users !== false && (
                <NavButton
                  icon="fa-users"
                  active={currentPage === 'users'}
                  onClick={() => { setViewedProfile(null); setCurrentPage('users'); }}
                  title={t('tab_users')}
                />
              )}
              {menuConfig.chat !== false && (
                <NavButton
                  icon="fa-comments"
                  active={currentPage === 'chat'}
                  onClick={() => { setViewedProfile(null); setCurrentPage('chat'); setUnreadChatCount(0); }}
                  badgeCount={unreadChatCount}
                  title={lang === 'ru' ? 'Чат' : 'Chat'}
                />
              )}
            </>
          )}
          {profile && profile.is_admin === 1 && (
            <NavButton
              icon="fa-shield-halved"
              active={currentPage === 'admin'}
              onClick={() => { setViewedProfile(null); setCurrentPage('admin'); }}
              title={t('tab_admin')}
            />
          )}
        </div>

        {/* Низ: аватар профиля + настройки + обновления + выход */}
        <div
          style={{
            marginTop: 'auto',
            paddingTop: '10px',
            borderTop: '1px solid var(--dl-border)',
            width: '100%',
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            gap: '6px',
            flexShrink: 0,
          }}
        >
          {!profile?.isOffline && menuConfig.profile !== false && (
            <SidebarAvatarButton
              profile={profileCache[profile.uuid] || profile}
              active={currentPage === 'profile' && (!viewedProfile || viewedProfile.uuid === profile.uuid)}
              onClick={() => { setViewedProfile(null); setCurrentPage('profile'); }}
              title={`${profile.username || profile.name} · ${t('tab_profile')}`}
            />
          )}
          <NavButton
            icon="fa-gear"
            active={currentPage === 'settings'}
            onClick={() => setCurrentPage('settings')}
            title={t('tab_settings')}
          />
          <NavButton
            icon="fa-arrows-rotate"
            active={currentPage === 'update'}
            onClick={() => setCurrentPage('update')}
            title={lang === 'ru' ? 'Обновления' : 'Updates'}
          />
          <NavButton
            icon="fa-right-from-bracket"
            active={false}
            danger
            onClick={handleLogout}
            title={lang === 'ru' ? 'Выйти из аккаунта' : 'Logout'}
          />
        </div>
      </nav>

      {/* ПРАВАЯ КОЛОНКА: верхняя полоса окна (36px в потоке) + рабочая область */}
      <div style={{ flex: 1, minWidth: 0, height: '100vh', display: 'flex', flexDirection: 'column', position: 'relative', zIndex: 10 }}>
        <TopWindowBar isMaximized={isMaximized} />

        <main
          style={{
            flex: 1,
            minHeight: 0,
            minWidth: 0,
            padding: '6px 20px 18px 20px',
            display: 'flex',
            flexDirection: 'column',
          }}
        >
          <InlineConfirmBar
            confirm={confirmState}
            cancelLabel={t('cancel')}
            confirmLabel={t('confirm')}
          />

          <div
            key={currentPage}
            style={{
              flex: 1,
              minHeight: 0,
              display: 'flex',
              flexDirection: 'column',
            }}
          >
            {renderPage()}
          </div>
        </main>
      </div>

      <ToastStack toasts={toasts} onDismiss={dismissToast} />
    </div>
  );
}

function SidebarAvatarButton({ profile, active, onClick, title }) {
  const [hovered, setHovered] = useState(false);
  const [imgFailed, setImgFailed] = useState(false);
  const canvasRef = useRef(null);

  const isCustom = profile?.avatar_type === 'custom' && profile?.avatar_url;
  const skinSrc = !isCustom && profile?.skin_url ? getAvatarUrl(profile.skin_url) : null;
  const displayName = profile?.username || profile?.name || 'D';
  const ringColor = active
    ? 'var(--dl-accent)'
    : profile?.avatar_border_color || 'var(--dl-border-strong)';

  useEffect(() => {
    setImgFailed(false);
    if (!skinSrc || !canvasRef.current) return;
    const canvas = canvasRef.current;
    const ctx = canvas.getContext('2d');
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      const s = img.width / 64;
      ctx.clearRect(0, 0, 34, 34);
      ctx.imageSmoothingEnabled = false;
      ctx.drawImage(img, 8 * s, 8 * s, 8 * s, 8 * s, 0, 0, 34, 34);
      ctx.drawImage(img, 40 * s, 8 * s, 8 * s, 8 * s, 0, 0, 34, 34);
    };
    img.onerror = () => setImgFailed(true);
    img.src = skinSrc;
  }, [skinSrc, profile?.avatar_url]);

  return (
    <div
      style={{ position: 'relative', width: '100%', display: 'flex', justifyContent: 'center' }}
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
    >
      {active && (
        <motion.span
          layoutId="sidebar-active-bar"
          transition={{ type: 'spring', stiffness: 460, damping: 34 }}
          style={{
            position: 'absolute',
            left: 0,
            top: '7px',
            bottom: '7px',
            width: '3px',
            borderRadius: '0 3px 3px 0',
            background: 'var(--dl-accent)',
          }}
        />
      )}

      <DvTooltip text={title} placement="right">
        <button
          type="button"
          aria-label={title}
          aria-current={active ? 'page' : undefined}
          onClick={onClick}
          style={{
            width: '38px',
            height: '38px',
            padding: '2px',
            borderRadius: 'var(--dv-radius-md)',
            border: `1.5px solid ${ringColor}`,
            background: hovered || active ? 'var(--dl-accent-soft)' : 'rgba(255, 255, 255, 0.05)',
            cursor: 'pointer',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            position: 'relative',
            transition: 'border-color var(--dv-duration-fast) var(--dv-ease), background-color var(--dv-duration-fast) var(--dv-ease)',
          }}
        >
          {isCustom && !imgFailed ? (
            <img
              src={getAvatarUrl(profile.avatar_url)}
              alt={displayName}
              onError={() => setImgFailed(true)}
              style={{ width: '100%', height: '100%', objectFit: 'cover', borderRadius: 'var(--dv-radius-xs)', display: 'block' }}
            />
          ) : skinSrc && !imgFailed ? (
            <canvas
              ref={canvasRef}
              width={34}
              height={34}
              style={{ width: '100%', height: '100%', imageRendering: 'pixelated', borderRadius: 'var(--dv-radius-xs)', display: 'block' }}
            />
          ) : (
            <span className="dl-display" style={{ fontSize: '14px', color: 'var(--dv-text-primary)' }}>
              {displayName.charAt(0).toUpperCase()}
            </span>
          )}
          <span
            style={{
              position: 'absolute',
              bottom: '-2px',
              right: '-2px',
              width: '9px',
              height: '9px',
              borderRadius: '3px',
              background: 'var(--dv-success)',
              border: '2px solid #0e1016',
              pointerEvents: 'none',
            }}
          />
        </button>
      </DvTooltip>
    </div>
  );
}

function NavButton({ icon, active, onClick, title, statusColor, badgeCount, danger = false }) {
  const [hovered, setHovered] = useState(false);

  return (
    <div
      style={{ position: 'relative', width: '100%', display: 'flex', justifyContent: 'center' }}
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
    >
      {/* Плавный скользящий индикатор активной вкладки */}
      {active && (
        <motion.span
          layoutId="sidebar-active-bar"
          transition={{ type: 'spring', stiffness: 460, damping: 34 }}
          style={{
            position: 'absolute',
            left: 0,
            top: '9px',
            bottom: '9px',
            width: '3px',
            borderRadius: '0 3px 3px 0',
            background: 'var(--dl-accent)',
          }}
        />
      )}

      <DvTooltip text={title} placement="right">
        <button
          type="button"
          aria-label={title}
          aria-current={active ? 'page' : undefined}
          onClick={onClick}
          style={{
            width: '40px',
            height: '40px',
            borderRadius: 'var(--dv-radius-md)',
            border: active ? '1px solid var(--dl-accent-border)' : '1px solid transparent',
            cursor: 'pointer',
            background: active
              ? 'var(--dl-accent-soft)'
              : hovered
              ? 'var(--dl-glass-hover)'
              : 'transparent',
            color: active
              ? 'var(--dv-text-primary)'
              : danger
              ? 'var(--dv-danger)'
              : hovered
              ? 'var(--dv-text-primary)'
              : 'var(--dv-text-secondary)',
            fontSize: '15px',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            position: 'relative',
            transition: 'background-color var(--dv-duration-fast) var(--dv-ease), color var(--dv-duration-fast) var(--dv-ease), border-color var(--dv-duration-fast) var(--dv-ease)',
          }}
        >
          <i className={`fa-solid ${icon}`} />

          {badgeCount > 0 && (
            <span
              className="dl-mono"
              style={{
                position: 'absolute',
                top: '-2px',
                right: '-2px',
                minWidth: '17px',
                height: '17px',
                borderRadius: 'var(--dv-radius-xs)',
                background: 'var(--dv-danger)',
                color: '#0a0a0c',
                fontSize: '10px',
                fontWeight: 700,
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                padding: '0 4px',
                pointerEvents: 'none',
              }}
            >
              {badgeCount > 99 ? '99+' : badgeCount}
            </span>
          )}

          {statusColor && !badgeCount && (
            <span
              style={{
                position: 'absolute',
                bottom: '4px',
                right: '4px',
                width: '6px',
                height: '6px',
                borderRadius: '2px',
                background: statusColor,
                pointerEvents: 'none',
              }}
            />
          )}
        </button>
      </DvTooltip>
    </div>
  );
}
