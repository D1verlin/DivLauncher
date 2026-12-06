import React, { useState, useEffect, useRef } from 'react';
import { useTranslation } from '../utils/i18n';
import { GlassPanel, SectionHeader, DvButton, DvSegmented, DvSearchInput } from '../components/dv';

import divlauncherIcon from '../assets/brands/divlauncher.png';
import curseforgeIcon from '../assets/brands/curseforge.png';
import modrinthIcon from '../assets/brands/modrinth.png';
import prismIcon from '../assets/brands/prism.png';
import multimcIcon from '../assets/brands/multimc.png';

const PLATFORMS = [
  { id: 'divlauncher', name: 'DivLauncher', ext: '.zip / .divpack', icon: divlauncherIcon },
  { id: 'curseforge',  name: 'CurseForge',  ext: '.zip',            icon: curseforgeIcon },
  { id: 'modrinth',    name: 'Modrinth',    ext: '.mrpack',         icon: modrinthIcon },
  { id: 'prism',       name: 'Prism',       ext: '.zip',            icon: prismIcon },
  { id: 'multimc',     name: 'MultiMC',     ext: '.zip',            icon: multimcIcon },
];

function formatBytes(bytes) {
  const n = Number(bytes) || 0;
  if (n <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB'];
  const idx = Math.min(units.length - 1, Math.floor(Math.log(n) / Math.log(1024)));
  const value = n / Math.pow(1024, idx);
  return `${value >= 100 ? Math.round(value) : value.toFixed(idx === 0 ? 0 : 1)} ${units[idx]}`;
}

function getExportStageLabel(stage, lang) {
  if (lang === 'ru') {
    switch (stage) {
      case 'hashing': return 'Хеширование модов...';
      case 'resolving_modrinth': return 'Поиск модов на Modrinth...';
      case 'archiving': return 'Архивация файлов...';
      case 'canceling': return 'Отмена экспорта...';
      default: return 'Экспорт сборки...';
    }
  }
  switch (stage) {
    case 'hashing': return 'Hashing mods...';
    case 'resolving_modrinth': return 'Resolving Modrinth links...';
    case 'archiving': return 'Archiving files...';
    case 'canceling': return 'Canceling export...';
    default: return 'Exporting modpack...';
  }
}

export default function ImportExportPage({
  onBack,
  modpacks = [],
  fetchModpacks,
  initialTab = 'import',
  initialExportPackId = '',
}) {
  const { t, lang } = useTranslation();
  const [activeTab, setActiveTab] = useState(initialTab || 'import');

  // Import states
  const [importStatus, setImportStatus] = useState('idle'); // 'idle' | 'processing' | 'success' | 'canceled' | 'error'
  const [importCanceling, setImportCanceling] = useState(false);
  const [progressData, setProgressData] = useState({ stage: '', text: '', message: '', percent: 0, progress: 0, current: 0, total: 0 });
  const [errorMessage, setErrorMessage] = useState('');
  const importStageRef = useRef('');
  const importCancelingRef = useRef(false);

  // Export states
  const [exportPackId, setExportPackId] = useState(initialExportPackId || '');
  const [exportStatus, setExportStatus] = useState('idle'); // 'idle' | 'exporting' | 'success' | 'canceled' | 'error'
  const [exportCanceling, setExportCanceling] = useState(false);
  const [exportProgressData, setExportProgressData] = useState({ stage: '', text: '', percent: 0, currentFile: '', current: 0, total: 0 });
  const [exportResultInfo, setExportResultInfo] = useState(null);
  const [exportError, setExportError] = useState('');
  const [searchQuery, setSearchQuery] = useState('');

  // Export options & scan
  const [smartExport, setSmartExport] = useState(true);
  const [scanLoading, setScanLoading] = useState(false);
  const [scanEntries, setScanEntries] = useState([]);
  const [selectedEntries, setSelectedEntries] = useState(() => new Set());

  const isBusy = importStatus === 'processing' || exportStatus === 'exporting';
  const selectedPack = modpacks.find(p => p.id === exportPackId);

  // Sync initial props when navigating from BuildsPage context menu
  useEffect(() => {
    if (!isBusy) {
      if (initialTab) setActiveTab(initialTab);
      if (initialExportPackId) setExportPackId(initialExportPackId);
    }
  }, [initialTab, initialExportPackId]); // eslint-disable-line react-hooks/exhaustive-deps

  // Subscribe to IPC progress channels with proper cleanup
  useEffect(() => {
    let unsubExport;
    let unsubImport;

    if (window.electronAPI?.onExportProgress) {
      unsubExport = window.electronAPI.onExportProgress((data) => {
        if (typeof data === 'number') {
          setExportProgressData(prev => ({ ...prev, percent: data }));
        } else if (data && typeof data === 'object') {
          const percent = typeof data.percent === 'number'
            ? data.percent
            : (typeof data.progress === 'number' ? data.progress : 0);
          setExportProgressData({
            stage: data.stage || 'archiving',
            text: data.text || data.message || '',
            percent,
            currentFile: data.currentFile || '',
            current: data.current || 0,
            total: data.total || 0,
          });
        }
      });
    }

    if (window.electronAPI?.onImportProgress) {
      unsubImport = window.electronAPI.onImportProgress((data) => {
        if (!data || typeof data !== 'object') return;
        const percent = typeof data.percent === 'number'
          ? data.percent
          : (typeof data.progress === 'number' ? data.progress : 0);
        importStageRef.current = data.stage || '';
        setProgressData({
          stage: data.stage || '',
          text: data.text || data.message || '',
          message: data.message || data.text || '',
          percent,
          progress: percent,
          current: data.current || 0,
          total: data.total || 0,
        });
        if (data.stage === 'completed') {
          setImportStatus('success');
          setImportCanceling(false);
          importCancelingRef.current = false;
          if (fetchModpacks) fetchModpacks();
        }
      });
    }

    return () => {
      if (typeof unsubExport === 'function') unsubExport();
      if (typeof unsubImport === 'function') unsubImport();
    };
  }, [fetchModpacks]);

  // Scan selected pack top-level entries on Export tab
  useEffect(() => {
    if (activeTab !== 'export' || !selectedPack || !window.electronAPI?.scanExportPack) {
      setScanEntries([]);
      setSelectedEntries(new Set());
      return;
    }
    let cancelled = false;
    setScanLoading(true);
    setScanEntries([]);
    setSelectedEntries(new Set());

    window.electronAPI.scanExportPack(selectedPack)
      .then((res) => {
        if (cancelled) return;
        if (res && res.success && Array.isArray(res.entries)) {
          setScanEntries(res.entries);
          setSelectedEntries(new Set(res.entries.filter(e => e.defaultSelected).map(e => e.name)));
        } else {
          setScanEntries([]);
          setSelectedEntries(new Set());
        }
      })
      .catch(() => {
        if (!cancelled) {
          setScanEntries([]);
          setSelectedEntries(new Set());
        }
      })
      .finally(() => {
        if (!cancelled) setScanLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [activeTab, selectedPack]);

  const handleStartImport = async (platform) => {
    if (!window.electronAPI?.importPackExtended || isBusy) return;
    setImportStatus('processing');
    setImportCanceling(false);
    importCancelingRef.current = false;
    importStageRef.current = 'selecting';
    setErrorMessage('');
    setProgressData({
      stage: 'selecting',
      text: t('impexp_drop_zone_active'),
      message: t('impexp_drop_zone_active'),
      percent: 2,
      progress: 2,
      current: 0,
      total: 0,
    });

    try {
      const result = await window.electronAPI.importPackExtended(platform);
      const wasCanceled = Boolean(
        result?.canceled ||
        result?.error === 'Отменено' ||
        result?.error === 'Canceled'
      );

      if (result?.success) {
        setImportStatus('success');
        if (fetchModpacks) fetchModpacks();
      } else if (wasCanceled) {
        if (importStageRef.current === 'selecting' && !importCancelingRef.current) {
          setImportStatus('idle');
        } else {
          setImportStatus('canceled');
        }
      } else {
        setImportStatus('error');
        setErrorMessage(result?.error || (lang === 'ru' ? 'Неизвестная ошибка импорта.' : 'Unknown import error.'));
      }
    } catch (err) {
      setImportStatus('error');
      setErrorMessage(err?.message || (lang === 'ru' ? 'Неизвестная ошибка импорта.' : 'Unknown import error.'));
    } finally {
      setImportCanceling(false);
      importCancelingRef.current = false;
    }
  };

  const handleCancelImport = async () => {
    if (!window.electronAPI?.cancelImport || importCanceling) return;
    setImportCanceling(true);
    importCancelingRef.current = true;
    setProgressData(prev => ({
      ...prev,
      stage: 'canceling',
      text: lang === 'ru' ? 'Отмена импорта и очистка...' : 'Canceling import and cleaning up...',
      message: lang === 'ru' ? 'Отмена импорта и очистка...' : 'Canceling import and cleaning up...',
    }));
    try {
      await window.electronAPI.cancelImport();
    } catch (_) {}
  };

  const handleStartExport = async () => {
    if (isBusy) return;
    if (!exportPackId || !selectedPack) {
      setExportStatus('error');
      setExportError(t('impexp_error_empty'));
      return;
    }

    const selectedList = Array.from(selectedEntries);
    if (selectedList.length === 0) {
      return;
    }

    const hasModrinthCandidate = selectedList.some((name) => {
      const lower = name.toLowerCase();
      return lower === 'mods' || lower === 'resourcepacks' || lower === 'shaderpacks';
    });

    setExportCanceling(false);
    setExportError('');
    setExportResultInfo(null);
    setExportProgressData({
      stage: smartExport && selectedPack.isCustom !== false && hasModrinthCandidate ? 'hashing' : 'archiving',
      text: lang === 'ru' ? 'Подготовка к экспорту...' : 'Preparing export...',
      percent: 0,
      currentFile: '',
      current: 0,
      total: 0,
    });
    setExportStatus('exporting');

    const exportOptions = {
      smartExport: Boolean(smartExport),
      selectedEntries: selectedList,
    };

    try {
      const result = await window.electronAPI.exportPackExtended(selectedPack, exportOptions);
      const wasCanceled = Boolean(
        result?.canceled ||
        result?.error === 'Отменено' ||
        result?.error === 'Canceled'
      );

      if (result?.success) {
        setExportResultInfo(result);
        setExportStatus('success');
      } else if (wasCanceled) {
        setExportStatus('canceled');
      } else {
        setExportStatus('error');
        setExportError(result?.error || (lang === 'ru' ? 'Не удалось экспортировать сборку.' : 'Failed to export pack.'));
      }
    } catch (err) {
      setExportStatus('error');
      setExportError(err?.message || (lang === 'ru' ? 'Не удалось экспортировать сборку.' : 'Failed to export pack.'));
    } finally {
      setExportCanceling(false);
    }
  };

  const handleCancelExport = async () => {
    if (!window.electronAPI?.cancelExport || exportCanceling) return;
    setExportCanceling(true);
    setExportProgressData(prev => ({
      ...prev,
      stage: 'canceling',
      text: lang === 'ru' ? 'Отмена экспорта...' : 'Canceling export...',
    }));
    try {
      await window.electronAPI.cancelExport();
    } catch (_) {}
  };

  const filteredExportPacks = modpacks.filter(p =>
    p.name.toLowerCase().includes(searchQuery.trim().toLowerCase())
  );

  const toggleExportEntry = (name) => {
    setSelectedEntries((prev) => {
      const next = new Set(prev);
      if (next.has(name)) {
        next.delete(name);
      } else {
        next.add(name);
      }
      return next;
    });
  };

  const handleSelectDefaultEntries = () => {
    setSelectedEntries(new Set(scanEntries.filter(e => e.defaultSelected).map(e => e.name)));
  };

  const handleSelectAllEntries = () => {
    setSelectedEntries(new Set(scanEntries.map(e => e.name)));
  };

  const handleDeselectAllEntries = () => {
    setSelectedEntries(new Set());
  };

  let selectedFileCount = 0;
  let selectedTotalBytes = 0;
  for (const entry of scanEntries) {
    if (selectedEntries.has(entry.name)) {
      selectedFileCount += entry.count || 0;
      selectedTotalBytes += entry.size || 0;
    }
  }
  const canStartExport = Boolean(exportPackId && selectedPack && !scanLoading && selectedEntries.size > 0);

  const importPercent = Math.min(100, Math.max(0, Math.round(progressData.percent ?? progressData.progress ?? 0)));
  const exportPercent = Math.min(100, Math.max(0, Math.round(exportProgressData.percent ?? 0)));

  return (
    <div style={{ display: 'flex', flexDirection: 'column', flex: 1, minHeight: 0, width: '100%' }}>
      <SectionHeader
        title={t('impexp_title')}
        actions={
          <>
            <DvSegmented
              size="sm"
              value={activeTab}
              onChange={(tab) => {
                if (isBusy) return;
                setActiveTab(tab);
                setImportStatus('idle');
                setExportStatus('idle');
              }}
              items={[
                { id: 'import', icon: 'fa-file-import', label: t('impexp_import_tab') },
                { id: 'export', icon: 'fa-file-export', label: t('impexp_export_tab') },
              ]}
            />
            <DvButton variant="secondary" size="sm" icon="fa-arrow-left" disabled={isBusy} onClick={onBack}>
              {lang === 'ru' ? 'К сборкам' : 'Back'}
            </DvButton>
          </>
        }
      />

      <div style={{ flex: 1, minHeight: 0 }}>
        {/* IMPORT TAB */}
        {activeTab === 'import' && (
          <>
            {importStatus === 'idle' && (
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(195px, 1fr))', gap: '14px' }}>
                {PLATFORMS.map(p => (
                  <dv-spotlight-card
                    key={p.id}
                    padding="md"
                    size="220"
                    onClick={() => handleStartImport(p.id)}
                    style={{ cursor: 'pointer' }}
                  >
                    <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '12px', textAlign: 'center' }}>
                      <img src={p.icon} alt={p.name} style={{ width: '48px', height: '48px', objectFit: 'contain' }} />
                      <div>
                        <div style={{ fontSize: '14px', fontWeight: 700, color: 'var(--dv-text-primary)' }}>{p.name}</div>
                        <div className="dl-mono" style={{ fontSize: '11.5px', color: 'var(--dv-text-muted)', marginTop: '3px' }}>{p.ext}</div>
                      </div>
                    </div>
                  </dv-spotlight-card>
                ))}
              </div>
            )}

            {importStatus === 'processing' && (
              <GlassPanel variant="glass" padding="28px" style={{ maxWidth: '500px', margin: '48px auto', display: 'flex', flexDirection: 'column', gap: '14px' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '12px' }}>
                  <span style={{ fontSize: '14px', fontWeight: 600, color: 'var(--dv-text-primary)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                    <i className="fa-solid fa-circle-notch fa-spin" style={{ marginRight: '8px', color: 'var(--dl-accent)' }} />
                    {progressData.text || progressData.message || (lang === 'ru' ? 'Импорт сборки...' : 'Importing pack...')}
                  </span>
                  <span className="dl-mono" style={{ fontSize: '12.5px', color: 'var(--dv-text-secondary)', flexShrink: 0 }}>
                    {importPercent}%
                  </span>
                </div>
                <div style={{ height: '5px', width: '100%', background: 'rgba(255,255,255,0.08)', borderRadius: '3px', overflow: 'hidden' }}>
                  <div style={{ height: '100%', width: `${importPercent}%`, background: 'var(--dl-accent)', transition: 'width 0.2s linear' }} />
                </div>
                {progressData.total > 0 && (
                  <div className="dl-mono" style={{ fontSize: '11.5px', color: 'var(--dv-text-muted)' }}>
                    {progressData.current} / {progressData.total}
                  </div>
                )}
                <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: '4px' }}>
                  <DvButton
                    variant="secondary"
                    size="sm"
                    icon="fa-xmark"
                    disabled={importCanceling || progressData.stage === 'selecting'}
                    loading={importCanceling}
                    onClick={handleCancelImport}
                  >
                    {importCanceling
                      ? (lang === 'ru' ? 'Отмена...' : 'Canceling...')
                      : (lang === 'ru' ? 'Отменить' : 'Cancel')}
                  </DvButton>
                </div>
              </GlassPanel>
            )}

            {importStatus === 'canceled' && (
              <GlassPanel variant="glass" padding="28px" style={{ maxWidth: '460px', margin: '48px auto', display: 'flex', flexDirection: 'column', gap: '14px' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '10px', color: 'var(--dv-text-secondary)', fontSize: '15px', fontWeight: 700 }}>
                  <i className="fa-solid fa-circle-info" />
                  <span>{lang === 'ru' ? 'Импорт отменён' : 'Import canceled'}</span>
                </div>
                <p style={{ fontSize: '13px', color: 'var(--dv-text-secondary)', margin: 0 }}>
                  {lang === 'ru' ? 'Временные файлы были удалены.' : 'Temporary files have been cleaned up.'}
                </p>
                <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
                  <DvButton variant="secondary" onClick={() => setImportStatus('idle')}>
                    {lang === 'ru' ? 'Вернуться' : 'Back'}
                  </DvButton>
                </div>
              </GlassPanel>
            )}

            {importStatus === 'success' && (
              <GlassPanel variant="glass" padding="28px" style={{ maxWidth: '460px', margin: '48px auto', display: 'flex', flexDirection: 'column', gap: '14px' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '10px', color: 'var(--dv-success)', fontSize: '15px', fontWeight: 700 }}>
                  <i className="fa-solid fa-circle-check" />
                  <span>{lang === 'ru' ? 'Сборка импортирована' : 'Modpack imported'}</span>
                </div>
                <p style={{ fontSize: '13px', color: 'var(--dv-text-secondary)', margin: 0 }}>
                  {lang === 'ru' ? 'Новая сборка появилась в вашем каталоге.' : 'The new pack is now available in your builds list.'}
                </p>
                <div style={{ display: 'flex', gap: '8px', justifyContent: 'flex-end' }}>
                  <DvButton variant="ghost" onClick={() => setImportStatus('idle')}>{lang === 'ru' ? 'Импортировать ещё' : 'Import another'}</DvButton>
                  <DvButton variant="primary" onClick={onBack}>{lang === 'ru' ? 'К сборкам' : 'Go to Builds'}</DvButton>
                </div>
              </GlassPanel>
            )}

            {importStatus === 'error' && (
              <GlassPanel variant="glass" padding="28px" style={{ maxWidth: '460px', margin: '48px auto', display: 'flex', flexDirection: 'column', gap: '14px' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '10px', color: 'var(--dv-danger)', fontSize: '15px', fontWeight: 700 }}>
                  <i className="fa-solid fa-triangle-exclamation" />
                  <span>{lang === 'ru' ? 'Ошибка импорта' : 'Import Error'}</span>
                </div>
                <p style={{ fontSize: '13px', color: 'var(--dv-text-secondary)', margin: 0 }}>{errorMessage}</p>
                <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
                  <DvButton variant="secondary" onClick={() => setImportStatus('idle')}>{lang === 'ru' ? 'Попробовать снова' : 'Try again'}</DvButton>
                </div>
              </GlassPanel>
            )}
          </>
        )}

        {/* EXPORT TAB */}
        {activeTab === 'export' && (
          exportStatus === 'exporting' ? (
            <GlassPanel variant="glass" padding="28px" style={{ maxWidth: '520px', margin: '48px auto', display: 'flex', flexDirection: 'column', gap: '14px' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '12px' }}>
                <span style={{ fontSize: '14px', fontWeight: 600, color: 'var(--dv-text-primary)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                  <i className="fa-solid fa-circle-notch fa-spin" style={{ marginRight: '8px', color: 'var(--dl-accent)' }} />
                  {exportProgressData.text || getExportStageLabel(exportProgressData.stage, lang)}
                </span>
                <span className="dl-mono" style={{ fontSize: '12.5px', color: 'var(--dv-text-secondary)', flexShrink: 0 }}>
                  {exportPercent}%
                </span>
              </div>
              <div style={{ height: '5px', width: '100%', background: 'rgba(255,255,255,0.08)', borderRadius: '3px', overflow: 'hidden' }}>
                <div style={{ height: '100%', width: `${exportPercent}%`, background: 'var(--dl-accent)', transition: 'width 0.2s linear' }} />
              </div>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '12px', minHeight: '18px' }}>
                <span className="dl-mono" style={{ fontSize: '11.5px', color: 'var(--dv-text-muted)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                  {exportProgressData.currentFile || (selectedPack ? selectedPack.name : '')}
                </span>
                {exportProgressData.total > 0 && (
                  <span className="dl-mono" style={{ fontSize: '11.5px', color: 'var(--dv-text-muted)', flexShrink: 0 }}>
                    {exportProgressData.current} / {exportProgressData.total}
                  </span>
                )}
              </div>
              <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: '4px' }}>
                <DvButton
                  variant="secondary"
                  size="sm"
                  icon="fa-xmark"
                  disabled={exportCanceling}
                  loading={exportCanceling}
                  onClick={handleCancelExport}
                >
                  {exportCanceling
                    ? (lang === 'ru' ? 'Отмена...' : 'Canceling...')
                    : (lang === 'ru' ? 'Отменить' : 'Cancel')}
                </DvButton>
              </div>
            </GlassPanel>
          ) : (
            <GlassPanel variant="glass" padding="18px" style={{ height: '100%', display: 'flex', flexDirection: 'column', gap: '12px', minHeight: 0 }}>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: '12px' }}>
                <DvSearchInput value={searchQuery} onChange={setSearchQuery} placeholder={lang === 'ru' ? 'Поиск сборки...' : 'Search pack...'} width="240px" />
                <DvButton
                  variant="primary"
                  size="sm"
                  icon="fa-file-export"
                  disabled={!canStartExport}
                  onClick={handleStartExport}
                >
                  {lang === 'ru' ? 'Экспортировать выбранную' : 'Export selected'}
                </DvButton>
              </div>

              {exportStatus === 'success' && (
                <div style={{ fontSize: '12.5px', color: 'var(--dv-success)', display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                  <i className="fa-solid fa-circle-check" />
                  <span>
                    {lang === 'ru' ? 'Экспорт сборки завершён.' : 'Pack export completed.'}
                    {exportResultInfo?.totalSize > 0 ? ` (${formatBytes(exportResultInfo.totalSize)})` : ''}
                    {exportResultInfo?.remoteCount > 0
                      ? (lang === 'ru'
                        ? ` · Ссылок Modrinth: ${exportResultInfo.remoteCount}`
                        : ` · Modrinth links: ${exportResultInfo.remoteCount}`)
                      : ''}
                    {exportResultInfo?.bundledCount > 0
                      ? (lang === 'ru'
                        ? ` · Файлов в архиве: ${exportResultInfo.bundledCount}`
                        : ` · Bundled files: ${exportResultInfo.bundledCount}`)
                      : ''}
                  </span>
                </div>
              )}
              {exportStatus === 'canceled' && (
                <div style={{ fontSize: '12.5px', color: 'var(--dv-text-secondary)', display: 'flex', alignItems: 'center', gap: '8px' }}>
                  <i className="fa-solid fa-circle-info" />
                  <span>{lang === 'ru' ? 'Экспорт отменён.' : 'Export canceled.'}</span>
                </div>
              )}
              {exportStatus === 'error' && (
                <div style={{ fontSize: '12.5px', color: 'var(--dv-danger)' }}>
                  <i className="fa-solid fa-triangle-exclamation" style={{ marginRight: '6px' }} />
                  {exportError}
                </div>
              )}

              <div style={{ flex: 1, minHeight: 0, display: 'grid', gridTemplateColumns: 'minmax(210px, 260px) 1fr', gap: '14px' }}>
                {/* Left column: Pack list */}
                <div
                  style={{
                    minHeight: 0,
                    overflowY: 'auto',
                    display: 'flex',
                    flexDirection: 'column',
                    borderRadius: 'var(--dv-radius-md)',
                    border: '1px solid var(--dl-border)',
                    background: 'rgba(255, 255, 255, 0.015)',
                  }}
                >
                  {filteredExportPacks.map(pack => {
                    const selected = pack.id === exportPackId;
                    return (
                      <button
                        key={pack.id}
                        type="button"
                        onClick={() => { setExportPackId(pack.id); setExportStatus('idle'); setExportResultInfo(null); }}
                        style={{
                          width: '100%',
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'space-between',
                          padding: '10px 12px',
                          border: 'none',
                          borderBottom: '1px solid var(--dl-border)',
                          background: selected ? 'var(--dl-accent-soft)' : 'transparent',
                          color: 'var(--dv-text-primary)',
                          cursor: 'pointer',
                          textAlign: 'left',
                        }}
                      >
                        <div style={{ minWidth: 0 }}>
                          <div style={{ fontSize: '13px', fontWeight: 600, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{pack.name}</div>
                          <div className="dl-mono" style={{ fontSize: '11px', color: 'var(--dv-text-muted)', marginTop: '2px' }}>
                            {pack.mcVersion} / {pack.loaderType}
                          </div>
                        </div>
                        {selected && <i className="fa-solid fa-check" style={{ color: 'var(--dl-accent)', flexShrink: 0, marginLeft: '8px' }} />}
                      </button>
                    );
                  })}
                </div>

                {/* Right column: Export options & per-folder/file checklist */}
                {selectedPack ? (
                  <div
                    style={{
                      minHeight: 0,
                      padding: '12px 14px',
                      borderRadius: 'var(--dv-radius-md)',
                      border: '1px solid var(--dl-border)',
                      background: 'rgba(255, 255, 255, 0.025)',
                      display: 'flex',
                      flexDirection: 'column',
                      gap: '10px',
                    }}
                  >
                    {/* Smart Export toggle */}
                    <div style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
                      <label style={{ display: 'flex', alignItems: 'center', gap: '8px', cursor: 'pointer', fontSize: '13px', fontWeight: 600, color: 'var(--dv-text-primary)' }}>
                        <input
                          type="checkbox"
                          checked={smartExport}
                          onChange={(e) => setSmartExport(e.target.checked)}
                          style={{ accentColor: 'var(--dl-accent)', cursor: 'pointer' }}
                        />
                        <span>
                          {lang === 'ru' ? 'Лёгкий экспорт (ссылки Modrinth)' : 'Smart Export (Modrinth links)'}
                        </span>
                      </label>
                      <div style={{ fontSize: '11.5px', color: 'var(--dv-text-muted)', lineHeight: 1.35 }}>
                        {smartExport
                          ? (lang === 'ru'
                            ? 'Моды с Modrinth будут заменены ссылками — итоговый архив получится намного меньше. Движок, кэши и логи исключаются автоматически.'
                            : 'Modrinth mods will be replaced with download links, making the archive much smaller. Engine, caches, and logs are excluded automatically.')
                          : (lang === 'ru'
                            ? 'Полный оффлайн-архив: все выбранные файлы упаковываются напрямую в ZIP.'
                            : 'Full offline archive: all selected files are bundled directly into the ZIP.')}
                      </div>
                    </div>

                    {/* Checklist header + quick actions */}
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: '8px', paddingTop: '2px', borderTop: '1px solid var(--dl-border)' }}>
                      <span style={{ fontSize: '12.5px', fontWeight: 700, color: 'var(--dv-text-primary)' }}>
                        {lang === 'ru' ? 'Что экспортировать' : 'What to export'}
                      </span>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' }}>
                        <DvButton variant="ghost" size="sm" disabled={scanLoading || scanEntries.length === 0} onClick={handleSelectDefaultEntries}>
                          {lang === 'ru' ? 'Стандартные' : 'Defaults'}
                        </DvButton>
                        <DvButton variant="ghost" size="sm" disabled={scanLoading || scanEntries.length === 0} onClick={handleSelectAllEntries}>
                          {lang === 'ru' ? 'Выбрать все' : 'Select all'}
                        </DvButton>
                        <DvButton variant="ghost" size="sm" disabled={scanLoading || scanEntries.length === 0} onClick={handleDeselectAllEntries}>
                          {lang === 'ru' ? 'Снять все' : 'Clear'}
                        </DvButton>
                      </div>
                    </div>

                    {/* Scrollable folder/file checklist */}
                    <div
                      style={{
                        flex: 1,
                        minHeight: 0,
                        overflowY: 'auto',
                        display: 'flex',
                        flexDirection: 'column',
                        gap: '4px',
                        paddingRight: '4px',
                      }}
                    >
                      {scanLoading ? (
                        <div style={{ padding: '24px 0', textAlign: 'center', fontSize: '12.5px', color: 'var(--dv-text-muted)' }}>
                          <i className="fa-solid fa-circle-notch fa-spin" style={{ marginRight: '8px', color: 'var(--dl-accent)' }} />
                          {lang === 'ru' ? 'Сканирование файлов сборки...' : 'Scanning pack files...'}
                        </div>
                      ) : scanEntries.length === 0 ? (
                        <div style={{ padding: '24px 0', textAlign: 'center', fontSize: '12.5px', color: 'var(--dv-text-muted)' }}>
                          {lang === 'ru' ? 'Папка сборки пуста или не содержит экспортируемых файлов.' : 'Pack folder is empty or has no exportable files.'}
                        </div>
                      ) : (
                        scanEntries.map((entry) => {
                          const checked = selectedEntries.has(entry.name);
                          return (
                            <label
                              key={entry.name}
                              style={{
                                display: 'flex',
                                alignItems: 'center',
                                justifyContent: 'space-between',
                                gap: '10px',
                                padding: '6px 10px',
                                borderRadius: 'var(--dv-radius-sm)',
                                border: '1px solid var(--dl-border)',
                                background: checked ? 'var(--dl-accent-soft)' : 'rgba(255, 255, 255, 0.015)',
                                cursor: 'pointer',
                                fontSize: '12.5px',
                                color: 'var(--dv-text-primary)',
                              }}
                            >
                              <span style={{ display: 'flex', alignItems: 'center', gap: '8px', minWidth: 0 }}>
                                <input
                                  type="checkbox"
                                  checked={checked}
                                  onChange={() => toggleExportEntry(entry.name)}
                                  style={{ accentColor: 'var(--dl-accent)', cursor: 'pointer', flexShrink: 0 }}
                                />
                                <i
                                  className={entry.isDir ? 'fa-solid fa-folder' : 'fa-regular fa-file'}
                                  style={{
                                    color: entry.isDir ? 'var(--dl-accent)' : 'var(--dv-text-muted)',
                                    width: '14px',
                                    textAlign: 'center',
                                    flexShrink: 0,
                                  }}
                                />
                                <span
                                  className="dl-mono"
                                  style={{
                                    overflow: 'hidden',
                                    textOverflow: 'ellipsis',
                                    whiteSpace: 'nowrap',
                                    fontWeight: checked ? 600 : 400,
                                  }}
                                >
                                  {entry.name}
                                </span>
                              </span>
                              <span
                                className="dl-mono"
                                style={{
                                  display: 'flex',
                                  alignItems: 'center',
                                  gap: '10px',
                                  fontSize: '11.5px',
                                  color: 'var(--dv-text-muted)',
                                  flexShrink: 0,
                                }}
                              >
                                {entry.isDir && (
                                  <span>
                                    {entry.count} {lang === 'ru' ? 'ф.' : 'f.'}
                                  </span>
                                )}
                                <span style={{ minWidth: '64px', textAlign: 'right', color: checked ? 'var(--dv-text-primary)' : 'var(--dv-text-muted)' }}>
                                  {formatBytes(entry.size)}
                                </span>
                              </span>
                            </label>
                          );
                        })
                      )}
                    </div>

                    {/* Live selected summary */}
                    <div
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        flexWrap: 'wrap',
                        gap: '8px',
                        paddingTop: '8px',
                        borderTop: '1px solid var(--dl-border)',
                        fontSize: '12px',
                        color: 'var(--dv-text-secondary)',
                      }}
                    >
                      <span className="dl-mono" style={{ fontWeight: 600, color: selectedEntries.size === 0 ? 'var(--dv-danger)' : 'var(--dv-text-primary)' }}>
                        {lang === 'ru'
                          ? `Итого выбрано: ${selectedFileCount} файлов / ${formatBytes(selectedTotalBytes)}`
                          : `Selected total: ${selectedFileCount} files / ${formatBytes(selectedTotalBytes)}`}
                      </span>
                      {smartExport && selectedEntries.size > 0 && (
                        <span style={{ fontSize: '11px', color: 'var(--dv-text-muted)' }}>
                          {lang === 'ru'
                            ? 'Моды Modrinth → ссылки (архив будет меньше)'
                            : 'Modrinth mods → links (smaller archive)'}
                        </span>
                      )}
                    </div>
                  </div>
                ) : (
                  <div
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      borderRadius: 'var(--dv-radius-md)',
                      border: '1px dashed var(--dl-border)',
                      color: 'var(--dv-text-muted)',
                      fontSize: '13px',
                      padding: '24px',
                      textAlign: 'center',
                    }}
                  >
                    {lang === 'ru'
                      ? 'Выберите сборку слева, чтобы настроить список файлов для экспорта.'
                      : 'Select a modpack on the left to choose files to export.'}
                  </div>
                )}
              </div>
            </GlassPanel>
          )
        )}
      </div>
    </div>
  );
}
