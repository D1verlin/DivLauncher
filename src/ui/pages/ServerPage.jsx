import React, { useState, useEffect, useRef } from 'react';
import { useTranslation } from '../utils/i18n';
import { GlassPanel, SectionHeader, DvButton, DvIconButton, DvSegmented, DvSelect, Divider } from '../components/dv';

export default function ServerPage({ logs, isRunning, players, currentPack, onPackUpdate, showConfirm, showAlert }) {
  const { t, lang } = useTranslation();
  const [activeTab, setActiveTab] = useState('console');
  const [command, setCommand] = useState('');
  const [propsData, setPropsData] = useState({});
  const [hasUnsavedChanges, setHasUnsavedChanges] = useState(false);
  const consoleEndRef = useRef(null);

  const [backups, setBackups] = useState([]);
  const [backupsLoading, setBackupsLoading] = useState(false);
  const [isRestoring, setIsRestoring] = useState(false);

  const getLogColor = (log) => {
    if (log.includes('[ERROR]') || log.includes('[FATAL]') || log.toLowerCase().includes('error') || log.includes('Exception')) {
      return 'var(--dv-danger)';
    }
    if (log.includes('[WARN]') || log.includes('[WARNING]') || log.toLowerCase().includes('warn')) {
      return 'var(--dv-warning)';
    }
    if (log.includes('[INFO]') || log.includes('INFO')) {
      return 'var(--dv-text-secondary)';
    }
    return 'var(--dv-text-muted)';
  };

  const renderColorizedLogs = (logsText) => {
    if (!logsText) return <span style={{ color: 'var(--dv-text-muted)' }}>{lang === 'ru' ? 'Ожидание запуска ядра...' : 'Waiting for core launch...'}</span>;
    const lines = logsText.split('\n');
    return lines.map((line, idx) => {
      if (!line && idx === lines.length - 1) return null;
      return (
        <div key={idx} style={{ color: getLogColor(line), minHeight: '1.25em' }}>
          {line}
        </div>
      );
    });
  };

  const handleExportServerLogs = () => {
    if (!logs) return;
    const blob = new Blob([logs], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `server_log_${currentPack?.id || 'logs'}.txt`;
    link.click();
    URL.revokeObjectURL(url);
  };

  const loadBackups = async () => {
    if (!currentPack) return;
    setBackupsLoading(true);
    try {
      const list = await window.electronAPI.listBackups(currentPack);
      setBackups(list || []);
    } catch (e) {
      console.error('Error loading backups:', e);
    } finally {
      setBackupsLoading(false);
    }
  };

  const handleCreateBackup = () => {
    if (!currentPack) return;
    window.electronAPI.backupWorld(currentPack);
    setTimeout(loadBackups, 2000);
  };

  const handleDeleteBackup = async (fileName) => {
    if (!currentPack) return;
    const confirmed = await showConfirm(
      lang === 'ru' ? 'Удалить резервную копию?' : 'Delete Backup?',
      lang === 'ru' ? `Удалить бэкап ${fileName}?` : `Delete backup ${fileName}?`
    );
    if (confirmed) {
      const res = await window.electronAPI.deleteBackup(currentPack, fileName);
      if (res.success) {
        loadBackups();
      } else {
        showAlert(t('error'), (lang === 'ru' ? 'Ошибка удаления: ' : 'Delete error: ') + res.error);
      }
    }
  };

  const handleRestoreBackup = async (fileName) => {
    if (!currentPack) return;
    if (isRunning) {
      showAlert(t('error'), lang === 'ru' ? 'Сначала остановите сервер перед восстановлением бэкапа.' : 'Stop the server before restoring a backup.');
      return;
    }
    const confirmed = await showConfirm(
      lang === 'ru' ? 'Восстановить мир из бэкапа?' : 'Restore World?',
      lang === 'ru' ? `Восстановить мир из ${fileName}? Текущий мир будет удалён.` : `Restore world from ${fileName}? Current world will be deleted.`
    );
    if (confirmed) {
      setIsRestoring(true);
      const res = await window.electronAPI.restoreBackup(currentPack, fileName);
      setIsRestoring(false);
      if (res.success) {
        showAlert(lang === 'ru' ? 'Успешно' : 'Success', lang === 'ru' ? 'Резервная копия восстановлена.' : 'Backup restored successfully.', 'success');
        loadBackups();
      } else {
        showAlert(t('error'), (lang === 'ru' ? 'Ошибка восстановления: ' : 'Restore error: ') + res.error);
      }
    }
  };

  const getDefaultLoader = (pack) => {
    if (!pack) return 'vanilla';
    if (pack.serverLoaderType) return pack.serverLoaderType;
    const loader = pack.loaderType || 'vanilla';
    if (loader === 'vanilla') return 'paper';
    if (loader === 'forge') {
      const arclightVersions = ['1.16.5', '1.18.2', '1.19.2', '1.20.1'];
      if (arclightVersions.includes(pack.mcVersion)) return 'hybrid';
    }
    return loader;
  };

  const [serverLoader, setServerLoader] = useState(() => getDefaultLoader(currentPack));

  useEffect(() => {
    if (currentPack) {
      setServerLoader(getDefaultLoader(currentPack));
      loadProps();
    }
  }, [currentPack]);

  useEffect(() => {
    if (activeTab === 'backups') loadBackups();
  }, [activeTab, currentPack]);

  useEffect(() => {
    if (activeTab === 'console') {
      consoleEndRef.current?.scrollIntoView({ behavior: 'smooth' });
    }
  }, [logs, activeTab]);

  const loadProps = async () => {
    const p = await window.electronAPI.getServerProps(currentPack);
    setPropsData(p || {});
    setHasUnsavedChanges(false);
  };

  const toggleServer = () => {
    if (isRunning) window.electronAPI.sendServerCommand('stop');
    else window.electronAPI.launchServer({ ...currentPack, javaPath: localStorage.getItem('launcher_server_java') || '' });
  };

  const handleSyncMods = async () => {
    if (window.electronAPI && window.electronAPI.syncLocalMods) {
      const result = await window.electronAPI.syncLocalMods(currentPack);
      if (result.success) {
        showAlert(
          lang === 'ru' ? 'Успешно' : 'Success',
          lang === 'ru' ? `Синхронизировано модов: ${result.copiedCount} (клиентских пропущено: ${result.skippedCount})` : `Synced mods: ${result.copiedCount} (skipped client-only: ${result.skippedCount})`,
          'success'
        );
      } else {
        showAlert(t('error'), (lang === 'ru' ? 'Ошибка синхронизации: ' : 'Sync error: ') + result.error);
      }
    }
  };

  const sendCommand = (e) => {
    e.preventDefault();
    if (command) {
      window.electronAPI.sendServerCommand(command);
      setCommand('');
    }
  };

  const handlePropChange = (key, value) => {
    setPropsData(prev => ({ ...prev, [key]: value }));
    setHasUnsavedChanges(true);
  };

  const saveProps = async () => {
    window.electronAPI.saveServerProps(currentPack, propsData);
    if (currentPack.isCustom && window.electronAPI.saveCustomPack) {
      const updatedPack = { ...currentPack, serverLoaderType: serverLoader };
      await window.electronAPI.saveCustomPack(updatedPack);
      if (onPackUpdate) onPackUpdate(updatedPack);
    }
    setHasUnsavedChanges(false);
    if (isRunning) window.electronAPI.sendServerCommand(lang === 'ru' ? 'say Настройки изменены (требуется рестарт)' : 'say Settings changed (restart required)');
  };

  const getServerCoreOptions = () => {
    if (!currentPack) return [];
    const loader = currentPack.loaderType || 'vanilla';
    if (loader === 'vanilla') return [{ value: 'vanilla', label: 'Vanilla' }, { value: 'paper', label: 'Paper' }, { value: 'spigot', label: 'Spigot' }];
    if (loader === 'forge') {
      const options = [{ value: 'forge', label: 'Forge' }];
      if (['1.16.5', '1.18.2', '1.19.2', '1.20.1'].includes(currentPack.mcVersion)) {
        options.push({ value: 'hybrid', label: 'Hybrid (Arclight)' });
      }
      return options;
    }
    if (loader === 'fabric') return [{ value: 'fabric', label: 'Fabric' }];
    if (loader === 'quilt') return [{ value: 'quilt', label: 'Quilt' }];
    if (loader === 'neoforge') return [{ value: 'neoforge', label: 'NeoForge' }];
    return [{ value: loader, label: loader }];
  };

  const handlePlayerAction = (action, player) => {
    if (!isRunning) return;
    const cmds = { kick: `kick ${player}`, ban: `ban ${player}`, op: `op ${player}`, deop: `deop ${player}`, kill: `kill ${player}` };
    if (cmds[action]) window.electronAPI.sendServerCommand(cmds[action]);
  };

  const labelStyle = { fontSize: '12px', color: 'var(--dv-text-secondary)', fontWeight: 500, marginBottom: '5px', display: 'block' };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', flex: 1, minHeight: 0, width: '100%' }}>
      <SectionHeader
        title={lang === 'ru' ? 'Сервер' : 'Server'}
        actions={
          <>
            <DvSegmented
              size="sm"
              value={activeTab}
              onChange={setActiveTab}
              items={[
                { id: 'console', icon: 'fa-terminal', label: lang === 'ru' ? 'Консоль' : 'Console' },
                { id: 'players', icon: 'fa-users', label: lang === 'ru' ? 'Игроки' : 'Players', count: players.length },
                { id: 'backups', icon: 'fa-file-zipper', label: lang === 'ru' ? 'Бэкапы' : 'Backups' },
                { id: 'settings', icon: 'fa-sliders', label: lang === 'ru' ? 'Настройки' : 'Settings' },
              ]}
            />
            <DvButton
              variant={isRunning ? 'danger' : 'primary'}
              size="sm"
              icon={isRunning ? 'fa-power-off' : 'fa-play'}
              onClick={toggleServer}
            >
              {isRunning ? (lang === 'ru' ? 'Остановить' : 'Stop') : (lang === 'ru' ? 'Запустить' : 'Start')}
            </DvButton>
          </>
        }
      />

      <div style={{ flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column' }}>
        {/* CONSOLE */}
        {activeTab === 'console' && (
          <div style={{ display: 'grid', gridTemplateColumns: 'minmax(180px, 210px) 1fr', gap: '14px', flex: 1, minHeight: 0 }}>
            <GlassPanel variant="glass" padding="16px" style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
              <div>
                <div style={{ fontSize: '11.5px', color: 'var(--dv-text-muted)', marginBottom: '4px' }}>
                  {lang === 'ru' ? 'Статус' : 'Status'}
                </div>
                <div style={{ fontSize: '14px', fontWeight: 700, color: isRunning ? 'var(--dv-success)' : 'var(--dv-danger)', display: 'flex', alignItems: 'center', gap: '7px' }}>
                  <i className={`fa-solid ${isRunning ? 'fa-circle-check' : 'fa-circle-stop'}`} style={{ fontSize: '12px' }} />
                  <span>{isRunning ? (lang === 'ru' ? 'Работает' : 'Running') : (lang === 'ru' ? 'Остановлен' : 'Offline')}</span>
                </div>
              </div>

              <Divider spacing={0} />

              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '8px' }}>
                <DvButton variant="secondary" size="sm" icon="fa-gauge-high" disabled={!isRunning} onClick={() => window.electronAPI.sendServerCommand('forge tps')}>
                  TPS
                </DvButton>
                <DvButton variant="secondary" size="sm" icon="fa-floppy-disk" disabled={!isRunning} onClick={() => window.electronAPI.sendServerCommand('save-all')}>
                  Save
                </DvButton>
              </div>

              <div style={{ marginTop: 'auto', display: 'flex', flexDirection: 'column', gap: '8px' }}>
                <DvButton variant="secondary" size="sm" full icon="fa-box-archive" onClick={() => window.electronAPI.backupWorld(currentPack)}>
                  {lang === 'ru' ? 'Бэкап мира' : 'World Backup'}
                </DvButton>
                <DvButton variant="secondary" size="sm" full icon="fa-regular fa-folder-open" onClick={() => window.electronAPI.openServerFolder(currentPack)}>
                  {lang === 'ru' ? 'Папка сервера' : 'Server Folder'}
                </DvButton>
                {logs && logs.trim() !== '' && (
                  <DvButton variant="ghost" size="sm" full icon="fa-file-arrow-down" onClick={handleExportServerLogs}>
                    {lang === 'ru' ? 'Экспорт логов' : 'Export Logs'}
                  </DvButton>
                )}
                {currentPack.isCustom && (
                  <DvButton variant="secondary" size="sm" full icon="fa-arrows-rotate" onClick={handleSyncMods}>
                    {lang === 'ru' ? 'Подтянуть моды' : 'Sync Mods'}
                  </DvButton>
                )}
              </div>
            </GlassPanel>

            <GlassPanel variant="glass" padding="0" style={{ display: 'flex', flexDirection: 'column', minHeight: 0 }}>
              <div className="dl-mono" style={{ flex: 1, minHeight: 0, padding: '14px 16px', overflowY: 'auto', fontSize: '12px', whiteSpace: 'pre-wrap', wordBreak: 'break-all', userSelect: 'text', WebkitUserSelect: 'text' }}>
                {renderColorizedLogs(logs)}
                <div ref={consoleEndRef} />
              </div>

              <form onSubmit={sendCommand} style={{ display: 'flex', alignItems: 'center', gap: '8px', padding: '10px 12px', borderTop: '1px solid var(--dl-border)' }}>
                <span className="dl-mono" style={{ color: 'var(--dl-accent)', fontWeight: 700 }}>{'>'}</span>
                <input
                  type="text"
                  value={command}
                  onChange={e => setCommand(e.target.value)}
                  disabled={!isRunning}
                  placeholder={isRunning ? (lang === 'ru' ? 'Введите команду...' : 'Enter command...') : (lang === 'ru' ? 'Сервер выключен' : 'Server is offline')}
                  className="dl-mono"
                  style={{ border: 'none', background: 'transparent', backdropFilter: 'none', padding: '4px 6px' }}
                />
                <DvIconButton type="submit" icon="fa-paper-plane" label="Отправить" disabled={!isRunning} size={30} />
              </form>
            </GlassPanel>
          </div>
        )}

        {/* PLAYERS */}
        {activeTab === 'players' && (
          <GlassPanel variant="glass" padding="18px" style={{ flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '14px', gap: '12px' }}>
              <div style={{ fontSize: '14px', fontWeight: 700, color: 'var(--dv-text-primary)' }}>
                {lang === 'ru' ? 'Игроки онлайн' : 'Online Players'}{' '}
                <span className="dl-mono" style={{ color: 'var(--dv-text-muted)', marginLeft: '6px' }}>{players.length}</span>
              </div>
              {isRunning && (
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    const v = e.target.elements.cmd.value;
                    if (v) window.electronAPI.sendServerCommand(`whitelist add ${v}`);
                    e.target.reset();
                  }}
                  style={{ display: 'flex', gap: '8px', alignItems: 'center' }}
                >
                  <input name="cmd" type="text" placeholder={lang === 'ru' ? 'Ник игрока...' : 'Player nickname...'} style={{ width: '190px', height: '34px' }} />
                  <DvButton type="submit" variant="secondary" size="sm">
                    {lang === 'ru' ? 'В Whitelist' : 'Whitelist'}
                  </DvButton>
                </form>
              )}
            </div>

            {players.length === 0 ? (
              <div style={{ flex: 1, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', color: 'var(--dv-text-muted)', gap: '10px' }}>
                <i className="fa-solid fa-user-slash" style={{ fontSize: '26px' }} />
                <span style={{ fontSize: '13px' }}>{lang === 'ru' ? 'На сервере нет игроков' : 'No players online'}</span>
              </div>
            ) : (
              <div style={{ flex: 1, minHeight: 0, overflowY: 'auto', display: 'flex', flexDirection: 'column' }}>
                {players.map((player) => (
                  <div
                    key={player}
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      padding: '10px 6px',
                      borderBottom: '1px solid var(--dl-border)',
                    }}
                  >
                    <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                      <img src={`https://minotar.net/helm/${player}/32.png`} alt={player} style={{ width: '28px', height: '28px', borderRadius: 'var(--dv-radius-xs)', imageRendering: 'pixelated' }} onError={(e) => { e.target.style.display = 'none'; }} />
                      <span style={{ fontSize: '13.5px', fontWeight: 600, color: 'var(--dv-text-primary)' }}>{player}</span>
                    </div>
                    <div style={{ display: 'flex', gap: '4px' }}>
                      <DvIconButton icon="fa-crown" label={lang === 'ru' ? 'Дать OP' : 'Give OP'} size={30} onClick={() => handlePlayerAction('op', player)} />
                      <DvIconButton icon="fa-user-shield" label={lang === 'ru' ? 'Забрать OP' : 'Revoke OP'} size={30} onClick={() => handlePlayerAction('deop', player)} />
                      <DvIconButton icon="fa-user-minus" label={lang === 'ru' ? 'Кикнуть' : 'Kick'} size={30} onClick={() => handlePlayerAction('kick', player)} />
                      <DvIconButton icon="fa-gavel" label={lang === 'ru' ? 'Забанить' : 'Ban'} danger size={30} onClick={() => handlePlayerAction('ban', player)} />
                    </div>
                  </div>
                ))}
              </div>
            )}
          </GlassPanel>
        )}

        {/* BACKUPS */}
        {activeTab === 'backups' && (
          <GlassPanel variant="glass" padding="18px" style={{ flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column', gap: '14px' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '12px' }}>
              <div>
                <div style={{ fontSize: '14px', fontWeight: 700, color: 'var(--dv-text-primary)' }}>
                  {lang === 'ru' ? 'Резервные копии мира' : 'World Backups'}
                </div>
                <div style={{ fontSize: '12px', color: 'var(--dv-text-secondary)', marginTop: '2px' }}>
                  {lang === 'ru' ? 'Архивы папки world. Восстановление перезапишет текущий мир.' : 'Archives of the world folder. Restoring overwrites current world.'}
                </div>
              </div>
              <DvButton variant="primary" size="sm" icon="fa-file-zipper" disabled={backupsLoading || isRestoring} onClick={handleCreateBackup}>
                {lang === 'ru' ? 'Создать бэкап' : 'Create Backup'}
              </DvButton>
            </div>

            {isRestoring && (
              <div style={{ fontSize: '12.5px', color: 'var(--dv-warning)', display: 'flex', alignItems: 'center', gap: '8px' }}>
                <i className="fa-solid fa-circle-notch fa-spin" />
                <span>{lang === 'ru' ? 'Восстановление мира...' : 'Restoring world...'}</span>
              </div>
            )}

            {backupsLoading ? (
              <div style={{ flex: 1, display: 'flex', alignItems: 'center', justifyContent: 'center', color: 'var(--dv-text-muted)', gap: '8px' }}>
                <i className="fa-solid fa-circle-notch fa-spin" />
                <span>{lang === 'ru' ? 'Загрузка бэкапов...' : 'Loading backups...'}</span>
              </div>
            ) : backups.length === 0 ? (
              <div style={{ flex: 1, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', color: 'var(--dv-text-muted)', gap: '8px' }}>
                <i className="fa-solid fa-folder-open" style={{ fontSize: '26px' }} />
                <span style={{ fontSize: '13px' }}>{lang === 'ru' ? 'Бэкапы не найдены' : 'No backups found'}</span>
              </div>
            ) : (
              <div style={{ flex: 1, minHeight: 0, overflowY: 'auto', display: 'flex', flexDirection: 'column' }}>
                {backups.map(backup => (
                  <div
                    key={backup.name}
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      gap: '12px',
                      padding: '10px 4px',
                      borderBottom: '1px solid var(--dl-border)',
                    }}
                  >
                    <div style={{ minWidth: 0 }}>
                      <div className="dl-mono" style={{ fontSize: '13px', fontWeight: 600, color: 'var(--dv-text-primary)', wordBreak: 'break-all' }}>
                        {backup.name}
                      </div>
                      <div className="dl-mono" style={{ fontSize: '11.5px', color: 'var(--dv-text-muted)', marginTop: '2px' }}>
                        {(backup.size / (1024 * 1024)).toFixed(2)} {lang === 'ru' ? 'МБ' : 'MB'} / {new Date(backup.time).toLocaleString()}
                      </div>
                    </div>
                    <div style={{ display: 'flex', gap: '8px', flexShrink: 0 }}>
                      <DvButton variant="secondary" size="sm" icon="fa-clock-rotate-left" disabled={isRestoring || isRunning} onClick={() => handleRestoreBackup(backup.name)}>
                        {lang === 'ru' ? 'Восстановить' : 'Restore'}
                      </DvButton>
                      <DvButton variant="danger" size="sm" icon="fa-trash-can" disabled={isRestoring} onClick={() => handleDeleteBackup(backup.name)}>
                        {lang === 'ru' ? 'Удалить' : 'Delete'}
                      </DvButton>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </GlassPanel>
        )}

        {/* SETTINGS */}
        {activeTab === 'settings' && (
          <GlassPanel variant="glass" padding="18px" style={{ flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column' }}>
            <div style={{ flex: 1, minHeight: 0, overflowY: 'auto', paddingRight: '6px', display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '24px', alignContent: 'start' }}>
              {/* Основные */}
              <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
                <div style={{ fontSize: '13.5px', fontWeight: 700, color: 'var(--dv-text-primary)' }}>
                  {lang === 'ru' ? 'Основные параметры' : 'General'}
                </div>
                <div>
                  <label style={labelStyle}>{lang === 'ru' ? 'Описание (MOTD)' : 'Description (MOTD)'}</label>
                  <input type="text" value={propsData['motd'] || ''} onChange={e => handlePropChange('motd', e.target.value)} />
                </div>
                {currentPack.isCustom && (
                  <div>
                    <label style={labelStyle}>{lang === 'ru' ? 'Ядро сервера' : 'Server Core'}</label>
                    <DvSelect
                      value={serverLoader}
                      disabled={getServerCoreOptions().length <= 1}
                      options={getServerCoreOptions()}
                      onChange={val => { setServerLoader(val); setHasUnsavedChanges(true); }}
                    />
                  </div>
                )}
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '10px' }}>
                  <div>
                    <label style={labelStyle}>{lang === 'ru' ? 'Слоты' : 'Slots'}</label>
                    <input type="number" className="dl-mono" value={propsData['max-players'] || '20'} onChange={e => handlePropChange('max-players', e.target.value)} />
                  </div>
                  <div>
                    <label style={labelStyle}>{lang === 'ru' ? 'Порт' : 'Port'}</label>
                    <input type="number" className="dl-mono" value={propsData['server-port'] || '25565'} onChange={e => handlePropChange('server-port', e.target.value)} />
                  </div>
                </div>
              </div>

              {/* Игровой процесс */}
              <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
                <div style={{ fontSize: '13.5px', fontWeight: 700, color: 'var(--dv-text-primary)' }}>
                  {lang === 'ru' ? 'Игровой процесс' : 'Gameplay'}
                </div>
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: '10px' }}>
                  <div>
                    <label style={labelStyle}>{lang === 'ru' ? 'Сложность' : 'Difficulty'}</label>
                    <DvSelect
                      value={propsData['difficulty'] || 'normal'}
                      options={[
                        { value: 'peaceful', label: lang === 'ru' ? 'Мирная' : 'Peaceful' },
                        { value: 'easy', label: lang === 'ru' ? 'Лёгкая' : 'Easy' },
                        { value: 'normal', label: lang === 'ru' ? 'Нормальная' : 'Normal' },
                        { value: 'hard', label: lang === 'ru' ? 'Сложная' : 'Hard' },
                      ]}
                      onChange={val => handlePropChange('difficulty', val)}
                    />
                  </div>
                  <div>
                    <label style={labelStyle}>{lang === 'ru' ? 'Режим игры' : 'Game Mode'}</label>
                    <DvSelect
                      value={propsData['gamemode'] || 'survival'}
                      options={[
                        { value: 'survival', label: lang === 'ru' ? 'Выживание' : 'Survival' },
                        { value: 'creative', label: lang === 'ru' ? 'Творчество' : 'Creative' },
                        { value: 'adventure', label: lang === 'ru' ? 'Приключение' : 'Adventure' },
                        { value: 'spectator', label: lang === 'ru' ? 'Наблюдатель' : 'Spectator' },
                      ]}
                      onChange={val => handlePropChange('gamemode', val)}
                    />
                  </div>
                  <div>
                    <label style={labelStyle}>PVP</label>
                    <DvSelect
                      value={propsData['pvp'] || 'true'}
                      options={[
                        { value: 'true', label: lang === 'ru' ? 'Вкл' : 'On' },
                        { value: 'false', label: lang === 'ru' ? 'Выкл' : 'Off' },
                      ]}
                      onChange={val => handlePropChange('pvp', val)}
                    />
                  </div>
                  <div>
                    <label style={labelStyle}>Hardcore</label>
                    <DvSelect
                      value={propsData['hardcore'] || 'false'}
                      options={[
                        { value: 'false', label: lang === 'ru' ? 'Выкл' : 'Off' },
                        { value: 'true', label: lang === 'ru' ? 'Вкл' : 'On' },
                      ]}
                      onChange={val => handlePropChange('hardcore', val)}
                    />
                  </div>
                </div>
              </div>

              {/* Безопасность */}
              <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
                <div style={{ fontSize: '13.5px', fontWeight: 700, color: 'var(--dv-text-primary)' }}>
                  {lang === 'ru' ? 'Безопасность' : 'Security'}
                </div>
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: '10px' }}>
                  <div>
                    <label style={labelStyle}>{lang === 'ru' ? 'Лицензия' : 'Online Mode'}</label>
                    <DvSelect
                      value={propsData['online-mode'] || 'true'}
                      options={[
                        { value: 'false', label: lang === 'ru' ? 'Офлайн (false)' : 'Offline (false)' },
                        { value: 'true', label: lang === 'ru' ? 'Лицензия (true)' : 'Online (true)' },
                      ]}
                      onChange={val => handlePropChange('online-mode', val)}
                    />
                  </div>
                  <div>
                    <label style={labelStyle}>{lang === 'ru' ? 'Вайтлист' : 'Whitelist'}</label>
                    <DvSelect
                      value={propsData['white-list'] || 'false'}
                      options={[
                        { value: 'false', label: lang === 'ru' ? 'Выкл' : 'Off' },
                        { value: 'true', label: lang === 'ru' ? 'Вкл' : 'On' },
                      ]}
                      onChange={val => handlePropChange('white-list', val)}
                    />
                  </div>
                </div>
                <div>
                  <label style={labelStyle}>{lang === 'ru' ? 'Защита спавна (блоки)' : 'Spawn Protection (blocks)'}</label>
                  <input type="number" className="dl-mono" value={propsData['spawn-protection'] || '16'} onChange={e => handlePropChange('spawn-protection', e.target.value)} />
                </div>
              </div>

              {/* Оптимизация */}
              <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
                <div style={{ fontSize: '13.5px', fontWeight: 700, color: 'var(--dv-text-primary)' }}>
                  {lang === 'ru' ? 'Оптимизация мира' : 'World Optimization'}
                </div>
                <div>
                  <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '6px' }}>
                    <label style={{ ...labelStyle, marginBottom: 0 }}>{lang === 'ru' ? 'Дальность чанков' : 'View Distance'}</label>
                    <span className="dl-mono" style={{ fontSize: '12.5px', fontWeight: 600, color: 'var(--dl-accent)' }}>{propsData['view-distance'] || '10'}</span>
                  </div>
                  <input type="range" min="4" max="32" step="1" value={propsData['view-distance'] || '10'} onChange={e => handlePropChange('view-distance', e.target.value)} />
                </div>
                <div>
                  <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '6px' }}>
                    <label style={{ ...labelStyle, marginBottom: 0 }}>{lang === 'ru' ? 'Дистанция симуляции' : 'Simulation Distance'}</label>
                    <span className="dl-mono" style={{ fontSize: '12.5px', fontWeight: 600, color: 'var(--dl-accent)' }}>{propsData['simulation-distance'] || '10'}</span>
                  </div>
                  <input type="range" min="4" max="32" step="1" value={propsData['simulation-distance'] || '10'} onChange={e => handlePropChange('simulation-distance', e.target.value)} />
                </div>
              </div>
            </div>

            {hasUnsavedChanges && (
              <div style={{ paddingTop: '12px', marginTop: '12px', borderTop: '1px solid var(--dl-border)', display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                <span style={{ fontSize: '12.5px', color: 'var(--dv-text-secondary)' }}>
                  {lang === 'ru' ? 'Есть несохранённые изменения' : 'You have unsaved changes'}
                </span>
                <div style={{ display: 'flex', gap: '8px' }}>
                  <DvButton variant="ghost" size="sm" onClick={loadProps}>{t('cancel')}</DvButton>
                  <DvButton variant="primary" size="sm" onClick={saveProps}>{lang === 'ru' ? 'Сохранить' : 'Save'}</DvButton>
                </div>
              </div>
            )}
          </GlassPanel>
        )}
      </div>
    </div>
  );
}
