import React, { useState, useEffect, useRef } from 'react';
import { useTranslation } from '../utils/i18n';
import { fetchLoaderVersions } from '../utils/loaderFetcher';
import { getSafeBgUrl } from '../utils/pathUtils';
import { GlassPanel, SectionHeader, DvButton, DvSegmented, DvSelect, Divider } from '../components/dv';

const DEFAULT_BG = "https://images.unsplash.com/photo-1618005182384-a83a8bd57fbe?q=80&w=1280";

const FA_ICONS = [
  'fa-solid fa-cube', 'fa-solid fa-gem', 'fa-solid fa-shield-halved', 'fa-solid fa-flask',
  'fa-solid fa-dragon', 'fa-solid fa-bolt', 'fa-solid fa-fire', 'fa-solid fa-ghost', 'fa-solid fa-leaf',
  'fa-solid fa-meteor', 'fa-solid fa-moon', 'fa-solid fa-skull', 'fa-solid fa-star', 'fa-solid fa-sun',
  'fa-solid fa-tree', 'fa-solid fa-water', 'fa-solid fa-wind', 'fa-solid fa-crown', 'fa-solid fa-hammer',
  'fa-solid fa-hat-wizard', 'fa-solid fa-wand-magic-sparkles', 'fa-solid fa-scroll', 'fa-solid fa-compass',
  'fa-solid fa-map', 'fa-solid fa-book', 'fa-solid fa-key', 'fa-solid fa-dungeon', 'fa-solid fa-mountain',
];

export default function CreatePackPage({ isActive, editPack, onCreate, onBack }) {
  const { lang } = useTranslation();
  const [activeTab, setActiveTab] = useState('basic');
  const [name, setName] = useState('');
  const [mcVersion, setMcVersion] = useState('');
  const [loaderType, setLoaderType] = useState('vanilla');
  const [customBg, setCustomBg] = useState('');
  const [customBgVideo, setCustomBgVideo] = useState('');
  const [customIcon, setCustomIcon] = useState('');
  const [customLogo, setCustomLogo] = useState('');
  const [faIcon, setFaIcon] = useState('');
  const [titleColor, setTitleColor] = useState('#ffffff');
  const [customDir, setCustomDir] = useState('');
  const [selectedLoaderVersion, setSelectedLoaderVersion] = useState('');
  const [loaderVersionsList, setLoaderVersionsList] = useState([]);
  const [loadingLoaderVersions, setLoadingLoaderVersions] = useState(false);

  const [versions, setVersions] = useState([]);
  const [promos, setPromos] = useState({});
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const previewVideoRef = useRef(null);

  useEffect(() => {
    return () => {
      const videoEl = previewVideoRef.current;
      if (videoEl) {
        try {
          videoEl.pause();
          videoEl.removeAttribute('src');
          videoEl.load();
        } catch (_) {}
      }
    };
  }, []);

  useEffect(() => {
    if (mcVersion && loaderType && loaderType !== 'vanilla') {
      setLoadingLoaderVersions(true);
      fetchLoaderVersions(mcVersion, loaderType).then(list => {
        setLoaderVersionsList(list);
        if (list.length > 0) {
          if (editPack && editPack.loaderVersion && list.some(v => v.version === editPack.loaderVersion)) {
            setSelectedLoaderVersion(editPack.loaderVersion);
          } else {
            setSelectedLoaderVersion(list[0].version);
          }
        } else {
          setSelectedLoaderVersion('');
        }
      }).catch(() => {
        setLoaderVersionsList([]);
        setSelectedLoaderVersion('');
      }).finally(() => {
        setLoadingLoaderVersions(false);
      });
    } else {
      setLoaderVersionsList([]);
      setSelectedLoaderVersion('');
    }
  }, [mcVersion, loaderType, editPack]);

  useEffect(() => {
    if (isActive) {
      if (editPack) {
        setName(editPack.name || '');
        setMcVersion(editPack.mcVersion || '');
        setLoaderType(editPack.loaderType || 'vanilla');
        setCustomBg(editPack.bgImage && editPack.bgImage !== DEFAULT_BG ? editPack.bgImage : '');
        setCustomBgVideo(editPack.bgVideo || '');
        setCustomLogo(editPack.logo || '');
        if (editPack.icon && editPack.icon.startsWith('fa-')) {
          setFaIcon(editPack.icon);
          setCustomIcon('');
        } else {
          setCustomIcon(editPack.icon || '');
          setFaIcon('');
        }
        setTitleColor(editPack.titleColor || '#ffffff');
        setCustomDir(editPack.clientDir || '');
      } else {
        setName('');
        setMcVersion('');
        setLoaderType('vanilla');
        setCustomBg('');
        setCustomBgVideo('');
        setCustomIcon('');
        setCustomLogo('');
        setFaIcon('');
        setTitleColor('#ffffff');
        setCustomDir('');
      }
      setActiveTab('basic');
      setError('');
    }
  }, [isActive, editPack]);

  useEffect(() => {
    const fetchData = async () => {
      try {
        setLoading(true);
        setError('');
        const manifestRes = await fetch('https://launchermeta.mojang.com/mc/game/version_manifest_v2.json');
        const manifestData = await manifestRes.json();
        const releases = manifestData.versions.filter(v => v.type === 'release').map(v => v.id);
        const cutOffIndex = releases.indexOf('1.7.10');
        const filteredReleases = cutOffIndex > -1 ? releases.slice(0, cutOffIndex + 1) : releases;
        setVersions(filteredReleases);

        const promosRes = await fetch('https://files.minecraftforge.net/net/minecraftforge/forge/promotions_slim.json');
        const promosData = await promosRes.json();
        setPromos(promosData.promos || {});

        if (!editPack && filteredReleases.length > 0) {
          setMcVersion(filteredReleases[0]);
        }
      } catch (err) {
        console.error('Failed to fetch Minecraft versions manifest:', err);
        setError(lang === 'ru' ? 'Не удалось загрузить список версий Minecraft' : 'Failed to load Minecraft versions');
      } finally {
        setLoading(false);
      }
    };
    fetchData();
  }, [lang, editPack]);

  const getAvailableLoaders = () => {
    if (!mcVersion) return [{ value: 'vanilla', label: 'Vanilla', icon: 'fa-solid fa-cubes' }];
    const available = [{ value: 'vanilla', label: 'Vanilla', icon: 'fa-solid fa-cubes' }];
    if (Object.keys(promos).some(key => key.startsWith(mcVersion))) {
      available.push({ value: 'forge', label: 'Forge', icon: 'fa-solid fa-hammer' });
    }
    const parts = mcVersion.split('.').map(p => parseInt(p, 10));
    const major = parts[0] || 0;
    const minor = parts[1] || 0;
    if (major > 1 || (major === 1 && minor >= 14)) {
      available.push({ value: 'fabric', label: 'Fabric', icon: 'fa-solid fa-scroll' });
      available.push({ value: 'quilt', label: 'Quilt', icon: 'fa-solid fa-feather-pointed' });
    }
    if (major > 1 || (major === 1 && minor >= 20)) {
      available.push({ value: 'neoforge', label: 'NeoForge', icon: 'fa-solid fa-shield-halved' });
    }
    return available;
  };

  const availableLoaders = getAvailableLoaders();

  useEffect(() => {
    if (mcVersion && Object.keys(promos).length > 0) {
      const validKeys = availableLoaders.map(l => l.value);
      if (!validKeys.includes(loaderType)) setLoaderType('vanilla');
    }
  }, [mcVersion, promos]);

  const pickFile = async (setter, filters) => {
    if (window.electronAPI?.selectFile) {
      const file = await window.electronAPI.selectFile(filters);
      if (file) setter(file);
    }
  };

  const handleSubmit = (e) => {
    e.preventDefault();
    setError('');
    if (name.trim().length < 3) {
      setError(lang === 'ru' ? 'Название сборки должно быть не менее 3 символов' : 'Pack name must be at least 3 characters');
      return;
    }
    if (!mcVersion) {
      setError(lang === 'ru' ? 'Выберите версию Minecraft' : 'Please select Minecraft version');
      return;
    }

    const translit = (str) => {
      const ru = 'А-а-Б-б-В-в-Г-г-Д-д-Е-е-Ё-ё-Ж-ж-З-з-И-и-Й-й-К-к-Л-л-М-м-Н-н-О-о-П-п-Р-р-С-с-Т-т-У-у-Ф-ф-Х-х-Ц-ц-Ч-ч-Ш-ш-Щ-щ-Ъ-ъ-Ы-ы-Ь-ь-Э-э-Ю-ю-Я-я'.split('-');
      const en = 'A-a-B-b-V-v-G-g-D-d-E-e-E-e-Zh-zh-Z-z-I-i-Y-y-K-k-L-l-M-m-N-n-O-o-P-p-R-r-S-s-T-t-U-u-F-f-H-h-Ts-ts-Ch-ch-Sh-sh-Sch-sch---y---E-e-Yu-yu-Ya-ya'.split('-');
      let res = '';
      for (let i = 0; i < str.length; i++) {
        const idx = ru.indexOf(str[i]);
        res += idx >= 0 ? en[idx] : str[i];
      }
      return res;
    };

    const safeName = translit(name.trim()).toLowerCase().replace(/[^a-z0-9]/g, '-').replace(/-+/g, '-').replace(/^-|-$/g, '') || 'pack';
    const id = editPack ? editPack.id : `custom-${safeName}-${Date.now()}`;
    let clientDir = editPack ? editPack.clientDir : `.${safeName}-client`;
    let serverDir = editPack ? (editPack.serverDir || `${clientDir}-server`) : `.${safeName}-server`;
    if (customDir.trim() && (!editPack || customDir.trim() !== editPack.clientDir)) {
      clientDir = customDir.trim();
      serverDir = `${customDir.trim()}-server`;
    }

    const newPack = {
      ...(editPack || {}),
      id,
      name: name.trim(),
      mcVersion,
      loaderType,
      isCustom: true,
      clientDir,
      serverDir,
      bgImage: customBg.trim() || DEFAULT_BG,
      bgVideo: customBgVideo.trim() || '',
      icon: customIcon.trim() || faIcon || '',
      logo: customLogo.trim() || '',
      titleColor: titleColor || '#ffffff',
    };
    if (loaderType !== 'vanilla' && selectedLoaderVersion) {
      newPack.loaderVersion = selectedLoaderVersion;
    }
    onCreate(newPack);
  };

  const labelStyle = { display: 'block', fontSize: '12px', fontWeight: 600, color: 'var(--dv-text-secondary)', marginBottom: '6px' };
  const previewBg = customBg.trim() || DEFAULT_BG;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', flex: 1, minHeight: 0, width: '100%' }}>
      <SectionHeader
        title={editPack ? (lang === 'ru' ? 'Редактирование сборки' : 'Edit Pack') : (lang === 'ru' ? 'Новая сборка' : 'New Pack')}
        actions={
          <>
            <DvSegmented
              size="sm"
              value={activeTab}
              onChange={setActiveTab}
              items={[
                { id: 'basic', label: lang === 'ru' ? 'Основные' : 'Basic' },
                { id: 'media', label: lang === 'ru' ? 'Оформление' : 'Media' },
              ]}
            />
            <DvButton variant="secondary" size="sm" icon="fa-arrow-left" onClick={onBack}>
              {lang === 'ru' ? 'Назад' : 'Back'}
            </DvButton>
          </>
        }
      />

      <form onSubmit={handleSubmit} style={{ flex: 1, display: 'grid', gridTemplateColumns: 'minmax(220px, 280px) 1fr', gap: '16px', minHeight: 0 }}>
        {/* Левая колонка: живое превью сборки */}
        <GlassPanel variant="glass" padding="16px" style={{ display: 'flex', flexDirection: 'column', gap: '14px', alignSelf: 'start' }}>
          <div style={{ fontSize: '12px', fontWeight: 600, color: 'var(--dv-text-muted)' }}>
            {lang === 'ru' ? 'Превью карточки' : 'Card preview'}
          </div>

          <div
            style={{
              height: '186px',
              borderRadius: 'var(--dv-radius-lg)',
              position: 'relative',
              overflow: 'hidden',
              border: '1px solid var(--dl-border-strong)',
              padding: '12px',
              display: 'flex',
              flexDirection: 'column',
              justifyContent: 'space-between',
            }}
          >
            {customBgVideo ? (
              <video
                key={customBgVideo}
                ref={(el) => { previewVideoRef.current = el; }}
                src={getSafeBgUrl(customBgVideo)}
                autoPlay
                loop
                muted
                playsInline
                style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', objectFit: 'cover', zIndex: 0 }}
              />
            ) : (
              <div style={{ position: 'absolute', inset: 0, background: `url('${getSafeBgUrl(previewBg)}') center/cover`, zIndex: 0 }} />
            )}

            <div style={{ position: 'relative', zIndex: 2 }}>
              {customIcon ? (
                <img src={getSafeBgUrl(customIcon)} alt="" style={{ width: '28px', height: '28px', borderRadius: 'var(--dv-radius-xs)', objectFit: 'contain' }} />
              ) : faIcon ? (
                <i className={faIcon} style={{ fontSize: '18px', color: 'var(--dv-text-primary)' }} />
              ) : null}
            </div>

            <div
              style={{
                position: 'relative',
                zIndex: 2,
                background: 'rgba(10, 10, 14, 0.56)',
                backdropFilter: 'blur(14px)',
                WebkitBackdropFilter: 'blur(14px)',
                border: '1px solid var(--dl-border)',
                borderRadius: 'var(--dv-radius-md)',
                padding: '9px 11px',
              }}
            >
              <div style={{ fontSize: '14px', fontWeight: 700, color: 'var(--dv-text-primary)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                {name.trim() || (lang === 'ru' ? 'Моя сборка' : 'My Pack')}
              </div>
              <div className="dl-mono" style={{ fontSize: '11.5px', color: 'var(--dv-text-secondary)', marginTop: '3px' }}>
                {mcVersion || '...'} / {loaderType}
              </div>
            </div>
          </div>

          {error && (
            <div style={{ fontSize: '12px', color: 'var(--dv-danger)', lineHeight: 1.4 }}>
              <i className="fa-solid fa-triangle-exclamation" style={{ marginRight: '6px' }} />
              {error}
            </div>
          )}

          <DvButton type="submit" variant="primary" size="lg" full icon="fa-check" disabled={loading}>
            {editPack ? (lang === 'ru' ? 'Сохранить изменения' : 'Save Changes') : (lang === 'ru' ? 'Создать сборку' : 'Create Pack')}
          </DvButton>
        </GlassPanel>

        {/* Правая колонка: поля формы с кастомными DvSelect */}
        <GlassPanel variant="glass" padding="20px" style={{ overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: '16px' }}>
          {activeTab === 'basic' && (
            <>
              <div>
                <label style={labelStyle}>{lang === 'ru' ? 'Название сборки' : 'Pack Name'}</label>
                <input
                  type="text"
                  value={name}
                  onChange={e => setName(e.target.value)}
                  placeholder={lang === 'ru' ? 'Например: Техно-магия 1.20.1' : 'e.g. Tech Magic 1.20.1'}
                  required
                />
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '12px' }}>
                <div>
                  <label style={labelStyle}>{lang === 'ru' ? 'Версия Minecraft' : 'Minecraft Version'}</label>
                  <DvSelect
                    mono
                    searchable
                    disabled={loading}
                    value={mcVersion}
                    placeholder={loading ? (lang === 'ru' ? 'Загрузка...' : 'Loading...') : (lang === 'ru' ? 'Выберите версию' : 'Select version')}
                    searchPlaceholder={lang === 'ru' ? 'Поиск версии...' : 'Search version...'}
                    options={versions.map(v => ({ value: v, label: v }))}
                    onChange={setMcVersion}
                  />
                </div>

                <div>
                  <label style={labelStyle}>{lang === 'ru' ? 'Загрузчик' : 'Loader'}</label>
                  <DvSelect
                    value={loaderType}
                    options={availableLoaders}
                    onChange={setLoaderType}
                  />
                </div>
              </div>

              {loaderType !== 'vanilla' && (
                <div>
                  <label style={labelStyle}>{lang === 'ru' ? 'Версия загрузчика' : 'Loader Version'}</label>
                  <DvSelect
                    mono
                    searchable
                    disabled={loadingLoaderVersions || loaderVersionsList.length === 0}
                    value={selectedLoaderVersion}
                    placeholder={
                      loadingLoaderVersions
                        ? (lang === 'ru' ? 'Загрузка версий...' : 'Loading versions...')
                        : (lang === 'ru' ? 'По умолчанию (latest)' : 'Default (latest)')
                    }
                    searchPlaceholder={lang === 'ru' ? 'Поиск версии загрузчика...' : 'Search loader version...'}
                    options={loaderVersionsList.map(v => ({
                      value: v.version,
                      label: `${v.version}${v.stable ? '' : ' (beta)'}`,
                    }))}
                    onChange={setSelectedLoaderVersion}
                  />
                </div>
              )}

              <Divider spacing={4} />

              <div>
                <label style={labelStyle}>{lang === 'ru' ? 'Имя папки клиента (опционально)' : 'Custom folder name (optional)'}</label>
                <input
                  type="text"
                  className="dl-mono"
                  value={customDir}
                  onChange={e => setCustomDir(e.target.value)}
                  placeholder=".my-pack-client"
                />
              </div>
            </>
          )}

          {activeTab === 'media' && (
            <>
              <div>
                <label style={labelStyle}>{lang === 'ru' ? 'Фоновое изображение (URL или локальный файл)' : 'Background Image (URL or file)'}</label>
                <div style={{ display: 'flex', gap: '8px' }}>
                  <input type="text" value={customBg} onChange={e => setCustomBg(e.target.value)} placeholder="https://... или путь к файлу" />
                  <DvButton variant="secondary" icon="fa-image" onClick={() => pickFile(setCustomBg, [{ name: 'Images', extensions: ['png', 'jpg', 'jpeg', 'webp'] }])}>
                    {lang === 'ru' ? 'Файл' : 'File'}
                  </DvButton>
                </div>
              </div>

              <div>
                <label style={labelStyle}>{lang === 'ru' ? 'Видео-фон (MP4/WebM, опционально)' : 'Video Background (MP4/WebM, optional)'}</label>
                <div style={{ display: 'flex', gap: '8px' }}>
                  <input type="text" value={customBgVideo} onChange={e => setCustomBgVideo(e.target.value)} placeholder="https://... или путь к видео" />
                  <DvButton variant="secondary" icon="fa-film" onClick={() => pickFile(setCustomBgVideo, [{ name: 'Videos', extensions: ['mp4', 'webm'] }])}>
                    {lang === 'ru' ? 'Файл' : 'File'}
                  </DvButton>
                </div>
              </div>

              <div>
                <label style={labelStyle}>{lang === 'ru' ? 'Логотип сборки (URL или файл, опционально)' : 'Pack Logo (URL or file, optional)'}</label>
                <div style={{ display: 'flex', gap: '8px' }}>
                  <input type="text" value={customLogo} onChange={e => setCustomLogo(e.target.value)} placeholder="https://..." />
                  <DvButton variant="secondary" icon="fa-image" onClick={() => pickFile(setCustomLogo, [{ name: 'Images', extensions: ['png', 'webp', 'svg'] }])}>
                    {lang === 'ru' ? 'Файл' : 'File'}
                  </DvButton>
                </div>
              </div>

              <Divider spacing={4} />

              <div>
                <label style={labelStyle}>{lang === 'ru' ? 'Иконка сборки' : 'Pack Icon'}</label>
                <div style={{ display: 'flex', gap: '8px', marginBottom: '10px' }}>
                  <input
                    type="text"
                    value={customIcon}
                    onChange={e => { setCustomIcon(e.target.value); if (e.target.value) setFaIcon(''); }}
                    placeholder={lang === 'ru' ? 'URL картинки или выберите иконку ниже' : 'Image URL or pick icon below'}
                  />
                  <DvButton variant="secondary" icon="fa-image" onClick={() => pickFile((f) => { setCustomIcon(f); setFaIcon(''); }, [{ name: 'Images', extensions: ['png', 'jpg', 'webp', 'ico'] }])}>
                    {lang === 'ru' ? 'Файл' : 'File'}
                  </DvButton>
                </div>

                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(36px, 1fr))', gap: '6px' }}>
                  {FA_ICONS.map(iconClass => {
                    const active = faIcon === iconClass && !customIcon;
                    return (
                      <button
                        key={iconClass}
                        type="button"
                        onClick={() => { setFaIcon(iconClass); setCustomIcon(''); }}
                        style={{
                          height: '36px',
                          borderRadius: 'var(--dv-radius-sm)',
                          border: active ? '1px solid var(--dl-accent)' : '1px solid var(--dl-border)',
                          background: active ? 'var(--dl-accent)' : 'var(--dl-glass-subtle)',
                          color: active ? 'var(--dl-accent-fg)' : 'var(--dv-text-secondary)',
                          cursor: 'pointer',
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'center',
                          fontSize: '14px',
                        }}
                      >
                        <i className={iconClass} />
                      </button>
                    );
                  })}
                </div>
              </div>
            </>
          )}
        </GlassPanel>
      </form>
    </div>
  );
}
