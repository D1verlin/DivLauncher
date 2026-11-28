import React, { useState, useEffect, useCallback } from 'react';
import { useTranslation } from '../utils/i18n';
import {
  GlassPanel,
  SectionHeader,
  DvButton,
  DvIconButton,
  DvSegmented,
} from '../components/dv';

function formatBytes(bytes) {
  if (!bytes && bytes !== 0) return '—';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function formatDate(dateStr) {
  if (!dateStr) return '—';
  return new Date(dateStr).toLocaleString('ru-RU', {
    day: '2-digit',
    month: '2-digit',
    year: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function fileNameFromUrl(url) {
  try {
    const u = new URL(url);
    return decodeURIComponent(u.pathname.split('/').pop());
  } catch {
    return url.split('/').pop();
  }
}

function deriveKeys(pack) {
  if (!pack.modsJsonUrl) return { modsKey: null, modsPrefix: null, rootPrefix: null, publicBase: null };
  try {
    const url = new URL(pack.modsJsonUrl);
    const modsKey = url.pathname.replace(/^\//, '');
    const dir = modsKey.replace(/\/[^/]+$/, '');
    const modsPrefix = `${dir}/mods/`;
    const rootPrefix = `${dir}/`;
    const publicBase = url.origin;
    return { modsKey, modsPrefix, rootPrefix, publicBase };
  } catch {
    return { modsKey: null, modsPrefix: null, rootPrefix: null, publicBase: null };
  }
}

function StatusBadge({ text, type = 'info' }) {
  const palette = {
    info: { bg: 'var(--dl-accent-soft)', border: 'var(--dl-accent-border)', color: 'var(--dl-accent)' },
    success: { bg: 'rgba(61, 214, 140, 0.14)', border: 'rgba(61, 214, 140, 0.35)', color: 'var(--dv-success)' },
    error: { bg: 'rgba(255, 85, 85, 0.14)', border: 'rgba(255, 85, 85, 0.35)', color: 'var(--dv-danger)' },
    warn: { bg: 'rgba(245, 166, 35, 0.14)', border: 'rgba(245, 166, 35, 0.35)', color: 'var(--dv-warning)' },
  };
  const c = palette[type] || palette.info;
  return (
    <span
      className="dl-mono"
      style={{
        background: c.bg,
        border: `1px solid ${c.border}`,
        color: c.color,
        padding: '3px 9px',
        borderRadius: 'var(--dv-radius-sm)',
        fontSize: '11px',
        fontWeight: 700,
        whiteSpace: 'nowrap',
      }}
    >
      {text}
    </span>
  );
}

function ErrorBanner({ msg, onClose }) {
  return (
    <GlassPanel
      variant="subtle"
      padding="10px 14px"
      style={{
        borderColor: 'rgba(255, 85, 85, 0.35)',
        display: 'flex',
        alignItems: 'center',
        gap: '10px',
        flexShrink: 0,
      }}
    >
      <i className="fa-solid fa-circle-exclamation" style={{ color: 'var(--dv-danger)', fontSize: '14px' }} />
      <span style={{ color: 'var(--dv-danger)', fontSize: '12.5px', fontWeight: 600, flex: 1 }}>{msg}</span>
      {onClose && (
        <button
          type="button"
          onClick={onClose}
          style={{ background: 'none', border: 'none', color: 'var(--dv-danger)', cursor: 'pointer', fontSize: '14px', padding: 0 }}
        >
          <i className="fa-solid fa-xmark" />
        </button>
      )}
    </GlassPanel>
  );
}

// ────────────────────────────────────────────────────────────
// Tab 1: Mods — driven by mods.json (array of URL strings)
// ────────────────────────────────────────────────────────────
function ModsTab({ modsKey, modsPrefix, publicBase }) {
  const { lang } = useTranslation();
  const isRu = lang === 'ru';
  const [urls, setUrls] = useState([]);
  const [r2Files, setR2Files] = useState({});
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [uploadPct, setUploadPct] = useState(0);
  const [error, setError] = useState('');
  const [successMsg, setSuccessMsg] = useState('');
  const [confirmDelete, setConfirmDelete] = useState(null);
  const [dragOver, setDragOver] = useState(false);

  const flash = (msg) => {
    setSuccessMsg(msg);
    setTimeout(() => setSuccessMsg(''), 3000);
  };

  const load = useCallback(async () => {
    if (!modsKey) return;
    setLoading(true);
    setError('');

    const [resJson, resFiles] = await Promise.all([
      window.electronAPI.r2GetModsJson(modsKey),
      modsPrefix ? window.electronAPI.r2ListFiles(modsPrefix) : Promise.resolve({ success: false }),
    ]);

    setLoading(false);

    if (!resJson.success) {
      setError(resJson.error || (isRu ? 'Ошибка загрузки mods.json' : 'Failed to load mods.json'));
      return;
    }

    const data = resJson.data;
    if (Array.isArray(data)) {
      setUrls(data.map(item => (typeof item === 'string' ? item : item.url || '')).filter(Boolean));
    } else {
      setUrls([]);
    }

    if (resFiles.success && resFiles.files) {
      const fileMap = {};
      for (const f of resFiles.files) fileMap[f.key] = f;
      setR2Files(fileMap);
    } else {
      setR2Files({});
    }
  }, [modsKey, modsPrefix, isRu]);

  useEffect(() => {
    load();
    const handler = (_, pct) => setUploadPct(pct);
    window.electronAPI.onR2UploadProgress(handler);
    return () => {
      window.electronAPI.removeAllListeners?.('r2-upload-progress');
    };
  }, [load]);

  const save = async (newUrls) => {
    if (!modsKey) return false;
    setSaving(true);
    const res = await window.electronAPI.r2SaveModsJson(modsKey, newUrls);
    setSaving(false);
    if (!res.success) setError(res.error || (isRu ? 'Ошибка сохранения' : 'Save error'));
    return res.success;
  };

  const doUploadMultiple = async (filePaths) => {
    if (!modsPrefix) {
      setError(isRu ? 'Не удалось определить путь модов на R2' : 'Failed to determine mods path on R2');
      return;
    }
    if (!filePaths || filePaths.length === 0) return;

    setUploading(true);
    setError('');
    const currentUrls = [...urls];
    let successCount = 0;

    for (let i = 0; i < filePaths.length; i++) {
      const path = filePaths[i];
      const fileName = path.split(/[\\/]/).pop();
      setUploadPct(0);
      setSuccessMsg(isRu ? `Загрузка (${i + 1}/${filePaths.length}): ${fileName}...` : `Uploading (${i + 1}/${filePaths.length}): ${fileName}...`);

      const res = await window.electronAPI.r2UploadFile(modsPrefix, path);
      if (res.canceled) break;
      if (!res.success) {
        setError(isRu ? `Ошибка загрузки "${fileName}": ${res.error || 'неизвестная ошибка'}` : `Upload error for "${fileName}": ${res.error || 'unknown error'}`);
        continue;
      }

      const newUrl = res.url || `${publicBase}/${res.key}`;
      if (!currentUrls.includes(newUrl)) {
        currentUrls.push(newUrl);
        successCount++;
      }
    }

    setUploading(false);
    setUploadPct(0);
    setSuccessMsg('');

    if (successCount > 0) {
      setUrls(currentUrls);
      const saved = await save(currentUrls);
      if (saved) {
        flash(isRu ? `Загружено модов: ${successCount}` : `Uploaded mods: ${successCount}`);
        load();
      }
    }
  };

  const handleSelectFiles = async () => {
    if (uploading || saving) return;
    const paths = await window.electronAPI.r2SelectMultipleFiles();
    if (paths && paths.length > 0) await doUploadMultiple(paths);
  };

  const handleDrop = async (e) => {
    e.preventDefault();
    e.stopPropagation();
    setDragOver(false);
    const paths = Array.from(e.dataTransfer.files)
      .map(f => (window.electronAPI.getPathForFile ? window.electronAPI.getPathForFile(f) : f.path))
      .filter(Boolean);
    if (paths.length > 0) await doUploadMultiple(paths);
  };

  const handleDelete = async (url) => {
    try {
      const u = new URL(url);
      const key = decodeURIComponent(u.pathname.replace(/^\//, ''));
      await window.electronAPI.r2DeleteFile(key);
    } catch {
      // ignore R2 deletion failure, still clean mods.json
    }
    const newUrls = urls.filter(u => u !== url);
    setUrls(newUrls);
    await save(newUrls);
    setConfirmDelete(null);
    flash(isRu ? 'Мод удалён' : 'Mod deleted');
    load();
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', height: '100%', minHeight: 0, gap: '12px' }}>
      <div
        onDragEnter={e => { e.preventDefault(); e.stopPropagation(); e.dataTransfer.dropEffect = 'copy'; setDragOver(true); }}
        onDragOver={e => { e.preventDefault(); e.stopPropagation(); e.dataTransfer.dropEffect = 'copy'; setDragOver(true); }}
        onDragLeave={e => { e.preventDefault(); e.stopPropagation(); setDragOver(false); }}
        onDrop={handleDrop}
        onClick={handleSelectFiles}
        className="dl-glass-subtle"
        style={{
          border: `1.5px dashed ${dragOver ? 'var(--dl-accent)' : 'var(--dl-border-strong)'}`,
          background: dragOver ? 'var(--dl-accent-soft)' : undefined,
          padding: '14px 16px',
          display: 'flex',
          alignItems: 'center',
          gap: '14px',
          cursor: uploading ? 'default' : 'pointer',
          flexShrink: 0,
        }}
      >
        <div style={{
          width: '40px',
          height: '40px',
          borderRadius: 'var(--dv-radius-md)',
          flexShrink: 0,
          background: 'var(--dl-accent-soft)',
          border: '1px solid var(--dl-accent-border)',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          color: 'var(--dl-accent)',
          pointerEvents: 'none',
        }}>
          <i className={`fa-solid ${uploading ? 'fa-circle-notch fa-spin' : 'fa-cloud-arrow-up'}`} style={{ fontSize: '16px' }} />
        </div>

        <div style={{ flex: 1, minWidth: 0, pointerEvents: 'none' }}>
          {uploading ? (
            <>
              <div style={{ fontWeight: 700, fontSize: '13px', color: 'var(--dv-text-primary)' }}>
                {isRu ? 'Загрузка файлов на R2...' : 'Uploading files to R2...'}
              </div>
              <div style={{ marginTop: '6px', width: '100%', height: '4px', background: 'rgba(255,255,255,0.08)', borderRadius: 'var(--dv-radius-full)', overflow: 'hidden' }}>
                <div style={{ height: '100%', width: `${uploadPct}%`, background: 'var(--dl-accent)', transition: 'width 160ms linear' }} />
              </div>
              <div className="dl-mono" style={{ marginTop: '4px', fontSize: '11px', color: 'var(--dl-accent)', fontWeight: 700 }}>
                {uploadPct}%
              </div>
            </>
          ) : (
            <>
              <div style={{ fontWeight: 700, fontSize: '13px', color: 'var(--dv-text-primary)' }}>
                {isRu ? 'Перетащите .jar файлы сюда или нажмите для выбора' : 'Drag .jar files here or click to select'}
              </div>
              <div style={{ marginTop: '3px', fontSize: '11.5px', color: 'var(--dv-text-muted)' }}>
                {isRu ? 'Файлы загрузятся в ' : 'Upload target: '}
                <code className="dl-mono" style={{ color: 'var(--dl-accent)', fontSize: '11px' }}>{modsPrefix}</code>
                {isRu ? ' и добавятся в mods.json' : ' + auto-register in mods.json'}
              </div>
            </>
          )}
        </div>

        {successMsg && <StatusBadge text={successMsg} type="success" />}
        {saving && !uploading && <StatusBadge text={isRu ? 'Сохранение...' : 'Saving...'} type="warn" />}
      </div>

      {error && <ErrorBanner msg={error} onClose={() => setError('')} />}

      <div style={{ flex: 1, minHeight: 0, overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: '6px', paddingRight: '4px' }}>
        {loading ? (
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', height: '100%', gap: '10px', color: 'var(--dv-text-secondary)' }}>
            <i className="fa-solid fa-circle-notch fa-spin" style={{ color: 'var(--dl-accent)' }} />
            <span style={{ fontSize: '13px' }}>{isRu ? 'Загрузка модов...' : 'Loading mods...'}</span>
          </div>
        ) : urls.length === 0 ? (
          <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', height: '100%', gap: '8px', color: 'var(--dv-text-muted)' }}>
            <i className="fa-solid fa-box-open" style={{ fontSize: '28px' }} />
            <span style={{ fontSize: '13px' }}>{isRu ? 'Список модов пуст' : 'Mod list is empty'}</span>
          </div>
        ) : (
          urls.map((url) => {
            const name = fileNameFromUrl(url);
            let s3Key = '';
            try {
              const u = new URL(url);
              s3Key = decodeURIComponent(u.pathname.replace(/^\//, ''));
            } catch {}

            const meta = s3Key ? r2Files[s3Key] : null;

            return (
              <div
                key={url}
                className="dl-glass-subtle"
                style={{ display: 'flex', alignItems: 'center', gap: '10px', padding: '9px 12px' }}
              >
                <div style={{
                  width: '32px',
                  height: '32px',
                  borderRadius: 'var(--dv-radius-sm)',
                  flexShrink: 0,
                  background: meta ? 'var(--dl-accent-soft)' : 'rgba(245,166,35,0.12)',
                  border: `1px solid ${meta ? 'var(--dl-accent-border)' : 'rgba(245,166,35,0.35)'}`,
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                }}>
                  <i className="fa-solid fa-cube" style={{ color: meta ? 'var(--dl-accent)' : 'var(--dv-warning)', fontSize: '13px' }} />
                </div>

                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ fontWeight: 600, fontSize: '12.5px', color: 'var(--dv-text-primary)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                    {name}
                  </div>
                  <div className="dl-mono" style={{ marginTop: '2px', fontSize: '10.5px', color: meta ? 'var(--dv-text-muted)' : 'var(--dv-warning)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                    {meta
                      ? `${formatBytes(meta.size)} · ${formatDate(meta.lastModified)}`
                      : (isRu ? 'Нет файла на R2 (только ссылка в mods.json)' : 'Missing on R2 (only listed in mods.json)')}
                  </div>
                </div>

                {confirmDelete === url ? (
                  <div style={{ display: 'flex', gap: '6px', alignItems: 'center', flexShrink: 0 }}>
                    <DvButton variant="danger" size="sm" onClick={() => handleDelete(url)}>
                      {isRu ? 'Удалить' : 'Delete'}
                    </DvButton>
                    <DvButton variant="ghost" size="sm" onClick={() => setConfirmDelete(null)}>
                      {isRu ? 'Нет' : 'Cancel'}
                    </DvButton>
                  </div>
                ) : (
                  <DvIconButton
                    icon="fa-trash-can"
                    label={isRu ? 'Удалить мод' : 'Delete mod'}
                    danger
                    size={28}
                    onClick={() => setConfirmDelete(url)}
                  />
                )}
              </div>
            );
          })
        )}
      </div>

      {!loading && urls.length > 0 && (
        <div style={{ display: 'flex', alignItems: 'center', gap: '10px', paddingTop: '10px', borderTop: '1px solid var(--dl-border)', flexShrink: 0 }}>
          <StatusBadge text={isRu ? `${urls.length} модов` : `${urls.length} mods`} type="info" />
          <div style={{ marginLeft: 'auto' }}>
            <DvButton variant="secondary" size="sm" icon="fa-arrows-rotate" onClick={load}>
              {isRu ? 'Обновить' : 'Refresh'}
            </DvButton>
          </div>
        </div>
      )}
    </div>
  );
}

// ────────────────────────────────────────────────────────────
// Tab 2: mods.json raw/structured editor
// ────────────────────────────────────────────────────────────
function ModsJsonTab({ modsKey, publicBase, modsPrefix }) {
  const { lang } = useTranslation();
  const isRu = lang === 'ru';
  const [raw, setRaw] = useState('');
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState('');
  const [parseError, setParseError] = useState('');
  const [parsed, setParsed] = useState(null);
  const [viewMode, setViewMode] = useState('list');
  const [newUrl, setNewUrl] = useState('');

  function tryParse(text) {
    try {
      setParsed(JSON.parse(text));
      setParseError('');
    } catch (e) {
      setParsed(null);
      setParseError(e.message);
    }
  }

  const load = useCallback(async () => {
    if (!modsKey) return;
    setLoading(true);
    setError('');
    const res = await window.electronAPI.r2GetModsJson(modsKey);
    setLoading(false);
    if (!res.success) {
      setError(res.error || (isRu ? 'Ошибка загрузки' : 'Load error'));
      return;
    }
    const txt = typeof res.data === 'string' ? res.data : JSON.stringify(res.data, null, 2);
    setRaw(txt);
    tryParse(txt);
  }, [modsKey, isRu]);

  useEffect(() => {
    load();
  }, [load]);

  const handleRawChange = (val) => {
    setRaw(val);
    tryParse(val);
    setSaved(false);
  };

  const handleSave = async () => {
    if (parseError) return;
    setSaving(true);
    setError('');
    let content;
    try {
      content = JSON.parse(raw);
    } catch {
      setError(isRu ? 'Невалидный JSON' : 'Invalid JSON');
      setSaving(false);
      return;
    }
    const res = await window.electronAPI.r2SaveModsJson(modsKey, content);
    setSaving(false);
    if (res.success) {
      setSaved(true);
      setTimeout(() => setSaved(false), 3000);
    } else {
      setError(res.error || (isRu ? 'Ошибка сохранения' : 'Save error'));
    }
  };

  const urlList = Array.isArray(parsed)
    ? parsed.map(x => (typeof x === 'string' ? x : (x.url || ''))).filter(Boolean)
    : [];

  const addUrl = () => {
    const trimmed = newUrl.trim();
    if (!trimmed) return;
    const newList = [...urlList, trimmed];
    const txt = JSON.stringify(newList, null, 2);
    setRaw(txt);
    tryParse(txt);
    setSaved(false);
    setNewUrl('');
  };

  const removeUrl = (idx) => {
    const newList = urlList.filter((_, i) => i !== idx);
    const txt = JSON.stringify(newList, null, 2);
    setRaw(txt);
    tryParse(txt);
    setSaved(false);
  };

  const updateUrl = (idx, val) => {
    const newList = urlList.map((u, i) => (i === idx ? val : u));
    const txt = JSON.stringify(newList, null, 2);
    setRaw(txt);
    tryParse(txt);
    setSaved(false);
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', height: '100%', minHeight: 0, gap: '10px' }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexShrink: 0, flexWrap: 'wrap' }}>
        <code className="dl-mono" style={{ fontSize: '11px', color: 'var(--dv-text-muted)', background: 'var(--dv-surface)', border: '1px solid var(--dl-border)', padding: '5px 10px', borderRadius: 'var(--dv-radius-sm)', flex: 1, minWidth: '160px', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
          {modsKey}
        </code>

        <DvSegmented
          size="sm"
          value={viewMode}
          onChange={setViewMode}
          items={[
            { id: 'list', label: isRu ? 'Список' : 'List', icon: 'fa-list' },
            { id: 'raw', label: 'JSON', icon: 'fa-code' },
          ]}
        />

        {parseError && <StatusBadge text={isRu ? 'Ошибка JSON' : 'JSON Error'} type="error" />}
        {saved && <StatusBadge text={isRu ? 'Сохранено' : 'Saved'} type="success" />}

        <DvButton variant="primary" size="sm" icon="fa-floppy-disk" loading={saving} disabled={!!parseError} onClick={handleSave}>
          {isRu ? 'Сохранить' : 'Save'}
        </DvButton>
      </div>

      {error && <ErrorBanner msg={error} onClose={() => setError('')} />}

      {loading ? (
        <div style={{ flex: 1, display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '10px', color: 'var(--dv-text-secondary)' }}>
          <i className="fa-solid fa-circle-notch fa-spin" style={{ color: 'var(--dl-accent)' }} />
          <span style={{ fontSize: '13px' }}>{isRu ? 'Загрузка mods.json...' : 'Loading mods.json...'}</span>
        </div>
      ) : viewMode === 'raw' ? (
        <div style={{ flex: 1, minHeight: 0, position: 'relative', display: 'flex', flexDirection: 'column' }}>
          <textarea
            value={raw}
            onChange={e => handleRawChange(e.target.value)}
            spellCheck={false}
            className="dl-mono"
            style={{
              flex: 1,
              width: '100%',
              color: parseError ? 'var(--dv-danger)' : 'var(--dv-text-primary)',
              borderColor: parseError ? 'rgba(255,85,85,0.5)' : undefined,
              fontSize: '12px',
              lineHeight: 1.65,
              resize: 'none',
            }}
          />
          {parseError && (
            <div className="dl-glass-elevated dl-mono" style={{ position: 'absolute', bottom: '10px', right: '12px', borderColor: 'rgba(255,85,85,0.4)', borderRadius: 'var(--dv-radius-sm)', padding: '4px 10px', color: 'var(--dv-danger)', fontSize: '11px' }}>
              {parseError}
            </div>
          )}
        </div>
      ) : (
        <div style={{ flex: 1, minHeight: 0, overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: '6px', paddingRight: '4px' }}>
          <div style={{ display: 'flex', gap: '6px', flexShrink: 0, marginBottom: '4px' }}>
            <input
              value={newUrl}
              onChange={e => setNewUrl(e.target.value)}
              onKeyDown={e => e.key === 'Enter' && addUrl()}
              placeholder={`${publicBase || 'https://mc.diverlin.ru'}/${modsPrefix || ''}${isRu ? 'имя_мода' : 'mod_name'}.jar`}
              className="dl-mono"
              style={{ flex: 1, fontSize: '12px' }}
            />
            <DvButton variant="secondary" size="sm" icon="fa-plus" disabled={!newUrl.trim()} onClick={addUrl}>
              {isRu ? 'Добавить' : 'Add'}
            </DvButton>
          </div>

          {urlList.length === 0 ? (
            <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', height: '100%', gap: '8px', color: 'var(--dv-text-muted)' }}>
              <i className="fa-solid fa-file-code" style={{ fontSize: '28px' }} />
              <span style={{ fontSize: '13px' }}>{isRu ? 'mods.json пуст' : 'mods.json is empty'}</span>
            </div>
          ) : urlList.map((url, idx) => (
            <div key={idx} style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
              <span className="dl-mono" style={{ width: '26px', textAlign: 'right', fontSize: '11px', color: 'var(--dv-text-muted)', flexShrink: 0 }}>
                {idx + 1}
              </span>
              <input
                value={url}
                onChange={e => updateUrl(idx, e.target.value)}
                className="dl-mono"
                style={{ flex: 1, fontSize: '11.5px', minWidth: 0 }}
              />
              <DvIconButton icon="fa-trash-can" label={isRu ? 'Удалить строку' : 'Remove'} danger size={28} onClick={() => removeUrl(idx)} />
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

// ────────────────────────────────────────────────────────────
// Tab 3: Generic R2 file browser
// ────────────────────────────────────────────────────────────
function FileBrowserTab({ rootPrefix }) {
  const { lang } = useTranslation();
  const isRu = lang === 'ru';
  const [prefix, setPrefix] = useState(rootPrefix || '');
  const [files, setFiles] = useState([]);
  const [folders, setFolders] = useState([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [uploading, setUploading] = useState(false);
  const [uploadPct, setUploadPct] = useState(0);
  const [successMsg, setSuccessMsg] = useState('');
  const [confirmDelete, setConfirmDelete] = useState(null);
  const [deletingKey, setDeletingKey] = useState(null);
  const [dragOver, setDragOver] = useState(false);

  const flash = (msg) => {
    setSuccessMsg(msg);
    setTimeout(() => setSuccessMsg(''), 3000);
  };

  const load = useCallback(async (p) => {
    const target = (p !== undefined ? p : prefix) || rootPrefix || '';
    setLoading(true);
    setError('');
    const res = await window.electronAPI.r2ListFiles(target);
    setLoading(false);
    if (res.success) {
      setFiles(res.files || []);
      setFolders(res.folders || []);
    } else {
      setError(res.error || (isRu ? 'Ошибка получения списка файлов' : 'Failed to list files'));
    }
  }, [prefix, rootPrefix, isRu]);

  useEffect(() => {
    setPrefix(rootPrefix || '');
    load(rootPrefix || '');
    const handler = (_, pct) => setUploadPct(pct);
    window.electronAPI.onR2UploadProgress(handler);
    return () => {
      window.electronAPI.removeAllListeners?.('r2-upload-progress');
    };
  }, [rootPrefix]);

  const navigate = (newPrefix) => {
    setPrefix(newPrefix);
    load(newPrefix);
  };

  const goUp = () => {
    const parts = prefix.replace(/\/$/, '').split('/');
    parts.pop();
    const up = parts.length ? `${parts.join('/')}/` : '';
    navigate(up || rootPrefix);
  };

  const doUploadMultiple = async (filePaths) => {
    if (!filePaths || filePaths.length === 0) return;
    setUploading(true);
    setError('');
    let successCount = 0;

    for (let i = 0; i < filePaths.length; i++) {
      const path = filePaths[i];
      const fileName = path.split(/[\\/]/).pop();
      setUploadPct(0);
      setSuccessMsg(isRu ? `Загрузка (${i + 1}/${filePaths.length}): ${fileName}...` : `Uploading (${i + 1}/${filePaths.length}): ${fileName}...`);

      const res = await window.electronAPI.r2UploadFile(prefix, path);
      if (res.canceled) break;
      if (res.success) successCount++;
      else setError(isRu ? `Ошибка загрузки "${fileName}": ${res.error || 'неизвестная ошибка'}` : `Upload error for "${fileName}": ${res.error || 'unknown error'}`);
    }

    setUploading(false);
    setUploadPct(0);
    setSuccessMsg('');
    if (successCount > 0) {
      flash(isRu ? `Загружено файлов: ${successCount}` : `Uploaded files: ${successCount}`);
      load(prefix);
    }
  };

  const handleSelectFiles = async () => {
    if (uploading) return;
    const paths = await window.electronAPI.r2SelectMultipleFiles();
    if (paths && paths.length > 0) await doUploadMultiple(paths);
  };

  const handleDrop = async (e) => {
    e.preventDefault();
    e.stopPropagation();
    setDragOver(false);
    if (uploading) return;
    const paths = Array.from(e.dataTransfer.files)
      .map(f => (window.electronAPI.getPathForFile ? window.electronAPI.getPathForFile(f) : f.path))
      .filter(Boolean);
    if (paths.length > 0) await doUploadMultiple(paths);
  };

  const handleDelete = async (key) => {
    setDeletingKey(key);
    const res = await window.electronAPI.r2DeleteFile(key);
    setDeletingKey(null);
    setConfirmDelete(null);
    if (res.success) load(prefix);
    else setError(res.error || (isRu ? 'Ошибка удаления' : 'Delete error'));
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', height: '100%', minHeight: 0, gap: '10px' }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexShrink: 0 }}>
        <DvIconButton icon="fa-arrow-left" label={isRu ? 'Наверх' : 'Up'} variant="secondary" size={32} disabled={prefix === rootPrefix} onClick={goUp} />
        <code className="dl-mono" style={{ flex: 1, background: 'var(--dv-surface)', border: '1px solid var(--dl-border)', borderRadius: 'var(--dv-radius-sm)', padding: '6px 10px', fontSize: '11.5px', color: 'var(--dv-text-secondary)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
          /{prefix}
        </code>
        {successMsg && <StatusBadge text={successMsg} type="success" />}
        <DvButton variant="primary" size="sm" icon="fa-cloud-arrow-up" loading={uploading} onClick={handleSelectFiles}>
          {uploading ? `${uploadPct}%` : (isRu ? 'Загрузить' : 'Upload')}
        </DvButton>
      </div>

      {error && <ErrorBanner msg={error} onClose={() => setError('')} />}

      <div
        onDragEnter={e => { e.preventDefault(); e.stopPropagation(); e.dataTransfer.dropEffect = 'copy'; setDragOver(true); }}
        onDragOver={e => { e.preventDefault(); e.stopPropagation(); e.dataTransfer.dropEffect = 'copy'; setDragOver(true); }}
        onDragLeave={e => { e.preventDefault(); e.stopPropagation(); setDragOver(false); }}
        onDrop={handleDrop}
        style={{
          flex: 1,
          minHeight: 0,
          overflowY: 'auto',
          display: 'flex',
          flexDirection: 'column',
          gap: '6px',
          paddingRight: '4px',
          border: dragOver ? '1.5px dashed var(--dl-accent)' : '1.5px dashed transparent',
          borderRadius: 'var(--dv-radius-md)',
        }}
      >
        {loading ? (
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', height: '100%', gap: '10px', color: 'var(--dv-text-secondary)' }}>
            <i className="fa-solid fa-circle-notch fa-spin" style={{ color: 'var(--dl-accent)' }} />
            <span style={{ fontSize: '13px' }}>{isRu ? 'Загрузка...' : 'Loading...'}</span>
          </div>
        ) : folders.length === 0 && files.length === 0 ? (
          <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', height: '100%', gap: '8px', color: 'var(--dv-text-muted)' }}>
            <i className="fa-solid fa-folder-open" style={{ fontSize: '28px' }} />
            <span style={{ fontSize: '13px' }}>{isRu ? 'Папка пуста' : 'Folder is empty'}</span>
          </div>
        ) : (
          <>
            {folders.map((folder) => (
              <div
                key={folder.key}
                onClick={() => navigate(folder.key)}
                className="dl-glass-subtle"
                style={{ display: 'flex', alignItems: 'center', gap: '10px', padding: '9px 12px', cursor: 'pointer' }}
              >
                <i className="fa-solid fa-folder" style={{ color: 'var(--dv-warning)', fontSize: '15px' }} />
                <span style={{ fontWeight: 600, fontSize: '12.5px', color: 'var(--dv-text-primary)', flex: 1 }}>{folder.name}/</span>
                <i className="fa-solid fa-chevron-right" style={{ color: 'var(--dv-text-muted)', fontSize: '11px' }} />
              </div>
            ))}

            {files.map((file) => (
              <div
                key={file.key}
                className="dl-glass-subtle"
                style={{ display: 'flex', alignItems: 'center', gap: '10px', padding: '9px 12px' }}
              >
                <i className="fa-solid fa-file" style={{ color: 'var(--dv-text-muted)', fontSize: '13px' }} />
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ fontWeight: 600, fontSize: '12.5px', color: 'var(--dv-text-primary)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                    {file.name}
                  </div>
                  <div className="dl-mono" style={{ fontSize: '10.5px', color: 'var(--dv-text-muted)' }}>
                    {formatBytes(file.size)} · {formatDate(file.lastModified)}
                  </div>
                </div>

                {confirmDelete === file.key ? (
                  <div style={{ display: 'flex', gap: '6px', alignItems: 'center' }}>
                    <DvButton variant="danger" size="sm" loading={deletingKey === file.key} onClick={() => handleDelete(file.key)}>
                      {isRu ? 'Удалить' : 'Delete'}
                    </DvButton>
                    <DvButton variant="ghost" size="sm" onClick={() => setConfirmDelete(null)}>
                      {isRu ? 'Нет' : 'Cancel'}
                    </DvButton>
                  </div>
                ) : (
                  <DvIconButton icon="fa-trash-can" label={isRu ? 'Удалить' : 'Delete'} danger size={28} onClick={() => setConfirmDelete(file.key)} />
                )}
              </div>
            ))}
          </>
        )}
      </div>
    </div>
  );
}

// ────────────────────────────────────────────────────────────
// Root component
// ────────────────────────────────────────────────────────────
export default function OfficialBuildManagerPage({ currentPack, onBack }) {
  const { lang } = useTranslation();
  const isRu = lang === 'ru';
  const [tab, setTab] = useState('mods');
  const { modsKey, modsPrefix, rootPrefix, publicBase } = deriveKeys(currentPack);
  const noUrl = !currentPack.modsJsonUrl;

  useEffect(() => {
    const preventGlobalDrag = (e) => {
      e.preventDefault();
      if (e.dataTransfer) e.dataTransfer.dropEffect = 'none';
    };
    const preventGlobalDrop = (e) => {
      e.preventDefault();
    };

    document.addEventListener('dragenter', preventGlobalDrag);
    document.addEventListener('dragover', preventGlobalDrag);
    document.addEventListener('drop', preventGlobalDrop);

    return () => {
      document.removeEventListener('dragenter', preventGlobalDrag);
      document.removeEventListener('dragover', preventGlobalDrag);
      document.removeEventListener('drop', preventGlobalDrop);
    };
  }, []);

  return (
    <div style={{ display: 'flex', flexDirection: 'column', height: '100%', minHeight: 0, width: '100%', gap: '12px' }} className="tab-enter">
      <SectionHeader
        title={isRu ? 'Управление сборкой R2' : 'R2 Pack Management'}
        subtitle={<span className="dl-mono">{currentPack.name} / {rootPrefix || '—'}</span>}
        actions={
          <>
            {!noUrl && (
              <DvSegmented
                size="sm"
                value={tab}
                onChange={setTab}
                items={[
                  { id: 'mods', label: isRu ? 'Моды' : 'Mods', icon: 'fa-puzzle-piece' },
                  { id: 'json', label: 'mods.json', icon: 'fa-code' },
                  { id: 'files', label: isRu ? 'Файлы' : 'Files', icon: 'fa-folder-open' },
                ]}
              />
            )}
            <DvButton variant="ghost" size="sm" icon="fa-arrow-left" onClick={onBack}>
              {isRu ? 'Назад' : 'Back'}
            </DvButton>
          </>
        }
      />

      <GlassPanel variant="glass" padding="18px" style={{ flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column' }}>
        {noUrl ? (
          <div style={{ flex: 1, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: '12px', textAlign: 'center', padding: '32px' }}>
            <div style={{ width: '48px', height: '48px', borderRadius: 'var(--dv-radius-md)', background: 'rgba(245,166,35,0.12)', border: '1px solid rgba(245,166,35,0.3)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
              <i className="fa-solid fa-triangle-exclamation" style={{ color: 'var(--dv-warning)', fontSize: '20px' }} />
            </div>
            <h3 style={{ margin: 0, color: 'var(--dv-text-primary)', fontSize: '15px', fontWeight: 700 }}>
              {isRu ? 'modsJsonUrl не настроен' : 'modsJsonUrl is not configured'}
            </h3>
            <p style={{ margin: 0, fontSize: '12.5px', color: 'var(--dv-text-secondary)', lineHeight: 1.55, maxWidth: '380px' }}>
              {isRu ? (
                <>
                  В настройках этой сборки не указан адрес файла <code className="dl-mono" style={{ color: 'var(--dv-warning)' }}>mods.json</code>. Укажите его в параметрах сборки, чтобы открыть управление R2.
                </>
              ) : (
                <>
                  This pack does not have <code className="dl-mono" style={{ color: 'var(--dv-warning)' }}>mods.json</code> URL configured. Set it in pack settings to enable R2 management.
                </>
              )}
            </p>
          </div>
        ) : (
          <div style={{ flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column' }}>
            {tab === 'mods' && <ModsTab modsKey={modsKey} modsPrefix={modsPrefix} publicBase={publicBase} />}
            {tab === 'json' && <ModsJsonTab modsKey={modsKey} publicBase={publicBase} modsPrefix={modsPrefix} />}
            {tab === 'files' && <FileBrowserTab rootPrefix={rootPrefix} />}
          </div>
        )}
      </GlassPanel>
    </div>
  );
}
