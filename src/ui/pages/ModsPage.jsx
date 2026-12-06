import React, { useState, useEffect, useCallback, useRef } from 'react';
import { useTranslation } from '../utils/i18n';
import {
  GlassPanel,
  SectionHeader,
  DvButton,
  DvIconButton,
  DvSegmented,
  DvSearchInput,
  DvSelect,
} from '../components/dv';

const CATEGORIES = [
  { id: '', nameKey: 'mods_category_all', icon: 'fa-globe' },
  { id: 'favorites', nameKey: 'mods_category_fav', icon: 'fa-star' },
  { id: 'optimization', nameKey: 'mods_category_opt', icon: 'fa-bolt' },
  { id: 'magic', nameKey: 'mods_category_magic', icon: 'fa-wand-magic-sparkles' },
  { id: 'technology', nameKey: 'mods_category_tech', icon: 'fa-microchip' },
  { id: 'adventure', nameKey: 'mods_category_adv', icon: 'fa-map' },
  { id: 'decoration', nameKey: 'mods_category_dec', icon: 'fa-couch' },
  { id: 'library', nameKey: 'mods_category_lib', icon: 'fa-book' },
  { id: 'worldgen', nameKey: 'mods_category_gen', icon: 'fa-earth-americas' },
];

const SORT_OPTIONS = [
  { id: 'popular', nameKey: 'mods_sort_pop', icon: 'fa-fire' },
  { id: 'downloads', nameKey: 'mods_sort_dl', icon: 'fa-download' },
  { id: 'updated', nameKey: 'mods_sort_upd', icon: 'fa-calendar' },
  { id: 'name', nameKey: 'mods_sort_alpha', icon: 'fa-arrow-down-a-z' },
];

export default function ModsPage({ currentPack, onBack, showConfirm, showAlert, initialProjectType }) {
  const { lang, t } = useTranslation();
  const isRu = lang === 'ru';

  const [source, setSource] = useState(() =>
    initialProjectType === 'resourcepack' || initialProjectType === 'shader' ? 'modrinth' : 'curse'
  ); // 'curse' | 'modrinth'
  const [projectType, setProjectType] = useState(() =>
    initialProjectType && ['mod', 'resourcepack', 'shader'].includes(initialProjectType)
      ? initialProjectType
      : 'mod'
  ); // 'mod' | 'resourcepack' | 'shader'

  useEffect(() => {
    if (initialProjectType && ['mod', 'resourcepack', 'shader'].includes(initialProjectType)) {
      setProjectType(initialProjectType);
      if (initialProjectType === 'resourcepack' || initialProjectType === 'shader') {
        setSource('modrinth');
      }
    }
  }, [initialProjectType]);

  const [mods, setMods] = useState([]);
  const [installedMods, setInstalledMods] = useState([]);
  const [search, setSearch] = useState('');
  const [activeCategory, setActiveCategory] = useState('');
  const [sortBy, setSortBy] = useState('popular');
  const [page, setPage] = useState(0);
  const [loading, setLoading] = useState(false);
  const [installingTarget, setInstallingTarget] = useState(null); // project slug
  const [error, setError] = useState('');

  const [layoutMode, setLayoutMode] = useState('grid'); // 'grid' | 'list' | 'compact'
  const [sidebarSearch, setSidebarSearch] = useState('');
  const [refreshing, setRefreshing] = useState(false);
  const [showSidebar, setShowSidebar] = useState(true);
  const [translatedBody, setTranslatedBody] = useState('');
  const [translatingBody, setTranslatingBody] = useState(false);

  // Detailed view states
  const [selectedMod, setSelectedMod] = useState(null);
  const [selectedModData, setSelectedModData] = useState(null);
  const [versionsList, setVersionsList] = useState([]);
  const [detailsLoading, setDetailsLoading] = useState(false);
  const [activeScreenshotIndex, setActiveScreenshotIndex] = useState(0);
  const [selectedTab, setSelectedTab] = useState('description'); // 'description' | 'versions' | 'dependencies' | 'gallery'

  const [selectedPublisher, setSelectedPublisher] = useState(null);
  const [favorites, setFavorites] = useState(() => {
    try {
      return JSON.parse(localStorage.getItem('favorite_mods') || '[]');
    } catch {
      return [];
    }
  });

  const scrollPositionRef = useRef(0);
  const listScrollRef = useRef(null);

  const catalogScrollRef = useCallback((node) => {
    if (node !== null && scrollPositionRef.current > 0) {
      requestAnimationFrame(() => {
        if (node) {
          node.scrollTop = scrollPositionRef.current;
        }
      });
    }
    listScrollRef.current = node;
  }, []);

  const getCurseLoader = (l) => {
    if (l === 'hybrid') return 'forge';
    if (l === 'vanilla' || !l) return null;
    return l;
  };

  const loader = getCurseLoader(currentPack?.loaderType);

  const fetchInstalledMods = useCallback(async () => {
    if (!currentPack || !currentPack.clientDir) return;
    const res = await window.electronAPI.getInstalledMods(currentPack.clientDir, projectType);
    if (res.success) {
      setInstalledMods(res.mods);
    }
  }, [currentPack, projectType]);

  const getSortParams = (sortKey) => {
    if (sortKey === 'downloads') return { sortField: 6, sortOrder: 'desc' };
    if (sortKey === 'updated') return { sortField: 3, sortOrder: 'desc' };
    if (sortKey === 'name') return { sortField: 4, sortOrder: 'asc' };
    return { sortField: 2, sortOrder: 'desc' };
  };

  const translateShortDescriptions = useCallback(async (hits, append = false) => {
    if (!hits || hits.length === 0) return;
    try {
      const descriptions = hits.map(h => h.description || '');
      const batchText = descriptions.join('\n837492\n');
      const res = await window.electronAPI.translateText(batchText, 'ru');
      if (res.success && res.text) {
        const translatedParts = res.text.split('837492').map(p => p.trim());

        if (append) {
          setMods(prev => {
            const baseLength = prev.length - hits.length;
            return prev.map((m, idx) => {
              if (idx >= baseLength) {
                const partIdx = idx - baseLength;
                const trans = translatedParts[partIdx];
                if (trans) return { ...m, description: trans };
              }
              return m;
            });
          });
        } else {
          setMods(prev => prev.map((m, idx) => {
            const trans = translatedParts[idx];
            if (trans) return { ...m, description: trans };
            return m;
          }));
        }
      }
    } catch (err) {
      console.error('Translation error:', err);
    }
  }, [lang]);

  const searchMods = useCallback(async (isLoadMore = false) => {
    if (!currentPack || (projectType === 'mod' && !loader)) return;
    setLoading(true);
    setError('');

    try {
      const queryStr = search.trim();

      if (activeCategory === 'favorites') {
        let favs = [];
        try {
          favs = JSON.parse(localStorage.getItem('favorite_mods') || '[]');
        } catch {
          favs = [];
        }

        const filtered = favs.filter(m =>
          m.source === source &&
          m.projectType === projectType &&
          (!queryStr ||
            (m.title && m.title.toLowerCase().includes(queryStr.toLowerCase())) ||
            (m.author && m.author.toLowerCase().includes(queryStr.toLowerCase())))
        );

        if (sortBy === 'name') {
          filtered.sort((a, b) => (a.title || '').localeCompare(b.title || ''));
        } else {
          filtered.sort((a, b) => (b.downloads || 0) - (a.downloads || 0));
        }

        const pageSize = 12;
        const offset = isLoadMore ? (page + 1) * pageSize : 0;
        const paginated = filtered.slice(0, offset + pageSize);

        setMods(paginated);
        setPage(isLoadMore ? page + 1 : 0);
        setLoading(false);
        return;
      }

      const offset = isLoadMore ? (page + 1) * 12 : 0;
      const { sortField, sortOrder } = getSortParams(sortBy);

      let res;
      if (source === 'curse') {
        res = await window.electronAPI.searchCurse(selectedPublisher ? '' : queryStr, {
          mcVersion: currentPack.mcVersion,
          loader,
          category: selectedPublisher ? '' : activeCategory,
          limit: 12,
          offset,
          sortField,
          sortOrder,
          author: selectedPublisher || undefined,
        });
      } else {
        res = await window.electronAPI.searchModrinth(selectedPublisher ? '' : queryStr, {
          mcVersion: currentPack.mcVersion,
          loader: projectType === 'mod' ? loader : null,
          category: selectedPublisher ? '' : activeCategory,
          limit: 12,
          offset,
          sortField,
          sortOrder,
          projectType,
          author: selectedPublisher || undefined,
        });
      }

      if (!res.success) {
        throw new Error(res.error || t('error'));
      }

      const data = res.data;

      if (isLoadMore) {
        setMods(prev => [...prev, ...data.hits]);
        setPage(page + 1);
        if (lang === 'ru') translateShortDescriptions(data.hits, true);
      } else {
        setMods(data.hits);
        setPage(0);
        if (lang === 'ru') translateShortDescriptions(data.hits, false);
      }
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }, [search, activeCategory, sortBy, page, loader, currentPack, source, projectType, t, lang, translateShortDescriptions, selectedPublisher]);

  useEffect(() => {
    fetchInstalledMods();
  }, [fetchInstalledMods]);

  useEffect(() => {
    scrollPositionRef.current = 0;
    const delayDebounceFn = setTimeout(() => {
      searchMods(false);
    }, 500);
    return () => clearTimeout(delayDebounceFn);
  }, [search, activeCategory, sortBy, source, projectType, selectedPublisher]);

  const getInstalledMap = useCallback(() => {
    if (!currentPack?.id) return {};
    try {
      return JSON.parse(localStorage.getItem(`installed_map_${currentPack.id}_${projectType}`) || '{}');
    } catch {
      return {};
    }
  }, [currentPack, projectType]);

  const saveInstalledMap = useCallback((map) => {
    if (!currentPack?.id) return;
    localStorage.setItem(`installed_map_${currentPack.id}_${projectType}`, JSON.stringify(map));
  }, [currentPack, projectType]);

  const getInstalledFileName = useCallback((mod) => {
    if (!mod) return null;
    const map = getInstalledMap();

    if (mod.id && map[mod.id]) {
      const fileName = map[mod.id];
      if (installedMods.includes(fileName)) return fileName;
    }

    if (mod.slug) {
      const slugLower = mod.slug.toLowerCase();
      const slugNoDashes = slugLower.replace(/-/g, '');
      const found = installedMods.find(f => {
        const fileLower = f.toLowerCase();
        return fileLower.includes(slugLower) || fileLower.includes(slugNoDashes);
      });
      if (found) {
        if (mod.id) {
          map[mod.id] = found;
          saveInstalledMap(map);
        }
        return found;
      }
    }
    return null;
  }, [installedMods, getInstalledMap, saveInstalledMap]);

  const handleInstallToggle = async (mod) => {
    setInstallingTarget(mod.slug);
    try {
      const installedFile = getInstalledFileName(mod);

      if (installedFile) {
        const resDel = await window.electronAPI.deleteMod(currentPack.clientDir, installedFile, projectType);
        if (!resDel.success) throw new Error(resDel.error);

        const map = getInstalledMap();
        delete map[mod.id];
        saveInstalledMap(map);
      } else {
        const effectiveType = mod?.project_type || projectType;
        const modrinthLoaders = effectiveType === 'mod' && loader ? [loader] : [];
        const res = source === 'curse'
          ? await window.electronAPI.getCurseVersions(mod.id, loader ? [loader] : [], [currentPack.mcVersion])
          : await window.electronAPI.getModrinthVersions(mod.id, modrinthLoaders, [currentPack.mcVersion]);
        if (!res.success) throw new Error(res.error || t('mods_no_versions'));

        const versions = res.data;
        if (!versions || versions.length === 0) throw new Error(t('mods_no_versions'));

        const latestVersion = versions[0];
        const file = latestVersion.files.find(f => f.primary) || latestVersion.files[0];

        const resDl = await window.electronAPI.downloadMod(file.url, currentPack.clientDir, file.filename, projectType);
        if (!resDl.success) throw new Error(resDl.error);

        const map = getInstalledMap();
        map[mod.id] = file.filename;
        saveInstalledMap(map);
      }

      await fetchInstalledMods();
    } catch (err) {
      showAlert(t('error'), err.message);
    } finally {
      setInstallingTarget(null);
    }
  };

  const handleInstallVersion = async (mod, versionFile) => {
    setInstallingTarget(mod.slug);
    try {
      const file = versionFile.files[0];
      if (!file) throw new Error(t('error'));

      const resDl = await window.electronAPI.downloadMod(file.url, currentPack.clientDir, file.filename, projectType);
      if (!resDl.success) throw new Error(resDl.error);

      const map = getInstalledMap();
      map[mod.id] = file.filename;
      saveInstalledMap(map);

      await fetchInstalledMods();
    } catch (err) {
      showAlert(t('error'), err.message);
    } finally {
      setInstallingTarget(null);
    }
  };

  const handleUninstallVersion = async (mod, fileName) => {
    setInstallingTarget(mod.slug);
    try {
      const resDel = await window.electronAPI.deleteMod(currentPack.clientDir, fileName, projectType);
      if (!resDel.success) throw new Error(resDel.error);

      const map = getInstalledMap();
      delete map[mod.id];
      saveInstalledMap(map);

      await fetchInstalledMods();
    } catch (err) {
      showAlert(t('error'), err.message);
    } finally {
      setInstallingTarget(null);
    }
  };

  const handleOpenDetails = async (mod, sourceOverride) => {
    if (listScrollRef.current) {
      scrollPositionRef.current = listScrollRef.current.scrollTop;
    }
    const activeSource = sourceOverride || source;
    if (sourceOverride && sourceOverride !== source) {
      setSource(sourceOverride);
    }
    setSelectedMod(mod);
    setDetailsLoading(true);
    setError('');
    setSelectedModData(null);
    setVersionsList([]);
    setActiveScreenshotIndex(0);
    setSelectedTab('description');
    setTranslatedBody('');
    setTranslatingBody(false);

    try {
      const effectiveType = mod?.project_type || projectType;
      const modrinthLoaders = effectiveType === 'mod' && loader ? [loader] : [];
      const [projRes, versionsRes] = await Promise.all([
        activeSource === 'curse'
          ? window.electronAPI.getCurseProject(mod.id)
          : window.electronAPI.getModrinthProject(mod.id),
        activeSource === 'curse'
          ? window.electronAPI.getCurseVersions(mod.id, loader ? [loader] : [], [currentPack.mcVersion])
          : window.electronAPI.getModrinthVersions(mod.id, modrinthLoaders, [currentPack.mcVersion]),
      ]);

      if (!projRes.success) {
        throw new Error(projRes.error || (isRu ? 'Не удалось загрузить детали мода' : 'Failed to load details'));
      }
      setSelectedModData(projRes.data);
      if (versionsRes.success) {
        setVersionsList(versionsRes.data);
      }
    } catch (err) {
      setError(err.message);
    } finally {
      setDetailsLoading(false);
    }
  };

  const toggleFavorite = (mod, e) => {
    if (e) e.stopPropagation();
    const modId = mod.id || mod.project_id;
    setFavorites(prev => {
      let updated;
      const exists = prev.some(f => f.id === modId && f.source === source && f.projectType === projectType);
      if (exists) {
        updated = prev.filter(f => !(f.id === modId && f.source === source && f.projectType === projectType));
      } else {
        const newFav = {
          id: modId,
          project_id: mod.project_id || modId,
          title: mod.title,
          icon_url: mod.icon_url,
          author: mod.author || 'Неизвестен',
          downloads: mod.downloads || 0,
          categories: mod.categories || [],
          description: mod.description || '',
          slug: mod.slug,
          source,
          projectType,
        };
        updated = [...prev, newFav];
      }
      localStorage.setItem('favorite_mods', JSON.stringify(updated));

      if (activeCategory === 'favorites' && exists) {
        setMods(prevMods => prevMods.filter(m => (m.id || m.project_id) !== modId));
      }
      return updated;
    });
  };

  const handlePublisherClick = (authorName, e) => {
    if (e) e.stopPropagation();
    if (!authorName || authorName === 'Неизвестен' || authorName === 'Unknown') return;
    setSelectedPublisher(authorName);
    setSelectedMod(null);
    setSelectedModData(null);
    setMods([]);
    setPage(0);
  };

  const handleOpenFolder = () => {
    if (currentPack) window.electronAPI.openClientFolder(currentPack);
  };

  const parseMarkdown = (md) => {
    if (!md) return '';
    if (md.trim().startsWith('<') || md.includes('<p>') || md.includes('</div>') || md.includes('<a ')) {
      return md;
    }
    return md
      .replace(/\*\*(.*?)\*\*/g, '<strong>$1</strong>')
      .replace(/\*(.*?)\*/g, '<em>$1</em>')
      .replace(/^### (.*$)/gim, '<h4 style="margin: 14px 0 6px; color: var(--dv-text-primary); font-weight: 700;">$1</h4>')
      .replace(/^## (.*$)/gim, '<h3 style="margin: 18px 0 8px; color: var(--dv-text-primary); font-weight: 800;">$1</h3>')
      .replace(/^# (.*$)/gim, '<h2 style="margin: 22px 0 10px; color: var(--dv-text-primary); font-weight: 800;">$1</h2>')
      .replace(/^\s*-\s+(.*$)/gim, '<li style="margin-left: 18px; margin-bottom: 5px; color: var(--dv-text-secondary);">$1</li>')
      .replace(/^\s*\*\s+(.*$)/gim, '<li style="margin-left: 18px; margin-bottom: 5px; color: var(--dv-text-secondary);">$1</li>')
      .replace(/```([\s\S]*?)```/g, '<pre style="background: var(--dv-surface); padding: 12px; border-radius: 10px; overflow-x: auto; font-family: var(--dv-font-mono); color: var(--dv-text-primary); margin: 12px 0; border: 1px solid var(--dl-border);">$1</pre>')
      .replace(/`([^`\n]+?)`/g, '<code style="background: rgba(255,255,255,0.07); padding: 2px 6px; border-radius: 5px; font-family: var(--dv-font-mono); color: var(--dv-text-primary);">$1</code>')
      .replace(/\n/g, '<br/>');
  };

  const handleDescriptionClick = (e) => {
    const target = e.target.closest('a');
    if (target && target.href) {
      e.preventDefault();
      window.electronAPI.openExternalLink(target.href);
    }
  };

  const handleTranslateBody = async () => {
    if (!selectedModData || !selectedModData.body) return;
    setTranslatingBody(true);
    try {
      const res = await window.electronAPI.translateText(selectedModData.body, 'ru');
      if (res.success && res.text) {
        setTranslatedBody(res.text);
      } else {
        throw new Error(res.error || 'Translation failed');
      }
    } catch (err) {
      showAlert(t('error'), err.message);
    } finally {
      setTranslatingBody(false);
    }
  };

  const handleRefresh = async () => {
    setRefreshing(true);
    try {
      await Promise.all([fetchInstalledMods(), searchMods(false)]);
    } catch (err) {
      console.error(err);
    } finally {
      setRefreshing(false);
    }
  };

  const handleToggleMod = async (fileName) => {
    if (!currentPack || !currentPack.clientDir) return;
    try {
      const res = await window.electronAPI.toggleMod(currentPack.clientDir, fileName, projectType);
      if (res.success) {
        await fetchInstalledMods();
      } else {
        throw new Error(res.error);
      }
    } catch (err) {
      showAlert(t('error'), err.message);
    }
  };

  const handleDeleteMod = async (fileName) => {
    if (!currentPack || !currentPack.clientDir) return;
    const confirmMsg = isRu
      ? `Вы действительно хотите удалить ${fileName}?`
      : `Are you sure you want to delete ${fileName}?`;
    const confirmed = await showConfirm(isRu ? 'Удалить?' : 'Delete?', confirmMsg);
    if (!confirmed) return;
    try {
      const res = await window.electronAPI.deleteMod(currentPack.clientDir, fileName, projectType);
      if (res.success) {
        const map = getInstalledMap();
        for (const key of Object.keys(map)) {
          if (map[key] === fileName || map[key] === fileName.replace('.disabled', '')) {
            delete map[key];
          }
        }
        saveInstalledMap(map);
        await fetchInstalledMods();
      } else {
        throw new Error(res.error);
      }
    } catch (err) {
      showAlert(t('error'), err.message);
    }
  };

  const handleInstalledModClick = async (fileName) => {
    const baseName = fileName.toLowerCase().endsWith('.disabled') ? fileName.slice(0, -9) : fileName;
    const map = getInstalledMap();
    const foundModId = Object.keys(map).find(key => {
      const val = map[key];
      return val === fileName || val === baseName || (val && val.replace('.disabled', '') === baseName);
    });

    if (foundModId) {
      const isCurseId = /^\d+$/.test(foundModId);
      handleOpenDetails({ id: foundModId }, isCurseId ? 'curse' : 'modrinth');
    } else {
      const matchedMod = mods.find(m => {
        const installed = getInstalledFileName(m);
        return installed === fileName || (installed && installed.replace('.disabled', '').toLowerCase() === baseName.toLowerCase());
      });
      if (matchedMod) {
        handleOpenDetails(matchedMod, source);
      } else {
        const info = getFriendlyModInfo(fileName);
        setSearch(info.title);
      }
    }
  };

  const getFriendlyModInfo = (fileName) => {
    const baseName = fileName.toLowerCase().endsWith('.disabled') ? fileName.slice(0, -9) : fileName;
    const matchedMod = mods.find(m => {
      const installed = getInstalledFileName(m);
      return installed === fileName || (installed && installed.replace('.disabled', '').toLowerCase() === baseName.toLowerCase());
    });
    if (matchedMod) {
      return { title: matchedMod.title, icon_url: matchedMod.icon_url, author: matchedMod.author };
    }

    let namePart = baseName.replace(/\.jar$|\.zip$/i, '');
    namePart = namePart.split('-')[0].split('_')[0];
    const readable = namePart
      .replace(/[-_]/g, ' ')
      .replace(/([a-z])([A-Z])/g, '$1 $2')
      .replace(/^./, str => str.toUpperCase());

    return { title: readable, icon_url: null, author: null };
  };

  const formatDownloads = (dl) => {
    if (!dl) return '0';
    if (dl >= 1000000) return `${(dl / 1000000).toFixed(1)}M`;
    if (dl >= 1000) return `${(dl / 1000).toFixed(0)}K`;
    return String(dl);
  };

  if (!loader && projectType === 'mod') {
    return (
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', height: '100%', width: '100%' }} className="tab-enter">
        <GlassPanel variant="elevated" padding="32px" style={{ maxWidth: '460px', textAlign: 'center', display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '14px' }}>
          <div style={{ width: '48px', height: '48px', borderRadius: 'var(--dv-radius-md)', background: 'rgba(255, 85, 85, 0.14)', border: '1px solid rgba(255, 85, 85, 0.3)', display: 'flex', alignItems: 'center', justifyContent: 'center', color: 'var(--dv-danger)', fontSize: '20px' }}>
            <i className="fa-solid fa-triangle-exclamation" />
          </div>
          <h2 className="dl-display" style={{ fontSize: '20px', margin: 0, color: 'var(--dv-text-primary)' }}>
            {isRu ? 'Моды не поддерживаются' : 'Mods unsupported'}
          </h2>
          <p style={{ color: 'var(--dv-text-secondary)', fontSize: '13px', lineHeight: 1.55, margin: 0 }}>
            {isRu
              ? 'Vanilla-сборки не поддерживают модификации, но вы можете устанавливать ресурс-паки и шейдеры.'
              : 'Vanilla modpacks do not support mods, but you can still install resource packs and shaders.'}
          </p>
          <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', justifyContent: 'center' }}>
            <DvButton
              variant="secondary"
              icon="fa-palette"
              onClick={() => {
                setSource('modrinth');
                setProjectType('resourcepack');
              }}
            >
              {t('mods_type_rp')}
            </DvButton>
            <DvButton
              variant="secondary"
              icon="fa-wand-magic-sparkles"
              onClick={() => {
                setSource('modrinth');
                setProjectType('shader');
              }}
            >
              {t('mods_type_shaders')}
            </DvButton>
            <DvButton variant="primary" icon="fa-arrow-left" onClick={onBack}>
              {isRu ? 'Вернуться к сборке' : 'Return to pack'}
            </DvButton>
          </div>
        </GlassPanel>
      </div>
    );
  }

  const renderInstalledTag = (localFile, compact = false) => {
    const isDisabled = localFile.endsWith('.disabled');
    return (
      <span
        style={{
          fontSize: '10px',
          fontWeight: 700,
          padding: compact ? '2px 6px' : '2px 8px',
          borderRadius: 'var(--dv-radius-sm)',
          background: isDisabled ? 'rgba(245, 166, 35, 0.14)' : 'var(--dl-accent-soft)',
          border: isDisabled ? '1px solid rgba(245, 166, 35, 0.35)' : '1px solid var(--dl-accent-border)',
          color: isDisabled ? 'var(--dv-warning)' : 'var(--dl-accent)',
          whiteSpace: 'nowrap',
        }}
      >
        {compact
          ? (isRu ? (isDisabled ? 'Откл' : 'Уст') : (isDisabled ? 'Off' : 'On'))
          : (isRu ? (isDisabled ? 'Отключён' : 'Установлен') : (isDisabled ? 'Disabled' : 'Installed'))}
      </span>
    );
  };

  const renderGridCard = (mod) => {
    const localFile = getInstalledFileName(mod);
    const isInstalled = !!localFile;
    const isFav = favorites.some(f => f.id === mod.id && f.source === source && f.projectType === projectType);

    return (
      <dv-spotlight-card
        key={mod.project_id || mod.id}
        padding="md"
        size="240"
        onClick={() => handleOpenDetails(mod)}
        style={{
          display: 'block',
          cursor: 'pointer',
          borderColor: isInstalled ? 'var(--dl-accent-border)' : undefined,
        }}
      >
        <div style={{ display: 'flex', flexDirection: 'column', gap: '12px', height: '100%' }}>
          {/* Верхняя полоса: теги + звезда + статус */}
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '8px' }}>
            <div style={{ display: 'flex', gap: '5px', minWidth: 0, overflow: 'hidden' }}>
              {(mod.categories || []).slice(0, 2).map(cat => (
                <span
                  key={cat}
                  style={{
                    padding: '2px 7px',
                    background: 'rgba(255, 255, 255, 0.05)',
                    border: '1px solid var(--dl-border)',
                    borderRadius: 'var(--dv-radius-sm)',
                    fontSize: '10px',
                    fontWeight: 600,
                    color: 'var(--dv-text-secondary)',
                    whiteSpace: 'nowrap',
                  }}
                >
                  {cat}
                </span>
              ))}
            </div>

            <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexShrink: 0 }} onClick={(e) => e.stopPropagation()}>
              <button
                type="button"
                onClick={(e) => toggleFavorite(mod, e)}
                style={{
                  background: 'transparent',
                  border: 'none',
                  padding: '2px',
                  color: isFav ? 'var(--dv-warning)' : 'var(--dv-text-muted)',
                  cursor: 'pointer',
                  fontSize: '13px',
                }}
              >
                <i className={isFav ? 'fa-solid fa-star' : 'fa-regular fa-star'} />
              </button>
              {isInstalled && renderInstalledTag(localFile)}
            </div>
          </div>

          {/* Иконка и название */}
          <div style={{ display: 'flex', gap: '12px', alignItems: 'center', minWidth: 0 }}>
            {mod.icon_url ? (
              <img
                src={mod.icon_url}
                alt={mod.title}
                style={{ width: '44px', height: '44px', borderRadius: 'var(--dv-radius-md)', objectFit: 'cover', flexShrink: 0, border: '1px solid var(--dl-border)' }}
              />
            ) : (
              <div style={{ width: '44px', height: '44px', borderRadius: 'var(--dv-radius-md)', background: 'var(--dl-glass-subtle)', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: '16px', color: 'var(--dv-text-muted)', border: '1px solid var(--dl-border)', flexShrink: 0 }}>
                <i className="fa-solid fa-puzzle-piece" />
              </div>
            )}
            <div style={{ flex: 1, minWidth: 0 }}>
              <h3 style={{ margin: 0, fontSize: '14px', fontWeight: 700, color: 'var(--dv-text-primary)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                {mod.title}
              </h3>
              <button
                type="button"
                onClick={(e) => handlePublisherClick(mod.author, e)}
                style={{
                  margin: '2px 0 0',
                  padding: 0,
                  background: 'transparent',
                  border: 'none',
                  fontSize: '11.5px',
                  color: 'var(--dl-accent)',
                  fontWeight: 600,
                  cursor: 'pointer',
                }}
              >
                {mod.author}
              </button>
            </div>
          </div>

          {/* Описание */}
          <p style={{ margin: 0, fontSize: '12px', color: 'var(--dv-text-secondary)', lineHeight: 1.48, display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical', overflow: 'hidden', flexGrow: 1 }}>
            {mod.description}
          </p>

          <div style={{ height: '1px', background: 'var(--dl-border)' }} />

          {/* Низ карточки: скачивания + действия */}
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '8px' }} onClick={(e) => e.stopPropagation()}>
            <span className="dl-mono" style={{ display: 'flex', alignItems: 'center', gap: '5px', fontSize: '11.5px', color: 'var(--dv-text-muted)', fontWeight: 600 }}>
              <i className="fa-solid fa-download" style={{ fontSize: '10px' }} />
              {formatDownloads(mod.downloads)}
            </span>

            <div style={{ display: 'flex', gap: '6px', alignItems: 'center' }}>
              {mod.websiteUrl && (
                <DvIconButton
                  icon="fa-arrow-up-right-from-square"
                  label={isRu ? 'Открыть в браузере' : 'Open in browser'}
                  variant="ghost"
                  size={28}
                  onClick={(e) => {
                    e.stopPropagation();
                    window.electronAPI.openExternalLink(mod.websiteUrl);
                  }}
                />
              )}
              <DvButton
                variant={isInstalled ? 'danger' : 'primary'}
                size="sm"
                icon={isInstalled ? 'fa-trash' : 'fa-download'}
                loading={installingTarget === mod.slug}
                onClick={() => handleInstallToggle(mod)}
              >
                {isInstalled ? t('mods_uninstall_btn') : t('mods_install_btn')}
              </DvButton>
            </div>
          </div>
        </div>
      </dv-spotlight-card>
    );
  };

  const renderListCard = (mod) => {
    const localFile = getInstalledFileName(mod);
    const isInstalled = !!localFile;
    const isFav = favorites.some(f => f.id === mod.id && f.source === source && f.projectType === projectType);

    return (
      <div
        key={mod.project_id || mod.id}
        onClick={() => handleOpenDetails(mod)}
        className="dl-glass"
        style={{
          padding: '10px 14px',
          borderColor: isInstalled ? 'var(--dl-accent-border)' : 'var(--dl-border)',
          display: 'flex',
          alignItems: 'center',
          gap: '12px',
          cursor: 'pointer',
          transition: 'border-color var(--dv-duration-fast) var(--dv-ease), background-color var(--dv-duration-fast) var(--dv-ease)',
        }}
      >
        {mod.icon_url ? (
          <img src={mod.icon_url} alt={mod.title} style={{ width: '38px', height: '38px', borderRadius: 'var(--dv-radius-md)', objectFit: 'cover', flexShrink: 0 }} />
        ) : (
          <div style={{ width: '38px', height: '38px', borderRadius: 'var(--dv-radius-md)', background: 'var(--dl-glass-subtle)', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: '15px', color: 'var(--dv-text-muted)', border: '1px solid var(--dl-border)', flexShrink: 0 }}>
            <i className="fa-solid fa-puzzle-piece" />
          </div>
        )}

        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
            <h4 style={{ margin: 0, fontSize: '13.5px', fontWeight: 700, color: 'var(--dv-text-primary)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', maxWidth: '240px' }}>
              {mod.title}
            </h4>
            <button
              type="button"
              onClick={(e) => handlePublisherClick(mod.author, e)}
              style={{ background: 'transparent', border: 'none', padding: 0, fontSize: '11px', color: 'var(--dl-accent)', fontWeight: 600, cursor: 'pointer' }}
            >
              by {mod.author}
            </button>
            {isInstalled && renderInstalledTag(localFile, true)}
          </div>
          <p style={{ margin: '2px 0 0', fontSize: '11.5px', color: 'var(--dv-text-secondary)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
            {mod.description}
          </p>
        </div>

        <span className="dl-mono" style={{ fontSize: '11.5px', color: 'var(--dv-text-muted)', display: 'flex', alignItems: 'center', gap: '5px', flexShrink: 0 }}>
          <i className="fa-solid fa-download" style={{ fontSize: '10px' }} />
          {formatDownloads(mod.downloads)}
        </span>

        <div onClick={(e) => e.stopPropagation()} style={{ display: 'flex', alignItems: 'center', gap: '6px', flexShrink: 0 }}>
          <button
            type="button"
            onClick={(e) => toggleFavorite(mod, e)}
            style={{ background: 'transparent', border: 'none', color: isFav ? 'var(--dv-warning)' : 'var(--dv-text-muted)', cursor: 'pointer', fontSize: '13px', padding: '4px' }}
          >
            <i className={isFav ? 'fa-solid fa-star' : 'fa-regular fa-star'} />
          </button>
          {mod.websiteUrl && (
            <DvIconButton
              icon="fa-arrow-up-right-from-square"
              label={isRu ? 'Открыть в браузере' : 'Open in browser'}
              variant="ghost"
              size={28}
              onClick={(e) => {
                e.stopPropagation();
                window.electronAPI.openExternalLink(mod.websiteUrl);
              }}
            />
          )}
          <DvIconButton
            icon={installingTarget === mod.slug ? 'fa-circle-notch fa-spin' : (isInstalled ? 'fa-trash' : 'fa-download')}
            label={isInstalled ? t('mods_uninstall_btn') : t('mods_install_btn')}
            danger={isInstalled}
            variant="secondary"
            size={28}
            disabled={installingTarget === mod.slug}
            onClick={() => handleInstallToggle(mod)}
          />
        </div>
      </div>
    );
  };

  const renderCompactCard = (mod) => {
    const localFile = getInstalledFileName(mod);
    const isInstalled = !!localFile;
    const isFav = favorites.some(f => f.id === mod.id && f.source === source && f.projectType === projectType);

    return (
      <div
        key={mod.project_id || mod.id}
        onClick={() => handleOpenDetails(mod)}
        className="dl-glass"
        style={{
          padding: '12px',
          borderColor: isInstalled ? 'var(--dl-accent-border)' : 'var(--dl-border)',
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          gap: '8px',
          cursor: 'pointer',
          textAlign: 'center',
          position: 'relative',
        }}
      >
        {isInstalled && (
          <div
            style={{
              position: 'absolute',
              top: '9px',
              right: '9px',
              width: '7px',
              height: '7px',
              borderRadius: '50%',
              background: localFile.endsWith('.disabled') ? 'var(--dv-warning)' : 'var(--dl-accent)',
            }}
          />
        )}

        {mod.icon_url ? (
          <img src={mod.icon_url} alt={mod.title} style={{ width: '38px', height: '38px', borderRadius: 'var(--dv-radius-md)', objectFit: 'cover' }} />
        ) : (
          <div style={{ width: '38px', height: '38px', borderRadius: 'var(--dv-radius-md)', background: 'var(--dl-glass-subtle)', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: '14px', color: 'var(--dv-text-muted)', border: '1px solid var(--dl-border)' }}>
            <i className="fa-solid fa-puzzle-piece" />
          </div>
        )}

        <div style={{ width: '100%', minWidth: 0 }}>
          <h4 style={{ margin: 0, fontSize: '12px', fontWeight: 700, color: 'var(--dv-text-primary)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
            {mod.title}
          </h4>
          <button
            type="button"
            onClick={(e) => handlePublisherClick(mod.author, e)}
            style={{ background: 'transparent', border: 'none', padding: 0, fontSize: '10.5px', color: 'var(--dv-text-muted)', cursor: 'pointer', maxWidth: '100%', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}
          >
            {mod.author}
          </button>
        </div>

        <div
          onClick={(e) => e.stopPropagation()}
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            width: '100%',
            marginTop: 'auto',
            paddingTop: '6px',
            borderTop: '1px solid var(--dl-border)',
          }}
        >
          <div style={{ display: 'flex', gap: '6px', alignItems: 'center' }}>
            <button
              type="button"
              onClick={(e) => toggleFavorite(mod, e)}
              style={{ background: 'transparent', border: 'none', padding: 0, color: isFav ? 'var(--dv-warning)' : 'var(--dv-text-muted)', cursor: 'pointer', fontSize: '11px' }}
            >
              <i className={isFav ? 'fa-solid fa-star' : 'fa-regular fa-star'} />
            </button>
            <span className="dl-mono" style={{ fontSize: '10px', color: 'var(--dv-text-muted)' }}>
              {formatDownloads(mod.downloads)}
            </span>
          </div>

          <div style={{ display: 'flex', gap: '6px', alignItems: 'center' }}>
            {mod.websiteUrl && (
              <button
                type="button"
                onClick={(e) => { e.stopPropagation(); window.electronAPI.openExternalLink(mod.websiteUrl); }}
                style={{ background: 'transparent', border: 'none', color: 'var(--dv-text-secondary)', cursor: 'pointer', fontSize: '11px', padding: 0 }}
                title={isRu ? 'Открыть в браузере' : 'Open in browser'}
              >
                <i className="fa-solid fa-arrow-up-right-from-square" />
              </button>
            )}
            <button
              type="button"
              disabled={installingTarget === mod.slug}
              onClick={() => handleInstallToggle(mod)}
              style={{
                background: 'transparent',
                border: 'none',
                color: isInstalled ? 'var(--dv-danger)' : 'var(--dl-accent)',
                cursor: 'pointer',
                fontSize: '11px',
                padding: 0,
              }}
            >
              {installingTarget === mod.slug ? (
                <i className="fa-solid fa-circle-notch fa-spin" />
              ) : isInstalled ? (
                <i className="fa-solid fa-trash" />
              ) : (
                <i className="fa-solid fa-download" />
              )}
            </button>
          </div>
        </div>
      </div>
    );
  };

  const renderSkeletons = (layout) => {
    if (layout === 'grid') {
      return Array.from({ length: 6 }).map((_, idx) => (
        <GlassPanel key={idx} variant="subtle" padding="18px" style={{ height: '164px', display: 'flex', flexDirection: 'column', gap: '12px' }}>
          <div style={{ display: 'flex', gap: '12px', alignItems: 'center' }}>
            <div className="skeleton-shimmer" style={{ width: '44px', height: '44px', borderRadius: 'var(--dv-radius-md)' }} />
            <div style={{ flex: 1, display: 'flex', flexDirection: 'column', gap: '6px' }}>
              <div className="skeleton-shimmer" style={{ height: '14px', borderRadius: '4px', width: '70%' }} />
              <div className="skeleton-shimmer" style={{ height: '10px', borderRadius: '4px', width: '45%' }} />
            </div>
          </div>
          <div className="skeleton-shimmer" style={{ height: '12px', borderRadius: '4px', width: '100%', marginTop: '4px' }} />
          <div className="skeleton-shimmer" style={{ height: '12px', borderRadius: '4px', width: '78%' }} />
        </GlassPanel>
      ));
    }
    if (layout === 'list') {
      return Array.from({ length: 4 }).map((_, idx) => (
        <GlassPanel key={idx} variant="subtle" padding="10px 14px" style={{ height: '60px', display: 'flex', alignItems: 'center', gap: '12px' }}>
          <div className="skeleton-shimmer" style={{ width: '38px', height: '38px', borderRadius: 'var(--dv-radius-md)', flexShrink: 0 }} />
          <div style={{ flex: 1, display: 'flex', flexDirection: 'column', gap: '6px' }}>
            <div className="skeleton-shimmer" style={{ height: '12px', borderRadius: '4px', width: '32%' }} />
            <div className="skeleton-shimmer" style={{ height: '9px', borderRadius: '4px', width: '62%' }} />
          </div>
        </GlassPanel>
      ));
    }
    return Array.from({ length: 8 }).map((_, idx) => (
      <GlassPanel key={idx} variant="subtle" padding="12px" style={{ height: '112px', display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '8px' }}>
        <div className="skeleton-shimmer" style={{ width: '38px', height: '38px', borderRadius: 'var(--dv-radius-md)' }} />
        <div className="skeleton-shimmer" style={{ height: '10px', borderRadius: '4px', width: '78%' }} />
        <div className="skeleton-shimmer" style={{ height: '8px', borderRadius: '4px', width: '50%' }} />
      </GlassPanel>
    ));
  };

  const pageTitle = selectedPublisher
    ? `${isRu ? 'Автор' : 'Publisher'}: ${selectedPublisher}`
    : source === 'curse'
    ? t('tab_mods')
    : projectType === 'mod'
    ? (isRu ? 'Моды Modrinth' : 'Modrinth Mods')
    : projectType === 'resourcepack'
    ? t('mods_type_rp')
    : t('mods_type_shaders');

  const sortDropdownOptions = SORT_OPTIONS.map(opt => ({
    value: opt.id,
    label: t(opt.nameKey),
    icon: opt.icon,
  }));

  const currentTypeLabel = projectType === 'mod'
    ? (isRu ? 'мод' : 'mod')
    : projectType === 'resourcepack'
    ? (isRu ? 'ресурс-пак' : 'pack')
    : (isRu ? 'шейдер' : 'shader');

  return (
    <div style={{ display: 'flex', flexDirection: 'column', height: '100%', minHeight: 0, width: '100%' }} className="tab-enter">
      <style>{`
        .mod-desc-content img {
          max-width: 100%;
          height: auto !important;
          border-radius: var(--dv-radius-md);
          margin: 12px 0;
          display: block;
        }
        .mod-desc-content a {
          color: var(--dl-accent);
          text-decoration: none;
          font-weight: 600;
        }
        .mod-desc-content a:hover {
          text-decoration: underline;
        }
        .mod-desc-content ul, .mod-desc-content ol {
          margin: 10px 0 10px 20px;
        }
        .mod-desc-content li {
          margin-bottom: 6px;
          color: var(--dv-text-secondary);
        }
        .skeleton-shimmer {
          background: linear-gradient(90deg, rgba(255,255,255,0.02) 25%, rgba(255,255,255,0.07) 50%, rgba(255,255,255,0.02) 75%);
          background-size: 200% 100%;
          animation: dlShimmer 1.5s infinite linear;
        }
        @keyframes dlShimmer {
          0% { background-position: -200% 0; }
          100% { background-position: 200% 0; }
        }
      `}</style>

      {!selectedMod ? (
        <>
          <SectionHeader
            title={pageTitle}
            subtitle={
              <span className="dl-mono">
                {currentPack?.name} · {loader || 'Vanilla'} {currentPack?.mcVersion} · {t('mods_installed')}: {installedMods.length}
              </span>
            }
            actions={
              <>
                <DvButton
                  variant="ghost"
                  size="sm"
                  icon="fa-arrow-left"
                  onClick={() => {
                    if (selectedPublisher) {
                      setSelectedPublisher(null);
                      setMods([]);
                      setPage(0);
                    } else {
                      onBack();
                    }
                  }}
                >
                  {isRu ? 'Назад' : 'Back'}
                </DvButton>

                <DvSegmented
                  size="sm"
                  value={source}
                  onChange={(val) => {
                    setSource(val);
                    if (val === 'curse') setProjectType('mod');
                    setMods([]);
                    setPage(0);
                  }}
                  items={[
                    { id: 'curse', label: 'CurseForge', icon: 'fa-fire' },
                    { id: 'modrinth', label: 'Modrinth', icon: 'fa-leaf' },
                  ]}
                />

                {source === 'modrinth' && (
                  <DvSegmented
                    size="sm"
                    value={projectType}
                    onChange={(val) => {
                      setProjectType(val);
                      setMods([]);
                      setPage(0);
                    }}
                    items={[
                      { id: 'mod', label: t('mods_type_mods') },
                      { id: 'resourcepack', label: isRu ? 'Ресурспаки' : 'Packs' },
                      { id: 'shader', label: t('mods_type_shaders') },
                    ]}
                  />
                )}

                <DvIconButton
                  icon="fa-list-check"
                  label={isRu ? 'Установленные' : 'Installed'}
                  variant="secondary"
                  active={showSidebar}
                  size={34}
                  onClick={() => setShowSidebar(v => !v)}
                />
                <DvIconButton
                  icon={refreshing ? 'fa-arrows-rotate fa-spin' : 'fa-arrows-rotate'}
                  label={isRu ? 'Обновить' : 'Refresh'}
                  variant="secondary"
                  size={34}
                  disabled={refreshing}
                  onClick={handleRefresh}
                />
                <DvIconButton
                  icon="fa-folder-open"
                  label={isRu ? 'Открыть папку' : 'Open Folder'}
                  variant="secondary"
                  size={34}
                  onClick={handleOpenFolder}
                />
              </>
            }
          />

          <div style={{ display: 'flex', gap: '14px', flex: 1, minHeight: 0 }}>
            {/* Левая колонка: фильтры и каталог */}
            <div style={{ flex: 1, minWidth: 0, minHeight: 0, display: 'flex', flexDirection: 'column', gap: '12px' }}>
              <GlassPanel variant="glass" padding="12px 14px" style={{ display: 'flex', flexDirection: 'column', gap: '10px', flexShrink: 0 }}>
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '10px', flexWrap: 'wrap' }}>
                  <DvSearchInput
                    value={search}
                    onChange={(val) => {
                      setSearch(val);
                      setMods([]);
                      setPage(0);
                    }}
                    placeholder={
                      projectType === 'mod'
                        ? t('mods_search_placeholder')
                        : projectType === 'resourcepack'
                        ? (isRu ? 'Поиск ресурс-паков...' : 'Search resource packs...')
                        : (isRu ? 'Поиск шейдеров...' : 'Search shaders...')
                    }
                    width="240px"
                  />

                  <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                    <div style={{ width: '190px' }}>
                      <DvSelect
                        size="sm"
                        value={sortBy}
                        options={sortDropdownOptions}
                        onChange={(val) => {
                          setSortBy(val);
                          setMods([]);
                          setPage(0);
                        }}
                      />
                    </div>

                    <DvSegmented
                      size="sm"
                      value={layoutMode}
                      onChange={setLayoutMode}
                      items={[
                        { id: 'grid', label: '', icon: 'fa-grip' },
                        { id: 'list', label: '', icon: 'fa-list' },
                        { id: 'compact', label: '', icon: 'fa-table-cells' },
                      ]}
                    />
                  </div>
                </div>

                {/* Категории */}
                <div style={{ display: 'flex', gap: '6px', overflowX: 'auto', paddingBottom: '2px' }}>
                  {CATEGORIES.map(cat => {
                    const isActive = activeCategory === cat.id;
                    return (
                      <button
                        key={cat.id}
                        type="button"
                        onClick={() => {
                          setActiveCategory(cat.id);
                          setMods([]);
                          setPage(0);
                        }}
                        style={{
                          padding: '5px 11px',
                          borderRadius: 'var(--dv-radius-md)',
                          border: isActive ? '1px solid var(--dl-accent-border)' : '1px solid var(--dl-border)',
                          background: isActive ? 'var(--dl-accent-soft)' : 'transparent',
                          color: isActive ? 'var(--dl-accent)' : 'var(--dv-text-secondary)',
                          fontWeight: 600,
                          fontSize: '11.5px',
                          cursor: 'pointer',
                          display: 'inline-flex',
                          alignItems: 'center',
                          gap: '6px',
                          whiteSpace: 'nowrap',
                          flexShrink: 0,
                        }}
                      >
                        <i className={`fa-solid ${cat.icon}`} style={{ fontSize: '10px' }} />
                        {t(cat.nameKey)}
                      </button>
                    );
                  })}
                </div>
              </GlassPanel>

              {/* Сетка/список модов */}
              <div ref={catalogScrollRef} style={{ flex: 1, minHeight: 0, overflowY: 'auto', paddingRight: '4px' }}>
                {error && (
                  <GlassPanel variant="subtle" padding="12px 16px" style={{ marginBottom: '12px', borderColor: 'rgba(255, 85, 85, 0.35)', color: 'var(--dv-danger)', fontSize: '12.5px', display: 'flex', alignItems: 'center', gap: '8px' }}>
                    <i className="fa-solid fa-circle-exclamation" />
                    <span>{error}</span>
                  </GlassPanel>
                )}

                {layoutMode === 'grid' && (
                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(248px, 1fr))', gap: '12px' }}>
                    {mods.map(mod => renderGridCard(mod))}
                    {loading && renderSkeletons('grid')}
                  </div>
                )}

                {layoutMode === 'list' && (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
                    {mods.map(mod => renderListCard(mod))}
                    {loading && renderSkeletons('list')}
                  </div>
                )}

                {layoutMode === 'compact' && (
                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(168px, 1fr))', gap: '10px' }}>
                    {mods.map(mod => renderCompactCard(mod))}
                    {loading && renderSkeletons('compact')}
                  </div>
                )}

                {!loading && mods.length > 0 && mods.length % 12 === 0 && (
                  <div style={{ display: 'flex', justifyContent: 'center', marginTop: '18px', paddingBottom: '10px' }}>
                    <DvButton variant="secondary" icon="fa-plus" onClick={() => searchMods(true)}>
                      {isRu ? 'Загрузить ещё' : 'Load More'}
                    </DvButton>
                  </div>
                )}

                {!loading && mods.length === 0 && !error && (
                  <GlassPanel variant="glass" padding="32px" style={{ textAlign: 'center', maxWidth: '380px', margin: '36px auto', display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '8px' }}>
                    <i className="fa-solid fa-ghost" style={{ fontSize: '28px', color: 'var(--dv-text-muted)' }} />
                    <div style={{ fontSize: '14px', fontWeight: 700, color: 'var(--dv-text-primary)' }}>
                      {isRu ? 'Ничего не найдено' : 'Nothing found'}
                    </div>
                    <div style={{ fontSize: '12px', color: 'var(--dv-text-muted)' }}>
                      {isRu
                        ? 'Попробуйте изменить поисковый запрос или фильтр категории.'
                        : 'Try changing the search query or category filter.'}
                    </div>
                  </GlassPanel>
                )}
              </div>
            </div>

            {/* Правая колонка: установленные файлы */}
            {showSidebar && (
              <GlassPanel variant="glass" padding="14px" style={{ width: '256px', flexShrink: 0, minHeight: 0, display: 'flex', flexDirection: 'column', gap: '10px' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <span style={{ fontSize: '12px', fontWeight: 700, color: 'var(--dv-text-primary)' }}>
                    {projectType === 'mod'
                      ? (isRu ? 'Установлено модов' : 'Installed Mods')
                      : projectType === 'resourcepack'
                      ? (isRu ? 'Ресурс-паки' : 'Resource Packs')
                      : (isRu ? 'Шейдеры' : 'Shaders')}
                  </span>
                  <span className="dl-mono" style={{ fontSize: '11px', background: 'var(--dl-accent-soft)', color: 'var(--dl-accent)', border: '1px solid var(--dl-accent-border)', padding: '2px 8px', borderRadius: 'var(--dv-radius-sm)', fontWeight: 700 }}>
                    {installedMods.length}
                  </span>
                </div>

                <DvSearchInput
                  value={sidebarSearch}
                  onChange={setSidebarSearch}
                  placeholder={isRu ? 'Фильтр файлов...' : 'Filter installed...'}
                  width="100%"
                />

                <div style={{ flex: 1, minHeight: 0, overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: '6px', paddingRight: '2px' }}>
                  {installedMods
                    .filter(fileName => {
                      if (!sidebarSearch.trim()) return true;
                      const searchLower = sidebarSearch.toLowerCase();
                      const info = getFriendlyModInfo(fileName);
                      return fileName.toLowerCase().includes(searchLower) || info.title.toLowerCase().includes(searchLower);
                    })
                    .map(fileName => {
                      const isEnabled = !fileName.toLowerCase().endsWith('.disabled');
                      const info = getFriendlyModInfo(fileName);

                      return (
                        <div
                          key={fileName}
                          onClick={() => handleInstalledModClick(fileName)}
                          className="dl-glass-subtle"
                          style={{
                            display: 'flex',
                            alignItems: 'center',
                            gap: '8px',
                            padding: '8px 9px',
                            opacity: isEnabled ? 1 : 0.6,
                            cursor: 'pointer',
                          }}
                        >
                          <button
                            type="button"
                            onClick={(e) => { e.stopPropagation(); handleToggleMod(fileName); }}
                            style={{ background: 'transparent', border: 'none', padding: 0, cursor: 'pointer', color: isEnabled ? 'var(--dl-accent)' : 'var(--dv-text-muted)', fontSize: '14px', display: 'flex', alignItems: 'center' }}
                          >
                            <i className={`fa-solid ${isEnabled ? 'fa-square-check' : 'fa-square'}`} />
                          </button>

                          {info.icon_url ? (
                            <img src={info.icon_url} alt={info.title} style={{ width: '26px', height: '26px', borderRadius: 'var(--dv-radius-sm)', objectFit: 'cover', flexShrink: 0 }} />
                          ) : (
                            <div style={{ width: '26px', height: '26px', borderRadius: 'var(--dv-radius-sm)', background: 'rgba(255,255,255,0.04)', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: '11px', color: 'var(--dv-text-muted)', border: '1px solid var(--dl-border)', flexShrink: 0 }}>
                              <i className="fa-solid fa-puzzle-piece" />
                            </div>
                          )}

                          <div style={{ flex: 1, minWidth: 0 }}>
                            <div style={{ fontSize: '12px', fontWeight: 600, color: 'var(--dv-text-primary)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }} title={info.title}>
                              {info.title}
                            </div>
                            <div className="dl-mono" style={{ fontSize: '10px', color: 'var(--dv-text-muted)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }} title={fileName}>
                              {fileName}
                            </div>
                          </div>

                          <DvIconButton
                            icon="fa-trash-can"
                            label={t('mods_uninstall_btn')}
                            danger
                            variant="ghost"
                            size={24}
                            onClick={(e) => { e.stopPropagation(); handleDeleteMod(fileName); }}
                          />
                        </div>
                      );
                    })}

                  {installedMods.length === 0 && (
                    <div style={{ textAlign: 'center', padding: '28px 8px', color: 'var(--dv-text-muted)', fontSize: '12px' }}>
                      <i className="fa-solid fa-inbox" style={{ fontSize: '18px', marginBottom: '6px', display: 'block' }} />
                      {isRu ? 'Нет установленных файлов' : 'No files installed'}
                    </div>
                  )}
                </div>
              </GlassPanel>
            )}
          </div>
        </>
      ) : (
        /* ДЕТАЛЬНАЯ СТРАНИЦА МОДА */
        <>
          <SectionHeader
            title={selectedModData?.title || selectedMod?.title || (isRu ? 'Детали' : 'Details')}
            subtitle={selectedModData ? `${selectedMod?.author || selectedModData?.author || ''} · ${selectedModData.downloads?.toLocaleString() || 0} ${t('mods_downloads')}` : undefined}
            actions={
              <DvButton variant="ghost" size="sm" icon="fa-arrow-left" onClick={() => { setSelectedMod(null); setSelectedModData(null); }}>
                {isRu ? 'К списку модов' : 'Back to mods'}
              </DvButton>
            }
          />

          {detailsLoading ? (
            <div style={{ flex: 1, display: 'flex', justifyContent: 'center', alignItems: 'center', gap: '10px', color: 'var(--dv-text-secondary)' }}>
              <i className="fa-solid fa-circle-notch fa-spin" style={{ color: 'var(--dl-accent)' }} />
              <span style={{ fontSize: '13px' }}>{isRu ? 'Загрузка деталей мода...' : 'Loading mod details...'}</span>
            </div>
          ) : selectedModData ? (
            <div style={{ flex: 1, minHeight: 0, overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: '14px', paddingRight: '4px' }}>
              {/* Hero-карточка мода */}
              <GlassPanel variant="elevated" padding="20px" style={{ display: 'flex', gap: '20px', alignItems: 'center', flexWrap: 'wrap' }}>
                {selectedModData.icon_url ? (
                  <img src={selectedModData.icon_url} alt={selectedModData.title} style={{ width: '76px', height: '76px', borderRadius: 'var(--dv-radius-lg)', objectFit: 'cover', border: '1px solid var(--dl-border)' }} />
                ) : (
                  <div style={{ width: '76px', height: '76px', borderRadius: 'var(--dv-radius-lg)', background: 'var(--dl-glass-subtle)', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: '28px', color: 'var(--dv-text-muted)', border: '1px solid var(--dl-border)' }}>
                    <i className="fa-solid fa-puzzle-piece" />
                  </div>
                )}

                <div style={{ flex: 1, minWidth: '220px', display: 'flex', flexDirection: 'column', gap: '8px' }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap' }}>
                    <h2 className="dl-display" style={{ margin: 0, fontSize: '22px', color: 'var(--dv-text-primary)' }}>
                      {selectedModData.title}
                    </h2>
                    <DvButton
                      variant="secondary"
                      size="sm"
                      icon={favorites.some(f => f.id === selectedModData.id && f.source === source && f.projectType === projectType) ? 'fa-star' : 'fa-regular fa-star'}
                      onClick={(e) => toggleFavorite(selectedModData, e)}
                    >
                      {favorites.some(f => f.id === selectedModData.id && f.source === source && f.projectType === projectType)
                        ? (isRu ? 'В избранном' : 'In Favorites')
                        : (isRu ? 'В избранное' : 'Favorite')}
                    </DvButton>
                    {selectedModData.websiteUrl && (
                      <DvButton variant="ghost" size="sm" icon="fa-arrow-up-right-from-square" onClick={() => window.electronAPI.openExternalLink(selectedModData.websiteUrl)}>
                        {isRu ? 'В браузере' : 'In Browser'}
                      </DvButton>
                    )}
                  </div>

                  <div style={{ fontSize: '12.5px', color: 'var(--dv-text-secondary)', display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap' }}>
                    <button
                      type="button"
                      onClick={(e) => handlePublisherClick(selectedMod?.author || selectedModData?.author, e)}
                      style={{ background: 'transparent', border: 'none', padding: 0, color: 'var(--dl-accent)', fontWeight: 700, cursor: 'pointer', display: 'inline-flex', alignItems: 'center', gap: '5px' }}
                    >
                      <i className="fa-solid fa-user" style={{ fontSize: '11px' }} />
                      {selectedMod?.author || selectedModData?.author || (isRu ? 'Разработчик' : 'Author')}
                    </button>
                    <span>·</span>
                    <span className="dl-mono" style={{ display: 'inline-flex', alignItems: 'center', gap: '5px', color: 'var(--dv-text-muted)' }}>
                      <i className="fa-solid fa-download" style={{ fontSize: '11px' }} />
                      {selectedModData.downloads?.toLocaleString()} {t('mods_downloads')}
                    </span>
                  </div>
                </div>

                <dv-magnetic strength="0.2">
                  <DvButton
                    variant={getInstalledFileName(selectedModData) ? 'danger' : 'primary'}
                    size="lg"
                    icon={getInstalledFileName(selectedModData) ? 'fa-trash' : 'fa-download'}
                    loading={installingTarget === selectedModData.slug}
                    onClick={() => handleInstallToggle(selectedModData)}
                  >
                    {getInstalledFileName(selectedModData)
                      ? `${t('mods_uninstall_btn')} ${currentTypeLabel}`
                      : `${t('mods_install_btn')} ${currentTypeLabel}`}
                  </DvButton>
                </dv-magnetic>
              </GlassPanel>

              {/* Вкладки деталей */}
              <GlassPanel variant="glass" padding="18px" style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
                <DvSegmented
                  size="sm"
                  value={selectedTab}
                  onChange={setSelectedTab}
                  items={[
                    { id: 'description', label: t('mods_description'), icon: 'fa-align-left' },
                    { id: 'versions', label: `${isRu ? 'Версии' : 'Versions'} (${versionsList.length})`, icon: 'fa-code-branch' },
                    { id: 'dependencies', label: `${t('mods_dependencies')} (${selectedModData.dependencies?.length || 0})`, icon: 'fa-puzzle-piece' },
                    { id: 'gallery', label: t('mods_gallery'), icon: 'fa-images' },
                  ]}
                />

                {selectedTab === 'description' && (
                  <div>
                    {isRu && !translatedBody && (
                      <div style={{ marginBottom: '12px' }}>
                        <DvButton variant="secondary" size="sm" icon="fa-language" loading={translatingBody} onClick={handleTranslateBody}>
                          {translatingBody ? 'Перевод...' : 'Перевести описание'}
                        </DvButton>
                      </div>
                    )}
                    <div
                      className="mod-desc-content"
                      onClick={handleDescriptionClick}
                      style={{ fontSize: '13.5px', color: 'var(--dv-text-secondary)', lineHeight: 1.6 }}
                      dangerouslySetInnerHTML={{ __html: parseMarkdown(translatedBody || selectedModData.body) }}
                    />
                  </div>
                )}

                {selectedTab === 'versions' && (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
                    {versionsList.length === 0 ? (
                      <div style={{ textAlign: 'center', padding: '32px 0', color: 'var(--dv-text-muted)', fontSize: '13px' }}>
                        <i className="fa-solid fa-ban" style={{ fontSize: '20px', marginBottom: '8px', display: 'block' }} />
                        {t('mods_no_versions')} ({currentPack.mcVersion})
                      </div>
                    ) : versionsList.map(v => {
                      const isCurrentFileInstalled = installedMods.includes(v.fileName);
                      const releaseTypeLabel = v.releaseType === 1
                        ? (isRu ? 'Релиз' : 'Release')
                        : v.releaseType === 2
                        ? (isRu ? 'Бета' : 'Beta')
                        : (isRu ? 'Альфа' : 'Alpha');
                      const releaseTypeColor = v.releaseType === 1 ? 'var(--dv-success)' : v.releaseType === 2 ? 'var(--dv-info)' : 'var(--dv-warning)';
                      const formattedDate = v.fileDate
                        ? new Date(v.fileDate).toLocaleDateString(isRu ? 'ru-RU' : 'en-US', { day: 'numeric', month: 'short', year: 'numeric' })
                        : (isRu ? 'Неизвестно' : 'Unknown');

                      return (
                        <div
                          key={v.id}
                          className="dl-glass-subtle"
                          style={{
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'space-between',
                            gap: '12px',
                            padding: '10px 14px',
                            borderColor: isCurrentFileInstalled ? 'var(--dl-accent-border)' : 'var(--dl-border)',
                          }}
                        >
                          <div style={{ minWidth: 0 }}>
                            <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                              <span style={{ fontSize: '13px', fontWeight: 700, color: 'var(--dv-text-primary)' }}>{v.displayName}</span>
                              <span style={{ fontSize: '10px', fontWeight: 700, color: releaseTypeColor, border: '1px solid var(--dl-border)', background: 'rgba(255,255,255,0.04)', padding: '1px 7px', borderRadius: 'var(--dv-radius-sm)' }}>
                                {releaseTypeLabel}
                              </span>
                            </div>
                            <div className="dl-mono" style={{ fontSize: '11px', color: 'var(--dv-text-muted)', display: 'flex', alignItems: 'center', gap: '8px', marginTop: '3px' }}>
                              <span>{v.fileName}</span>
                              <span>·</span>
                              <span>{formattedDate}</span>
                            </div>
                          </div>

                          <DvButton
                            variant={isCurrentFileInstalled ? 'danger' : 'primary'}
                            size="sm"
                            loading={installingTarget === selectedModData.slug}
                            onClick={() => isCurrentFileInstalled ? handleUninstallVersion(selectedModData, v.fileName) : handleInstallVersion(selectedModData, v)}
                          >
                            {isCurrentFileInstalled ? t('mods_uninstall_btn') : t('mods_install_btn')}
                          </DvButton>
                        </div>
                      );
                    })}
                  </div>
                )}

                {selectedTab === 'dependencies' && (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
                    {!selectedModData.dependencies || selectedModData.dependencies.length === 0 ? (
                      <div style={{ textAlign: 'center', padding: '32px 0', color: 'var(--dv-text-muted)', fontSize: '13px' }}>
                        <i className="fa-solid fa-circle-check" style={{ fontSize: '22px', color: 'var(--dl-accent)', marginBottom: '8px', display: 'block' }} />
                        {isRu ? 'Дополнительные библиотеки не требуются' : 'No dependencies required'}
                      </div>
                    ) : selectedModData.dependencies.map(dep => {
                      const isRequired = dep.relationType === 3;
                      return (
                        <div
                          key={dep.id}
                          className="dl-glass-subtle"
                          onClick={() => { if (dep.slug) handleOpenDetails(dep); }}
                          style={{
                            display: 'flex',
                            alignItems: 'center',
                            gap: '12px',
                            padding: '10px 14px',
                            cursor: dep.slug ? 'pointer' : 'default',
                          }}
                        >
                          {dep.icon_url ? (
                            <img src={dep.icon_url} alt={dep.name} style={{ width: '36px', height: '36px', borderRadius: 'var(--dv-radius-sm)', objectFit: 'cover' }} />
                          ) : (
                            <div style={{ width: '36px', height: '36px', borderRadius: 'var(--dv-radius-sm)', background: 'rgba(255,255,255,0.04)', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: '15px', color: 'var(--dv-text-muted)' }}>
                              <i className="fa-solid fa-puzzle-piece" />
                            </div>
                          )}
                          <div style={{ flex: 1, minWidth: 0 }}>
                            <div style={{ fontSize: '13px', fontWeight: 700, color: dep.slug ? 'var(--dl-accent)' : 'var(--dv-text-primary)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                              {dep.name}
                            </div>
                            <div className="dl-mono" style={{ fontSize: '10.5px', color: 'var(--dv-text-muted)' }}>ID: {dep.id}</div>
                          </div>
                          <span style={{
                            fontSize: '10.5px',
                            fontWeight: 700,
                            padding: '3px 8px',
                            borderRadius: 'var(--dv-radius-sm)',
                            color: isRequired ? 'var(--dv-danger)' : 'var(--dv-warning)',
                            background: isRequired ? 'rgba(255,85,85,0.12)' : 'rgba(245,166,35,0.12)',
                            border: `1px solid ${isRequired ? 'rgba(255,85,85,0.3)' : 'rgba(245,166,35,0.3)'}`,
                          }}>
                            {isRequired ? (isRu ? 'Обязательно' : 'Required') : (isRu ? 'Опционально' : 'Optional')}
                          </span>
                        </div>
                      );
                    })}
                  </div>
                )}

                {selectedTab === 'gallery' && (
                  <div>
                    {!selectedModData.gallery || selectedModData.gallery.length === 0 ? (
                      <div style={{ textAlign: 'center', padding: '32px 0', color: 'var(--dv-text-muted)', fontSize: '13px' }}>
                        <i className="fa-solid fa-image" style={{ fontSize: '22px', marginBottom: '8px', display: 'block' }} />
                        {isRu ? 'Изображения отсутствуют' : 'No images available'}
                      </div>
                    ) : (
                      <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
                        <div
                          className="dl-glass-subtle"
                          style={{
                            position: 'relative',
                            height: '280px',
                            overflow: 'hidden',
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                            padding: '8px',
                          }}
                        >
                          <img
                            src={selectedModData.gallery[Math.min(activeScreenshotIndex, selectedModData.gallery.length - 1)]?.url}
                            alt="screenshot-preview"
                            style={{ maxWidth: '100%', maxHeight: '100%', objectFit: 'contain', borderRadius: 'var(--dv-radius-md)' }}
                          />
                          {selectedModData.gallery.length > 1 && (
                            <div style={{ position: 'absolute', bottom: '10px', right: '10px', display: 'flex', alignItems: 'center', gap: '6px' }}>
                              <DvIconButton
                                icon="fa-chevron-left"
                                label="Previous"
                                variant="secondary"
                                size={28}
                                onClick={() => setActiveScreenshotIndex(prev => (prev - 1 + selectedModData.gallery.length) % selectedModData.gallery.length)}
                              />
                              <span className="dl-mono dl-glass-elevated" style={{ padding: '4px 8px', fontSize: '11.5px', color: 'var(--dv-text-primary)', borderRadius: 'var(--dv-radius-sm)' }}>
                                {Math.min(activeScreenshotIndex, selectedModData.gallery.length - 1) + 1} / {selectedModData.gallery.length}
                              </span>
                              <DvIconButton
                                icon="fa-chevron-right"
                                label="Next"
                                variant="secondary"
                                size={28}
                                onClick={() => setActiveScreenshotIndex(prev => (prev + 1) % selectedModData.gallery.length)}
                              />
                            </div>
                          )}
                        </div>

                        {selectedModData.gallery.length > 1 && (
                          <div style={{ display: 'flex', gap: '8px', overflowX: 'auto', paddingBottom: '4px' }}>
                            {selectedModData.gallery.map((img, idx) => {
                              const active = idx === Math.min(activeScreenshotIndex, selectedModData.gallery.length - 1);
                              return (
                                <button
                                  key={idx}
                                  type="button"
                                  onClick={() => setActiveScreenshotIndex(idx)}
                                  style={{
                                    width: '96px',
                                    height: '58px',
                                    flexShrink: 0,
                                    padding: 0,
                                    borderRadius: 'var(--dv-radius-sm)',
                                    overflow: 'hidden',
                                    background: 'var(--dv-surface)',
                                    border: active ? '1.5px solid var(--dl-accent)' : '1px solid var(--dl-border)',
                                    cursor: 'pointer',
                                    opacity: active ? 1 : 0.65,
                                  }}
                                >
                                  <img src={img.url} alt="" style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
                                </button>
                              );
                            })}
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                )}
              </GlassPanel>
            </div>
          ) : (
            <GlassPanel variant="glass" padding="32px" style={{ textAlign: 'center', margin: '36px auto', maxWidth: '380px', color: 'var(--dv-text-muted)' }}>
              <i className="fa-solid fa-circle-exclamation" style={{ fontSize: '22px', marginBottom: '8px', display: 'block' }} />
              {isRu ? 'Ошибка загрузки данных' : 'Error loading details'}
            </GlassPanel>
          )}
        </>
      )}
    </div>
  );
}
