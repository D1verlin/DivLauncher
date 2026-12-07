import React, { useState, useEffect, useCallback, useRef } from 'react';
import { useTranslation } from '../utils/i18n';
import { getSafeBgUrl } from '../utils/pathUtils';
import {
  GlassPanel,
  DvButton,
  DvIconButton,
  DvSegmented,
  DvSelect,
  DvToggle,
} from '../components/dv';

const DEFAULT_BG = 'https://images.unsplash.com/photo-1618005182384-a83a8bd57fbe?q=80&w=1280';

const labelStyle = {
  display: 'block',
  color: 'var(--dv-text-secondary)',
  fontSize: '11.5px',
  fontWeight: 600,
  marginBottom: '6px',
};

const formatFileSize = (bytes) => {
  if (typeof bytes !== 'number' || Number.isNaN(bytes) || bytes < 0) return '';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
};

export default function AdminModpacksSection({ onModpacksUpdate, onManageMods, showConfirm, showAlert }) {
  const { t, lang } = useTranslation();
  const isRu = lang === 'ru';

  const alert = (msg, type = 'auto') => {
    if (showAlert) {
      if (type === 'error' || (type === 'auto' && (msg.toLowerCase().includes('ошибка') || msg.toLowerCase().includes('error') || msg.toLowerCase().includes('не удалось')))) {
        showAlert(isRu ? 'Ошибка' : 'Error', msg, 'error');
      } else if (type === 'success' || (type === 'auto' && (msg.toLowerCase().includes('успешно') || msg.toLowerCase().includes('сохранена') || msg.toLowerCase().includes('удалена') || msg.toLowerCase().includes('создана')))) {
        showAlert(isRu ? 'Успешно' : 'Success', msg, 'success');
      } else {
        showAlert(isRu ? 'Информация' : 'Information', msg, type || 'info');
      }
    } else {
      window.alert(msg);
    }
  };

  const [packs, setPacks] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);

  const [editingPack, setEditingPack] = useState(null);
  const [isNew, setIsNew] = useState(false);
  const [activeFormTab, setActiveFormTab] = useState('basic');

  const [packId, setPackId] = useState('');
  const [name, setName] = useState('');
  const [mcVersion, setMcVersion] = useState('');
  const [packVersion, setPackVersion] = useState('1.0.0');
  const [loaderType, setLoaderType] = useState('vanilla');
  const [loaderVersion, setLoaderVersion] = useState('');
  const [installerUrl, setInstallerUrl] = useState('');
  const [installerName, setInstallerName] = useState('');
  const [forgeUrl, setForgeUrl] = useState('');
  const [forgeInstallerName, setForgeInstallerName] = useState('');

  const [clientDir, setClientDir] = useState('');
  const [serverDir, setServerDir] = useState('');
  const [bgImage, setBgImage] = useState('');
  const [bgVideo, setBgVideo] = useState('');
  const [logo, setLogo] = useState('');
  const [icon, setIcon] = useState('');

  const [useZip, setUseZip] = useState(false);
  const [packZipUrl, setPackZipUrl] = useState('');
  const [modsJsonUrl, setModsJsonUrl] = useState('');
  const [filesManifestUrl, setFilesManifestUrl] = useState('');

  const [serverLoaderType, setServerLoaderType] = useState('none');
  const [serverLoaderUrl, setServerLoaderUrl] = useState('');
  const [serverLoaderName, setServerLoaderName] = useState('');
  const [autoInstallSkinsRestorer, setAutoInstallSkinsRestorer] = useState(false);

  // Server monitoring state (stored only in backend SQLite, never in modpacks.json)
  const [serverEnabled, setServerEnabled] = useState(false);
  const [serverMode, setServerMode] = useState('rcon'); // 'rcon' | 'mod'
  const [serverPublicAddress, setServerPublicAddress] = useState('');
  const [rconHost, setRconHost] = useState('');
  const [rconPort, setRconPort] = useState('25575');
  const [rconPassword, setRconPassword] = useState('');
  const [rconHasPassword, setRconHasPassword] = useState(false);
  const [rconConfigured, setRconConfigured] = useState(false);
  const [tpsCommand, setTpsCommand] = useState('auto');
  const [modToken, setModToken] = useState('');
  const [configCopied, setConfigCopied] = useState(false);
  const [rconLoading, setRconLoading] = useState(false);
  const [rconTesting, setRconTesting] = useState(false);
  const [rconTestResult, setRconTestResult] = useState(null);
  const rconLoadTokenRef = useRef(0);

  // DivStatus server mod manifest state (cached in component state)
  const [divStatusManifest, setDivStatusManifest] = useState(null);
  const [divStatusManifestLoading, setDivStatusManifestLoading] = useState(false);
  const [divStatusManifestError, setDivStatusManifestError] = useState(false);
  const divStatusFetchedRef = useRef(false);

  const [uploadProgress, setUploadProgress] = useState({});
  const [uploadingField, setUploadingField] = useState(null);
  const uploadingFieldRef = useRef(null);
  useEffect(() => {
    uploadingFieldRef.current = uploadingField;
  }, [uploadingField]);

  const [versions, setVersions] = useState([]);
  const [promos, setPromos] = useState({});
  const [saving, setSaving] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [loadingServerLoader, setLoadingServerLoader] = useState(false);

  const cleanId = packId.trim().toLowerCase().replace(/[^a-z0-9_-]/g, '');

  const loadPacks = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await window.electronAPI.r2GetModsJson('DivLauncher/modpacks.json');
      if (res.success) {
        setPacks(Array.isArray(res.data) ? res.data : []);
      } else {
        setError(res.error || 'Не удалось получить список сборок с R2');
      }
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadPacks();

    fetch('https://launchermeta.mojang.com/mc/game/version_manifest_v2.json')
      .then(res => res.json())
      .then(data => {
        const releases = data.versions.filter(v => v.type === 'release').map(v => v.id);
        const cutOff = releases.indexOf('1.7.10');
        setVersions(cutOff > -1 ? releases.slice(0, cutOff + 1) : releases);
      })
      .catch(err => console.error('Mojang manifest fetch error:', err));

    fetch('https://files.minecraftforge.net/net/minecraftforge/forge/promotions_slim.json')
      .then(res => res.json())
      .then(data => setPromos(data.promos || {}))
      .catch(err => console.error('Forge promos fetch error:', err));

    const progressHandler = (_, percent) => {
      const field = uploadingFieldRef.current;
      if (field) {
        setUploadProgress(prev => ({ ...prev, [field]: percent }));
      }
    };
    window.electronAPI.onR2UploadProgress(progressHandler);
    return () => window.electronAPI.removeAllListeners?.('r2-upload-progress');
  }, [loadPacks]);

  const handleR2Upload = async (field, assetNameTarget, fileExtension) => {
    if (!cleanId) {
      alert(isRu ? 'Пожалуйста, сначала укажите ID сборки, чтобы сформировать правильные пути на сервере!' : 'Please specify the pack ID first!');
      return;
    }
    setUploadingField(field);
    setUploadProgress(prev => ({ ...prev, [field]: 0 }));

    const isZip = field === 'packZipUrl';
    const folder = isZip ? `DivLauncher/${cleanId}/` : `DivLauncher/${cleanId}/assets/`;
    const targetKey = `${folder}${assetNameTarget}.${fileExtension}`;

    try {
      const res = await window.electronAPI.r2UploadFile(targetKey);
      if (res && res.success) {
        const publicUrl = res.url || `https://mc.diverlin.ru/${targetKey}`;
        if (field === 'bgImage') setBgImage(publicUrl);
        if (field === 'bgVideo') setBgVideo(publicUrl);
        if (field === 'logo') setLogo(publicUrl);
        if (field === 'icon') setIcon(publicUrl);
        if (field === 'packZipUrl') setPackZipUrl(publicUrl);
      } else if (res && !res.canceled) {
        alert(res.error || (isRu ? 'Ошибка загрузки файла' : 'File upload error'));
      }
    } catch (err) {
      alert(err.message);
    } finally {
      setUploadingField(null);
    }
  };

  const getPublicBaseUrl = () => {
    if (packs.length > 0) {
      const sample = packs.find(p => p.modsJsonUrl);
      if (sample) {
        try { return new URL(sample.modsJsonUrl).origin; } catch {}
      }
    }
    return 'https://mc.diverlin.ru';
  };

  useEffect(() => {
    if (isNew && cleanId) {
      setClientDir(`.${cleanId}-client`);
      setServerDir(`.${cleanId}-server`);
      const domain = getPublicBaseUrl();
      if (!useZip) {
        setModsJsonUrl(`${domain}/DivLauncher/${cleanId}/mods.json`);
        setFilesManifestUrl(`${domain}/DivLauncher/${cleanId}/files.json`);
      } else {
        setPackZipUrl(`${domain}/DivLauncher/${cleanId}/${cleanId}_V100.zip`);
      }
    }
  }, [cleanId, isNew, useZip]);

  useEffect(() => {
    if (!editingPack || activeFormTab !== 'server' || serverMode !== 'mod') return;
    if (divStatusFetchedRef.current) return;
    divStatusFetchedRef.current = true;

    let cancelled = false;
    setDivStatusManifestLoading(true);
    setDivStatusManifestError(false);

    const baseUrl = getPublicBaseUrl();
    fetch(`${baseUrl}/DivLauncher/server-mods/divstatus/manifest.json?t=${Date.now()}`, {
      cache: 'no-store',
    })
      .then((res) => {
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return res.json();
      })
      .then((data) => {
        if (!cancelled) {
          setDivStatusManifest(data && Array.isArray(data.mods) ? data : { mods: [] });
        }
      })
      .catch(() => {
        if (!cancelled) {
          setDivStatusManifestError(true);
          divStatusFetchedRef.current = false;
        }
      })
      .finally(() => {
        if (!cancelled) setDivStatusManifestLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [editingPack, activeFormTab, serverMode]);

  const effectiveServerLoader = (
    serverLoaderType && serverLoaderType !== 'none' ? serverLoaderType : loaderType || ''
  ).trim().toLowerCase();
  const normalizedMcVersion = (mcVersion || '').trim();
  const matchedDivStatusMod =
    divStatusManifest && Array.isArray(divStatusManifest.mods)
      ? divStatusManifest.mods.find(
          (m) =>
            String(m.mcVersion || '').trim() === normalizedMcVersion &&
            String(m.loader || '').trim().toLowerCase() === effectiveServerLoader
        ) || null
      : null;

  const handleDownloadDivStatusMod = (entry) => {
    if (!entry?.url) return;
    if (typeof window.electronAPI?.openExternalLink === 'function') {
      window.electronAPI.openExternalLink(entry.url);
    } else {
      window.open(entry.url, '_blank', 'noopener,noreferrer');
    }
  };

  const handleAutoFillLoader = () => {
    if (!mcVersion) {
      alert(isRu ? 'Сначала выберите версию Minecraft!' : 'Please select Minecraft version first!');
      return;
    }
    if (loaderType === 'fabric') {
      setLoaderVersion('0.16.10');
      setInstallerUrl('https://maven.fabricmc.net/net/fabricmc/fabric-installer/1.0.1/fabric-installer-1.0.1.jar');
      setInstallerName('fabric-installer-1.0.1.jar');
    } else if (loaderType === 'forge') {
      const forgeRec = promos[`${mcVersion}-recommended`] || promos[`${mcVersion}-latest`] || promos[mcVersion];
      if (forgeRec) {
        const needsSuffix = mcVersion === '1.8.9' || /^(1\.[0-7]\b)/.test(mcVersion);
        const fullVersion = needsSuffix ? `${mcVersion}-${forgeRec}-${mcVersion}` : `${mcVersion}-${forgeRec}`;
        setForgeUrl(`https://maven.minecraftforge.net/net/minecraftforge/forge/${fullVersion}/forge-${fullVersion}-installer.jar`);
        setForgeInstallerName(`forge-${fullVersion}-installer.jar`);
      } else {
        alert(isRu ? `Не удалось найти рекомендуемую версию Forge для Minecraft ${mcVersion}. Пожалуйста, укажите параметры вручную.` : `Could not find recommended Forge version for Minecraft ${mcVersion}.`);
      }
    } else if (loaderType === 'neoforge') {
      setLoaderVersion('21.0.33');
      setInstallerUrl('https://maven.neoforged.net/releases/net/neoforged/neoforge/21.0.33/neoforge-21.0.33-installer.jar');
      setInstallerName('neoforge-21.0.33-installer.jar');
    } else {
      alert(isRu ? 'Для Ванильного ядра автозаполнение не требуется.' : 'Autofill is not required for Vanilla.');
    }
  };

  const handleAutoFillServerLoader = async (type) => {
    const targetType = type || serverLoaderType;
    if (targetType === 'none') return;
    if (!mcVersion) {
      alert(isRu ? 'Пожалуйста, сначала выберите версию Minecraft на первой вкладке!' : 'Please select Minecraft version on the first tab first!');
      return;
    }

    setLoadingServerLoader(true);
    try {
      if (targetType === 'vanilla') {
        const manifestRes = await fetch('https://launchermeta.mojang.com/mc/game/version_manifest_v2.json');
        const manifest = await manifestRes.json();
        const versionInfo = manifest.versions.find(v => v.id === mcVersion);
        if (versionInfo && versionInfo.url) {
          const detailRes = await fetch(versionInfo.url);
          const detail = await detailRes.json();
          if (detail.downloads && detail.downloads.server) {
            setServerLoaderUrl(detail.downloads.server.url);
            setServerLoaderName(`minecraft_server.${mcVersion}.jar`);
          } else {
            alert(isRu ? 'Не удалось найти ссылку на серверную часть в манифесте Mojang.' : 'Failed to find server download link.');
          }
        } else {
          alert(isRu ? 'Версия Minecraft не найдена в манифесте Mojang.' : 'Minecraft version not found.');
        }
      } else if (targetType === 'fabric') {
        setServerLoaderUrl(installerUrl || 'https://maven.fabricmc.net/net/fabricmc/fabric-installer/1.0.1/fabric-installer-1.0.1.jar');
        setServerLoaderName(installerName || 'fabric-installer-1.0.1.jar');
      } else if (targetType === 'forge') {
        if (forgeUrl) {
          setServerLoaderUrl(forgeUrl);
          setServerLoaderName(forgeInstallerName || `forge-${mcVersion}-installer.jar`);
        } else {
          const forgeRec = promos[`${mcVersion}-recommended`] || promos[`${mcVersion}-latest`] || promos[mcVersion];
          if (forgeRec) {
            const needsSuffix = mcVersion === '1.8.9' || /^(1\.[0-7]\b)/.test(mcVersion);
            const fullVersion = needsSuffix ? `${mcVersion}-${forgeRec}-${mcVersion}` : `${mcVersion}-${forgeRec}`;
            setServerLoaderUrl(`https://maven.minecraftforge.net/net/minecraftforge/forge/${fullVersion}/forge-${fullVersion}-installer.jar`);
            setServerLoaderName(`forge-${fullVersion}-installer.jar`);
          } else {
            alert(isRu ? 'Сначала выполните автонастройку загрузчика клиента (Forge) на первой вкладке!' : 'Please autofill client Forge loader first!');
          }
        }
      } else if (targetType === 'neoforge') {
        setServerLoaderUrl(installerUrl || 'https://maven.neoforged.net/releases/net/neoforged/neoforge/21.0.33/neoforge-21.0.33-installer.jar');
        setServerLoaderName(installerName || 'neoforge-21.0.33-installer.jar');
      } else if (targetType === 'hybrid') {
        try {
          const mohistRes = await fetch(`https://mohistmc.com/api/v2/projects/mohist/${mcVersion}/builds`);
          if (mohistRes.ok) {
            const data = await mohistRes.json();
            if (data && data.builds && data.builds.length > 0) {
              const latestBuild = data.builds[data.builds.length - 1];
              setServerLoaderUrl(`https://mohistmc.com/api/v2/projects/mohist/${mcVersion}/builds/${latestBuild.number}/download`);
              setServerLoaderName(`mohist-${mcVersion}-${latestBuild.number}-server.jar`);
              setLoadingServerLoader(false);
              return;
            }
          }
        } catch (mohistErr) {
          console.error('Mohist fetch error:', mohistErr);
        }

        if (mcVersion === '1.20.1') {
          setServerLoaderUrl('https://github.com/IzzelAliz/Arclight/releases/download/Trials/1.0.6/arclight-forge-1.20.1-1.0.6.jar');
          setServerLoaderName('arclight-forge-1.20.1-1.0.6.jar');
        } else if (mcVersion === '1.18.2') {
          setServerLoaderUrl('https://github.com/IzzelAliz/Arclight/releases/download/Trials/1.0.6/arclight-forge-1.18.2-1.0.6.jar');
          setServerLoaderName('arclight-forge-1.18.2-1.0.6.jar');
        } else if (mcVersion === '1.16.5') {
          setServerLoaderUrl('https://github.com/IzzelAliz/Arclight/releases/download/Trials/1.0.6/arclight-forge-1.16.5-1.0.6.jar');
          setServerLoaderName('arclight-forge-1.16.5-1.0.6.jar');
        } else {
          alert(isRu ? 'Не удалось автоматически подобрать гибридное ядро для этой версии Minecraft. Укажите параметры вручную.' : 'Could not find hybrid core automatically.');
        }
      }
    } catch (err) {
      alert(isRu ? `Ошибка автонастройки серверного ядра: ${err.message}` : `Server core autofill error: ${err.message}`);
    } finally {
      setLoadingServerLoader(false);
    }
  };

  const resetRconState = () => {
    setServerEnabled(false);
    setServerMode('rcon');
    setServerPublicAddress('');
    setRconHost('');
    setRconPort('25575');
    setRconPassword('');
    setRconHasPassword(false);
    setRconConfigured(false);
    setTpsCommand('auto');
    setModToken('');
    setConfigCopied(false);
    setRconLoading(false);
    setRconTesting(false);
    setRconTestResult(null);
  };

  const generateRandomModToken = () => {
    const bytes = new Uint8Array(16);
    if (typeof window !== 'undefined' && window.crypto?.getRandomValues) {
      window.crypto.getRandomValues(bytes);
    } else {
      for (let i = 0; i < bytes.length; i += 1) {
        bytes[i] = Math.floor(Math.random() * 256);
      }
    }
    return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  };

  const handleGenerateModToken = () => {
    setModToken(generateRandomModToken());
    setConfigCopied(false);
    setRconTestResult(null);
  };

  const handleCopyModConfig = async () => {
    const targetId = cleanId || editingPack?.id || '';
    if (!targetId) {
      alert(
        isRu
          ? 'Сначала укажите ID сборки на вкладке «Основные»'
          : 'Please set the Pack ID on the Basic tab first',
        'error'
      );
      return;
    }

    let tokenToUse = modToken.trim();
    if (!tokenToUse) {
      tokenToUse = generateRandomModToken();
      setModToken(tokenToUse);
    }

    const toml = [
      '# DivStatus Server Configuration (config/divstatus-server.toml)',
      'endpoint = "https://mcauth.diverlin.ru/api/server-status/report"',
      `packId = "${targetId}"`,
      `token = "${tokenToUse}"`,
      'intervalSeconds = 15',
      '',
    ].join('\n');

    try {
      await navigator.clipboard.writeText(toml);
      setConfigCopied(true);
      setTimeout(() => setConfigCopied(false), 2500);
    } catch (err) {
      alert(
        isRu
          ? `Не удалось скопировать конфиг: ${err.message}`
          : `Failed to copy config: ${err.message}`,
        'error'
      );
    }
  };

  const handleTestRcon = async () => {
    const targetId = cleanId || editingPack?.id || '';
    if (!targetId) {
      setRconTestResult({
        ok: false,
        text: isRu ? 'Сначала укажите ID сборки на вкладке «Основные»' : 'Please set the Pack ID on the Basic tab first',
      });
      return;
    }
    if (serverMode === 'rcon' && !rconHost.trim()) {
      setRconTestResult({
        ok: false,
        text: isRu ? 'Укажите RCON хост для проверки' : 'Please enter RCON host to test',
      });
      return;
    }
    if (typeof window.electronAPI?.adminTestPackServer !== 'function') {
      setRconTestResult({
        ok: false,
        text: isRu ? 'API проверки сервера недоступен' : 'Server test API is unavailable',
      });
      return;
    }

    setRconTesting(true);
    setRconTestResult(null);
    try {
      const payload = serverMode === 'mod'
        ? { mode: 'mod' }
        : {
            mode: 'rcon',
            rconHost: rconHost.trim(),
            rconPort: Number(rconPort) || 25575,
            rconPassword: rconPassword || undefined,
            tpsCommand,
          };

      const res = await window.electronAPI.adminTestPackServer(targetId, payload);

      if (res && res.success && res.online) {
        const parts = [isRu ? 'Онлайн' : 'Online'];
        if (typeof res.tps === 'number' && !Number.isNaN(res.tps)) {
          parts.push(`${res.tps.toFixed(1)} TPS`);
        }
        if (typeof res.mspt === 'number' && !Number.isNaN(res.mspt)) {
          parts.push(`${res.mspt.toFixed(1)} ms`);
        }
        if (typeof res.playersOnline === 'number' && typeof res.maxPlayers === 'number') {
          parts.push(
            isRu
              ? `${res.playersOnline}/${res.maxPlayers} игроков`
              : `${res.playersOnline}/${res.maxPlayers} players`
          );
        }
        setRconTestResult({ ok: true, text: parts.join(' · ') });
      } else {
        setRconTestResult({
          ok: false,
          text:
            res?.error ||
            (serverMode === 'mod'
              ? (isRu ? 'Данные от серверного мода ещё не поступали' : 'No data received from server mod yet')
              : (isRu ? 'Не удалось подключиться к RCON' : 'Failed to connect via RCON')),
        });
      }
    } catch (err) {
      setRconTestResult({
        ok: false,
        text: err.message || (isRu ? 'Ошибка проверки сервера' : 'Server test error'),
      });
    } finally {
      setRconTesting(false);
    }
  };

  const handleEditClick = (pack) => {
    setEditingPack(pack);
    setIsNew(false);
    setActiveFormTab('basic');
    setPackId(pack.id || '');
    setName(pack.name || '');
    setMcVersion(pack.mcVersion || '');
    setPackVersion(pack.packVersion || '1.0.0');
    setLoaderType(pack.loaderType || 'vanilla');
    setLoaderVersion(pack.loaderVersion || '');
    setInstallerUrl(pack.installerUrl || '');
    setInstallerName(pack.installerName || '');
    setForgeUrl(pack.forgeUrl || '');
    setForgeInstallerName(pack.forgeInstallerName || '');
    setClientDir(pack.clientDir || '');
    setServerDir(pack.serverDir || '');
    setBgImage(pack.bgImage || '');
    setBgVideo(pack.bgVideo || '');
    setLogo(pack.logo || '');
    setIcon(pack.icon || '');
    setUseZip(!!pack.useZip);
    setPackZipUrl(pack.packZipUrl || '');
    setModsJsonUrl(pack.modsJsonUrl || '');
    setFilesManifestUrl(pack.filesManifestUrl || '');
    setServerLoaderType(pack.serverLoaderType || 'none');
    setServerLoaderUrl(pack.serverLoaderUrl || '');
    setServerLoaderName(pack.serverLoaderName || '');
    setAutoInstallSkinsRestorer(!!pack.autoInstallSkinsRestorer);

    resetRconState();
    if (pack.id && typeof window.electronAPI?.adminGetPackServer === 'function') {
      const token = ++rconLoadTokenRef.current;
      setRconLoading(true);
      window.electronAPI.adminGetPackServer(pack.id)
        .then((res) => {
          if (rconLoadTokenRef.current !== token) return;
          if (res && res.success && res.configured) {
            setRconConfigured(true);
            setServerEnabled(!!res.enabled);
            setServerMode(res.mode === 'mod' ? 'mod' : 'rcon');
            setServerPublicAddress(res.publicAddress || '');
            setRconHost(res.rconHost || '');
            setRconPort(String(res.rconPort || 25575));
            setRconHasPassword(!!res.hasPassword);
            setTpsCommand(res.tpsCommand || 'auto');
            setModToken(res.modToken || '');
          }
        })
        .catch(() => {})
        .finally(() => {
          if (rconLoadTokenRef.current === token) setRconLoading(false);
        });
    }
  };

  const handleCreateClick = () => {
    rconLoadTokenRef.current += 1;
    setEditingPack({});
    setIsNew(true);
    setActiveFormTab('basic');
    setPackId('');
    setName('');
    setMcVersion(versions[0] || '1.20.1');
    setPackVersion('1.0.0');
    setLoaderType('vanilla');
    setLoaderVersion('');
    setInstallerUrl('');
    setInstallerName('');
    setForgeUrl('');
    setForgeInstallerName('');
    setClientDir('');
    setServerDir('');
    setBgImage('');
    setBgVideo('');
    setLogo('');
    setIcon('');
    setUseZip(false);
    setPackZipUrl('');
    setModsJsonUrl('');
    setFilesManifestUrl('');
    setServerLoaderType('none');
    setServerLoaderUrl('');
    setServerLoaderName('');
    setAutoInstallSkinsRestorer(false);
    resetRconState();
  };

  const handleSave = async (e) => {
    e.preventDefault();
    if (!cleanId || !name.trim() || !mcVersion) {
      alert(isRu ? 'Заполните обязательные поля: ID, Название и Версия Minecraft!' : 'Please fill required fields: ID, Name, and Minecraft Version!');
      return;
    }

    setSaving(true);
    const packObj = {
      id: cleanId,
      name: name.trim(),
      mcVersion,
      loaderType,
      packVersion,
      clientDir: clientDir.trim() || `.${cleanId}-client`,
      serverDir: serverDir.trim() || `.${cleanId}-server`,
      bgImage: bgImage.trim() || DEFAULT_BG,
      bgVideo: bgVideo.trim() || undefined,
      logo: logo.trim() || undefined,
      icon: icon.trim() || undefined,
      useZip,
    };

    if (loaderType === 'forge') {
      packObj.forgeUrl = forgeUrl.trim() || undefined;
      packObj.forgeInstallerName = forgeInstallerName.trim() || undefined;
    } else if (loaderType === 'fabric' || loaderType === 'quilt' || loaderType === 'neoforge') {
      packObj.loaderVersion = loaderVersion.trim() || undefined;
      packObj.installerUrl = installerUrl.trim() || undefined;
      packObj.installerName = installerName.trim() || undefined;
    }

    if (useZip) {
      packObj.packZipUrl = packZipUrl.trim() || undefined;
      packObj.modsJsonUrl = '';
      packObj.filesManifestUrl = undefined;
    } else {
      packObj.modsJsonUrl = modsJsonUrl.trim() || `${getPublicBaseUrl()}/DivLauncher/${cleanId}/mods.json`;
      packObj.filesManifestUrl = filesManifestUrl.trim() || undefined;
      packObj.packZipUrl = '';
    }

    if (serverLoaderType !== 'none') {
      packObj.serverLoaderType = serverLoaderType;
      packObj.serverLoaderUrl = serverLoaderUrl.trim() || undefined;
      packObj.serverLoaderName = serverLoaderName.trim() || undefined;
      packObj.autoInstallSkinsRestorer = autoInstallSkinsRestorer;
    }

    try {
      const listRes = await window.electronAPI.r2GetModsJson('DivLauncher/modpacks.json');
      let currentList = [];
      if (listRes.success && Array.isArray(listRes.data)) currentList = listRes.data;

      if (isNew && currentList.some(p => p.id === cleanId)) {
        alert(isRu ? `Сборка с ID "${cleanId}" уже существует! Выберите другой ID.` : `Pack with ID "${cleanId}" already exists!`);
        setSaving(false);
        return;
      }

      const idx = currentList.findIndex(p => p.id === cleanId);
      if (idx > -1) currentList[idx] = packObj;
      else currentList.push(packObj);

      const saveRes = await window.electronAPI.r2SaveModsJson('DivLauncher/modpacks.json', currentList);
      if (!saveRes.success) {
        alert(saveRes.error || (isRu ? 'Ошибка при сохранении modpacks.json на R2' : 'Error saving modpacks.json to R2'));
        setSaving(false);
        return;
      }

      let manifestWarning = '';
      let createdFiles = [];
      if (!useZip) {
        try {
          const ensureRes = await window.electronAPI.r2EnsurePackManifests({
            packId: cleanId,
            modsJsonUrl: packObj.modsJsonUrl,
            filesManifestUrl: packObj.filesManifestUrl,
          });
          if (!ensureRes || !ensureRes.success) {
            manifestWarning = ensureRes?.error || (isRu ? 'Неизвестная ошибка при создании манифестов на R2' : 'Unknown error creating manifests on R2');
          } else if (ensureRes.created) {
            if (ensureRes.created.modsJson) createdFiles.push('mods.json');
            if (ensureRes.created.filesJson) createdFiles.push('files.json');
          }
        } catch (ensureErr) {
          manifestWarning = ensureErr.message || String(ensureErr);
        }
      }

      let rconWarning = '';
      if (typeof window.electronAPI?.adminSavePackServer === 'function') {
        const hasMonitoringData = serverEnabled || (serverMode === 'mod' ? Boolean(modToken.trim()) : Boolean(rconHost.trim()));
        if (hasMonitoringData) {
          try {
            const rconRes = await window.electronAPI.adminSavePackServer(cleanId, {
              enabled: serverEnabled,
              mode: serverMode,
              publicAddress: serverPublicAddress.trim(),
              rconHost: rconHost.trim(),
              rconPort: Number(rconPort) || 25575,
              rconPassword,
              tpsCommand,
              modToken: modToken.trim(),
            });
            if (!rconRes || !rconRes.success) {
              rconWarning = rconRes?.error || (isRu ? 'Не удалось сохранить настройки мониторинга сервера' : 'Failed to save server monitoring settings');
            } else if (typeof rconRes.modToken === 'string' && rconRes.modToken) {
              setModToken(rconRes.modToken);
            }
          } catch (rconErr) {
            rconWarning = rconErr.message || String(rconErr);
          }
        } else if (rconConfigured) {
          try {
            const rconRes = await window.electronAPI.adminSavePackServer(cleanId, {
              enabled: false,
              mode: serverMode,
              publicAddress: serverPublicAddress.trim(),
              rconHost: '',
              rconPort: Number(rconPort) || 25575,
              rconPassword: '',
              tpsCommand,
              modToken: modToken.trim(),
            });
            if (!rconRes || !rconRes.success) {
              rconWarning = rconRes?.error || (isRu ? 'Не удалось отключить мониторинг сервера' : 'Failed to disable server monitoring');
            }
          } catch (rconErr) {
            rconWarning = rconErr.message || String(rconErr);
          }
        }
      }

      if (manifestWarning || rconWarning) {
        const warnParts = [];
        if (manifestWarning) {
          warnParts.push(
            isRu
              ? `манифесты R2: ${manifestWarning}`
              : `R2 manifests: ${manifestWarning}`
          );
        }
        if (rconWarning) {
          warnParts.push(
            isRu
              ? `мониторинг RCON: ${rconWarning}`
              : `RCON monitoring: ${rconWarning}`
          );
        }
        alert(
          isRu
            ? `Сборка сохранена в modpacks.json, но возникли предупреждения (${warnParts.join('; ')})`
            : `Pack saved to modpacks.json with warnings (${warnParts.join('; ')})`,
          'error'
        );
      } else if (createdFiles.length > 0) {
        alert(
          isRu
            ? `Сборка успешно сохранена на R2! Автоматически созданы: ${createdFiles.join(', ')}.`
            : `Pack successfully saved to R2! Auto-created: ${createdFiles.join(', ')}.`,
          'success'
        );
      } else {
        alert(isRu ? 'Сборка успешно сохранена на R2!' : 'Pack successfully saved to R2!', 'success');
      }
      setEditingPack(null);
      loadPacks();
      if (onModpacksUpdate) onModpacksUpdate();
    } catch (err) {
      alert(err.message);
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (pack) => {
    const confirmed = await showConfirm(
      isRu ? 'Удалить сборку?' : 'Delete Pack?',
      isRu
        ? `Удалить официальную сборку "${pack.name}" (ID: ${pack.id}) из списка? Все файлы сборки на R2 также будут удалены.`
        : `Remove official pack "${pack.name}" (ID: ${pack.id}) from the list? All pack files on R2 will also be deleted.`
    );
    if (!confirmed) return;

    try {
      setDeleting(true);
      const listRes = await window.electronAPI.r2GetModsJson('DivLauncher/modpacks.json');
      if (listRes.success && Array.isArray(listRes.data)) {
        const newList = listRes.data.filter(p => p.id !== pack.id);
        const saveRes = await window.electronAPI.r2SaveModsJson('DivLauncher/modpacks.json', newList);
        if (saveRes.success) {
          let r2DeleteRes = null;
          let r2DeleteError = '';
          try {
            if (typeof window.electronAPI?.r2DeletePackFiles === 'function') {
              r2DeleteRes = await window.electronAPI.r2DeletePackFiles(pack);
              if (!r2DeleteRes || !r2DeleteRes.success) {
                r2DeleteError = r2DeleteRes?.error || (isRu ? 'Неизвестная ошибка при удалении файлов на R2' : 'Unknown error deleting files on R2');
              }
            } else {
              r2DeleteError = isRu ? 'API удаления файлов R2 недоступен' : 'R2 file deletion API is unavailable';
            }
          } catch (r2Err) {
            r2DeleteError = r2Err.message || String(r2Err);
          }

          if (r2DeleteError) {
            alert(
              isRu
                ? `Сборка удалена из списка, но не удалось удалить файлы на R2: ${r2DeleteError}`
                : `Pack removed from list, but failed to delete files on R2: ${r2DeleteError}`,
              'error'
            );
          } else {
            const count = typeof r2DeleteRes?.deletedCount === 'number' ? r2DeleteRes.deletedCount : 0;
            alert(
              isRu
                ? `Сборка удалена! Удалено файлов на R2: ${count}.`
                : `Pack deleted! Deleted R2 files: ${count}.`,
              'success'
            );
          }
          loadPacks();
          if (onModpacksUpdate) onModpacksUpdate();
        } else {
          alert(saveRes.error || (isRu ? 'Ошибка сохранения на R2' : 'Error saving to R2'));
        }
      } else {
        alert(listRes.error || (isRu ? 'Ошибка получения списка сборок' : 'Error getting modpacks list'));
      }
    } catch (err) {
      alert(err.message);
    } finally {
      setDeleting(false);
    }
  };

  if (!editingPack) {
    return (
      <div style={{ flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column', gap: '12px' }}>
        <GlassPanel variant="glass" padding="12px 16px" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '12px', flexWrap: 'wrap', flexShrink: 0 }}>
          <div>
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
              <span className="dl-eyebrow">{isRu ? 'Каталог R2 (modpacks.json)' : 'R2 Catalog (modpacks.json)'}</span>
              <span className="dl-mono" style={{ fontSize: '11px', fontWeight: 700, padding: '1px 7px', borderRadius: 'var(--dv-radius-sm)', background: 'var(--dl-accent-soft)', border: '1px solid var(--dl-accent-border)', color: 'var(--dl-accent)' }}>
                {packs.length}
              </span>
            </div>
            <div style={{ fontSize: '12.5px', color: 'var(--dv-text-secondary)', marginTop: '2px' }}>
              {isRu ? 'Управление официальными сборками и синхронизацией модов в облаке' : 'Manage official modpacks and cloud sync settings'}
            </div>
          </div>
          <div style={{ display: 'flex', gap: '8px' }}>
            <DvButton variant="primary" size="sm" icon="fa-plus" disabled={loading || deleting} onClick={handleCreateClick}>
              {isRu ? 'Создать сборку' : 'Create Pack'}
            </DvButton>
            <DvIconButton
              icon={(loading || deleting) ? 'fa-arrows-rotate fa-spin' : 'fa-arrows-rotate'}
              label={isRu ? 'Обновить' : 'Refresh'}
              variant="secondary"
              size={34}
              disabled={loading || deleting}
              onClick={loadPacks}
            />
          </div>
        </GlassPanel>

        {error && (
          <GlassPanel variant="elevated" padding="10px 14px" style={{ borderColor: 'rgba(248,113,113,0.4)', color: 'var(--dv-danger)', fontSize: '12.5px', display: 'flex', alignItems: 'center', gap: '8px', flexShrink: 0 }}>
            <i className="fa-solid fa-triangle-exclamation" />
            <span>{error}</span>
          </GlassPanel>
        )}

        <div style={{ flex: 1, minHeight: 0, overflowY: 'auto', paddingRight: '4px' }}>
          {(loading || deleting) ? (
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', height: '100%', gap: '10px', color: 'var(--dv-text-secondary)' }}>
              <i className="fa-solid fa-circle-notch fa-spin" style={{ color: 'var(--dl-accent)' }} />
              <span style={{ fontSize: '13px' }}>
                {deleting
                  ? (isRu ? 'Удаление сборки и файлов на R2...' : 'Deleting pack and R2 files...')
                  : (isRu ? 'Загрузка сборок с R2...' : 'Loading packs from R2...')}
              </span>
            </div>
          ) : packs.length === 0 ? (
            <GlassPanel variant="glass" padding="32px" style={{ margin: '36px auto', maxWidth: '380px', textAlign: 'center', display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '12px', color: 'var(--dv-text-muted)' }}>
              <i className="fa-solid fa-box-open" style={{ fontSize: '30px' }} />
              <span style={{ fontSize: '13.5px', fontWeight: 600 }}>{isRu ? 'Официальных сборок пока нет' : 'No official packs yet'}</span>
              <DvButton variant="primary" size="sm" icon="fa-plus" onClick={handleCreateClick}>
                {isRu ? 'Создать первую сборку' : 'Create first pack'}
              </DvButton>
            </GlassPanel>
          ) : (
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(290px, 1fr))', gap: '12px', paddingBottom: '8px' }}>
              {packs.map(pack => (
                <GlassPanel
                  key={pack.id}
                  variant="glass"
                  padding="10px"
                  style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}
                >
                  <div
                    style={{
                      height: '104px',
                      borderRadius: 'var(--dv-radius-md)',
                      overflow: 'hidden',
                      position: 'relative',
                      backgroundImage: `linear-gradient(180deg, rgba(10,10,14,0.16) 0%, rgba(10,10,14,0.88) 100%), url('${getSafeBgUrl(pack.bgImage || DEFAULT_BG)}')`,
                      backgroundSize: 'cover',
                      backgroundPosition: 'center',
                      display: 'flex',
                      flexDirection: 'column',
                      justifyContent: 'space-between',
                      padding: '10px 12px',
                    }}
                  >
                    <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
                      <span className="dl-glass-elevated dl-mono" style={{ fontSize: '10px', fontWeight: 700, padding: '2px 7px', borderRadius: 'var(--dv-radius-xs)', color: 'var(--dv-text-primary)' }}>
                        {pack.useZip ? 'ZIP' : 'R2'}
                      </span>
                    </div>
                    {pack.logo ? (
                      <img src={pack.logo} alt="Logo" style={{ maxHeight: '38px', maxWidth: '150px', objectFit: 'contain', alignSelf: 'flex-start' }} />
                    ) : (
                      <span className="dl-display" style={{ fontSize: '16px', color: '#fff' }}>{pack.name}</span>
                    )}
                  </div>

                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '10px', padding: '0 2px' }}>
                    <div style={{ minWidth: 0 }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' }}>
                        <span className="dl-mono" style={{ fontSize: '12px', fontWeight: 700, color: 'var(--dv-text-primary)' }}>
                          MC {pack.mcVersion}
                        </span>
                        <span style={{ fontSize: '10.5px', fontWeight: 700, padding: '1px 7px', borderRadius: 'var(--dv-radius-sm)', background: 'var(--dl-accent-soft)', border: '1px solid var(--dl-accent-border)', color: 'var(--dl-accent)', textTransform: 'capitalize' }}>
                          {pack.loaderType}
                        </span>
                      </div>
                      <div className="dl-mono" style={{ marginTop: '3px', fontSize: '11px', color: 'var(--dv-text-muted)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                        ID: {pack.id}
                      </div>
                    </div>

                    <div style={{ display: 'flex', gap: '6px', flexShrink: 0 }}>
                      {!pack.useZip && (
                        <DvIconButton icon="fa-puzzle-piece" label={isRu ? 'Управление модами и R2' : 'Manage mods & R2'} variant="secondary" size={32} onClick={() => onManageMods(pack)} />
                      )}
                      <DvIconButton icon="fa-pen" label={isRu ? 'Редактировать' : 'Edit'} variant="secondary" size={32} onClick={() => handleEditClick(pack)} />
                      <DvIconButton icon="fa-trash-can" label={isRu ? 'Удалить' : 'Delete'} danger variant="secondary" size={32} onClick={() => handleDelete(pack)} />
                    </div>
                  </div>
                </GlassPanel>
              ))}
            </div>
          )}
        </div>
      </div>
    );
  }

  return (
    <div style={{ flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column', gap: '12px' }}>
      <GlassPanel variant="glass" padding="12px 16px" style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '12px', flexShrink: 0, flexWrap: 'wrap' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: '10px', minWidth: 0 }}>
          <DvIconButton icon="fa-arrow-left" label={isRu ? 'Назад' : 'Back'} variant="secondary" size={34} onClick={() => setEditingPack(null)} />
          <div style={{ minWidth: 0 }}>
            <h2 className="dl-display" style={{ margin: 0, fontSize: '16px', color: 'var(--dv-text-primary)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
              {isNew ? (isRu ? 'Создание сборки' : 'Create Official Pack') : (isRu ? `Настройка: ${name}` : `Settings: ${name}`)}
            </h2>
            <div className="dl-mono" style={{ marginTop: '2px', fontSize: '11px', color: 'var(--dv-text-muted)' }}>
              {isNew ? (isRu ? 'Новая запись каталога' : 'New pack entry') : `ID: ${packId}`}
            </div>
          </div>
        </div>

        <DvSegmented
          size="sm"
          value={activeFormTab}
          onChange={setActiveFormTab}
          items={[
            { id: 'basic', label: isRu ? 'Основные' : 'Basic', icon: 'fa-gears' },
            { id: 'assets', label: isRu ? 'Медиа (R2)' : 'Assets (R2)', icon: 'fa-images' },
            { id: 'server', label: isRu ? 'Сервер' : 'Server', icon: 'fa-network-wired' },
          ]}
        />
      </GlassPanel>

      <form onSubmit={handleSave} style={{ flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column', gap: '12px' }}>
        <div style={{ flex: 1, minHeight: 0, overflowY: 'auto', paddingRight: '4px', display: 'flex', flexDirection: 'column', gap: '12px' }}>
          {activeFormTab === 'basic' && (
            <>
              <GlassPanel variant="glass" padding="16px" style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
                <span className="dl-eyebrow">{isRu ? 'Идентификация и загрузчик' : 'Identity & Loader'}</span>
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(210px, 1fr))', gap: '12px' }}>
                  <div>
                    <label style={labelStyle}>{isRu ? 'ID Сборки (латиница)*' : 'Pack ID (alphanumeric)*'}</label>
                    <input
                      type="text"
                      placeholder="stalker"
                      value={packId}
                      onChange={e => setPackId(e.target.value.toLowerCase().replace(/[^a-z0-9_-]/g, ''))}
                      disabled={!isNew}
                      className="dl-mono"
                      required
                    />
                  </div>
                  <div>
                    <label style={labelStyle}>{isRu ? 'Название сборки*' : 'Pack Name*'}</label>
                    <input
                      type="text"
                      placeholder="S.T.A.L.K.E.R BATTLE"
                      value={name}
                      onChange={e => setName(e.target.value)}
                      required
                    />
                  </div>
                </div>

                <div style={{ display: 'grid', gridTemplateColumns: '1.3fr 1fr auto', gap: '12px', alignItems: 'end' }}>
                  <div>
                    <label style={labelStyle}>{isRu ? 'Версия Minecraft*' : 'Minecraft Version*'}</label>
                    <DvSelect
                      value={mcVersion}
                      options={versions.map(v => ({ value: v, label: `Minecraft ${v}` }))}
                      onChange={setMcVersion}
                      placeholder={isRu ? 'Выберите версию...' : 'Select version...'}
                      searchable
                      mono
                    />
                  </div>
                  <div>
                    <label style={labelStyle}>{isRu ? 'Загрузчик*' : 'Mod Loader*'}</label>
                    <DvSelect
                      value={loaderType}
                      options={[
                        { value: 'vanilla', label: 'Vanilla' },
                        { value: 'forge', label: 'Forge' },
                        { value: 'fabric', label: 'Fabric' },
                        { value: 'neoforge', label: 'NeoForge' },
                      ]}
                      onChange={setLoaderType}
                    />
                  </div>
                  <DvButton type="button" variant="secondary" icon="fa-wand-magic-sparkles" onClick={handleAutoFillLoader}>
                    {isRu ? 'Автонастройка' : 'Autofill'}
                  </DvButton>
                </div>

                {loaderType === 'forge' && (
                  <div className="dl-glass-subtle" style={{ padding: '12px', display: 'grid', gridTemplateColumns: '1.5fr 1fr', gap: '12px' }}>
                    <div>
                      <label style={labelStyle}>Forge Installer URL</label>
                      <input type="text" placeholder={isRu ? 'Ссылка на установщик Forge .jar' : 'Forge installer .jar link'} value={forgeUrl} onChange={e => setForgeUrl(e.target.value)} className="dl-mono" />
                    </div>
                    <div>
                      <label style={labelStyle}>Forge Installer File Name</label>
                      <input type="text" placeholder="forge-xxx-installer.jar" value={forgeInstallerName} onChange={e => setForgeInstallerName(e.target.value)} className="dl-mono" />
                    </div>
                  </div>
                )}

                {(loaderType === 'fabric' || loaderType === 'neoforge') && (
                  <div className="dl-glass-subtle" style={{ padding: '12px', display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(170px, 1fr))', gap: '12px' }}>
                    <div>
                      <label style={labelStyle}>{isRu ? 'Версия загрузчика' : 'Loader Version'}</label>
                      <input type="text" placeholder="0.16.10" value={loaderVersion} onChange={e => setLoaderVersion(e.target.value)} className="dl-mono" />
                    </div>
                    <div>
                      <label style={labelStyle}>Installer URL</label>
                      <input type="text" placeholder={isRu ? 'Ссылка на установщик' : 'Installer URL'} value={installerUrl} onChange={e => setInstallerUrl(e.target.value)} className="dl-mono" />
                    </div>
                    <div>
                      <label style={labelStyle}>Installer File Name</label>
                      <input type="text" placeholder="installer-xxx.jar" value={installerName} onChange={e => setInstallerName(e.target.value)} className="dl-mono" />
                    </div>
                  </div>
                )}
              </GlassPanel>

              <GlassPanel variant="glass" padding="16px" style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
                <span className="dl-eyebrow">{isRu ? 'Директории и синхронизация' : 'Directories & Sync'}</span>
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(210px, 1fr))', gap: '12px' }}>
                  <div>
                    <label style={labelStyle}>{isRu ? 'Директория клиента (AppData)*' : 'Client Directory*'}</label>
                    <input type="text" placeholder=".stalker-client" value={clientDir} onChange={e => setClientDir(e.target.value)} className="dl-mono" required />
                  </div>
                  <div>
                    <label style={labelStyle}>{isRu ? 'Директория сервера' : 'Server Directory'}</label>
                    <input type="text" placeholder=".stalker-server" value={serverDir} onChange={e => setServerDir(e.target.value)} className="dl-mono" />
                  </div>
                </div>

                <div style={{ display: 'grid', gridTemplateColumns: '1fr 2fr', gap: '14px', alignItems: 'center' }}>
                  <div>
                    <label style={labelStyle}>{isRu ? 'Версия сборки*' : 'Pack Version*'}</label>
                    <input type="text" placeholder="1.0.0" value={packVersion} onChange={e => setPackVersion(e.target.value)} className="dl-mono" required />
                  </div>
                  <div style={{ paddingTop: '18px', display: 'flex', alignItems: 'center', gap: '10px' }}>
                    <DvToggle
                      checked={useZip}
                      onChange={setUseZip}
                      label={isRu ? 'Единый ZIP архив вместо mods.json' : 'Use single ZIP archive instead of mods.json'}
                    />
                    <span style={{ fontSize: '12.5px', fontWeight: 600, color: 'var(--dv-text-primary)' }}>
                      {isRu ? 'Единый ZIP архив вместо mods.json' : 'Use single ZIP archive instead of mods.json'}
                    </span>
                  </div>
                </div>

                {!useZip ? (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
                    <div>
                      <label style={labelStyle}>{isRu ? 'Ссылка на mods.json на R2*' : 'Link to mods.json on R2*'}</label>
                      <input type="text" placeholder="https://mc.diverlin.ru/.../mods.json" value={modsJsonUrl} onChange={e => setModsJsonUrl(e.target.value)} className="dl-mono" required={!useZip} />
                    </div>
                    <div>
                      <label style={labelStyle}>{isRu ? 'Ссылка на files.json (манифест файлов сборки, опционально)' : 'Link to files.json (pack files manifest, optional)'}</label>
                      <input type="text" placeholder="https://mc.diverlin.ru/<pack>/files.json" value={filesManifestUrl} onChange={e => setFilesManifestUrl(e.target.value)} className="dl-mono" />
                    </div>
                    <div style={{ fontSize: '11.5px', color: 'var(--dv-text-muted)', display: 'flex', alignItems: 'center', gap: '6px' }}>
                      <i className="fa-solid fa-wand-magic-sparkles" style={{ color: 'var(--dl-accent)', fontSize: '11px' }} />
                      <span>
                        {isRu
                          ? 'Отсутствующие файлы mods.json и files.json на R2 будут созданы автоматически при сохранении (существующие не перезаписываются).'
                          : 'Missing mods.json and files.json files on R2 will be created automatically on save (existing files are never overwritten).'}
                      </span>
                    </div>
                  </div>
                ) : (
                  <div style={{ display: 'flex', gap: '10px', alignItems: 'end' }}>
                    <div style={{ flex: 1 }}>
                      <label style={labelStyle}>{isRu ? 'Ссылка на ZIP архив сборки на R2*' : 'Link to pack ZIP archive on R2*'}</label>
                      <input type="text" placeholder="https://mc.diverlin.ru/.../pack.zip" value={packZipUrl} onChange={e => setPackZipUrl(e.target.value)} className="dl-mono" required={useZip} />
                    </div>
                    <DvButton
                      type="button"
                      variant="secondary"
                      icon="fa-cloud-arrow-up"
                      loading={uploadingField === 'packZipUrl'}
                      onClick={() => handleR2Upload('packZipUrl', `${cleanId}_V${packVersion.replace(/\./g, '')}`, 'zip')}
                    >
                      {uploadingField === 'packZipUrl' ? `${uploadProgress.packZipUrl || 0}%` : (isRu ? 'Загрузить ZIP' : 'Upload ZIP')}
                    </DvButton>
                  </div>
                )}
              </GlassPanel>
            </>
          )}

          {activeFormTab === 'assets' && (
            <>
              <GlassPanel variant="glass" padding="14px 16px" style={{ display: 'flex', gap: '14px', alignItems: 'center', flexWrap: 'wrap' }}>
                <div
                  style={{
                    width: '124px',
                    height: '70px',
                    borderRadius: 'var(--dv-radius-md)',
                    overflow: 'hidden',
                    backgroundImage: `linear-gradient(180deg, rgba(10,10,14,0.18), rgba(10,10,14,0.82)), url('${getSafeBgUrl(bgImage || DEFAULT_BG)}')`,
                    backgroundSize: 'cover',
                    backgroundPosition: 'center',
                    border: '1px solid var(--dl-border)',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    padding: '6px',
                    flexShrink: 0,
                  }}
                >
                  {logo ? (
                    <img src={logo} alt="Logo preview" style={{ maxHeight: '40px', maxWidth: '100px', objectFit: 'contain' }} />
                  ) : (
                    <span className="dl-display" style={{ fontSize: '11px', color: '#fff' }}>{name || 'PREVIEW'}</span>
                  )}
                </div>

                {icon && (
                  <img src={icon} alt="Icon preview" style={{ width: '48px', height: '48px', objectFit: 'contain', borderRadius: 'var(--dv-radius-md)', border: '1px solid var(--dl-border)', background: 'rgba(0,0,0,0.3)' }} />
                )}

                <div style={{ flex: 1, minWidth: '180px' }}>
                  <div className="dl-eyebrow" style={{ color: 'var(--dl-accent)', marginBottom: '3px' }}>
                    Cloudflare R2 Assets
                  </div>
                  <div className="dl-mono" style={{ fontSize: '11.5px', color: 'var(--dv-text-secondary)' }}>
                    DivLauncher/{cleanId || 'id'}/assets/
                  </div>
                </div>
              </GlassPanel>

              <GlassPanel variant="glass" padding="16px" style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
                {[
                  { field: 'bgImage', label: isRu ? 'Изображение фона (bgImage)' : 'Background Image (bgImage)', value: bgImage, setter: setBgImage, placeholder: 'https://mc.diverlin.ru/.../bg.jpg', target: 'bg', ext: 'jpg' },
                  { field: 'bgVideo', label: isRu ? 'Видео фона (.webm - bgVideo)' : 'Background Video (.webm - bgVideo)', value: bgVideo, setter: setBgVideo, placeholder: 'https://mc.diverlin.ru/.../bg.webm', target: 'bg_video', ext: 'webm' },
                  { field: 'logo', label: isRu ? 'Логотип сборки (logo - прозрачный PNG)' : 'Pack Logo (transparent PNG)', value: logo, setter: setLogo, placeholder: 'https://mc.diverlin.ru/.../logo.png', target: 'logo', ext: 'png' },
                  { field: 'icon', label: isRu ? 'Иконка сборки (icon - квадратный PNG)' : 'Pack Icon (square PNG)', value: icon, setter: setIcon, placeholder: 'https://mc.diverlin.ru/.../icon.png', target: 'icon', ext: 'png' },
                ].map(item => (
                  <div key={item.field} style={{ display: 'flex', gap: '10px', alignItems: 'end' }}>
                    <div style={{ flex: 1 }}>
                      <label style={labelStyle}>{item.label}</label>
                      <input type="text" placeholder={item.placeholder} value={item.value} onChange={e => item.setter(e.target.value)} className="dl-mono" />
                    </div>
                    <DvButton
                      type="button"
                      variant="secondary"
                      icon="fa-cloud-arrow-up"
                      loading={uploadingField === item.field}
                      onClick={() => handleR2Upload(item.field, item.target, item.ext)}
                    >
                      {uploadingField === item.field ? `${uploadProgress[item.field] || 0}%` : (isRu ? 'Загрузить' : 'Upload')}
                    </DvButton>
                  </div>
                ))}
              </GlassPanel>
            </>
          )}

          {activeFormTab === 'server' && (
            <>
              <GlassPanel variant="glass" padding="16px" style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
                <span className="dl-eyebrow">{isRu ? 'Конфигурация сервера' : 'Server Configuration'}</span>
                <div style={{ display: 'grid', gridTemplateColumns: '1.3fr auto auto', gap: '12px', alignItems: 'end' }}>
                  <div>
                    <label style={labelStyle}>{isRu ? 'Ядро сервера' : 'Server Core'}</label>
                    <DvSelect
                      value={serverLoaderType}
                      options={[
                        { value: 'none', label: isRu ? 'Не настраивать сервер' : 'Do not configure server' },
                        { value: 'vanilla', label: 'Vanilla' },
                        { value: 'forge', label: 'Forge' },
                        { value: 'fabric', label: 'Fabric' },
                        { value: 'neoforge', label: 'NeoForge' },
                        { value: 'hybrid', label: 'Hybrid (Arclight / Mohist)' },
                      ]}
                      onChange={(val) => {
                        setServerLoaderType(val);
                        if (val !== 'none') handleAutoFillServerLoader(val);
                      }}
                    />
                  </div>

                  <DvButton
                    type="button"
                    variant="secondary"
                    icon="fa-wand-magic-sparkles"
                    loading={loadingServerLoader}
                    disabled={serverLoaderType === 'none'}
                    onClick={() => handleAutoFillServerLoader(serverLoaderType)}
                  >
                    {loadingServerLoader ? (isRu ? 'Поиск...' : 'Searching...') : (isRu ? 'Автонастройка' : 'Autofill')}
                  </DvButton>

                  <div style={{ paddingBottom: '8px', display: 'flex', alignItems: 'center', gap: '8px' }}>
                    <DvToggle
                      checked={autoInstallSkinsRestorer}
                      onChange={setAutoInstallSkinsRestorer}
                      label="SkinsRestorer"
                    />
                    <span style={{ fontSize: '12.5px', fontWeight: 600, color: 'var(--dv-text-primary)' }}>
                      SkinsRestorer
                    </span>
                  </div>
                </div>

                {serverLoaderType !== 'none' && (
                  <div className="dl-glass-subtle" style={{ padding: '12px', display: 'grid', gridTemplateColumns: '1.5fr 1fr', gap: '12px' }}>
                    <div>
                      <label style={labelStyle}>{isRu ? 'URL скачивания ядра сервера' : 'Server Core Download URL'}</label>
                      <input type="text" placeholder="https://github.com/.../arclight.jar" value={serverLoaderUrl} onChange={e => setServerLoaderUrl(e.target.value)} className="dl-mono" />
                    </div>
                    <div>
                      <label style={labelStyle}>{isRu ? 'Имя файла ядра' : 'Server Core File Name'}</label>
                      <input type="text" placeholder="arclight-forge-xxxx.jar" value={serverLoaderName} onChange={e => setServerLoaderName(e.target.value)} className="dl-mono" />
                    </div>
                  </div>
                )}
              </GlassPanel>

              <GlassPanel variant="glass" padding="16px" style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px', flexWrap: 'wrap' }}>
                  <span className="dl-eyebrow">{isRu ? 'Мониторинг сервера' : 'Server Monitoring'}</span>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap' }}>
                    {rconLoading && (
                      <span style={{ fontSize: '11px', color: 'var(--dv-text-muted)', display: 'inline-flex', alignItems: 'center', gap: '6px' }}>
                        <i className="fa-solid fa-circle-notch fa-spin" style={{ color: 'var(--dl-accent)' }} />
                        {isRu ? 'Загрузка настроек...' : 'Loading settings...'}
                      </span>
                    )}
                    <DvSegmented
                      size="sm"
                      value={serverMode}
                      onChange={(val) => {
                        setServerMode(val);
                        setRconTestResult(null);
                      }}
                      items={[
                        { id: 'rcon', label: 'RCON', icon: 'fa-terminal' },
                        { id: 'mod', label: isRu ? 'Серверный мод (Push)' : 'Server Mod (Push)', icon: 'fa-satellite-dish' },
                      ]}
                    />
                  </div>
                </div>

                <label style={{ display: 'inline-flex', alignItems: 'center', gap: '10px', cursor: 'pointer', userSelect: 'none' }}>
                  <input
                    type="checkbox"
                    checked={serverEnabled}
                    onChange={e => setServerEnabled(e.target.checked)}
                    style={{ width: '16px', height: '16px', accentColor: 'var(--dl-accent)', cursor: 'pointer' }}
                  />
                  <span style={{ fontSize: '12.5px', fontWeight: 600, color: 'var(--dv-text-primary)' }}>
                    {isRu
                      ? 'Показывать статус сервера и игроков на странице сборки'
                      : 'Show server status and online players on the pack page'}
                  </span>
                </label>

                {serverMode === 'rcon' ? (
                  <>
                    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(210px, 1fr))', gap: '12px' }}>
                      <div>
                        <label style={labelStyle}>{isRu ? 'Публичный IP для игроков' : 'Public IP for Players'}</label>
                        <input
                          type="text"
                          placeholder="play.diverlin.ru:25565"
                          value={serverPublicAddress}
                          onChange={e => setServerPublicAddress(e.target.value)}
                          className="dl-mono"
                        />
                      </div>
                      <div>
                        <label style={labelStyle}>{isRu ? 'Команда TPS' : 'TPS Command'}</label>
                        <DvSelect
                          value={tpsCommand}
                          options={[
                            { value: 'auto', label: isRu ? 'auto (автоопределение)' : 'auto (auto-detect)' },
                            { value: 'neoforge tps', label: 'neoforge tps' },
                            { value: 'forge tps', label: 'forge tps' },
                            { value: 'spark tps', label: 'spark tps' },
                            { value: 'tps', label: 'tps' },
                          ]}
                          onChange={setTpsCommand}
                          mono
                        />
                      </div>
                    </div>

                    <div className="dl-glass-subtle" style={{ padding: '12px', display: 'grid', gridTemplateColumns: '1.3fr 0.65fr 1.35fr', gap: '12px' }}>
                      <div>
                        <label style={labelStyle}>{isRu ? 'RCON хост' : 'RCON Host'}</label>
                        <input
                          type="text"
                          placeholder="127.0.0.1"
                          value={rconHost}
                          onChange={e => setRconHost(e.target.value)}
                          className="dl-mono"
                        />
                      </div>
                      <div>
                        <label style={labelStyle}>{isRu ? 'RCON порт' : 'RCON Port'}</label>
                        <input
                          type="number"
                          min="1"
                          max="65535"
                          placeholder="25575"
                          value={rconPort}
                          onChange={e => setRconPort(e.target.value)}
                          className="dl-mono"
                        />
                      </div>
                      <div>
                        <label style={labelStyle}>{isRu ? 'RCON пароль' : 'RCON Password'}</label>
                        <input
                          type="password"
                          autoComplete="new-password"
                          placeholder={
                            rconHasPassword
                              ? (isRu ? 'Пароль сохранён — оставьте пустым, чтобы не менять' : 'Password saved — leave blank to keep')
                              : (isRu ? 'Введите RCON пароль' : 'Enter RCON password')
                          }
                          value={rconPassword}
                          onChange={e => setRconPassword(e.target.value)}
                          className="dl-mono"
                        />
                      </div>
                    </div>

                    <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap' }}>
                      <DvButton
                        type="button"
                        variant="secondary"
                        size="sm"
                        icon="fa-plug-circle-check"
                        loading={rconTesting}
                        onClick={handleTestRcon}
                      >
                        {isRu ? 'Проверить RCON' : 'Test RCON'}
                      </DvButton>

                      {rconTestResult && (
                        <span
                          className="dl-mono"
                          style={{
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: '6px',
                            fontSize: '11.5px',
                            fontWeight: 600,
                            padding: '5px 10px',
                            borderRadius: 'var(--dv-radius-sm)',
                            background: rconTestResult.ok ? 'rgba(74, 222, 128, 0.12)' : 'rgba(248, 113, 113, 0.14)',
                            border: `1px solid ${rconTestResult.ok ? 'rgba(74, 222, 128, 0.35)' : 'rgba(248, 113, 113, 0.38)'}`,
                            color: rconTestResult.ok ? 'var(--dv-success)' : 'var(--dv-danger)',
                          }}
                        >
                          <i className={`fa-solid ${rconTestResult.ok ? 'fa-circle-check' : 'fa-circle-exclamation'}`} />
                          <span>{rconTestResult.text}</span>
                        </span>
                      )}
                    </div>
                  </>
                ) : (
                  <>
                    {divStatusManifestLoading ? (
                      <div
                        className="dl-glass-subtle"
                        style={{
                          padding: '10px 12px',
                          display: 'flex',
                          alignItems: 'center',
                          gap: '8px',
                          fontSize: '12px',
                          color: 'var(--dv-text-muted)',
                        }}
                      >
                        <i className="fa-solid fa-circle-notch fa-spin" style={{ color: 'var(--dl-accent)' }} />
                        <span>
                          {isRu
                            ? 'Проверка доступности серверного мода DivStatus...'
                            : 'Checking DivStatus server mod availability...'}
                        </span>
                      </div>
                    ) : matchedDivStatusMod ? (
                      <div
                        className="dl-glass-subtle"
                        style={{
                          padding: '12px 14px',
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'space-between',
                          gap: '12px',
                          flexWrap: 'wrap',
                          borderColor: 'var(--dl-accent-border)',
                          background: 'var(--dl-accent-soft)',
                        }}
                      >
                        <div style={{ display: 'flex', alignItems: 'center', gap: '10px', minWidth: 0 }}>
                          <div
                            style={{
                              width: '32px',
                              height: '32px',
                              borderRadius: 'var(--dv-radius-sm)',
                              background: 'rgba(255,255,255,0.08)',
                              border: '1px solid var(--dl-accent-border)',
                              display: 'flex',
                              alignItems: 'center',
                              justifyContent: 'center',
                              color: 'var(--dl-accent)',
                              flexShrink: 0,
                            }}
                          >
                            <i className="fa-solid fa-cube" />
                          </div>
                          <div style={{ minWidth: 0 }}>
                            <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                              <span className="dl-mono" style={{ fontSize: '12.5px', fontWeight: 700, color: 'var(--dv-text-primary)' }}>
                                {`DivStatus v${matchedDivStatusMod.modVersion} (${matchedDivStatusMod.loader} ${matchedDivStatusMod.mcVersion})`}
                              </span>
                              {typeof matchedDivStatusMod.size === 'number' && (
                                <span
                                  className="dl-mono"
                                  style={{
                                    fontSize: '10.5px',
                                    fontWeight: 600,
                                    padding: '1px 6px',
                                    borderRadius: 'var(--dv-radius-xs)',
                                    background: 'rgba(0,0,0,0.22)',
                                    color: 'var(--dv-text-secondary)',
                                  }}
                                >
                                  {formatFileSize(matchedDivStatusMod.size)}
                                </span>
                              )}
                            </div>
                            <div style={{ fontSize: '11.5px', color: 'var(--dv-text-secondary)', marginTop: '2px' }}>
                              {isRu
                                ? 'Поместите .jar в папку mods/ сервера и скопируйте конфиг ниже.'
                                : 'Place the .jar in your server mods/ folder and copy the config below.'}
                            </div>
                          </div>
                        </div>

                        <DvButton
                          type="button"
                          variant="primary"
                          size="sm"
                          icon="fa-download"
                          onClick={() => handleDownloadDivStatusMod(matchedDivStatusMod)}
                        >
                          {isRu ? 'Скачать мод (.jar)' : 'Download mod (.jar)'}
                        </DvButton>
                      </div>
                    ) : divStatusManifest && !divStatusManifestError ? (
                      <div
                        className="dl-glass-subtle"
                        style={{
                          padding: '10px 12px',
                          display: 'flex',
                          alignItems: 'flex-start',
                          gap: '8px',
                          fontSize: '12px',
                          borderColor: 'rgba(251, 191, 36, 0.35)',
                          background: 'rgba(251, 191, 36, 0.08)',
                          color: 'var(--dv-warning, #fbbf24)',
                        }}
                      >
                        <i className="fa-solid fa-circle-info" style={{ marginTop: '2px', flexShrink: 0 }} />
                        <span style={{ color: 'var(--dv-text-secondary)' }}>
                          {isRu
                            ? `Для ${effectiveServerLoader || 'выбранного ядра'} ${normalizedMcVersion || ''} пока нет готового мода DivStatus — используйте RCON или загрузите сборку в DivLauncher/server-mods/divstatus/.`
                            : `No prebuilt DivStatus mod for ${effectiveServerLoader || 'selected loader'} ${normalizedMcVersion || ''} yet — use RCON or upload a build to DivLauncher/server-mods/divstatus/.`}
                        </span>
                      </div>
                    ) : null}

                    <div>
                      <label style={labelStyle}>{isRu ? 'Публичный IP для игроков' : 'Public IP for Players'}</label>
                      <input
                        type="text"
                        placeholder="play.diverlin.ru:25565"
                        value={serverPublicAddress}
                        onChange={e => setServerPublicAddress(e.target.value)}
                        className="dl-mono"
                      />
                    </div>

                    <div className="dl-glass-subtle" style={{ padding: '12px', display: 'flex', flexDirection: 'column', gap: '10px' }}>
                      <div style={{ display: 'flex', gap: '10px', alignItems: 'end', flexWrap: 'wrap' }}>
                        <div style={{ flex: 1, minWidth: '220px' }}>
                          <label style={labelStyle}>{isRu ? 'Секретный токен мода' : 'Secret Mod Token'}</label>
                          <input
                            type="text"
                            placeholder={isRu ? 'Оставьте пустым для автогенерации при сохранении' : 'Leave blank to auto-generate on save'}
                            value={modToken}
                            onChange={e => {
                              setModToken(e.target.value);
                              setConfigCopied(false);
                            }}
                            className="dl-mono"
                          />
                        </div>
                        <DvButton
                          type="button"
                          variant="secondary"
                          size="sm"
                          icon="fa-key"
                          onClick={handleGenerateModToken}
                        >
                          {isRu ? 'Сгенерировать' : 'Generate'}
                        </DvButton>
                      </div>
                    </div>

                    <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap' }}>
                      <DvButton
                        type="button"
                        variant="secondary"
                        size="sm"
                        icon={configCopied ? 'fa-check' : 'fa-copy'}
                        onClick={handleCopyModConfig}
                      >
                        {configCopied
                          ? (isRu ? 'Скопировано!' : 'Copied!')
                          : (isRu ? 'Копировать конфиг (divstatus-server.toml)' : 'Copy config (divstatus-server.toml)')}
                      </DvButton>

                      <DvButton
                        type="button"
                        variant="secondary"
                        size="sm"
                        icon="fa-plug-circle-check"
                        loading={rconTesting}
                        onClick={handleTestRcon}
                      >
                        {isRu ? 'Проверить связь' : 'Check Connection'}
                      </DvButton>

                      {rconTestResult && (
                        <span
                          className="dl-mono"
                          style={{
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: '6px',
                            fontSize: '11.5px',
                            fontWeight: 600,
                            padding: '5px 10px',
                            borderRadius: 'var(--dv-radius-sm)',
                            background: rconTestResult.ok ? 'rgba(74, 222, 128, 0.12)' : 'rgba(248, 113, 113, 0.14)',
                            border: `1px solid ${rconTestResult.ok ? 'rgba(74, 222, 128, 0.35)' : 'rgba(248, 113, 113, 0.38)'}`,
                            color: rconTestResult.ok ? 'var(--dv-success)' : 'var(--dv-danger)',
                          }}
                        >
                          <i className={`fa-solid ${rconTestResult.ok ? 'fa-circle-check' : 'fa-circle-exclamation'}`} />
                          <span>{rconTestResult.text}</span>
                        </span>
                      )}
                    </div>
                  </>
                )}

                <div style={{ fontSize: '11px', color: 'var(--dv-text-muted)', display: 'flex', alignItems: 'center', gap: '6px' }}>
                  <i className="fa-solid fa-shield-halved" style={{ color: 'var(--dl-accent)', fontSize: '11px' }} />
                  <span>
                    {serverMode === 'mod'
                      ? (isRu
                        ? 'Секретный токен мода хранится только на сервере авторизации и никогда не попадает в публичный modpacks.json.'
                        : 'The secret mod token is stored only on the auth backend and is never written to public modpacks.json.')
                      : (isRu
                        ? 'Учётные данные RCON сохраняются только на сервере авторизации и никогда не попадают в публичный modpacks.json.'
                        : 'RCON credentials are stored only on the auth backend and are never written to public modpacks.json.')}
                  </span>
                </div>
              </GlassPanel>
            </>
          )}
        </div>

        <GlassPanel variant="glass" padding="12px 16px" style={{ display: 'flex', gap: '10px', justifyContent: 'flex-end', flexShrink: 0 }}>
          <DvButton variant="ghost" onClick={() => setEditingPack(null)} disabled={saving}>
            {t('cancel')}
          </DvButton>
          <DvButton type="submit" variant="primary" icon="fa-floppy-disk" loading={saving}>
            {isRu ? 'Сохранить в modpacks.json' : 'Save to modpacks.json'}
          </DvButton>
        </GlassPanel>
      </form>
    </div>
  );
}
