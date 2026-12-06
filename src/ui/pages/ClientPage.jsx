import React, { useState, useEffect } from 'react';
import { useTranslation } from '../utils/i18n';
import { GlassPanel, DvButton, DvIconButton, DvTooltip, Divider, PackTitleText, getSavedPackTitleEffect } from '../components/dv';
import { getEffectivePackSettings } from '../utils/packSettings';
import { getSafeBgUrl } from '../utils/pathUtils';

const formatPlaytime = (ms, t) => {
  const totalMins = Math.floor(ms / 60000);
  if (totalMins === 0) return t('client_playtime_less_minute');
  if (totalMins < 60) return `${totalMins}${t('client_playtime_minutes')}`;
  const h = Math.floor(totalMins / 60);
  const m = totalMins % 60;
  return `${h}${t('client_playtime_hours')}${m}${t('client_playtime_minutes')}`;
};

export default function ClientPage({
  openSettings,
  openPackSettings,
  openMods,
  currentPack,
  isPlaying,
  isLaunching,
  isUpdating,
  downloadProgress,
  clientStatus: status,
  clientConsoleLogs: consoleLogs,
  runningPackId,
  runningPackName,
  playtime,
  onLaunchGame,
  onKillGame,
  onUpdatePack,
  onPlaytimeChange,
  onExportLogs,
  setClientStatus,
  launchError,
  onClearLaunchError,
}) {
  const { lang, t } = useTranslation();
  const isRu = lang === 'ru';

  const [activeUsername, setActiveUsername] = useState(localStorage.getItem('launcher_username') || '');
  const [effectiveSettings, setEffectiveSettings] = useState(() => getEffectivePackSettings(currentPack?.id));
  const [packTitleEffect, setPackTitleEffect] = useState(() => getSavedPackTitleEffect());

  const [stepperStage, setStepperStage] = useState('init');
  const [stepperPercent, setStepperPercent] = useState(0);
  const [stepperDetail, setStepperDetail] = useState('');
  const [logoFailed, setLogoFailed] = useState(false);

  useEffect(() => {
    setLogoFailed(false);
    setEffectiveSettings(getEffectivePackSettings(currentPack?.id));
  }, [currentPack?.id, currentPack?.logo]);

  useEffect(() => {
    const syncLocal = () => {
      setActiveUsername(localStorage.getItem('launcher_username') || '');
      setEffectiveSettings(getEffectivePackSettings(currentPack?.id));
      setPackTitleEffect(getSavedPackTitleEffect());
    };
    window.addEventListener('storage', syncLocal);
    window.addEventListener('settings-changed', syncLocal);
    return () => {
      window.removeEventListener('storage', syncLocal);
      window.removeEventListener('settings-changed', syncLocal);
    };
  }, [currentPack?.id]);

  useEffect(() => {
    if (!status) return;
    if (typeof status === 'object' && status !== null && status.stage) {
      setStepperStage(status.stage);
      setStepperPercent(typeof status.percent === 'number' ? status.percent : 0);
      setStepperDetail(typeof status.detail === 'string' ? status.detail : String(status.detail || ''));
    } else if (typeof status === 'string') {
      const matchPct = status.match(/(\d{1,3})\s*%/);
      if (matchPct) {
        const pct = parseInt(matchPct[1], 10);
        if (!isNaN(pct)) setStepperPercent(pct);
      }

      const s = status.toLowerCase();
      if (s.includes('подготов') || s.includes('проверк') || s.includes('инициализ')) {
        setStepperStage('init');
      } else if (s.includes('мод') || s.includes('mod') || s.includes('обновление') || s.includes('установка')) {
        setStepperStage('download_mods');
      } else if (
        s.includes('ресурс') || s.includes('библиот') || s.includes('assets') ||
        s.includes('libraries') || s.includes('ассет') || s.includes('текстур') ||
        s.includes('classes') || s.includes('natives') || s.includes('.jar') ||
        s.includes('download-status') || s.includes('progress')
      ) {
        setStepperStage('download_assets');
      } else if (s.includes('запуск minecraft') || s.includes('передача управления java') || s.includes('движок') || s.includes('запуск') || s.includes('game started')) {
        setStepperStage('launch');
      }
      setStepperDetail(status);
    }
  }, [status]);

  useEffect(() => {
    if (typeof downloadProgress === 'number' && downloadProgress > 0) {
      setStepperStage('download_mods');
      setStepperPercent(downloadProgress);
    }
  }, [downloadProgress]);

  const getLocalizedDetail = (detail) => {
    if (!detail) return '';
    let text = detail.replace(/^\[LOG\]/, '').trim();
    if (!text.includes(' ') && (text.includes('/') || text.includes('\\')) && !/^\d+\/\d+$/.test(text)) {
      text = text.split(/[/\\]/).pop();
    }
    if (/^[0-9a-f]{40}$/i.test(text)) {
      return isRu ? 'Загрузка ресурсов игры...' : 'Downloading game assets...';
    }
    const lower = text.toLowerCase();

    if (lower.startsWith('мод ') || lower.startsWith('mod ')) {
      const match = text.match(/(?:мод|mod)\s+(\d+\/\d+):?\s*(.*)/i);
      if (match) {
        const count = match[1];
        let filename = match[2] || '';
        if (filename.includes('/') || filename.includes('\\')) filename = filename.split(/[/\\]/).pop();
        return isRu ? `Загрузка: ${filename} (${count})` : `Downloading: ${filename} (${count})`;
      }
    }
    if (lower.startsWith('classes-maven-custom') || lower.startsWith('classes-custom')) {
      const match = text.match(/(\d+)\s*\/\s*(\d+)/);
      if (match) return isRu ? `Библиотеки ядра: ${match[1]} / ${match[2]}` : `Core libraries: ${match[1]} / ${match[2]}`;
    }
    if (lower.startsWith('classes')) {
      const match = text.match(/(\d+)\s*\/\s*(\d+)/);
      if (match) return isRu ? `Библиотеки Minecraft: ${match[1]} / ${match[2]}` : `Minecraft libraries: ${match[1]} / ${match[2]}`;
    }
    if (lower.startsWith('assets-copy')) {
      const match = text.match(/(\d+)\s*\/\s*(\d+)/);
      if (match) return isRu ? `Подготовка ресурсов: ${match[1]} / ${match[2]}` : `Preparing assets: ${match[1]} / ${match[2]}`;
    }
    if (lower.startsWith('assets')) {
      const match = text.match(/(\d+)\s*\/\s*(\d+)/);
      if (match) return isRu ? `Ресурсы игры: ${match[1]} / ${match[2]}` : `Game assets: ${match[1]} / ${match[2]}`;
    }
    if (lower.startsWith('natives')) {
      const match = text.match(/(\d+)\s*\/\s*(\d+)/);
      if (match) return isRu ? `Нативные библиотеки: ${match[1]} / ${match[2]}` : `Native libraries: ${match[1]} / ${match[2]}`;
    }
    if (text.length > 120) return `${text.substring(0, 117)}...`;
    return text;
  };

  const installedVersion = localStorage.getItem(`installed_v_${currentPack.id}`);
  const isZipPack = currentPack.useZip && currentPack.packVersion;
  const needsInstall = isZipPack && !installedVersion;
  const needsUpdate = isZipPack && installedVersion && (currentPack.packVersion !== installedVersion);

  const isAnotherPackRunning = runningPackId && runningPackId !== currentPack.id;
  const isBusy = isLaunching || isUpdating;

  const handleAction = () => {
    if (isAnotherPackRunning) return;
    if (isPlaying) {
      onKillGame();
      return;
    }
    if (needsInstall || needsUpdate) {
      onUpdatePack(currentPack);
      return;
    }
    if (activeUsername.length < 3) {
      setClientStatus(t('client_username_warning'));
      return;
    }

    const effective = getEffectivePackSettings(currentPack.id);
    onLaunchGame(currentPack, {
      pack: currentPack,
      username: activeUsername,
      ram: `${effective.ram}G`,
      minRam: `${effective.minRam}G`,
      playMode: effective.playMode,
      serverIp: effective.serverIp,
      javaPath: effective.javaPath,
      jvmArgs: effective.jvmArgs,
      width: effective.width,
      height: effective.height,
      fullscreen: effective.fullscreen,
    });
  };

  const STEPS = [
    { id: 'init', label: isRu ? 'Подготовка' : 'Preparation', icon: 'fa-screwdriver-wrench' },
    { id: 'download_mods', label: isRu ? 'Модификации' : 'Modifications', icon: 'fa-puzzle-piece' },
    { id: 'download_assets', label: isRu ? 'Ресурсы' : 'Resources', icon: 'fa-download' },
    { id: 'launch', label: isRu ? 'Запуск' : 'Launch', icon: 'fa-rocket' },
  ];
  const stepIndex = STEPS.findIndex(s => s.id === stepperStage);
  const activeStepIdx = stepIndex >= 0 ? stepIndex : 0;

  const isShowStepper =
    isBusy ||
    downloadProgress > 0 ||
    (typeof status === 'string' &&
      (status.includes('%') ||
        status.includes('Скачивание') ||
        status.includes('Установка') ||
        status.includes('Запуск') ||
        status.includes('Загрузка')));

  const primaryBtnIcon = isAnotherPackRunning
    ? 'fa-ban'
    : isBusy
    ? 'fa-circle-notch fa-spin'
    : isPlaying
    ? 'fa-stop'
    : needsInstall
    ? 'fa-download'
    : needsUpdate
    ? 'fa-cloud-arrow-down'
    : 'fa-play';

  const primaryBtnLabel = isAnotherPackRunning
    ? (isRu ? 'Запущена другая сборка' : 'Another pack running')
    : isLaunching
    ? (isRu ? 'Запуск...' : 'Launching...')
    : isUpdating
    ? (needsInstall ? (isRu ? 'Установка...' : 'Installing...') : (isRu ? 'Обновление...' : 'Updating...'))
    : isPlaying
    ? (isRu ? 'Остановить' : 'Stop')
    : needsInstall
    ? t('client_install')
    : needsUpdate
    ? t('client_update')
    : t('client_play');

  const statusText = isAnotherPackRunning
    ? `${t('client_another_pack_running')} ${runningPackName}`
    : isPlaying
    ? t('client_playing')
    : needsInstall
    ? (isRu ? 'Требуется установка' : 'Install required')
    : needsUpdate
    ? (isRu ? `Доступно обновление ${currentPack.packVersion}` : `Update ${currentPack.packVersion}`)
    : (isRu ? 'Готова к запуску' : 'Ready to play');

  const statusColor = isAnotherPackRunning
    ? 'var(--dv-danger)'
    : isPlaying
    ? 'var(--dv-success)'
    : needsInstall || needsUpdate
    ? 'var(--dv-warning)'
    : 'var(--dv-success)';

  const syncModeLabel = currentPack.isCustom
    ? (isRu ? 'Локальная сборка' : 'Local Pack')
    : currentPack.useZip
    ? `ZIP · v${currentPack.packVersion || '1.0'}`
    : 'R2 Mods Sync';

  return (
    <div
      style={{
        flex: 1,
        display: 'flex',
        flexDirection: 'column',
        justifyContent: 'space-between',
        padding: '4px 4px 6px 4px',
        minHeight: 0,
        gap: '16px',
      }}
    >
      {/* Верхняя полоса: слева логотип/иконка сборки без фона, справа единая стеклянная полоса статуса и версии */}
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: '12px' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: '10px', minWidth: 0 }}>
          {currentPack.logo && !logoFailed ? (
            <img
              src={getSafeBgUrl(currentPack.logo)}
              alt={currentPack.name}
              onError={() => setLogoFailed(true)}
              style={{
                maxHeight: '46px',
                maxWidth: '200px',
                objectFit: 'contain',
                display: 'block',
                filter: 'drop-shadow(0 4px 12px rgba(0, 0, 0, 0.55))',
              }}
            />
          ) : currentPack.icon ? (
            typeof currentPack.icon === 'string' && currentPack.icon.startsWith('fa-') ? (
              <i
                className={currentPack.icon}
                style={{
                  fontSize: '22px',
                  color: 'var(--dl-accent)',
                  filter: 'drop-shadow(0 2px 8px rgba(0, 0, 0, 0.5))',
                }}
              />
            ) : (
              <img
                src={getSafeBgUrl(currentPack.icon)}
                alt=""
                style={{
                  width: '36px',
                  height: '36px',
                  objectFit: 'contain',
                  display: 'block',
                  filter: 'drop-shadow(0 4px 10px rgba(0, 0, 0, 0.5))',
                }}
              />
            )
          ) : null}
        </div>

        {/* Единая 34px стеклянная капсула статуса и метаданных */}
        <div
          className="dl-glass"
          style={{
            minHeight: '34px',
            padding: '0 12px',
            borderRadius: 'var(--dv-radius-md)',
            display: 'inline-flex',
            alignItems: 'center',
            flexWrap: 'wrap',
            gap: '10px',
            fontSize: '12px',
          }}
        >
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: '7px' }}>
            <span style={{ width: '7px', height: '7px', borderRadius: '2px', background: statusColor, flexShrink: 0 }} />
            <span style={{ color: 'var(--dv-text-primary)', fontWeight: 600 }}>{statusText}</span>
          </span>

          <span style={{ width: '1px', height: '14px', background: 'var(--dl-border)' }} />

          <span className="dl-mono" style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', color: 'var(--dv-text-secondary)' }}>
            <i className="fa-solid fa-cubes" style={{ fontSize: '11px', color: 'var(--dl-accent)' }} />
            <span>MC {currentPack.mcVersion}</span>
            <span style={{ opacity: 0.4 }}>·</span>
            <span style={{ textTransform: 'capitalize', color: 'var(--dv-text-primary)', fontWeight: 600 }}>
              {currentPack.loaderType}
            </span>
          </span>

          <span style={{ width: '1px', height: '14px', background: 'var(--dl-border)' }} />

          <span className="dl-mono" style={{ display: 'inline-flex', alignItems: 'center', gap: '5px', fontSize: '11.5px', color: 'var(--dv-text-muted)' }}>
            <i className="fa-solid fa-bolt" style={{ fontSize: '10px', color: 'var(--dl-accent)' }} />
            <span>{syncModeLabel}</span>
          </span>
        </div>
      </div>

      {/* Нижняя асимметричная Hero + Telemetry композиция */}
      <div className="dl-client-grid" style={{ marginTop: 'auto' }}>
        {/* Левая колонка: чистый акцентный eyebrow + анимированный заголовок сборки + описание + 44px Launch Bar */}
        <div style={{ display: 'flex', flexDirection: 'column', gap: '12px', minWidth: 0 }}>
          <div style={{ display: 'inline-flex', alignItems: 'center', gap: '8px' }}>
            <span style={{ width: '18px', height: '2px', borderRadius: '2px', background: 'var(--dl-accent)', flexShrink: 0 }} />
            <span className="dl-eyebrow" style={{ color: 'var(--dv-text-secondary)' }}>
              {currentPack.isCustom
                ? (isRu ? 'Локальная сборка' : 'Custom Modpack')
                : (isRu ? 'Официальная сборка' : 'Official Modpack')}
            </span>
          </div>

          <div style={{ minWidth: 0 }}>
            <PackTitleText text={currentPack.name} effect={packTitleEffect} />
          </div>

          {currentPack.description && (
            <p
              style={{
                fontSize: '13px',
                color: 'var(--dv-text-secondary)',
                margin: 0,
                lineHeight: 1.5,
                maxWidth: '470px',
                display: '-webkit-box',
                WebkitLineClamp: 2,
                WebkitBoxOrient: 'vertical',
                overflow: 'hidden',
              }}
            >
              {currentPack.description}
            </p>
          )}

          {/* Единая 44px панель запуска */}
          <GlassPanel
            variant="elevated"
            padding="8px"
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: '8px',
              alignSelf: 'flex-start',
              maxWidth: '100%',
              flexWrap: 'wrap',
            }}
          >
            <dv-tilt-card class="dl-play-tilt" max-tilt="10" padding="none">
              <DvButton
                variant={isPlaying ? 'danger' : 'primary'}
                size="lg"
                disabled={isBusy || isAnotherPackRunning}
                icon={primaryBtnIcon}
                onClick={handleAction}
                style={{ minWidth: '196px' }}
              >
                {primaryBtnLabel}
              </DvButton>
            </dv-tilt-card>

            <div style={{ width: '1px', height: '24px', background: 'var(--dl-border)', margin: '0 2px' }} />

            <DvTooltip text={t('tab_mods')} placement="top">
              <DvIconButton
                icon="fa-puzzle-piece"
                label={t('tab_mods')}
                variant="secondary"
                size={44}
                disabled={isBusy || isPlaying}
                onClick={openMods}
              />
            </DvTooltip>

            <DvTooltip text={t('pack_settings_title')} placement="top">
              <DvIconButton
                icon="fa-sliders"
                label={t('pack_settings_title')}
                variant="secondary"
                size={44}
                disabled={isBusy || isPlaying}
                onClick={openPackSettings || openSettings}
              />
            </DvTooltip>

            <DvTooltip text={isRu ? 'Папка сборки' : 'Pack Folder'} placement="top">
              <DvIconButton
                icon="fa-regular fa-folder-open"
                label={isRu ? 'Папка сборки' : 'Pack Folder'}
                variant="secondary"
                size={44}
                disabled={isBusy}
                onClick={() => window.electronAPI.openClientFolder(currentPack)}
              />
            </DvTooltip>

            {(isLaunching || isPlaying || consoleLogs.length > 0) && (
              <DvTooltip text={t('client_export_logs')} placement="top">
                <DvIconButton
                  icon="fa-file-arrow-down"
                  label={t('client_export_logs')}
                  variant="secondary"
                  size={44}
                  onClick={onExportLogs}
                />
              </DvTooltip>
            )}
          </GlassPanel>
        </div>

        {/* Правая колонка: Отдельные матовые телеметрические плитки / степпер / ошибка */}
        <div style={{ display: 'flex', flexDirection: 'column', gap: '10px', minWidth: 0, width: '100%' }}>
          {launchError ? (
            <GlassPanel variant="elevated" padding="16px" style={{ display: 'flex', flexDirection: 'column', gap: '10px', borderColor: 'rgba(248, 113, 113, 0.38)' }}>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '8px', color: 'var(--dv-danger)', fontSize: '13px', fontWeight: 700 }}>
                  <i className="fa-solid fa-triangle-exclamation" />
                  <span>{isRu ? 'Ошибка запуска' : 'Launch Error'}</span>
                </div>
                <DvIconButton icon="fa-xmark" label="Закрыть" size={28} onClick={onClearLaunchError} />
              </div>

              <pre
                className="dl-mono dl-glass-subtle"
                style={{
                  margin: 0,
                  padding: '10px',
                  fontSize: '11px',
                  color: 'var(--dv-text-secondary)',
                  whiteSpace: 'pre-wrap',
                  wordBreak: 'break-all',
                  overflowY: 'auto',
                  maxHeight: '140px',
                  lineHeight: 1.45,
                }}
              >
                {launchError}
              </pre>

              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '8px' }}>
                <DvButton variant="secondary" size="sm" icon="fa-copy" onClick={() => navigator.clipboard.writeText(launchError)}>
                  {isRu ? 'Копировать' : 'Copy'}
                </DvButton>
                <DvButton variant="ghost" size="sm" onClick={onClearLaunchError}>
                  {isRu ? 'Скрыть' : 'Dismiss'}
                </DvButton>
              </div>
            </GlassPanel>
          ) : isShowStepper ? (
            <GlassPanel variant="glass" padding="16px" style={{ display: 'flex', flexDirection: 'column', gap: '12px', width: '100%', minWidth: 0, boxSizing: 'border-box' }}>
              <div style={{ display: 'flex', flexDirection: 'column', gap: '10px', width: '100%', minWidth: 0 }}>
                {STEPS.map((step, idx) => {
                  const isDone = idx < activeStepIdx;
                  const isActive = idx === activeStepIdx;
                  const segPercent = isDone ? 100 : isActive ? Math.max(6, Math.min(100, stepperPercent || 15)) : 0;

                  return (
                    <div key={step.id} style={{ display: 'flex', flexDirection: 'column', gap: '5px', width: '100%', minWidth: 0, opacity: isDone ? 0.85 : isActive ? 1 : 0.42 }}>
                      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', width: '100%', fontSize: '12px' }}>
                        <span style={{ display: 'inline-flex', alignItems: 'center', gap: '8px', color: 'var(--dv-text-primary)', fontWeight: isActive ? 600 : 500 }}>
                          <i className={`fa-solid ${isDone ? 'fa-check' : step.icon}`} style={{ width: '14px', color: isDone ? 'var(--dv-success)' : isActive ? 'var(--dl-accent)' : 'var(--dv-text-muted)', fontSize: '11.5px' }} />
                          {step.label}
                        </span>
                        {isActive && stepperPercent > 0 && stepperPercent < 100 && (
                          <span className="dl-mono" style={{ fontSize: '11px', color: 'var(--dv-text-secondary)' }}>
                            {Math.round(stepperPercent)}%
                          </span>
                        )}
                      </div>
                      <div style={{ height: '3px', width: '100%', background: 'rgba(255,255,255,0.10)', borderRadius: '2px', overflow: 'hidden' }}>
                        <div
                          style={{
                            height: '100%',
                            width: `${segPercent}%`,
                            background: isDone ? 'var(--dv-success)' : 'var(--dl-accent)',
                            transition: 'width 0.18s linear',
                          }}
                        />
                      </div>
                    </div>
                  );
                })}
              </div>

              {stepperDetail && (
                <>
                  <Divider spacing={0} />
                  <div
                    title={getLocalizedDetail(stepperDetail)}
                    style={{ width: '100%', minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}
                  >
                    <dv-shiny-text
                      class="dl-shiny-status"
                      text={getLocalizedDetail(stepperDetail)}
                      speed="2.4"
                      style={{ display: 'block', width: '100%', minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}
                    />
                  </div>
                </>
              )}
            </GlassPanel>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
              <GlassPanel
                variant="glass"
                padding="16px 18px"
                style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '12px' }}
              >
                <div style={{ minWidth: 0 }}>
                  <div className="dl-eyebrow" style={{ marginBottom: '4px' }}>
                    {isRu ? 'Время в игре' : 'Playtime'}
                  </div>
                  <div className="dl-display dl-mono" style={{ fontSize: '21px', color: 'var(--dv-text-primary)' }}>
                    {formatPlaytime(playtime, t)}
                  </div>
                </div>
                <i className="fa-regular fa-clock" style={{ fontSize: '16px', color: 'var(--dl-accent)', opacity: 0.85, flexShrink: 0 }} />
              </GlassPanel>

              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '10px' }}>
                <GlassPanel
                  variant="glass"
                  padding="14px 16px"
                  onClick={openPackSettings || openSettings}
                  style={{ cursor: 'pointer', display: 'flex', flexDirection: 'column', gap: '4px' }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                    <span className="dl-eyebrow">{isRu ? 'Память RAM' : 'Memory'}</span>
                    <i className="fa-solid fa-memory" style={{ fontSize: '11px', color: 'var(--dl-accent)' }} />
                  </div>
                  <div className="dl-display dl-mono" style={{ fontSize: '17px', color: 'var(--dv-text-primary)' }}>
                    {effectiveSettings.ram} {isRu ? 'ГБ' : 'GB'}
                  </div>
                </GlassPanel>

                <GlassPanel
                  variant="glass"
                  padding="14px 16px"
                  onClick={openPackSettings || openSettings}
                  style={{ cursor: 'pointer', display: 'flex', flexDirection: 'column', gap: '4px' }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                    <span className="dl-eyebrow">{isRu ? 'Режим сети' : 'Network'}</span>
                    <i className="fa-solid fa-network-wired" style={{ fontSize: '11px', color: 'var(--dl-accent)' }} />
                  </div>
                  <div className="dl-display" style={{ fontSize: '17px', color: 'var(--dv-text-primary)' }}>
                    {effectiveSettings.playMode === 'connect' ? (isRu ? 'Клиент' : 'Client') : (isRu ? 'Хост' : 'Host')}
                  </div>
                </GlassPanel>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
