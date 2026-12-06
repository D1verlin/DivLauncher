import React, { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { useTranslation } from '../utils/i18n';
import {
  GlassPanel,
  SectionHeader,
  DvButton,
  DvIconButton,
  DvSegmented,
  DvSelect,
  DvSearchInput,
  Divider,
  ToastStack,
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
  let modsKey = null;
  let modsPrefix = null;
  let rootPrefix = null;
  let publicBase = null;

  const sourceUrl = pack.modsJsonUrl || pack.filesManifestUrl;
  if (sourceUrl) {
    try {
      const url = new URL(sourceUrl);
      const key = url.pathname.replace(/^\//, '');
      const dir = key.includes('/') ? key.replace(/\/[^/]+$/, '') : '';
      if (pack.modsJsonUrl) {
        modsKey = key;
        modsPrefix = dir ? `${dir}/mods/` : 'mods/';
      }
      rootPrefix = dir ? `${dir}/` : '';
      publicBase = url.origin;
    } catch {
      // ignore invalid URL
    }
  }

  const explicitManifestUrl = typeof pack.filesManifestUrl === 'string' ? pack.filesManifestUrl.trim() : '';
  const defaultManifestUrl = publicBase && rootPrefix ? `${publicBase}/${rootPrefix}files.json` : '';
  const filesManifestUrl = explicitManifestUrl || defaultManifestUrl;
  const isFilesManifestConfigured = Boolean(explicitManifestUrl);

  let filesBasePrefix = rootPrefix ? `${rootPrefix}files` : 'files';
  if (filesManifestUrl) {
    try {
      const u = new URL(filesManifestUrl);
      const mKey = u.pathname.replace(/^\//, '');
      const mDir = mKey.includes('/') ? mKey.replace(/\/[^/]+$/, '') : '';
      filesBasePrefix = mDir ? `${mDir}/files` : 'files';
    } catch {
      // keep fallback
    }
  }

  return {
    modsKey,
    modsPrefix,
    rootPrefix,
    publicBase,
    filesManifestUrl,
    filesBasePrefix,
    isFilesManifestConfigured,
  };
}

async function getAuthToken() {
  try {
    const res = await window.electronAPI.getWebToken?.();
    if (typeof res === 'string' && res) return res;
    if (res && typeof res === 'object' && res.token) return res.token;
  } catch {
    // ignore
  }
  return localStorage.getItem('auth_token') || localStorage.getItem('token') || '';
}

function inferDefaultPolicy(relPath) {
  return /^mods\//i.test(relPath || '') ? 'strict' : 'preserve';
}

function inferDefaultSide(relPath) {
  if (/^(options\.txt|servers\.dat|shaderpacks\/|resourcepacks\/)/i.test(relPath || '')) return 'client';
  return 'both';
}

function extractR2KeyFromUrl(url) {
  try {
    const u = new URL(url);
    return decodeURIComponent(u.pathname.replace(/^\//, ''));
  } catch {
    return '';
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
    <div style={{ display: 'flex', flexDirection: 'column', height: '100%', minHeight: 0, width: '100%', gap: '10px' }}>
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
    <div style={{ display: 'flex', flexDirection: 'column', height: '100%', minHeight: 0, width: '100%', gap: '10px' }}>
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
// Tab 4: Pack Files Manifest (files.json)
// ────────────────────────────────────────────────────────────
function FilesManifestTab({ manifestUrl, basePrefix, isConfigured, onNotify }) {
  const { lang } = useTranslation();
  const isRu = lang === 'ru';

  const [manifestVersion, setManifestVersion] = useState(1);
  const [files, setFiles] = useState([]);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [notFound, setNotFound] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [error, setError] = useState('');
  const [search, setSearch] = useState('');
  const [looseSubfolder, setLooseSubfolder] = useState('');
  const [confirmDeletePath, setConfirmDeletePath] = useState(null);
  const [deletingPath, setDeletingPath] = useState(null);

  const [uploading, setUploading] = useState(false);
  const [uploadState, setUploadState] = useState({ percent: 0, current: 0, total: 0, fileName: '' });

  const loadManifest = useCallback(async () => {
    if (!manifestUrl) return;
    setLoading(true);
    setError('');
    try {
      const token = await getAuthToken();
      const res = await window.electronAPI.r2GetFilesManifest(token, manifestUrl);
      if (!res || !res.success) {
        setError(res?.error || (isRu ? 'Не удалось загрузить files.json' : 'Failed to load files.json'));
        return;
      }
      const m = res.manifest || { version: 1, files: [] };
      const list = Array.isArray(m.files) ? m.files : [];
      setManifestVersion(m.version || 1);
      setFiles(
        list.map((entry) => ({
          path: String(entry.path || '').replace(/\\/g, '/').replace(/^\/+/, ''),
          url: entry.url || '',
          sha256: entry.sha256 || '',
          size: typeof entry.size === 'number' ? entry.size : 0,
          policy: entry.policy || inferDefaultPolicy(entry.path),
          side: entry.side || inferDefaultSide(entry.path),
        }))
      );
      setNotFound(Boolean(res.notFound));
      setDirty(false);
    } catch (err) {
      setError(err.message || (isRu ? 'Ошибка загрузки files.json' : 'Error loading files.json'));
    } finally {
      setLoading(false);
    }
  }, [manifestUrl, isRu]);

  useEffect(() => {
    loadManifest();
    const handler = (_, payload) => {
      if (typeof payload === 'number') {
        setUploadState((prev) => ({ ...prev, percent: payload }));
      } else if (payload && typeof payload === 'object') {
        setUploadState((prev) => ({
          percent: typeof payload.percent === 'number' ? payload.percent : prev.percent,
          current: payload.current ?? prev.current,
          total: payload.total ?? prev.total,
          fileName: payload.path || payload.fileName || prev.fileName,
        }));
      }
    };
    window.electronAPI.onR2UploadProgress(handler);
    return () => {
      window.electronAPI.removeAllListeners?.('r2-upload-progress');
    };
  }, [loadManifest]);

  const handleUpload = async (mode) => {
    if (uploading || saving) return;
    if (!basePrefix) {
      setError(isRu ? 'Не удалось определить путь на R2 для загрузки файлов' : 'Failed to determine R2 base prefix');
      return;
    }
    setError('');
    try {
      const selected = await window.electronAPI.r2SelectPackFiles(mode);
      if (!selected || selected.canceled || !Array.isArray(selected.files) || selected.files.length === 0) {
        return;
      }

      const cleanSub = mode === 'files'
        ? looseSubfolder.trim().replace(/\\/g, '/').replace(/^\/+|\/+$/g, '')
        : '';

      const preparedFiles = selected.files.map((f) => {
        const baseRel = String(f.relativePath || f.absolutePath.split(/[\\/]/).pop() || '')
          .replace(/\\/g, '/')
          .replace(/^\/+/, '');
        const finalRel = cleanSub ? `${cleanSub}/${baseRel}` : baseRel;
        return {
          ...f,
          relativePath: finalRel,
        };
      });

      setUploading(true);
      setUploadState({ percent: 0, current: 0, total: preparedFiles.length, fileName: '' });

      const token = await getAuthToken();
      const uploadRes = await window.electronAPI.r2UploadPackFiles(token, basePrefix, preparedFiles);
      if (!uploadRes || !uploadRes.success) {
        const msg = uploadRes?.error || (isRu ? 'Ошибка загрузки файлов на R2' : 'Failed to upload files to R2');
        setError(msg);
        onNotify?.('error', isRu ? 'Ошибка загрузки' : 'Upload error', msg);
        return;
      }

      const uploaded = Array.isArray(uploadRes.uploaded) ? uploadRes.uploaded : [];
      const failed = Array.isArray(uploadRes.failed) ? uploadRes.failed : [];

      if (uploaded.length > 0) {
        setFiles((prev) => {
          const byPath = new Map(prev.map((item) => [item.path, item]));
          for (const u of uploaded) {
            const normPath = String(u.path || '').replace(/\\/g, '/').replace(/^\/+/, '');
            if (!normPath) continue;
            const existing = byPath.get(normPath);
            byPath.set(normPath, {
              path: normPath,
              url: u.url || existing?.url || '',
              sha256: u.sha256 || existing?.sha256 || '',
              size: typeof u.size === 'number' ? u.size : (existing?.size || 0),
              policy: existing?.policy || u.policy || inferDefaultPolicy(normPath),
              side: existing?.side || u.side || inferDefaultSide(normPath),
            });
          }
          return Array.from(byPath.values()).sort((a, b) => a.path.localeCompare(b.path));
        });
        setDirty(true);
        onNotify?.(
          'success',
          isRu ? 'Файлы загружены на R2' : 'Files uploaded to R2',
          isRu
            ? `Добавлено/обновлено: ${uploaded.length}. Не забудьте сохранить files.json.`
            : `Added/updated: ${uploaded.length}. Remember to save files.json.`
        );
      }

      if (failed.length > 0) {
        const failNames = failed.map((f) => f.path || f.relativePath || f.error || 'unknown').slice(0, 3).join(', ');
        const msg = isRu
          ? `Не удалось загрузить ${failed.length} файл(ов): ${failNames}`
          : `Failed to upload ${failed.length} file(s): ${failNames}`;
        setError(msg);
        onNotify?.('warning', isRu ? 'Частичная ошибка загрузки' : 'Partial upload error', msg);
      }
    } catch (err) {
      const msg = err.message || (isRu ? 'Ошибка загрузки файлов' : 'File upload error');
      setError(msg);
      onNotify?.('error', isRu ? 'Ошибка загрузки' : 'Upload error', msg);
    } finally {
      setUploading(false);
      setUploadState({ percent: 0, current: 0, total: 0, fileName: '' });
    }
  };

  const handleUpdateField = (filePath, field, value) => {
    setFiles((prev) =>
      prev.map((item) => (item.path === filePath ? { ...item, [field]: value } : item))
    );
    setDirty(true);
  };

  const handleDeleteEntry = async (entry, alsoDeleteFromR2) => {
    setDeletingPath(entry.path);
    setError('');
    try {
      if (alsoDeleteFromR2 && entry.url) {
        const key = extractR2KeyFromUrl(entry.url);
        if (key) {
          const delRes = await window.electronAPI.r2DeleteFile(key);
          if (delRes && !delRes.success) {
            onNotify?.(
              'warning',
              isRu ? 'Не удалось удалить с R2' : 'Failed to delete from R2',
              delRes.error || key
            );
          }
        }
      }
      setFiles((prev) => prev.filter((item) => item.path !== entry.path));
      setDirty(true);
      setConfirmDeletePath(null);
      onNotify?.(
        'info',
        isRu ? 'Файл убран из манифеста' : 'File removed from manifest',
        alsoDeleteFromR2
          ? (isRu ? `${entry.path} удалён с R2 и из списка. Сохраните files.json.` : `${entry.path} deleted from R2 and manifest. Save files.json.`)
          : (isRu ? `${entry.path} убран из списка. Сохраните files.json.` : `${entry.path} removed from manifest. Save files.json.`)
      );
    } catch (err) {
      setError(err.message || (isRu ? 'Ошибка удаления' : 'Delete error'));
    } finally {
      setDeletingPath(null);
    }
  };

  const handleSaveManifest = async () => {
    if (!manifestUrl || saving || uploading) return;
    setSaving(true);
    setError('');
    try {
      const token = await getAuthToken();
      const payload = {
        version: manifestVersion || 1,
        files: files.map((f) => ({
          path: f.path,
          url: f.url,
          sha256: f.sha256,
          size: f.size,
          policy: f.policy || inferDefaultPolicy(f.path),
          side: f.side || inferDefaultSide(f.path),
        })),
      };
      const res = await window.electronAPI.r2SaveFilesManifest(token, manifestUrl, payload);
      if (res && res.success) {
        setDirty(false);
        setNotFound(false);
        onNotify?.(
          'success',
          isRu ? 'Манифест сохранён' : 'Manifest saved',
          isRu ? `files.json успешно обновлён (${files.length} файлов)` : `files.json saved (${files.length} files)`
        );
      } else {
        const msg = res?.error || (isRu ? 'Ошибка сохранения files.json' : 'Failed to save files.json');
        setError(msg);
        onNotify?.('error', isRu ? 'Ошибка сохранения' : 'Save error', msg);
      }
    } catch (err) {
      const msg = err.message || (isRu ? 'Ошибка сохранения files.json' : 'Save error');
      setError(msg);
      onNotify?.('error', isRu ? 'Ошибка сохранения' : 'Save error', msg);
    } finally {
      setSaving(false);
    }
  };

  const filteredFiles = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return files;
    return files.filter((f) => f.path.toLowerCase().includes(q));
  }, [files, search]);

  const policyOptions = useMemo(
    () => [
      { value: 'preserve', label: isRu ? 'Бережный' : 'Preserve' },
      { value: 'strict', label: isRu ? 'Строгий' : 'Strict' },
    ],
    [isRu]
  );

  const sideOptions = useMemo(
    () => [
      { value: 'both', label: isRu ? 'Обе' : 'Both' },
      { value: 'client', label: isRu ? 'Клиент' : 'Client' },
      { value: 'server', label: isRu ? 'Сервер' : 'Server' },
    ],
    [isRu]
  );

  const manifestGridCols = 'minmax(0, 1fr) 82px 92px 132px 118px 68px';

  return (
    <div style={{ display: 'flex', flexDirection: 'column', height: '100%', minHeight: 0, width: '100%', gap: '10px' }}>
      {/* Manifest URL + Save / Refresh bar */}
      <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexShrink: 0, flexWrap: 'wrap' }}>
        <code
          className="dl-mono"
          title={manifestUrl}
          style={{
            flex: 1,
            minWidth: '200px',
            fontSize: '11px',
            color: 'var(--dv-text-muted)',
            background: 'var(--dv-surface)',
            border: '1px solid var(--dl-border)',
            padding: '6px 10px',
            borderRadius: 'var(--dv-radius-sm)',
            overflow: 'hidden',
            textOverflow: 'ellipsis',
            whiteSpace: 'nowrap',
          }}
        >
          {manifestUrl || '—'}
        </code>

        {notFound && (
          <StatusBadge text={isRu ? 'Новый files.json' : 'New files.json'} type="info" />
        )}
        {dirty && (
          <StatusBadge text={isRu ? 'Не сохранено' : 'Unsaved changes'} type="warn" />
        )}

        <DvIconButton
          icon={loading ? 'fa-arrows-rotate fa-spin' : 'fa-arrows-rotate'}
          label={isRu ? 'Обновить из R2' : 'Reload from R2'}
          variant="secondary"
          size={34}
          disabled={loading || uploading || saving}
          onClick={loadManifest}
        />

        <DvButton
          variant="primary"
          size="sm"
          icon="fa-floppy-disk"
          loading={saving}
          disabled={!manifestUrl || uploading || loading}
          onClick={handleSaveManifest}
        >
          {isRu ? 'Сохранить files.json' : 'Save files.json'}
        </DvButton>
      </div>

      {/* Hint banner if filesManifestUrl is not yet saved on modpacks.json */}
      {!isConfigured && (
        <GlassPanel
          variant="subtle"
          padding="9px 12px"
          style={{
            borderColor: 'rgba(245, 166, 35, 0.35)',
            display: 'flex',
            alignItems: 'center',
            gap: '10px',
            flexShrink: 0,
          }}
        >
          <i className="fa-solid fa-circle-info" style={{ color: 'var(--dv-warning)', fontSize: '14px', flexShrink: 0 }} />
          <span style={{ fontSize: '12px', color: 'var(--dv-text-secondary)', lineHeight: 1.45 }}>
            {isRu ? (
              <>
                Поле <code className="dl-mono" style={{ color: 'var(--dv-warning)' }}>filesManifestUrl</code> ещё не указано в <code className="dl-mono">modpacks.json</code> — используется путь по умолчанию. Сохраните ссылку в настройках сборки, чтобы клиенты и сервер синхронизировали этот манифест.
              </>
            ) : (
              <>
                <code className="dl-mono" style={{ color: 'var(--dv-warning)' }}>filesManifestUrl</code> is not saved in <code className="dl-mono">modpacks.json</code> yet — using the derived default URL. Save it in pack settings so clients and servers sync this manifest.
              </>
            )}
          </span>
        </GlassPanel>
      )}

      {/* Upload controls + Search filter */}
      <GlassPanel
        variant="subtle"
        padding="10px 12px"
        style={{ display: 'flex', flexDirection: 'column', gap: '10px', flexShrink: 0 }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
          <DvButton
            variant="secondary"
            size="sm"
            icon="fa-file-arrow-up"
            disabled={uploading || saving || !manifestUrl}
            onClick={() => handleUpload('files')}
          >
            {isRu ? 'Загрузить файлы' : 'Upload files'}
          </DvButton>

          <DvButton
            variant="secondary"
            size="sm"
            icon="fa-folder-plus"
            disabled={uploading || saving || !manifestUrl}
            onClick={() => handleUpload('folder')}
          >
            {isRu ? 'Загрузить папку' : 'Upload folder'}
          </DvButton>

          <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flex: '1 1 180px', minWidth: '170px', maxWidth: '280px' }}>
            <input
              type="text"
              value={looseSubfolder}
              onChange={(e) => setLooseSubfolder(e.target.value)}
              disabled={uploading}
              placeholder={isRu ? 'Подпапка для файлов (напр. config/)' : 'Subfolder for files (e.g. config/)'}
              className="dl-mono"
              style={{ height: '34px', fontSize: '11.5px', padding: '0 10px' }}
            />
          </div>

          <div style={{ marginLeft: 'auto', display: 'flex', alignItems: 'center', gap: '8px' }}>
            <DvSearchInput
              value={search}
              onChange={setSearch}
              placeholder={isRu ? 'Поиск по пути...' : 'Filter by path...'}
              width="210px"
            />
          </div>
        </div>

        {uploading && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '5px' }}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '10px', fontSize: '11.5px' }}>
              <span style={{ color: 'var(--dv-text-primary)', fontWeight: 600, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                <i className="fa-solid fa-circle-notch fa-spin" style={{ color: 'var(--dl-accent)', marginRight: '7px' }} />
                {uploadState.fileName
                  ? `${isRu ? 'Загрузка' : 'Uploading'}${uploadState.total ? ` (${uploadState.current || 1}/${uploadState.total})` : ''}: ${uploadState.fileName}`
                  : (isRu ? 'Загрузка файлов на R2...' : 'Uploading files to R2...')}
              </span>
              <span className="dl-mono" style={{ color: 'var(--dl-accent)', fontWeight: 700, flexShrink: 0 }}>
                {uploadState.percent}%
              </span>
            </div>
            <div style={{ width: '100%', height: '4px', background: 'rgba(255,255,255,0.08)', borderRadius: 'var(--dv-radius-full)', overflow: 'hidden' }}>
              <div style={{ height: '100%', width: `${Math.min(100, Math.max(0, uploadState.percent))}%`, background: 'var(--dl-accent)', transition: 'width 160ms linear' }} />
            </div>
          </div>
        )}
      </GlassPanel>

      {error && <ErrorBanner msg={error} onClose={() => setError('')} />}

      {/* Files list + aligned table header */}
      <div style={{ flex: 1, minHeight: 0, width: '100%', overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: '6px' }}>
        {!loading && files.length > 0 && (
          <div
            style={{
              display: 'grid',
              gridTemplateColumns: manifestGridCols,
              gap: '8px',
              alignItems: 'center',
              width: '100%',
              boxSizing: 'border-box',
              padding: '2px 12px 4px',
              border: '1px solid transparent',
              fontSize: '10.5px',
              fontWeight: 700,
              textTransform: 'uppercase',
              letterSpacing: '0.04em',
              color: 'var(--dv-text-muted)',
              flexShrink: 0,
            }}
          >
            <span>{isRu ? 'Путь файла' : 'File Path'}</span>
            <span>{isRu ? 'Размер' : 'Size'}</span>
            <span style={{ textAlign: 'center' }}>SHA-256</span>
            <span title={isRu ? 'Бережный (preserve) — не перезаписывает изменения игрока; Строгий (strict) — всегда сверяет с сервером' : 'Preserve keeps user edits; Strict always enforces server copy'}>
              {isRu ? 'Политика' : 'Policy'}
            </span>
            <span>{isRu ? 'Сторона' : 'Side'}</span>
            <span style={{ textAlign: 'right' }}>{isRu ? 'Действия' : 'Actions'}</span>
          </div>
        )}

        {loading ? (
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', height: '100%', gap: '10px', color: 'var(--dv-text-secondary)' }}>
            <i className="fa-solid fa-circle-notch fa-spin" style={{ color: 'var(--dl-accent)' }} />
            <span style={{ fontSize: '13px' }}>{isRu ? 'Загрузка files.json...' : 'Loading files.json...'}</span>
          </div>
        ) : files.length === 0 ? (
          <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', height: '100%', gap: '8px', color: 'var(--dv-text-muted)', textAlign: 'center', padding: '24px' }}>
            <i className="fa-solid fa-file-shield" style={{ fontSize: '28px' }} />
            <span style={{ fontSize: '13px', fontWeight: 600, color: 'var(--dv-text-secondary)' }}>
              {isRu ? 'Манифест файлов пуст' : 'Files manifest is empty'}
            </span>
            <span style={{ fontSize: '12px', maxWidth: '420px', lineHeight: 1.5 }}>
              {isRu
                ? 'Загрузите отдельные файлы (options.txt, servers.dat) или целые папки (config/, resourcepacks/, shaderpacks/, kubejs/) — их хеши посчитаются автоматически.'
                : 'Upload individual files (options.txt, servers.dat) or folders (config/, resourcepacks/, shaderpacks/, kubejs/) — SHA-256 hashes are computed automatically.'}
            </span>
          </div>
        ) : filteredFiles.length === 0 ? (
          <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', height: '100%', gap: '8px', color: 'var(--dv-text-muted)' }}>
            <i className="fa-solid fa-magnifying-glass" style={{ fontSize: '24px' }} />
            <span style={{ fontSize: '13px' }}>{isRu ? 'Файлы по запросу не найдены' : 'No matching files'}</span>
          </div>
        ) : (
          filteredFiles.map((entry) => {
            const isConfirming = confirmDeletePath === entry.path;
            const isDeleting = deletingPath === entry.path;
            return (
              <div
                key={entry.path}
                className="dl-glass-subtle"
                style={{
                  display: 'grid',
                  gridTemplateColumns: isConfirming
                    ? 'minmax(160px, 1fr) auto'
                    : manifestGridCols,
                  gap: '8px',
                  alignItems: 'center',
                  width: '100%',
                  boxSizing: 'border-box',
                  padding: '8px 12px',
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', gap: '8px', minWidth: 0 }}>
                  <i
                    className={`fa-solid ${entry.policy === 'strict' ? 'fa-lock' : 'fa-feather-pointed'}`}
                    style={{
                      fontSize: '12px',
                      color: entry.policy === 'strict' ? 'var(--dl-accent)' : 'var(--dv-success)',
                      flexShrink: 0,
                    }}
                  />
                  <span
                    className="dl-mono"
                    title={entry.path}
                    style={{
                      fontSize: '12px',
                      fontWeight: 600,
                      color: 'var(--dv-text-primary)',
                      overflow: 'hidden',
                      textOverflow: 'ellipsis',
                      whiteSpace: 'nowrap',
                    }}
                  >
                    {entry.path}
                  </span>
                </div>

                {isConfirming ? (
                  <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap', justifyContent: 'flex-end' }}>
                    <DvButton
                      variant="secondary"
                      size="sm"
                      loading={isDeleting}
                      onClick={() => handleDeleteEntry(entry, false)}
                    >
                      {isRu ? 'Только из манифеста' : 'Manifest only'}
                    </DvButton>
                    <DvButton
                      variant="danger"
                      size="sm"
                      loading={isDeleting}
                      onClick={() => handleDeleteEntry(entry, true)}
                    >
                      {isRu ? 'Удалить и с R2' : 'Delete + R2'}
                    </DvButton>
                    <DvButton
                      variant="ghost"
                      size="sm"
                      disabled={isDeleting}
                      onClick={() => setConfirmDeletePath(null)}
                    >
                      {isRu ? 'Отмена' : 'Cancel'}
                    </DvButton>
                  </div>
                ) : (
                  <>
                    <span className="dl-mono" style={{ fontSize: '11px', color: 'var(--dv-text-secondary)', whiteSpace: 'nowrap' }}>
                      {formatBytes(entry.size)}
                    </span>

                    <span
                      className="dl-mono"
                      title={entry.sha256 || (isRu ? 'Нет хеша' : 'No hash')}
                      style={{
                        fontSize: '10.5px',
                        fontWeight: 700,
                        padding: '2px 7px',
                        borderRadius: 'var(--dv-radius-xs)',
                        background: 'var(--dv-surface)',
                        border: '1px solid var(--dl-border)',
                        color: entry.sha256 ? 'var(--dv-text-secondary)' : 'var(--dv-text-muted)',
                        textAlign: 'center',
                        whiteSpace: 'nowrap',
                      }}
                    >
                      {entry.sha256 ? entry.sha256.slice(0, 8) : '—'}
                    </span>

                    <DvSelect
                      size="sm"
                      value={entry.policy}
                      options={policyOptions}
                      onChange={(val) => handleUpdateField(entry.path, 'policy', val)}
                    />

                    <DvSelect
                      size="sm"
                      value={entry.side}
                      options={sideOptions}
                      onChange={(val) => handleUpdateField(entry.path, 'side', val)}
                    />

                    <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
                      <DvIconButton
                        icon="fa-trash-can"
                        label={isRu ? 'Удалить файл' : 'Delete file'}
                        danger
                        size={28}
                        onClick={() => setConfirmDeletePath(entry.path)}
                      />
                    </div>
                  </>
                )}
              </div>
            );
          })
        )}
      </div>

      {/* Footer summary */}
      {!loading && (
        <>
          <Divider spacing={2} />
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexShrink: 0, flexWrap: 'wrap' }}>
            <StatusBadge
              text={
                search.trim()
                  ? `${filteredFiles.length} / ${files.length}`
                  : (isRu ? `${files.length} файлов` : `${files.length} files`)
              }
              type="info"
            />
            <StatusBadge
              text={`preserve: ${files.filter((f) => f.policy === 'preserve').length}`}
              type="success"
            />
            <StatusBadge
              text={`strict: ${files.filter((f) => f.policy === 'strict').length}`}
              type="warn"
            />
            <span style={{ marginLeft: 'auto', fontSize: '11px', color: 'var(--dv-text-muted)' }}>
              {isRu
                ? 'Бережный (preserve) — не перезаписывает изменения игрока · Строгий (strict) — всегда сверяет с сервером'
                : 'Preserve — keeps user edits · Strict — always enforces server copy'}
            </span>
          </div>
        </>
      )}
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
  const [toasts, setToasts] = useState([]);
  const toastIdRef = useRef(1);

  const {
    modsKey,
    modsPrefix,
    rootPrefix,
    publicBase,
    filesManifestUrl,
    filesBasePrefix,
    isFilesManifestConfigured,
  } = deriveKeys(currentPack);
  const noUrl = !currentPack.modsJsonUrl && !currentPack.filesManifestUrl;

  const dismissToast = useCallback((id) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const pushToast = useCallback((type, title, message) => {
    const id = toastIdRef.current++;
    setToasts((prev) => [...prev.slice(-3), { id, type, title, message }]);
    setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 4500);
  }, []);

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
    <div style={{ position: 'relative', display: 'flex', flexDirection: 'column', height: '100%', minHeight: 0, width: '100%', gap: '12px' }} className="tab-enter">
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
                  { id: 'manifest', label: isRu ? 'Файлы сборки (files.json)' : 'Pack Files (files.json)', icon: 'fa-file-shield' },
                  { id: 'json', label: 'mods.json', icon: 'fa-code' },
                  { id: 'files', label: isRu ? 'Файлы R2' : 'R2 Files', icon: 'fa-folder-open' },
                ]}
              />
            )}
            <DvButton variant="ghost" size="sm" icon="fa-arrow-left" onClick={onBack}>
              {isRu ? 'Назад' : 'Back'}
            </DvButton>
          </>
        }
      />

      <GlassPanel variant="glass" padding="18px" style={{ flex: 1, minHeight: 0, width: '100%', boxSizing: 'border-box', display: 'flex', flexDirection: 'column' }}>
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
          <div style={{ flex: 1, minHeight: 0, width: '100%', display: 'flex', flexDirection: 'column' }}>
            {tab === 'mods' && <ModsTab modsKey={modsKey} modsPrefix={modsPrefix} publicBase={publicBase} />}
            {tab === 'manifest' && (
              <FilesManifestTab
                manifestUrl={filesManifestUrl}
                basePrefix={filesBasePrefix}
                isConfigured={isFilesManifestConfigured}
                onNotify={pushToast}
              />
            )}
            {tab === 'json' && <ModsJsonTab modsKey={modsKey} publicBase={publicBase} modsPrefix={modsPrefix} />}
            {tab === 'files' && <FileBrowserTab rootPrefix={rootPrefix} />}
          </div>
        )}
      </GlassPanel>

      <ToastStack toasts={toasts} onDismiss={dismissToast} />
    </div>
  );
}
