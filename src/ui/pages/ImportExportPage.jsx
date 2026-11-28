import React, { useState, useEffect } from 'react';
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

export default function ImportExportPage({ onBack, modpacks = [], fetchModpacks }) {
  const { t, lang } = useTranslation();
  const [activeTab, setActiveTab] = useState('import');

  const [importStatus, setImportStatus] = useState('idle');
  const [progressData, setProgressData] = useState({ stage: '', message: '', progress: 0, current: 0, total: 0 });
  const [errorMessage, setErrorMessage] = useState('');

  const [exportPackId, setExportPackId] = useState('');
  const [exportStatus, setExportStatus] = useState('idle');
  const [exportProgress, setExportProgress] = useState(0);
  const [exportError, setExportError] = useState('');
  const [searchQuery, setSearchQuery] = useState('');

  const selectedPack = modpacks.find(p => p.id === exportPackId);

  useEffect(() => {
    if (window.electronAPI?.onExportProgress) {
      window.electronAPI.onExportProgress((data) => {
        if (typeof data === 'number') setExportProgress(data);
        else if (data && typeof data.progress === 'number') setExportProgress(data.progress);
      });
    }
    if (window.electronAPI?.onImportProgress) {
      window.electronAPI.onImportProgress((data) => {
        setProgressData(data);
        if (data.stage === 'completed') {
          setImportStatus('success');
          if (fetchModpacks) fetchModpacks();
        }
      });
    }
  }, [fetchModpacks]);

  const handleStartImport = async (platform) => {
    if (!window.electronAPI?.importPackExtended) return;
    setImportStatus('processing');
    setProgressData({ stage: 'selecting', message: t('impexp_drop_zone_active'), progress: 2, current: 0, total: 0 });

    const result = await window.electronAPI.importPackExtended(platform);
    if (result.success) {
      setImportStatus('success');
      if (fetchModpacks) fetchModpacks();
    } else if (result.error === 'Отменено' || result.error === 'Canceled') {
      setImportStatus('idle');
    } else {
      setImportStatus('error');
      setErrorMessage(result.error || (lang === 'ru' ? 'Неизвестная ошибка импорта.' : 'Unknown import error.'));
    }
  };

  const handleStartExport = async () => {
    if (!exportPackId || !selectedPack) {
      setExportStatus('error');
      setExportError(t('impexp_error_empty'));
      return;
    }
    setExportProgress(0);
    setExportStatus('exporting');
    const result = await window.electronAPI.exportPackExtended(selectedPack);
    if (result.success) {
      setExportStatus('success');
    } else if (result.error === 'Отменено' || result.error === 'Canceled') {
      setExportStatus('idle');
    } else {
      setExportStatus('error');
      setExportError(result.error || (lang === 'ru' ? 'Не удалось экспортировать сборку.' : 'Failed to export pack.'));
    }
  };

  const filteredExportPacks = modpacks.filter(p =>
    p.name.toLowerCase().includes(searchQuery.trim().toLowerCase())
  );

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
                setActiveTab(tab);
                setImportStatus('idle');
                setExportStatus('idle');
              }}
              items={[
                { id: 'import', icon: 'fa-file-import', label: t('impexp_import_tab') },
                { id: 'export', icon: 'fa-file-export', label: t('impexp_export_tab') },
              ]}
            />
            <DvButton variant="secondary" size="sm" icon="fa-arrow-left" onClick={onBack}>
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
              <GlassPanel variant="glass" padding="28px" style={{ maxWidth: '480px', margin: '48px auto', display: 'flex', flexDirection: 'column', gap: '14px' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <span style={{ fontSize: '14px', fontWeight: 600, color: 'var(--dv-text-primary)' }}>
                    <i className="fa-solid fa-circle-notch fa-spin" style={{ marginRight: '8px', color: 'var(--dl-accent)' }} />
                    {progressData.message || (lang === 'ru' ? 'Импорт сборки...' : 'Importing pack...')}
                  </span>
                  <span className="dl-mono" style={{ fontSize: '12.5px', color: 'var(--dv-text-secondary)' }}>
                    {Math.round(progressData.progress || 0)}%
                  </span>
                </div>
                <div style={{ height: '5px', width: '100%', background: 'rgba(255,255,255,0.08)', borderRadius: '3px', overflow: 'hidden' }}>
                  <div style={{ height: '100%', width: `${Math.min(100, progressData.progress || 0)}%`, background: 'var(--dl-accent)', transition: 'width 0.2s linear' }} />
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
          <GlassPanel variant="glass" padding="18px" style={{ height: '100%', display: 'flex', flexDirection: 'column', gap: '14px' }}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: '12px' }}>
              <DvSearchInput value={searchQuery} onChange={setSearchQuery} placeholder={lang === 'ru' ? 'Поиск сборки...' : 'Search pack...'} width="240px" />
              <DvButton
                variant="primary"
                size="sm"
                icon="fa-file-export"
                disabled={!exportPackId || exportStatus === 'exporting'}
                loading={exportStatus === 'exporting'}
                onClick={handleStartExport}
              >
                {exportStatus === 'exporting'
                  ? `${lang === 'ru' ? 'Экспорт' : 'Exporting'} ${Math.round(exportProgress)}%`
                  : (lang === 'ru' ? 'Экспортировать выбранную' : 'Export selected')}
              </DvButton>
            </div>

            {exportStatus === 'success' && (
              <div style={{ fontSize: '12.5px', color: 'var(--dv-success)' }}>
                <i className="fa-solid fa-circle-check" style={{ marginRight: '6px' }} />
                {lang === 'ru' ? 'Экспорт сборки завершён.' : 'Pack export completed.'}
              </div>
            )}
            {exportStatus === 'error' && (
              <div style={{ fontSize: '12.5px', color: 'var(--dv-danger)' }}>
                <i className="fa-solid fa-triangle-exclamation" style={{ marginRight: '6px' }} />
                {exportError}
              </div>
            )}

            <div style={{ flex: 1, minHeight: 0, overflowY: 'auto', display: 'flex', flexDirection: 'column' }}>
              {filteredExportPacks.map(pack => {
                const selected = pack.id === exportPackId;
                return (
                  <button
                    key={pack.id}
                    type="button"
                    onClick={() => { setExportPackId(pack.id); setExportStatus('idle'); }}
                    style={{
                      width: '100%',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      padding: '10px 12px',
                      borderRadius: 'var(--dv-radius-md)',
                      border: 'none',
                      borderBottom: '1px solid var(--dl-border)',
                      background: selected ? 'var(--dl-accent-soft)' : 'transparent',
                      color: 'var(--dv-text-primary)',
                      cursor: 'pointer',
                      textAlign: 'left',
                    }}
                  >
                    <div>
                      <div style={{ fontSize: '13.5px', fontWeight: 600 }}>{pack.name}</div>
                      <div className="dl-mono" style={{ fontSize: '11.5px', color: 'var(--dv-text-muted)', marginTop: '2px' }}>
                        {pack.mcVersion} / {pack.loaderType}
                      </div>
                    </div>
                    {selected && <i className="fa-solid fa-check" style={{ color: 'var(--dl-accent)' }} />}
                  </button>
                );
              })}
            </div>
          </GlassPanel>
        )}
      </div>
    </div>
  );
}
