import React, { useState, useEffect, useCallback, useRef } from 'react';
import { useTranslation } from '../utils/i18n';
import { getSafeBgUrl } from '../utils/pathUtils';
import {
  GlassPanel,
  SectionHeader,
  Divider,
  DvButton,
  DvIconButton,
  DvTooltip,
  DvSegmented,
  DvToggle,
} from '../components/dv';
import {
  getPackSettings,
  savePackSettings,
  resetPackSettings,
  getEffectivePackSettings,
  JVM_PRESETS,
} from '../utils/packSettings';

function formatBytes(bytes) {
  if (!bytes || bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let idx = 0;
  let val = bytes;
  while (val >= 1024 && idx < units.length - 1) {
    val /= 1024;
    idx += 1;
  }
  return `${val >= 100 || idx === 0 ? Math.round(val) : val.toFixed(1)} ${units[idx]}`;
}

function SettingRow({ title, desc, control }) {
  return (
    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '16px', padding: '8px 0' }}>
      <div style={{ minWidth: 0 }}>
        <div style={{ fontSize: '13.5px', fontWeight: 600, color: 'var(--dv-text-primary)' }}>{title}</div>
        {desc && (
          <div style={{ fontSize: '12px', color: 'var(--dv-text-secondary)', marginTop: '2px', lineHeight: 1.45 }}>
            {desc}
          </div>
        )}
      </div>
      {control}
    </div>
  );
}

const DISK_CATEGORIES = [
  { key: 'mods', labelRu: 'Моды', labelEn: 'Mods', icon: 'fa-puzzle-piece', color: 'var(--dl-accent)' },
  { key: 'saves', labelRu: 'Миры (saves)', labelEn: 'Worlds (saves)', icon: 'fa-earth-americas', color: 'var(--dv-success)' },
  { key: 'resourcepacks', labelRu: 'Ресурспаки', labelEn: 'Resource Packs', icon: 'fa-palette', color: 'var(--dv-info)' },
  { key: 'shaderpacks', labelRu: 'Шейдеры', labelEn: 'Shaders', icon: 'fa-wand-magic-sparkles', color: '#a78bfa' },
  { key: 'config', labelRu: 'Конфиги', labelEn: 'Configs', icon: 'fa-sliders', color: 'var(--dv-warning)' },
  { key: 'logs', labelRu: 'Логи и краши', labelEn: 'Logs & Crashes', icon: 'fa-file-lines', color: 'var(--dv-danger)' },
  { key: 'other', labelRu: 'Прочее', labelEn: 'Other', icon: 'fa-folder', color: 'var(--dv-text-muted)' },
];

export default function PackSettingsPage({
  currentPack,
  onBack,
  onOpenCatalog,
  showAlert,
  showConfirm,
  isBusy = false,
  isPlaying = false,
  initialTab = 'launch',
}) {
  const { lang, t } = useTranslation();
  const isRu = lang === 'ru';
  const isOfficial = !currentPack?.isCustom;

  const normalizeTab = useCallback(
    (tab) => {
      if (tab === 'integrity' && !isOfficial) return 'launch';
      if (['launch', 'content', 'integrity', 'maintenance'].includes(tab)) return tab;
      return 'launch';
    },
    [isOfficial]
  );

  const [activeTab, setActiveTab] = useState(() => normalizeTab(initialTab));
  const [settings, setSettings] = useState(() => getPackSettings(currentPack?.id));
  const [maxSystemRam, setMaxSystemRam] = useState(32);
  const javaFileInputRef = useRef(null);

  // Content tab state
  const [contentType, setContentType] = useState('shader'); // 'shader' | 'resourcepack'
  const [contentItems, setContentItems] = useState([]);
  const [contentLoading, setContentLoading] = useState(false);
  const [contentActionBusy, setContentActionBusy] = useState(null);

  // Integrity tab state
  const [integrityBusy, setIntegrityBusy] = useState(false);
  const [integrityPhase, setIntegrityPhase] = useState(''); // 'scan' | 'repair'
  const [integrityProgress, setIntegrityProgress] = useState({ percent: 0, detail: '', current: 0, total: 0 });
  const [integrityReport, setIntegrityReport] = useState(null);
  const [fixRequired, setFixRequired] = useState(true);
  const [selectedModified, setSelectedModified] = useState(() => new Set());

  // Maintenance tab state
  const [diskUsage, setDiskUsage] = useState(null);
  const [diskLoading, setDiskLoading] = useState(false);
  const [maintBusy, setMaintBusy] = useState(''); // 'logs' | 'backup' | ''

  useEffect(() => {
    setActiveTab(normalizeTab(initialTab));
  }, [initialTab, normalizeTab]);

  useEffect(() => {
    setSettings(getPackSettings(currentPack?.id));
    setIntegrityReport(null);
    setSelectedModified(new Set());
    setFixRequired(true);
    setDiskUsage(null);
  }, [currentPack?.id]);

  useEffect(() => {
    if (window.electronAPI?.getSystemMemory) {
      window.electronAPI
        .getSystemMemory()
        .then((sysMem) => {
          if (sysMem && sysMem > 2) {
            setMaxSystemRam(Math.max(4, Math.min(64, sysMem - 1)));
          }
        })
        .catch(() => {});
    }
  }, []);

  const updateSetting = (partial) => {
    if (!currentPack?.id) return;
    const next = savePackSettings(currentPack.id, partial);
    setSettings(next);
  };

  // --- CONTENT TAB HELPERS ---
  const loadContentItems = useCallback(async () => {
    if (!currentPack?.clientDir || !window.electronAPI?.getInstalledMods) return;
    setContentLoading(true);
    try {
      const res = await window.electronAPI.getInstalledMods(currentPack.clientDir, contentType);
      if (res?.success && Array.isArray(res.mods)) {
        setContentItems(res.mods);
      } else {
        setContentItems([]);
      }
    } catch {
      setContentItems([]);
    } finally {
      setContentLoading(false);
    }
  }, [currentPack?.clientDir, contentType]);

  useEffect(() => {
    if (activeTab === 'content') {
      loadContentItems();
    }
  }, [activeTab, loadContentItems]);

  const handleToggleContentItem = async (fileName) => {
    if (!currentPack?.clientDir) return;
    setContentActionBusy(fileName);
    try {
      const res = await window.electronAPI.toggleMod(currentPack.clientDir, fileName, contentType);
      if (!res?.success) throw new Error(res?.error || t('error'));
      await loadContentItems();
    } catch (err) {
      showAlert?.(t('error'), err.message, 'error');
    } finally {
      setContentActionBusy(null);
    }
  };

  const handleDeleteContentItem = async (fileName) => {
    if (!currentPack?.clientDir) return;
    const confirmed = await showConfirm?.(
      isRu ? 'Удалить файл?' : 'Delete file?',
      isRu ? `Удалить «${fileName}» из сборки?` : `Delete "${fileName}" from this pack?`
    );
    if (!confirmed) return;
    setContentActionBusy(fileName);
    try {
      const res = await window.electronAPI.deleteMod(currentPack.clientDir, fileName, contentType);
      if (!res?.success) throw new Error(res?.error || t('error'));
      await loadContentItems();
    } catch (err) {
      showAlert?.(t('error'), err.message, 'error');
    } finally {
      setContentActionBusy(null);
    }
  };

  const handleImportZip = async () => {
    if (!currentPack?.clientDir || !window.electronAPI?.importPackAsset) return;
    try {
      const res = await window.electronAPI.importPackAsset(currentPack.clientDir, contentType);
      if (res?.canceled) return;
      if (!res?.success) {
        showAlert?.(t('error'), res?.error || (isRu ? 'Не удалось импортировать файл' : 'Failed to import file'), 'error');
        return;
      }
      const count = Array.isArray(res.imported) ? res.imported.length : 1;
      showAlert?.(
        isRu ? 'Импортировано' : 'Imported',
        isRu ? `Добавлено файлов: ${count}` : `Added ${count} file(s)`,
        'success'
      );
      await loadContentItems();
    } catch (err) {
      showAlert?.(t('error'), err.message, 'error');
    }
  };

  const handleOpenSubfolder = async (subfolder) => {
    if (!currentPack?.clientDir) return;
    if (window.electronAPI?.openPackSubfolder) {
      const res = await window.electronAPI.openPackSubfolder(currentPack.clientDir, subfolder);
      if (res && res.success === false && res.error) {
        showAlert?.(t('error'), res.error, 'error');
      }
    } else if (window.electronAPI?.openClientFolder) {
      window.electronAPI.openClientFolder(currentPack);
    }
  };

  // --- INTEGRITY TAB HELPERS ---
  useEffect(() => {
    if (!window.electronAPI?.onIntegrityProgress) return undefined;
    const handler = (...args) => {
      const data = args.length >= 2 ? args[1] : args[0];
      if (!data || typeof data !== 'object') return;
      if (data.phase) setIntegrityPhase(data.phase);
      setIntegrityProgress({
        percent: typeof data.percent === 'number' ? data.percent : 0,
        detail: data.detail || '',
        current: data.current || 0,
        total: data.total || 0,
      });
    };
    const maybeUnsub = window.electronAPI.onIntegrityProgress(handler);
    return () => {
      if (typeof maybeUnsub === 'function') {
        maybeUnsub();
      } else {
        window.electronAPI.removeAllListeners?.('integrity-progress');
      }
    };
  }, []);

  const handleCheckIntegrity = async () => {
    if (!currentPack || isBusy || isPlaying || integrityBusy) return;
    if (!window.electronAPI?.checkPackIntegrity) {
      showAlert?.(t('error'), isRu ? 'Функция проверки недоступна' : 'Integrity check unavailable', 'error');
      return;
    }
    setIntegrityBusy(true);
    setIntegrityPhase('scan');
    setIntegrityProgress({ percent: 0, detail: t('integrity_checking'), current: 0, total: 0 });
    try {
      const res = await window.electronAPI.checkPackIntegrity(currentPack);
      if (!res?.success) {
        showAlert?.(t('error'), res?.error || (isRu ? 'Ошибка проверки целостности' : 'Integrity check failed'), 'error');
        return;
      }
      setIntegrityReport(res.report || null);
      setFixRequired(true);
      setSelectedModified(new Set());
    } catch (err) {
      showAlert?.(t('error'), err.message, 'error');
    } finally {
      setIntegrityBusy(false);
    }
  };

  const handleRepairIntegrity = async () => {
    if (!currentPack || !integrityReport || isBusy || isPlaying || integrityBusy) return;
    if (!window.electronAPI?.repairPackIntegrity) return;

    const requiredCount =
      (integrityReport.missing?.length || 0) +
      (integrityReport.corrupted?.length || 0) +
      (integrityReport.unexpectedStrict?.length || 0);
    const shouldFixRequired = fixRequired && requiredCount > 0;
    const restoreModifiedPaths = Array.from(selectedModified);

    if (!shouldFixRequired && restoreModifiedPaths.length === 0) return;

    setIntegrityBusy(true);
    setIntegrityPhase('repair');
    setIntegrityProgress({ percent: 0, detail: t('integrity_repairing'), current: 0, total: 0 });
    try {
      const res = await window.electronAPI.repairPackIntegrity(currentPack, {
        fixRequired: shouldFixRequired,
        restoreModifiedPaths,
      });
      if (!res?.success) {
        showAlert?.(t('error'), res?.error || (isRu ? 'Ошибка восстановления' : 'Repair failed'), 'error');
        return;
      }
      const repaired = res.repairedCount || 0;
      const deleted = res.deletedCount || 0;
      const failedCount = Array.isArray(res.failed) ? res.failed.length : 0;
      const summary = isRu
        ? `Восстановлено: ${repaired}, удалено: ${deleted}${failedCount ? `, ошибок: ${failedCount}` : ''}`
        : `Repaired: ${repaired}, removed: ${deleted}${failedCount ? `, failed: ${failedCount}` : ''}`;
      showAlert?.(t('integrity_repair_success'), summary, failedCount ? 'warning' : 'success');

      // Re-run integrity check to show updated status
      setIntegrityPhase('scan');
      const recheck = await window.electronAPI.checkPackIntegrity(currentPack);
      if (recheck?.success) {
        setIntegrityReport(recheck.report || null);
        setSelectedModified(new Set());
        setFixRequired(true);
      }
    } catch (err) {
      showAlert?.(t('error'), err.message, 'error');
    } finally {
      setIntegrityBusy(false);
    }
  };

  const toggleModifiedPath = (relPath) => {
    setSelectedModified((prev) => {
      const next = new Set(prev);
      if (next.has(relPath)) next.delete(relPath);
      else next.add(relPath);
      return next;
    });
  };

  const handleToggleAllModified = () => {
    const list = integrityReport?.modifiedPreserve || [];
    if (selectedModified.size === list.length) {
      setSelectedModified(new Set());
    } else {
      setSelectedModified(new Set(list.map((f) => f.path)));
    }
  };

  // --- MAINTENANCE TAB HELPERS ---
  const loadDiskUsage = useCallback(async () => {
    if (!currentPack?.clientDir || !window.electronAPI?.getPackDiskUsage) return;
    setDiskLoading(true);
    try {
      const res = await window.electronAPI.getPackDiskUsage(currentPack.clientDir);
      if (res?.success) {
        setDiskUsage({ totalBytes: res.totalBytes || 0, breakdown: res.breakdown || {} });
      }
    } catch {
      // ignore
    } finally {
      setDiskLoading(false);
    }
  }, [currentPack?.clientDir]);

  useEffect(() => {
    if (activeTab === 'maintenance') {
      loadDiskUsage();
    }
  }, [activeTab, loadDiskUsage]);

  const handleClearLogs = async () => {
    if (!currentPack?.clientDir || !window.electronAPI?.clearPackLogs || maintBusy) return;
    setMaintBusy('logs');
    try {
      const res = await window.electronAPI.clearPackLogs(currentPack.clientDir);
      if (!res?.success) throw new Error(res?.error || t('error'));
      const msg = isRu
        ? `Удалено файлов: ${res.deletedFiles || 0}, освобождено: ${formatBytes(res.freedBytes || 0)}`
        : `Deleted ${res.deletedFiles || 0} file(s), freed ${formatBytes(res.freedBytes || 0)}`;
      showAlert?.(t('maintenance_logs_cleared'), msg, 'success');
      loadDiskUsage();
    } catch (err) {
      showAlert?.(t('error'), err.message, 'error');
    } finally {
      setMaintBusy('');
    }
  };

  const handleBackupSaves = async () => {
    if (!currentPack?.clientDir || !window.electronAPI?.backupPackSaves || maintBusy) return;
    setMaintBusy('backup');
    try {
      const res = await window.electronAPI.backupPackSaves(currentPack.clientDir, currentPack.name);
      if (!res?.success) throw new Error(res?.error || t('error'));
      const msg = res.sizeBytes
        ? `${formatBytes(res.sizeBytes)} · ${res.backupPath || ''}`
        : res.backupPath || '';
      showAlert?.(t('maintenance_backup_done'), msg, 'success');
      loadDiskUsage();
    } catch (err) {
      showAlert?.(t('error'), err.message, 'error');
    } finally {
      setMaintBusy('');
    }
  };

  const handleResetPackSettings = async () => {
    if (!currentPack?.id) return;
    const confirmed = await showConfirm?.(
      t('maintenance_reset_confirm_title'),
      t('maintenance_reset_confirm_msg')
    );
    if (!confirmed) return;
    const fresh = resetPackSettings(currentPack.id);
    setSettings(fresh);
    showAlert?.(t('maintenance_settings_reset'), '', 'info');
  };

  const handleJavaBrowseFile = (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const resolved = window.electronAPI?.getPathForFile ? window.electronAPI.getPathForFile(file) : file.path;
    if (resolved) {
      updateSetting({ javaPath: resolved });
    }
    e.target.value = '';
  };

  if (!currentPack) return null;

  const effective = getEffectivePackSettings(currentPack.id);
  const tabs = [
    { id: 'launch', label: t('pack_settings_tab_launch'), icon: 'fa-sliders' },
    { id: 'content', label: t('pack_settings_tab_content'), icon: 'fa-wand-magic-sparkles' },
    ...(isOfficial ? [{ id: 'integrity', label: t('pack_settings_tab_integrity'), icon: 'fa-shield-halved' }] : []),
    { id: 'maintenance', label: t('pack_settings_tab_maintenance'), icon: 'fa-wrench' },
  ];

  const requiredItems = integrityReport
    ? [
        ...(integrityReport.missing || []).map((item) => ({ ...item, kind: 'missing' })),
        ...(integrityReport.corrupted || []).map((item) => ({ ...item, kind: 'corrupted' })),
        ...(integrityReport.unexpectedStrict || []).map((p) => ({
          path: typeof p === 'string' ? p : p.path,
          size: typeof p === 'object' ? p.size : undefined,
          kind: 'unexpected',
        })),
      ]
    : [];
  const modifiedItems = integrityReport?.modifiedPreserve || [];
  const hasAnyIssues = requiredItems.length > 0 || modifiedItems.length > 0;
  const canRepair =
    !integrityBusy &&
    !isBusy &&
    !isPlaying &&
    ((fixRequired && requiredItems.length > 0) || selectedModified.size > 0);

  const sectionTitleStyle = { fontSize: '14px', fontWeight: 700, color: 'var(--dv-text-primary)', marginBottom: '4px' };
  const sectionDescStyle = { fontSize: '12px', color: 'var(--dv-text-secondary)', marginBottom: '12px', lineHeight: 1.45 };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', flex: 1, minHeight: 0, width: '100%' }} className="tab-enter">
      {/* Header */}
      <SectionHeader
        title={
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap' }}>
            {currentPack.icon && typeof currentPack.icon === 'string' && currentPack.icon.startsWith('fa-') ? (
              <i className={currentPack.icon} style={{ fontSize: '18px', color: 'var(--dl-accent)' }} />
            ) : currentPack.icon ? (
              <img
                src={getSafeBgUrl(currentPack.icon)}
                alt=""
                style={{ width: '24px', height: '24px', objectFit: 'contain', borderRadius: 'var(--dv-radius-xs)' }}
                onError={(e) => {
                  e.target.style.display = 'none';
                }}
              />
            ) : null}
            <span>{currentPack.name}</span>
            <span
              style={{
                fontSize: '11px',
                fontWeight: 600,
                padding: '2px 8px',
                borderRadius: 'var(--dv-radius-sm)',
                background: isOfficial ? 'var(--dl-accent-soft)' : 'rgba(255,255,255,0.06)',
                border: isOfficial ? '1px solid var(--dl-accent-border)' : '1px solid var(--dl-border)',
                color: isOfficial ? 'var(--dl-accent)' : 'var(--dv-text-secondary)',
              }}
            >
              {isOfficial ? t('pack_settings_badge_official') : t('pack_settings_badge_custom')}
            </span>
          </span>
        }
        subtitle={
          <span className="dl-mono">
            {t('pack_settings_title')} · MC {currentPack.mcVersion} · {currentPack.loaderType}
          </span>
        }
        actions={
          <DvButton variant="secondary" size="sm" icon="fa-arrow-left" onClick={onBack}>
            {t('pack_settings_back')}
          </DvButton>
        }
      />

      {/* Tabs */}
      <div style={{ marginBottom: '14px', flexShrink: 0 }}>
        <DvSegmented value={activeTab} onChange={setActiveTab} items={tabs} />
      </div>

      {/* Main content container */}
      <GlassPanel
        variant="glass"
        padding="20px 22px"
        style={{ flex: 1, minHeight: 0, overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: '4px' }}
      >
        {/* ================= TAB 1: LAUNCH & MEMORY ================= */}
        {activeTab === 'launch' && (
          <>
            {/* RAM Override */}
            <SettingRow
              title={t('pack_settings_custom_ram')}
              desc={
                settings.useCustomRam
                  ? t('pack_settings_custom_ram_desc')
                  : `${t('pack_settings_global_value')}: ${effective.ram} ${isRu ? 'ГБ' : 'GB'}`
              }
              control={
                <DvToggle
                  checked={settings.useCustomRam}
                  label={t('pack_settings_custom_ram')}
                  onChange={(val) => updateSetting({ useCustomRam: val })}
                />
              }
            />

            {settings.useCustomRam && (
              <div className="dl-glass-subtle" style={{ padding: '14px 16px', display: 'flex', flexDirection: 'column', gap: '12px', marginTop: '4px' }}>
                <div>
                  <div style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', marginBottom: '6px' }}>
                    <span style={{ fontSize: '12.5px', fontWeight: 600, color: 'var(--dv-text-primary)' }}>
                      {t('pack_settings_max_ram')}
                    </span>
                    <span className="dl-mono" style={{ fontSize: '15px', fontWeight: 700, color: 'var(--dl-accent)' }}>
                      {settings.ram} {isRu ? 'ГБ' : 'GB'}
                    </span>
                  </div>
                  <input
                    type="range"
                    min="2"
                    max={maxSystemRam}
                    step="1"
                    value={Math.min(parseInt(settings.ram, 10) || 4, maxSystemRam)}
                    onChange={(e) => {
                      const nextMax = e.target.value;
                      const nextMin = Math.min(parseInt(settings.minRam, 10) || 2, parseInt(nextMax, 10));
                      updateSetting({ ram: nextMax, minRam: String(Math.max(1, nextMin)) });
                    }}
                  />
                  <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap', marginTop: '8px' }}>
                    {['2', '4', '6', '8', '12', '16', '24', '32']
                      .filter((v) => parseInt(v, 10) <= maxSystemRam)
                      .map((v) => (
                        <DvButton
                          key={v}
                          variant={String(settings.ram) === v ? 'primary' : 'secondary'}
                          size="sm"
                          className="dl-mono"
                          onClick={() => {
                            const nextMin = Math.min(parseInt(settings.minRam, 10) || 2, parseInt(v, 10));
                            updateSetting({ ram: v, minRam: String(Math.max(1, nextMin)) });
                          }}
                        >
                          {v} {isRu ? 'ГБ' : 'GB'}
                        </DvButton>
                      ))}
                  </div>
                </div>

                <div>
                  <div style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', marginBottom: '6px' }}>
                    <span style={{ fontSize: '12.5px', fontWeight: 600, color: 'var(--dv-text-secondary)' }}>
                      {t('pack_settings_min_ram')}
                    </span>
                    <span className="dl-mono" style={{ fontSize: '13px', fontWeight: 600, color: 'var(--dv-text-primary)' }}>
                      {settings.minRam || '2'} {isRu ? 'ГБ' : 'GB'}
                    </span>
                  </div>
                  <input
                    type="range"
                    min="1"
                    max={Math.max(1, parseInt(settings.ram, 10) || 4)}
                    step="1"
                    value={Math.min(parseInt(settings.minRam, 10) || 2, parseInt(settings.ram, 10) || 4)}
                    onChange={(e) => updateSetting({ minRam: e.target.value })}
                  />
                </div>
              </div>
            )}

            <Divider spacing={16} />

            {/* Java Override */}
            <SettingRow
              title={t('pack_settings_custom_java')}
              desc={
                settings.useCustomJava
                  ? t('pack_settings_custom_java_desc')
                  : `${t('pack_settings_global_value')}: ${effective.javaPath || (isRu ? 'Авто-выбор' : 'Auto')}`
              }
              control={
                <DvToggle
                  checked={settings.useCustomJava}
                  label={t('pack_settings_custom_java')}
                  onChange={(val) => updateSetting({ useCustomJava: val })}
                />
              }
            />

            {settings.useCustomJava && (
              <div style={{ display: 'flex', gap: '8px', alignItems: 'center', marginTop: '4px' }}>
                <input
                  type="text"
                  className="dl-mono"
                  value={settings.javaPath}
                  onChange={(e) => updateSetting({ javaPath: e.target.value })}
                  placeholder={t('settings_java_placeholder')}
                  spellCheck="false"
                  style={{ flex: 1 }}
                />
                <input
                  ref={javaFileInputRef}
                  type="file"
                  accept=".exe,*"
                  style={{ display: 'none' }}
                  onChange={handleJavaBrowseFile}
                />
                <DvButton
                  variant="secondary"
                  size="sm"
                  icon="fa-folder-open"
                  onClick={() => javaFileInputRef.current?.click()}
                >
                  {isRu ? 'Обзор' : 'Browse'}
                </DvButton>
                {settings.javaPath && (
                  <DvButton variant="ghost" size="sm" onClick={() => updateSetting({ javaPath: '' })}>
                    {isRu ? 'Сброс' : 'Clear'}
                  </DvButton>
                )}
              </div>
            )}

            <Divider spacing={16} />

            {/* JVM Arguments */}
            <div style={sectionTitleStyle}>{t('pack_settings_jvm_args')}</div>
            <div style={sectionDescStyle}>{t('pack_settings_jvm_args_desc')}</div>
            <input
              type="text"
              className="dl-mono"
              value={settings.jvmArgs}
              onChange={(e) => updateSetting({ jvmArgs: e.target.value })}
              placeholder={t('pack_settings_jvm_placeholder')}
              spellCheck="false"
            />
            <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap', marginTop: '8px' }}>
              {JVM_PRESETS.map((preset) => {
                const isActive = (settings.jvmArgs || '').trim() === preset.args.trim();
                return (
                  <DvButton
                    key={preset.id}
                    variant={isActive ? 'primary' : 'secondary'}
                    size="sm"
                    onClick={() => updateSetting({ jvmArgs: preset.args })}
                  >
                    {isRu ? preset.labelRu : preset.labelEn}
                  </DvButton>
                );
              })}
            </div>

            <Divider spacing={16} />

            {/* Window Override */}
            <SettingRow
              title={t('pack_settings_custom_window')}
              desc={
                settings.useCustomWindow
                  ? t('pack_settings_custom_window_desc')
                  : `${t('pack_settings_global_value')}: ${
                      effective.fullscreen ? t('settings_fullscreen') : `${effective.width}×${effective.height}`
                    }`
              }
              control={
                <DvToggle
                  checked={settings.useCustomWindow}
                  label={t('pack_settings_custom_window')}
                  onChange={(val) => updateSetting({ useCustomWindow: val })}
                />
              }
            />

            {settings.useCustomWindow && (
              <div className="dl-glass-subtle" style={{ padding: '14px 16px', display: 'flex', flexDirection: 'column', gap: '10px', marginTop: '4px' }}>
                <SettingRow
                  title={t('settings_fullscreen')}
                  control={
                    <DvToggle
                      checked={Boolean(settings.fullscreen)}
                      label={t('settings_fullscreen')}
                      onChange={(val) => updateSetting({ fullscreen: val })}
                    />
                  }
                />
                {!settings.fullscreen && (
                  <>
                    <div style={{ display: 'grid', gridTemplateColumns: '1fr 20px 1fr', gap: '8px', alignItems: 'end' }}>
                      <div>
                        <label style={{ display: 'block', fontSize: '12px', color: 'var(--dv-text-secondary)', marginBottom: '5px' }}>
                          {t('settings_width')}
                        </label>
                        <input
                          type="number"
                          className="dl-mono"
                          value={settings.width}
                          onChange={(e) => updateSetting({ width: e.target.value })}
                          placeholder="1280"
                        />
                      </div>
                      <div style={{ textAlign: 'center', color: 'var(--dv-text-muted)', paddingBottom: '8px' }}>×</div>
                      <div>
                        <label style={{ display: 'block', fontSize: '12px', color: 'var(--dv-text-secondary)', marginBottom: '5px' }}>
                          {t('settings_height')}
                        </label>
                        <input
                          type="number"
                          className="dl-mono"
                          value={settings.height}
                          onChange={(e) => updateSetting({ height: e.target.value })}
                          placeholder="720"
                        />
                      </div>
                    </div>
                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px' }}>
                      {[
                        { l: '1280×720', w: '1280', h: '720' },
                        { l: '1920×1080', w: '1920', h: '1080' },
                        { l: '2560×1440', w: '2560', h: '1440' },
                      ].map((r) => (
                        <DvButton
                          key={r.l}
                          variant={String(settings.width) === r.w && String(settings.height) === r.h ? 'primary' : 'secondary'}
                          size="sm"
                          className="dl-mono"
                          onClick={() => updateSetting({ width: r.w, height: r.h })}
                        >
                          {r.l}
                        </DvButton>
                      ))}
                    </div>
                  </>
                )}
              </div>
            )}

            <Divider spacing={16} />

            {/* Quick Play / Auto-connect Override */}
            <SettingRow
              title={t('pack_settings_custom_quickplay')}
              desc={
                settings.useCustomQuickPlay
                  ? t('pack_settings_custom_quickplay_desc')
                  : `${t('pack_settings_global_value')}: ${
                      effective.playMode === 'connect'
                        ? `${t('settings_mode_connect')}${effective.serverIp ? ` (${effective.serverIp})` : ''}`
                        : t('settings_mode_host')
                    }`
              }
              control={
                <DvToggle
                  checked={settings.useCustomQuickPlay}
                  label={t('pack_settings_custom_quickplay')}
                  onChange={(val) => updateSetting({ useCustomQuickPlay: val })}
                />
              }
            />

            {settings.useCustomQuickPlay && (
              <div className="dl-glass-subtle" style={{ padding: '14px 16px', display: 'flex', flexDirection: 'column', gap: '12px', marginTop: '4px' }}>
                <DvSegmented
                  size="sm"
                  value={settings.playMode || 'host'}
                  onChange={(val) => updateSetting({ playMode: val })}
                  items={[
                    { id: 'host', icon: 'fa-house-signal', label: t('settings_mode_host') },
                    { id: 'connect', icon: 'fa-plug-circle-bolt', label: t('settings_mode_connect') },
                  ]}
                  style={{ alignSelf: 'flex-start' }}
                />
                {settings.playMode === 'connect' && (
                  <div>
                    <label style={{ display: 'block', fontSize: '12px', color: 'var(--dv-text-secondary)', marginBottom: '6px' }}>
                      {t('settings_server_ip')}
                    </label>
                    <input
                      type="text"
                      className="dl-mono"
                      value={settings.serverIp}
                      onChange={(e) => updateSetting({ serverIp: e.target.value })}
                      placeholder={t('settings_ip_placeholder')}
                    />
                  </div>
                )}
              </div>
            )}
          </>
        )}

        {/* ================= TAB 2: SHADERS & RESOURCE PACKS ================= */}
        {activeTab === 'content' && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '14px', flex: 1, minHeight: 0 }}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: '10px' }}>
              <DvSegmented
                size="sm"
                value={contentType}
                onChange={setContentType}
                items={[
                  { id: 'shader', label: t('pack_settings_shaders'), icon: 'fa-wand-magic-sparkles' },
                  { id: 'resourcepack', label: t('pack_settings_resourcepacks'), icon: 'fa-palette' },
                ]}
              />

              <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                <DvButton variant="secondary" size="sm" icon="fa-file-zipper" onClick={handleImportZip}>
                  {t('pack_settings_import_zip')}
                </DvButton>
                <DvButton
                  variant="secondary"
                  size="sm"
                  icon="fa-folder-open"
                  onClick={() => handleOpenSubfolder(contentType === 'shader' ? 'shaderpacks' : 'resourcepacks')}
                >
                  {t('pack_settings_open_folder')}
                </DvButton>
                <DvButton
                  variant="primary"
                  size="sm"
                  icon="fa-leaf"
                  onClick={() => onOpenCatalog?.(contentType)}
                >
                  {t('pack_settings_install_modrinth')}
                </DvButton>
              </div>
            </div>

            {contentLoading ? (
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '36px', gap: '10px', color: 'var(--dv-text-secondary)' }}>
                <i className="fa-solid fa-circle-notch fa-spin" style={{ color: 'var(--dl-accent)' }} />
                <span>{t('login_loading')}</span>
              </div>
            ) : contentItems.length === 0 ? (
              <div
                className="dl-glass-subtle"
                style={{
                  padding: '32px 20px',
                  textAlign: 'center',
                  display: 'flex',
                  flexDirection: 'column',
                  alignItems: 'center',
                  gap: '8px',
                }}
              >
                <i
                  className={`fa-solid ${contentType === 'shader' ? 'fa-wand-magic-sparkles' : 'fa-palette'}`}
                  style={{ fontSize: '26px', color: 'var(--dv-text-muted)' }}
                />
                <div style={{ fontSize: '14px', fontWeight: 600, color: 'var(--dv-text-primary)' }}>
                  {t('pack_settings_content_empty')}
                </div>
                <div style={{ fontSize: '12px', color: 'var(--dv-text-secondary)', maxWidth: '360px' }}>
                  {t('pack_settings_content_empty_hint')}
                </div>
              </div>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
                {contentItems.map((fileName) => {
                  const isDisabled = fileName.toLowerCase().endsWith('.disabled');
                  const displayName = isDisabled ? fileName.slice(0, -9) : fileName;
                  const rowBusy = contentActionBusy === fileName;
                  return (
                    <div
                      key={fileName}
                      className="dl-glass-subtle"
                      style={{
                        padding: '10px 14px',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        gap: '12px',
                        opacity: isDisabled ? 0.68 : 1,
                      }}
                    >
                      <div style={{ display: 'flex', alignItems: 'center', gap: '10px', minWidth: 0 }}>
                        <i
                          className={`fa-solid ${contentType === 'shader' ? 'fa-wand-magic-sparkles' : 'fa-palette'}`}
                          style={{ color: isDisabled ? 'var(--dv-text-muted)' : 'var(--dl-accent)', fontSize: '14px', flexShrink: 0 }}
                        />
                        <div style={{ minWidth: 0 }}>
                          <div
                            className="dl-mono"
                            style={{
                              fontSize: '12.5px',
                              fontWeight: 600,
                              color: 'var(--dv-text-primary)',
                              whiteSpace: 'nowrap',
                              overflow: 'hidden',
                              textOverflow: 'ellipsis',
                            }}
                            title={fileName}
                          >
                            {displayName}
                          </div>
                          <div style={{ fontSize: '11px', color: isDisabled ? 'var(--dv-warning)' : 'var(--dv-success)' }}>
                            {isDisabled ? t('pack_settings_disabled') : t('pack_settings_enabled')}
                          </div>
                        </div>
                      </div>

                      <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexShrink: 0 }}>
                        <DvToggle
                          checked={!isDisabled}
                          disabled={rowBusy || isPlaying}
                          label={displayName}
                          onChange={() => handleToggleContentItem(fileName)}
                        />
                        <DvTooltip text={t('delete')} placement="top">
                          <DvIconButton
                            icon="fa-trash-can"
                            label={t('delete')}
                            variant="secondary"
                            danger
                            size={30}
                            disabled={rowBusy || isPlaying}
                            onClick={() => handleDeleteContentItem(fileName)}
                          />
                        </DvTooltip>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {/* ================= TAB 3: INTEGRITY CHECK (OFFICIAL PACKS) ================= */}
        {activeTab === 'integrity' && isOfficial && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
            <div className="dl-glass-subtle" style={{ padding: '14px 16px', display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: '16px', flexWrap: 'wrap' }}>
              <div style={{ flex: 1, minWidth: '220px' }}>
                <div style={sectionTitleStyle}>{t('integrity_title')}</div>
                <div style={{ fontSize: '12px', color: 'var(--dv-text-secondary)', lineHeight: 1.5 }}>
                  {t('integrity_policy_desc')}
                </div>
              </div>
              <DvButton
                variant="primary"
                size="sm"
                icon={integrityBusy ? 'fa-circle-notch fa-spin' : 'fa-shield-halved'}
                disabled={isBusy || isPlaying || integrityBusy}
                onClick={handleCheckIntegrity}
              >
                {t('integrity_check_btn')}
              </DvButton>
            </div>

            {integrityBusy && (
              <div className="dl-glass-subtle" style={{ padding: '14px 16px', display: 'flex', flexDirection: 'column', gap: '10px' }}>
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', fontSize: '12.5px' }}>
                  <span style={{ fontWeight: 600, color: 'var(--dv-text-primary)' }}>
                    {integrityPhase === 'repair' ? t('integrity_repairing') : t('integrity_checking')}
                  </span>
                  <span className="dl-mono" style={{ fontSize: '12px', color: 'var(--dl-accent)', fontWeight: 700 }}>
                    {Math.round(integrityProgress.percent || 0)}%
                  </span>
                </div>
                <div style={{ height: '4px', width: '100%', background: 'rgba(255,255,255,0.1)', borderRadius: '2px', overflow: 'hidden' }}>
                  <div
                    style={{
                      height: '100%',
                      width: `${Math.max(4, Math.min(100, integrityProgress.percent || 0))}%`,
                      background: 'var(--dl-accent)',
                      transition: 'width 0.18s linear',
                    }}
                  />
                </div>
                {integrityProgress.detail && (
                  <div style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                    <dv-shiny-text class="dl-shiny-status" text={integrityProgress.detail} speed="2.4" />
                  </div>
                )}
              </div>
            )}

            {!integrityBusy && integrityReport && (
              <>
                {integrityReport.hasManifest === false ? (
                  <div className="dl-glass-subtle" style={{ padding: '20px', textAlign: 'center', color: 'var(--dv-text-secondary)', fontSize: '13px' }}>
                    <i className="fa-solid fa-circle-info" style={{ color: 'var(--dv-info)', marginRight: '8px' }} />
                    {t('integrity_no_manifest')}
                  </div>
                ) : !hasAnyIssues ? (
                  <div
                    className="dl-glass-subtle"
                    style={{
                      padding: '24px 20px',
                      display: 'flex',
                      alignItems: 'center',
                      gap: '14px',
                      borderColor: 'rgba(52, 211, 153, 0.35)',
                    }}
                  >
                    <div
                      style={{
                        width: '40px',
                        height: '40px',
                        borderRadius: 'var(--dv-radius-md)',
                        background: 'rgba(52, 211, 153, 0.14)',
                        color: 'var(--dv-success)',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        fontSize: '18px',
                        flexShrink: 0,
                      }}
                    >
                      <i className="fa-solid fa-circle-check" />
                    </div>
                    <div>
                      <div style={{ fontSize: '14px', fontWeight: 700, color: 'var(--dv-text-primary)' }}>
                        {t('integrity_all_ok_title')}
                      </div>
                      <div style={{ fontSize: '12px', color: 'var(--dv-text-secondary)', marginTop: '2px' }}>
                        {t('integrity_all_ok_desc')}
                        {typeof integrityReport.totalCount === 'number' && (
                          <span className="dl-mono" style={{ marginLeft: '6px', color: 'var(--dv-text-muted)' }}>
                            ({integrityReport.okCount ?? integrityReport.totalCount}/{integrityReport.totalCount})
                          </span>
                        )}
                      </div>
                    </div>
                  </div>
                ) : (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
                    {/* Section 1: Required fixes */}
                    {requiredItems.length > 0 && (
                      <div className="dl-glass-subtle" style={{ padding: '14px 16px', display: 'flex', flexDirection: 'column', gap: '10px' }}>
                        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '12px' }}>
                          <div>
                            <div style={{ fontSize: '13.5px', fontWeight: 700, color: 'var(--dv-text-primary)', display: 'flex', alignItems: 'center', gap: '8px' }}>
                              <i className="fa-solid fa-triangle-exclamation" style={{ color: 'var(--dv-warning)' }} />
                              <span>{t('integrity_required_section')}</span>
                              <span className="dl-mono" style={{ fontSize: '11.5px', color: 'var(--dv-text-muted)' }}>
                                ({requiredItems.length})
                              </span>
                            </div>
                            <div style={{ fontSize: '12px', color: 'var(--dv-text-secondary)', marginTop: '2px' }}>
                              {t('integrity_required_desc')}
                            </div>
                          </div>
                          <DvToggle
                            checked={fixRequired}
                            label={t('integrity_required_section')}
                            onChange={setFixRequired}
                          />
                        </div>

                        <div style={{ display: 'flex', flexDirection: 'column', gap: '6px', maxHeight: '200px', overflowY: 'auto' }}>
                          {requiredItems.map((item) => {
                            const badgeColor =
                              item.kind === 'missing'
                                ? 'var(--dv-warning)'
                                : item.kind === 'corrupted'
                                ? 'var(--dv-danger)'
                                : 'var(--dv-info)';
                            const badgeLabel =
                              item.kind === 'missing'
                                ? t('integrity_status_missing')
                                : item.kind === 'corrupted'
                                ? t('integrity_status_corrupted')
                                : t('integrity_status_unexpected');
                            return (
                              <div
                                key={`${item.kind}_${item.path}`}
                                style={{
                                  display: 'flex',
                                  alignItems: 'center',
                                  justifyContent: 'space-between',
                                  gap: '10px',
                                  padding: '6px 10px',
                                  borderRadius: 'var(--dv-radius-sm)',
                                  background: 'rgba(255,255,255,0.03)',
                                  border: '1px solid var(--dl-border)',
                                }}
                              >
                                <span className="dl-mono" style={{ fontSize: '11.5px', color: 'var(--dv-text-primary)', wordBreak: 'break-all' }}>
                                  {item.path}
                                </span>
                                <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexShrink: 0 }}>
                                  {typeof item.size === 'number' && item.size > 0 && (
                                    <span className="dl-mono" style={{ fontSize: '11px', color: 'var(--dv-text-muted)' }}>
                                      {formatBytes(item.size)}
                                    </span>
                                  )}
                                  <span
                                    style={{
                                      fontSize: '10.5px',
                                      fontWeight: 700,
                                      padding: '2px 7px',
                                      borderRadius: 'var(--dv-radius-xs)',
                                      color: badgeColor,
                                      background: 'rgba(255,255,255,0.05)',
                                      border: `1px solid ${badgeColor}`,
                                    }}
                                  >
                                    {badgeLabel}
                                  </span>
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    )}

                    {/* Section 2: Modified preserved configs/options */}
                    {modifiedItems.length > 0 && (
                      <div className="dl-glass-subtle" style={{ padding: '14px 16px', display: 'flex', flexDirection: 'column', gap: '10px' }}>
                        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '12px', flexWrap: 'wrap' }}>
                          <div>
                            <div style={{ fontSize: '13.5px', fontWeight: 700, color: 'var(--dv-text-primary)', display: 'flex', alignItems: 'center', gap: '8px' }}>
                              <i className="fa-solid fa-pen-to-square" style={{ color: 'var(--dv-info)' }} />
                              <span>{t('integrity_modified_section')}</span>
                              <span className="dl-mono" style={{ fontSize: '11.5px', color: 'var(--dv-text-muted)' }}>
                                ({selectedModified.size}/{modifiedItems.length})
                              </span>
                            </div>
                            <div style={{ fontSize: '12px', color: 'var(--dv-text-secondary)', marginTop: '2px' }}>
                              {t('integrity_modified_desc')}
                            </div>
                          </div>
                          <DvButton variant="ghost" size="sm" onClick={handleToggleAllModified}>
                            {selectedModified.size === modifiedItems.length
                              ? t('integrity_deselect_all')
                              : t('integrity_select_all')}
                          </DvButton>
                        </div>

                        <div style={{ display: 'flex', flexDirection: 'column', gap: '6px', maxHeight: '220px', overflowY: 'auto' }}>
                          {modifiedItems.map((item) => {
                            const checked = selectedModified.has(item.path);
                            return (
                              <label
                                key={item.path}
                                style={{
                                  display: 'flex',
                                  alignItems: 'center',
                                  justifyContent: 'space-between',
                                  gap: '10px',
                                  padding: '7px 10px',
                                  borderRadius: 'var(--dv-radius-sm)',
                                  background: checked ? 'var(--dl-accent-soft)' : 'rgba(255,255,255,0.03)',
                                  border: checked ? '1px solid var(--dl-accent-border)' : '1px solid var(--dl-border)',
                                  cursor: 'pointer',
                                }}
                              >
                                <span style={{ display: 'inline-flex', alignItems: 'center', gap: '10px', minWidth: 0 }}>
                                  <input
                                    type="checkbox"
                                    checked={checked}
                                    onChange={() => toggleModifiedPath(item.path)}
                                    style={{ width: '15px', height: '15px', accentColor: 'var(--dl-accent)', cursor: 'pointer', flexShrink: 0 }}
                                  />
                                  <span className="dl-mono" style={{ fontSize: '11.5px', color: 'var(--dv-text-primary)', wordBreak: 'break-all' }}>
                                    {item.path}
                                  </span>
                                </span>

                                <span className="dl-mono" style={{ fontSize: '11px', color: 'var(--dv-text-muted)', flexShrink: 0 }}>
                                  {typeof item.localSize === 'number' ? formatBytes(item.localSize) : '—'}
                                  {typeof item.size === 'number' && item.size > 0 ? ` → ${formatBytes(item.size)}` : ''}
                                </span>
                              </label>
                            );
                          })}
                        </div>
                      </div>
                    )}

                    {/* Repair Action */}
                    <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
                      <DvButton
                        variant="primary"
                        icon="fa-wrench"
                        disabled={!canRepair}
                        onClick={handleRepairIntegrity}
                      >
                        {t('integrity_repair_btn')}
                      </DvButton>
                    </div>
                  </div>
                )}
              </>
            )}
          </div>
        )}

        {/* ================= TAB 4: MAINTENANCE ================= */}
        {activeTab === 'maintenance' && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
            {/* Disk usage card */}
            <div className="dl-glass-subtle" style={{ padding: '16px 18px', display: 'flex', flexDirection: 'column', gap: '12px' }}>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '12px' }}>
                <div>
                  <div style={sectionTitleStyle}>{t('maintenance_disk_usage')}</div>
                  <div className="dl-mono" style={{ fontSize: '12px', color: 'var(--dv-text-secondary)' }}>
                    {t('maintenance_total')}:{' '}
                    <strong style={{ color: 'var(--dv-text-primary)' }}>
                      {diskUsage ? formatBytes(diskUsage.totalBytes) : '—'}
                    </strong>
                  </div>
                </div>
                <DvButton
                  variant="ghost"
                  size="sm"
                  icon={diskLoading ? 'fa-arrows-rotate fa-spin' : 'fa-arrows-rotate'}
                  disabled={diskLoading}
                  onClick={loadDiskUsage}
                >
                  {t('maintenance_refresh')}
                </DvButton>
              </div>

              {diskUsage && (
                <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
                  {DISK_CATEGORIES.map((cat) => {
                    const bytes = diskUsage.breakdown?.[cat.key] || 0;
                    const pct = diskUsage.totalBytes > 0 ? Math.min(100, (bytes / diskUsage.totalBytes) * 100) : 0;
                    return (
                      <div key={cat.key} style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
                        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', fontSize: '12px' }}>
                          <span style={{ display: 'inline-flex', alignItems: 'center', gap: '8px', color: 'var(--dv-text-primary)' }}>
                            <i className={`fa-solid ${cat.icon}`} style={{ width: '14px', textAlign: 'center', color: cat.color, fontSize: '11.5px' }} />
                            <span>{isRu ? cat.labelRu : cat.labelEn}</span>
                          </span>
                          <span className="dl-mono" style={{ fontSize: '11.5px', color: 'var(--dv-text-secondary)' }}>
                            {formatBytes(bytes)}
                          </span>
                        </div>
                        <div style={{ height: '4px', width: '100%', background: 'rgba(255,255,255,0.08)', borderRadius: '2px', overflow: 'hidden' }}>
                          <div
                            style={{
                              height: '100%',
                              width: `${bytes > 0 ? Math.max(2, pct) : 0}%`,
                              background: cat.color,
                              transition: 'width 0.25s ease',
                            }}
                          />
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Maintenance actions */}
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: '10px' }}>
              <DvButton
                variant="secondary"
                icon={maintBusy === 'logs' ? 'fa-circle-notch fa-spin' : 'fa-broom'}
                disabled={Boolean(maintBusy) || isPlaying}
                onClick={handleClearLogs}
              >
                {t('maintenance_clear_logs')}
              </DvButton>

              <DvButton
                variant="secondary"
                icon={maintBusy === 'backup' ? 'fa-circle-notch fa-spin' : 'fa-box-archive'}
                disabled={Boolean(maintBusy) || isPlaying}
                onClick={handleBackupSaves}
              >
                {t('maintenance_backup_saves')}
              </DvButton>

              <DvButton
                variant="secondary"
                icon="fa-folder-open"
                onClick={() => window.electronAPI?.openClientFolder?.(currentPack)}
              >
                {t('maintenance_open_pack')}
              </DvButton>

              <DvButton
                variant="secondary"
                icon="fa-earth-americas"
                onClick={() => handleOpenSubfolder('saves')}
              >
                {t('maintenance_open_saves')}
              </DvButton>
            </div>

            <Divider spacing={8} />

            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '12px', flexWrap: 'wrap' }}>
              <div>
                <div style={sectionTitleStyle}>{t('maintenance_reset_settings')}</div>
                <div style={{ fontSize: '12px', color: 'var(--dv-text-secondary)' }}>
                  {t('maintenance_reset_confirm_msg')}
                </div>
              </div>
              <DvButton variant="danger" size="sm" icon="fa-rotate-left" onClick={handleResetPackSettings}>
                {t('maintenance_reset_settings')}
              </DvButton>
            </div>
          </div>
        )}
      </GlassPanel>
    </div>
  );
}
