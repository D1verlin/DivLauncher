import React, { useState, useEffect, useRef } from 'react';
import { motion } from 'framer-motion';
import { useTranslation } from '../utils/i18n';
import { GlassPanel, SectionHeader, DvButton, Divider } from './dv';

function sanitizeOfficialId(raw) {
  const translitMap = {
    'а': 'a', 'б': 'b', 'в': 'v', 'г': 'g', 'д': 'd', 'е': 'e', 'ё': 'e', 'ж': 'zh',
    'з': 'z', 'и': 'i', 'й': 'y', 'к': 'k', 'л': 'l', 'м': 'm', 'н': 'n', 'о': 'o',
    'п': 'p', 'р': 'r', 'с': 's', 'т': 't', 'у': 'u', 'ф': 'f', 'х': 'h', 'ц': 'ts',
    'ч': 'ch', 'ш': 'sh', 'щ': 'sch', 'ъ': '', 'ы': 'y', 'ь': '', 'э': 'e', 'ю': 'yu', 'я': 'ya'
  };
  const lower = String(raw || '').trim().toLowerCase();
  let out = '';
  for (const ch of lower) {
    out += translitMap[ch] !== undefined ? translitMap[ch] : ch;
  }
  return out
    .replace(/[^a-z0-9_-]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^[-_]+|[-_]+$/g, '');
}

function formatBytes(bytes) {
  const n = Number(bytes) || 0;
  if (n <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB'];
  const idx = Math.min(units.length - 1, Math.floor(Math.log(n) / Math.log(1024)));
  const value = n / Math.pow(1024, idx);
  return `${value >= 100 ? Math.round(value) : value.toFixed(idx === 0 ? 0 : 1)} ${units[idx]}`;
}

function defaultOfficialIdForPack(pack) {
  if (!pack) return '';
  const fromName = sanitizeOfficialId(pack.name);
  if (fromName) return fromName;
  const rawId = String(pack.id || '').replace(/^custom[-_]/i, '').replace(/[-_]\d{10,}$/, '');
  return sanitizeOfficialId(rawId) || sanitizeOfficialId(pack.id) || 'modpack';
}

export default function PromotePackModal({ isOpen, pack, onClose, onSuccess }) {
  const { lang } = useTranslation();
  const isRu = lang === 'ru';

  const [step, setStep] = useState('idle'); // 'idle' | 'publishing' | 'success' | 'canceled' | 'error'
  const [officialId, setOfficialId] = useState('');
  const [packName, setPackName] = useState('');
  const [skipUnchanged, setSkipUnchanged] = useState(true);
  const [canceling, setCanceling] = useState(false);

  const [scanLoading, setScanLoading] = useState(false);
  const [scanEntries, setScanEntries] = useState([]);
  const [selectedEntries, setSelectedEntries] = useState(() => new Set());

  const [progress, setProgress] = useState({
    stage: 'scanning',
    percent: 0,
    current: 0,
    total: 0,
    currentFile: '',
    skippedCount: 0,
    text: ''
  });

  const [resultSummary, setResultSummary] = useState(null);
  const [errorMessage, setErrorMessage] = useState('');
  const [failedFiles, setFailedFiles] = useState([]);

  const unsubRef = useRef(null);

  useEffect(() => {
    if (isOpen && pack) {
      setOfficialId(defaultOfficialIdForPack(pack));
      setPackName(pack.name || '');
      setSkipUnchanged(true);
      setStep('idle');
      setCanceling(false);
      setResultSummary(null);
      setErrorMessage('');
      setFailedFiles([]);
      setProgress({ stage: 'scanning', percent: 0, current: 0, total: 0, currentFile: '', skippedCount: 0, text: '' });
    }
    if (!isOpen) {
      if (unsubRef.current) {
        unsubRef.current();
        unsubRef.current = null;
      }
      setStep('idle');
      setCanceling(false);
      setErrorMessage('');
      setFailedFiles([]);
      setResultSummary(null);
      setScanLoading(false);
      setScanEntries([]);
      setSelectedEntries(new Set());
    }
  }, [isOpen, pack]);

  // Scan top-level entries for Promote Picker when modal opens
  useEffect(() => {
    if (!isOpen || !pack || !window.electronAPI?.scanExportPack) {
      setScanEntries([]);
      setSelectedEntries(new Set());
      setScanLoading(false);
      return;
    }
    let cancelled = false;
    setScanLoading(true);
    setScanEntries([]);
    setSelectedEntries(new Set());

    window.electronAPI.scanExportPack(pack, { forPromote: true })
      .then((res) => {
        if (cancelled) return;
        if (res && res.success && Array.isArray(res.entries)) {
          setScanEntries(res.entries);
          setSelectedEntries(new Set(res.entries.filter((e) => e.defaultSelected).map((e) => e.name)));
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
  }, [isOpen, pack]);

  useEffect(() => {
    return () => {
      if (unsubRef.current) {
        unsubRef.current();
        unsubRef.current = null;
      }
    };
  }, []);

  if (!isOpen || !pack) return null;

  const isBusy = step === 'publishing';
  const cleanId = sanitizeOfficialId(officialId);

  const togglePromoteEntry = (name) => {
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
    setSelectedEntries(new Set(scanEntries.filter((e) => e.defaultSelected).map((e) => e.name)));
  };

  const handleSelectAllEntries = () => {
    setSelectedEntries(new Set(scanEntries.map((e) => e.name)));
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
  const canPublish = Boolean(cleanId && !scanLoading && selectedEntries.size > 0);

  const stageLabel = (stage) => {
    const labels = isRu
      ? {
          scanning: 'Сканирование и хэширование файлов',
          checking_remote: 'Проверка существующих файлов на R2',
          uploading_assets: 'Загрузка медиа-ресурсов',
          uploading_files: 'Загрузка файлов на R2',
          saving_manifests: 'Сохранение mods.json и files.json',
          updating_catalog: 'Обновление каталога modpacks.json',
          canceling: 'Отмена публикации...'
        }
      : {
          scanning: 'Scanning and hashing files',
          checking_remote: 'Checking existing files on R2',
          uploading_assets: 'Uploading media assets',
          uploading_files: 'Uploading files to R2',
          saving_manifests: 'Saving mods.json & files.json',
          updating_catalog: 'Updating modpacks.json catalog',
          canceling: 'Canceling publish...'
        };
    return labels[stage] || (isRu ? 'Публикация...' : 'Publishing...');
  };

  const handlePromote = async () => {
    if (!cleanId) {
      setErrorMessage(isRu ? 'Укажите корректный ID сборки (латиница, цифры, - или _)' : 'Please enter a valid official pack ID (a-z, 0-9, -, _)');
      setStep('error');
      return;
    }
    if (scanLoading || selectedEntries.size === 0) {
      return;
    }

    setStep('publishing');
    setCanceling(false);
    setErrorMessage('');
    setFailedFiles([]);
    setResultSummary(null);
    setProgress({
      stage: 'scanning',
      percent: 2,
      current: 0,
      total: 0,
      currentFile: '',
      skippedCount: 0,
      text: isRu ? 'Подготовка к публикации...' : 'Preparing file-based release...'
    });

    if (unsubRef.current) {
      unsubRef.current();
      unsubRef.current = null;
    }

    if (window.electronAPI?.onPromoteProgress) {
      unsubRef.current = window.electronAPI.onPromoteProgress((data) => {
        if (!data) return;
        setProgress((prev) => ({
          stage: data.stage || prev.stage,
          percent: typeof data.percent === 'number' ? data.percent : prev.percent,
          current: typeof data.current === 'number' ? data.current : prev.current,
          total: typeof data.total === 'number' ? data.total : prev.total,
          currentFile: data.currentFile !== undefined ? data.currentFile : prev.currentFile,
          skippedCount: typeof data.skippedCount === 'number' ? data.skippedCount : prev.skippedCount,
          text: data.text || prev.text
        }));
      });
    }

    try {
      const res = await window.electronAPI.promotePackToR2({
        packId: pack.id,
        officialId: cleanId,
        packName: packName.trim() || pack.name,
        skipUnchanged,
        selectedEntries: Array.from(selectedEntries)
      });

      if (res?.canceled) {
        setStep('canceled');
        return;
      }

      if (!res || !res.success) {
        setFailedFiles(Array.isArray(res?.failed) ? res.failed : []);
        throw new Error(res?.error || (isRu ? 'Не удалось опубликовать сборку' : 'Failed to publish pack'));
      }

      setProgress((prev) => ({ ...prev, percent: 100 }));
      setResultSummary(res);
      setStep('success');
      if (onSuccess) onSuccess(res.officialEntry || res);
    } catch (err) {
      console.error('Promotion error:', err);
      setErrorMessage(err.message);
      setStep('error');
    } finally {
      setCanceling(false);
      if (unsubRef.current) {
        unsubRef.current();
        unsubRef.current = null;
      }
    }
  };

  const handleCancel = async () => {
    if (!isBusy || canceling) return;
    setCanceling(true);
    try {
      await window.electronAPI.cancelPromote?.();
    } catch (err) {
      console.error('Cancel promote error:', err);
    }
  };

  const labelStyle = {
    display: 'block',
    fontSize: '12px',
    fontWeight: 600,
    color: 'var(--dv-text-secondary)',
    marginBottom: '6px'
  };

  const inputStyle = {
    width: '100%',
    padding: '9px 12px',
    borderRadius: '8px',
    border: '1px solid rgba(255,255,255,0.12)',
    background: 'rgba(0,0,0,0.28)',
    color: 'var(--dv-text-primary)',
    fontSize: '13px',
    outline: 'none',
    boxSizing: 'border-box'
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', height: '100%', width: '100%', minHeight: 0 }}>
      <SectionHeader
        title={isRu ? 'Публикация сборки' : 'Publish Modpack'}
        subtitle={
          isRu
            ? 'Пофайловая публикация в официальный каталог R2 (mods.json + files.json)'
            : 'File-based release to the official R2 catalog (mods.json + files.json)'
        }
        actions={
          !isBusy && (
            <DvButton variant="secondary" size="sm" icon="fa-arrow-left" onClick={onClose}>
              {isRu ? 'К сборкам' : 'Back to Builds'}
            </DvButton>
          )
        }
      />

      <div style={{ flex: 1, minHeight: 0, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '12px', overflowY: 'auto' }}>
        <GlassPanel variant="glass" padding="24px" style={{ width: '100%', maxWidth: '640px', maxHeight: '100%', display: 'flex', flexDirection: 'column', minHeight: 0 }}>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '12px' }}>
            <div style={{ minWidth: 0 }}>
              <div style={{ fontSize: '16px', fontWeight: 700, color: 'var(--dv-text-primary)' }}>
                {pack.name}
              </div>
              <div className="dl-mono" style={{ fontSize: '12px', color: 'var(--dv-text-secondary)', marginTop: '4px' }}>
                {pack.mcVersion} / {pack.loaderType}{pack.loaderVersion ? ` ${pack.loaderVersion}` : ''}
              </div>
            </div>
            <i className="fa-solid fa-cloud-arrow-up" style={{ fontSize: '20px', color: 'var(--dl-accent)' }} />
          </div>

          <Divider spacing={18} />

          {step === 'idle' && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '14px', minHeight: 0, flex: 1 }}>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '12px' }}>
                <div>
                  <label style={labelStyle}>
                    {isRu ? 'ID официальной сборки*' : 'Official Pack ID*'}
                  </label>
                  <input
                    type="text"
                    className="dl-mono"
                    value={officialId}
                    onChange={(e) => setOfficialId(e.target.value)}
                    placeholder="my-modpack"
                    style={inputStyle}
                  />
                  {cleanId && (
                    <div className="dl-mono" style={{ fontSize: '11px', color: 'var(--dv-text-muted)', marginTop: '4px' }}>
                      DivLauncher/{cleanId}/
                    </div>
                  )}
                </div>
                <div>
                  <label style={labelStyle}>
                    {isRu ? 'Название в каталоге' : 'Catalog Name'}
                  </label>
                  <input
                    type="text"
                    value={packName}
                    onChange={(e) => setPackName(e.target.value)}
                    placeholder={pack.name}
                    style={inputStyle}
                  />
                </div>
              </div>

              {/* File/folder checklist (same pattern as ImportExportPage) */}
              <div
                style={{
                  minHeight: 0,
                  flex: 1,
                  padding: '12px 14px',
                  borderRadius: 'var(--dv-radius-md)',
                  border: '1px solid var(--dl-border)',
                  background: 'rgba(255, 255, 255, 0.025)',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: '10px',
                }}
              >
                {/* Checklist header + quick actions */}
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: '8px' }}>
                  <span style={{ fontSize: '12.5px', fontWeight: 700, color: 'var(--dv-text-primary)' }}>
                    {isRu ? 'Что опубликовать' : 'What to publish'}
                  </span>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' }}>
                    <DvButton variant="ghost" size="sm" disabled={scanLoading || scanEntries.length === 0} onClick={handleSelectDefaultEntries}>
                      {isRu ? 'Стандартные' : 'Defaults'}
                    </DvButton>
                    <DvButton variant="ghost" size="sm" disabled={scanLoading || scanEntries.length === 0} onClick={handleSelectAllEntries}>
                      {isRu ? 'Выбрать все' : 'Select all'}
                    </DvButton>
                    <DvButton variant="ghost" size="sm" disabled={scanLoading || scanEntries.length === 0} onClick={handleDeselectAllEntries}>
                      {isRu ? 'Снять все' : 'Clear'}
                    </DvButton>
                  </div>
                </div>

                {/* Scrollable folder/file checklist */}
                <div
                  style={{
                    flex: 1,
                    minHeight: '110px',
                    maxHeight: '220px',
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
                      {isRu ? 'Сканирование файлов сборки...' : 'Scanning pack files...'}
                    </div>
                  ) : scanEntries.length === 0 ? (
                    <div style={{ padding: '24px 0', textAlign: 'center', fontSize: '12.5px', color: 'var(--dv-text-muted)' }}>
                      {isRu ? 'Папка сборки пуста или не содержит файлов для публикации.' : 'Pack folder is empty or has no publishable files.'}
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
                              onChange={() => togglePromoteEntry(entry.name)}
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
                                {entry.count} {isRu ? 'ф.' : 'f.'}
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
                    flexDirection: 'column',
                    gap: '4px',
                    paddingTop: '8px',
                    borderTop: '1px solid var(--dl-border)',
                    fontSize: '12px',
                    color: 'var(--dv-text-secondary)',
                  }}
                >
                  <span className="dl-mono" style={{ fontWeight: 600, color: selectedEntries.size === 0 ? 'var(--dv-danger)' : 'var(--dv-text-primary)' }}>
                    {isRu
                      ? `Итого выбрано: ${selectedFileCount} файлов / ${formatBytes(selectedTotalBytes)}`
                      : `Selected total: ${selectedFileCount} files / ${formatBytes(selectedTotalBytes)}`}
                  </span>
                  <span style={{ fontSize: '11px', color: 'var(--dv-text-muted)' }}>
                    {isRu
                      ? 'Локальные медиа сборки (иконка, фон, видео, логотип) загружаются в assets/ автоматически.'
                      : 'Local pack media (icon, background, video, logo) is uploaded to assets/ automatically.'}
                  </span>
                </div>
              </div>

              <label
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: '10px',
                  fontSize: '13px',
                  color: 'var(--dv-text-primary)',
                  cursor: 'pointer',
                  userSelect: 'none'
                }}
              >
                <input
                  type="checkbox"
                  checked={skipUnchanged}
                  onChange={(e) => setSkipUnchanged(e.target.checked)}
                  style={{ accentColor: 'var(--dl-accent)', cursor: 'pointer' }}
                />
                <span>
                  {isRu
                    ? 'Пропускать неизменённые файлы (по SHA-256 на R2)'
                    : 'Skip unchanged files (matching SHA-256 on R2)'}
                </span>
              </label>

              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '10px', marginTop: '2px' }}>
                <DvButton variant="ghost" onClick={onClose}>
                  {isRu ? 'Отмена' : 'Cancel'}
                </DvButton>
                <DvButton variant="primary" icon="fa-cloud-arrow-up" disabled={!canPublish} onClick={handlePromote}>
                  {isRu ? 'Опубликовать' : 'Publish'}
                </DvButton>
              </div>
            </div>
          )}

          {isBusy && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '12px', padding: '4px 0' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '12px' }}>
                <span style={{ fontSize: '13px', fontWeight: 600, color: 'var(--dv-text-primary)' }}>
                  <i className="fa-solid fa-circle-notch fa-spin" style={{ marginRight: '8px', color: 'var(--dl-accent)' }} />
                  {stageLabel(progress.stage)}
                </span>
                <span className="dl-mono" style={{ fontSize: '12px', color: 'var(--dv-text-secondary)' }}>
                  {progress.percent}%
                </span>
              </div>

              <div style={{ width: '100%', height: '6px', background: 'rgba(255,255,255,0.08)', borderRadius: '3px', overflow: 'hidden' }}>
                <motion.div
                  animate={{ width: `${progress.percent}%` }}
                  transition={{ duration: 0.2, ease: 'easeOut' }}
                  style={{ height: '100%', background: 'var(--dl-accent)', borderRadius: '3px' }}
                />
              </div>

              <div style={{ display: 'flex', justifyContent: 'space-between', gap: '8px', fontSize: '12px', color: 'var(--dv-text-secondary)' }}>
                <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', flex: 1 }}>
                  {progress.currentFile || progress.text}
                </span>
                {progress.total > 0 && (
                  <span className="dl-mono" style={{ flexShrink: 0 }}>
                    {progress.current}/{progress.total}
                  </span>
                )}
              </div>

              {progress.skippedCount > 0 && (
                <div style={{ fontSize: '11.5px', color: 'var(--dv-text-muted)' }}>
                  {isRu
                    ? `Пропущено без изменений: ${progress.skippedCount}`
                    : `Skipped unchanged: ${progress.skippedCount}`}
                </div>
              )}

              <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: '6px' }}>
                <DvButton variant="danger" size="sm" disabled={canceling} onClick={handleCancel}>
                  {canceling
                    ? (isRu ? 'Отмена...' : 'Canceling...')
                    : (isRu ? 'Отменить' : 'Cancel')}
                </DvButton>
              </div>
            </div>
          )}

          {step === 'success' && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '10px', color: 'var(--dv-success)', fontWeight: 700, fontSize: '14px' }}>
                <i className="fa-solid fa-circle-check" />
                <span>{isRu ? 'Сборка опубликована пофайлово' : 'Pack published via files'}</span>
              </div>
              <p style={{ color: 'var(--dv-text-secondary)', fontSize: '13px', margin: 0, lineHeight: 1.5 }}>
                {isRu
                  ? 'Сборка добавлена в официальный каталог с поддержкой инкрементальных обновлений и проверки целостности.'
                  : 'The pack is now in the official catalog with incremental updates and integrity checking enabled.'}
              </p>
              {resultSummary && (
                <div
                  className="dl-mono"
                  style={{
                    fontSize: '12px',
                    color: 'var(--dv-text-secondary)',
                    background: 'rgba(255,255,255,0.04)',
                    borderRadius: '8px',
                    padding: '10px 12px',
                    display: 'grid',
                    gridTemplateColumns: '1fr 1fr',
                    gap: '6px'
                  }}
                >
                  <div>ID: {resultSummary.officialId}</div>
                  <div>{isRu ? `Всего файлов: ${resultSummary.filesCount}` : `Total files: ${resultSummary.filesCount}`}</div>
                  <div>{isRu ? `Загружено: ${resultSummary.uploadedCount}` : `Uploaded: ${resultSummary.uploadedCount}`}</div>
                  <div>{isRu ? `Пропущено: ${resultSummary.skippedCount}` : `Skipped: ${resultSummary.skippedCount}`}</div>
                  <div>{isRu ? `Модов (mods.json): ${resultSummary.modsCount}` : `Mods (mods.json): ${resultSummary.modsCount}`}</div>
                </div>
              )}
              <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
                <DvButton variant="primary" onClick={onClose}>
                  {isRu ? 'Готово' : 'Done'}
                </DvButton>
              </div>
            </div>
          )}

          {step === 'canceled' && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '10px', color: 'var(--dv-warning)', fontWeight: 700, fontSize: '14px' }}>
                <i className="fa-solid fa-ban" />
                <span>{isRu ? 'Публикация отменена' : 'Publishing canceled'}</span>
              </div>
              <p style={{ color: 'var(--dv-text-secondary)', fontSize: '13px', margin: 0, lineHeight: 1.5 }}>
                {isRu
                  ? 'Манифесты mods.json, files.json и каталог modpacks.json не были изменены.'
                  : 'Manifests (mods.json, files.json) and modpacks.json were not modified.'}
              </p>
              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '8px' }}>
                <DvButton variant="ghost" onClick={onClose}>
                  {isRu ? 'Закрыть' : 'Close'}
                </DvButton>
                <DvButton variant="secondary" onClick={() => setStep('idle')}>
                  {isRu ? 'Назад' : 'Back'}
                </DvButton>
              </div>
            </div>
          )}

          {step === 'error' && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
              <div style={{ display: 'flex', alignItems: 'flex-start', gap: '10px' }}>
                <i className="fa-solid fa-triangle-exclamation" style={{ color: 'var(--dv-danger)', fontSize: '15px', marginTop: '2px' }} />
                <p style={{ color: 'var(--dv-danger)', fontSize: '13px', margin: 0, lineHeight: 1.45 }}>
                  {errorMessage}
                </p>
              </div>
              {failedFiles.length > 0 && (
                <div
                  className="dl-mono"
                  style={{
                    maxHeight: '120px',
                    overflowY: 'auto',
                    fontSize: '11.5px',
                    color: 'var(--dv-text-secondary)',
                    background: 'rgba(255,0,0,0.06)',
                    borderRadius: '8px',
                    padding: '8px 10px'
                  }}
                >
                  {failedFiles.slice(0, 15).map((f, idx) => (
                    <div key={idx} style={{ marginBottom: '3px' }}>
                      {f.path}: {f.error}
                    </div>
                  ))}
                  {failedFiles.length > 15 && (
                    <div>...+{failedFiles.length - 15}</div>
                  )}
                </div>
              )}
              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '8px' }}>
                <DvButton variant="ghost" onClick={onClose}>
                  {isRu ? 'Закрыть' : 'Close'}
                </DvButton>
                <DvButton variant="secondary" onClick={handlePromote}>
                  {isRu ? 'Повторить' : 'Retry'}
                </DvButton>
              </div>
            </div>
          )}
        </GlassPanel>
      </div>
    </div>
  );
}
