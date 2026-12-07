const { contextBridge, ipcRenderer, webUtils } = require('electron');

contextBridge.exposeInMainWorld('electronAPI', {
  launchGame: (options) => ipcRenderer.send('launch-game', options),
  launchServer: (pack) => ipcRenderer.send('launch-server', pack),
  sendServerCommand: (cmd) => ipcRenderer.send('send-server-command', cmd),
  
  uploadWorld: (pack) => ipcRenderer.send('upload-world', pack),
  backupWorld: (pack) => ipcRenderer.send('backup-world', pack), // НОВЫЙ БЭКАП
  uploadClientConfigs: (pack) => ipcRenderer.send('upload-client-configs', pack),
  openClientFolder: (pack) => ipcRenderer.send('open-client-folder', pack),
  openServerFolder: (pack) => ipcRenderer.send('open-server-folder', pack),
  
  getServerProps: (pack) => ipcRenderer.invoke('get-server-props', pack), // ЧТЕНИЕ PROPS
  saveServerProps: (pack, props) => ipcRenderer.invoke('save-server-props', pack, props), // ЗАПИСЬ PROPS
  killGame: () => ipcRenderer.send('kill-game'),
  
  onProgress: (callback) => ipcRenderer.on('launch-progress', callback),
  onError: (callback) => ipcRenderer.on('launch-error', callback),
  onClosed: (callback) => ipcRenderer.on('launch-closed', callback),
  onServerLog: (callback) => ipcRenderer.on('server-log', callback),
  onServerStatus: (callback) => ipcRenderer.on('server-status', callback),
  onServerPlayers: (callback) => ipcRenderer.on('server-players', callback),

  // --- RUNTIME STATE & TRAY MODE ---
  getRuntimeState: () => ipcRenderer.invoke('get-runtime-state'),
  onEnteringTrayMode: (cb) => {
    const handler = () => cb();
    ipcRenderer.on('entering-tray-mode', handler);
    return () => ipcRenderer.removeListener('entering-tray-mode', handler);
  },

  // --- CLEANUP (для предотвращения утечек IPC-слушателей) ---
  removeAllListeners: (channel) => {
    const ALLOWED_CHANNELS = [
      'update-available', 'update-progress', 'update-downloaded', 'update-not-available',
      'server-log', 'server-status', 'server-players',
      'r2-upload-progress', 'download-progress', 'update-done',
      'launch-progress', 'launch-error', 'launch-closed', 'entering-tray-mode',
      'import-progress', 'export-progress',
      'integrity-progress', 'promote-progress'
    ];
    if (ALLOWED_CHANNELS.includes(channel)) {
      ipcRenderer.removeAllListeners(channel);
    }
  },
  
  minimizeWindow: () => ipcRenderer.send('window-minimize'),
  toggleMaximizeWindow: () => ipcRenderer.send('window-maximize'),
  onMaximizeChange: (cb) => {
    const handler = (_, isMax) => cb(isMax);
    ipcRenderer.on('window-maximized-changed', handler);
    return () => ipcRenderer.removeListener('window-maximized-changed', handler);
  },
  closeWindow: () => ipcRenderer.send('window-close'),

  // --- ОБНОВЛЕНИЯ ЛАУНЧЕРА ---
  onUpdateAvailable: (callback) => ipcRenderer.on('update-available', callback),
  checkForUpdates: () => ipcRenderer.send('check-for-updates'),
  getAppVersion: () => ipcRenderer.invoke('get-app-version'),
  onUpdateProgress: (callback) => ipcRenderer.on('update-progress', callback),
  onUpdateDownloaded: (callback) => ipcRenderer.on('update-downloaded', callback),
  restartAndInstall: () => ipcRenderer.send('restart-and-install'),
  downloadUpdate: () => ipcRenderer.send('download-update'),
  onUpdateNotAvailable: (callback) => ipcRenderer.on('update-not-available', callback),

  // --- ОБНОВЛЕНИЕ СБОРОК ---
  updatePack: (pack) => ipcRenderer.send('update-pack', pack),
  onDownloadProgress: (callback) => ipcRenderer.on('download-progress', callback),
  onUpdateDone: (callback) => ipcRenderer.on('update-done', callback),

  // --- CUSTOM AUTH (для страницы настроек) ---
  customLogin:     (username, password, twoFactorCode) => ipcRenderer.invoke('custom-login', username, password, twoFactorCode),
  customOfflineLogin: (username) => ipcRenderer.invoke('custom-offline-login', username),
  customRegister:  (username, password) => ipcRenderer.invoke('custom-register', username, password),
  customCheckAuth: () => ipcRenderer.invoke('custom-check-auth'),
  customLogout:    () => ipcRenderer.invoke('custom-logout'),
  setup2FA:        () => ipcRenderer.invoke('setup-2fa'),
  enable2FA:       (secret, code, backupCodes) => ipcRenderer.invoke('enable-2fa', secret, code, backupCodes),
  disable2FA:      (password, code) => ipcRenderer.invoke('disable-2fa', password, code),
  getSkinData:     (uuid) => ipcRenderer.invoke('get-skin-data', uuid),
  getDefaultSkin:  () => ipcRenderer.invoke('get-default-skin'),
  saveSkinFile:    (skinDataUrl, username, packClientDir) => ipcRenderer.invoke('save-skin-file', skinDataUrl, username, packClientDir),
  uploadSkin:      (clientDir, username) => ipcRenderer.invoke('upload-skin', clientDir, username),
  uploadCape:      (clientDir, username) => ipcRenderer.invoke('upload-cape', clientDir, username),
  deleteCape:      (clientDir, username) => ipcRenderer.invoke('delete-cape', clientDir, username),
  changePassword:  (oldPassword, newPassword) => ipcRenderer.invoke('change-password', oldPassword, newPassword),
  updateBio:       (bio) => ipcRenderer.invoke('update-bio', bio),
  getUsers:        () => ipcRenderer.invoke('get-users'),
  getAuthServerUrl:() => ipcRenderer.invoke('get-auth-server-url'),
  getWebToken:     () => ipcRenderer.invoke('get-web-token'),
  startGoogleAuth: (action) => ipcRenderer.invoke('start-google-auth', action),
  updateProfileCustomization: (updates) => ipcRenderer.invoke('update-profile-customization', updates),
  uploadBackground: () => ipcRenderer.invoke('upload-background'),
  uploadAvatar: () => ipcRenderer.invoke('upload-avatar'),
  unlinkGoogle: () => ipcRenderer.invoke('unlink-google'),
  // --- ADMIN APIs ---
  getAdminUsers:    () => ipcRenderer.invoke('get-admin-users'),
  updateAdminUser:  (id, updates) => ipcRenderer.invoke('update-admin-user', id, updates),
  deleteAdminUser:  (id) => ipcRenderer.invoke('delete-admin-user', id),
  getBadges:        () => ipcRenderer.invoke('get-badges'),
  createAdminBadge: (badge) => ipcRenderer.invoke('create-admin-badge', badge),
  updateAdminBadge: (id, badge) => ipcRenderer.invoke('update-admin-badge', id, badge),
  deleteAdminBadge: (id) => ipcRenderer.invoke('delete-admin-badge', id),
  // --- PACK SERVER STATUS (RCON) ---
  getPackServerStatus: (packId) => ipcRenderer.invoke('get-pack-server-status', packId),
  getPackPlayers: (packName) => ipcRenderer.invoke('get-pack-players', packName),
  adminGetPackServer: (packId) => ipcRenderer.invoke('admin-get-pack-server', packId),
  adminSavePackServer: (packId, config) => ipcRenderer.invoke('admin-save-pack-server', packId, config),
  adminTestPackServer: (packId, config) => ipcRenderer.invoke('admin-test-pack-server', packId, config),
  adminDeletePackServer: (packId) => ipcRenderer.invoke('admin-delete-pack-server', packId),
  getCustomPacks: () => ipcRenderer.invoke('get-custom-packs'),
  saveCustomPack: (pack) => ipcRenderer.invoke('save-custom-pack', pack),
  importCustomPack: () => ipcRenderer.invoke('import-custom-pack'),
  exportCustomPack: (id) => ipcRenderer.invoke('export-custom-pack', id),
  importPackExtended: (type, customMetadata) => ipcRenderer.invoke('import-pack-extended', type, customMetadata),
  scanExportPack: (packOrId, options) => ipcRenderer.invoke('scan-export-pack', packOrId, options),
  exportPackExtended: (packOrId, options) => ipcRenderer.invoke('export-pack-extended', packOrId, options),
  cancelExport: () => ipcRenderer.invoke('cancel-export'),
  cancelImport: () => ipcRenderer.invoke('cancel-import'),
  onImportProgress: (callback) => {
    const handler = (event, data) => callback(data);
    ipcRenderer.on('import-progress', handler);
    return () => ipcRenderer.removeListener('import-progress', handler);
  },
  onExportProgress: (callback) => {
    const handler = (event, data) => callback(data);
    ipcRenderer.on('export-progress', handler);
    return () => ipcRenderer.removeListener('export-progress', handler);
  },

  deleteCustomPack: (id) => ipcRenderer.invoke('delete-custom-pack', id),
  syncLocalMods: (pack) => ipcRenderer.invoke('sync-local-mods', pack),
  // --- DISCORD RPC ---
  setDiscordIdle: (username, isOffline, lang) => ipcRenderer.send('discord-status-idle', username, isOffline, lang),
  setDiscordPlaying: (packName, username, isOffline, lang) => ipcRenderer.send('discord-status-playing', packName, username, isOffline, lang),
  
  // --- MOD MANAGEMENT ---
  getInstalledMods: (clientDir, projectType) => ipcRenderer.invoke('get-installed-mods', clientDir, projectType),
  downloadMod: (url, clientDir, fileName, projectType) => ipcRenderer.invoke('download-mod', url, clientDir, fileName, projectType),
  deleteMod: (clientDir, fileName, projectType) => ipcRenderer.invoke('delete-mod', clientDir, fileName, projectType),
  toggleMod: (clientDir, fileName, projectType) => ipcRenderer.invoke('toggle-mod', clientDir, fileName, projectType),
  translateText: (text, targetLang) => ipcRenderer.invoke('translate-text', text, targetLang),
  searchCurse: (query, options) => ipcRenderer.invoke('search-curse', query, options),
  getCurseVersions: (modId, loaders, gameVersions) => ipcRenderer.invoke('get-curse-versions', modId, loaders, gameVersions),
  getCurseProject: (modId) => ipcRenderer.invoke('get-curse-project', modId),
  searchModrinth: (query, options) => ipcRenderer.invoke('search-modrinth', query, options),
  getModrinthVersions: (modId, loaders, gameVersions) => ipcRenderer.invoke('get-modrinth-versions', modId, loaders, gameVersions),
  getModrinthProject: (modId) => ipcRenderer.invoke('get-modrinth-project', modId),
  openExternalLink: (url) => ipcRenderer.send('open-external-link', url),

  // --- R2 ADMIN FILE MANAGER ---
  r2ListFiles:     (prefix) => ipcRenderer.invoke('r2-list-files', prefix),
  r2UploadFile:    (key, filePath) => ipcRenderer.invoke('r2-upload-file', key, filePath),
  r2SelectMultipleFiles: () => ipcRenderer.invoke('r2-select-multiple-files'),
  r2DeleteFile:    (key) => ipcRenderer.invoke('r2-delete-file', key),
  r2DeletePackFiles: (pack) => ipcRenderer.invoke('r2-delete-pack-files', pack),
  r2GetModsJson:   (key) => ipcRenderer.invoke('r2-get-mods-json', key),
  r2SaveModsJson:  (key, content) => ipcRenderer.invoke('r2-save-mods-json', key, content),
  onR2UploadProgress: (callback) => ipcRenderer.on('r2-upload-progress', callback),
  getPathForFile: (file) => {
    if (webUtils && typeof webUtils.getPathForFile === 'function') {
      return webUtils.getPathForFile(file);
    }
    return file.path;
  },

  // --- SYSTEM INFO & BACKUPS ---
  getSystemMemory: () => ipcRenderer.invoke('get-system-memory'),
  listBackups: (pack) => ipcRenderer.invoke('list-backups', pack),
  deleteBackup: (pack, fileName) => ipcRenderer.invoke('delete-backup', pack, fileName),
  restoreBackup: (pack, fileName) => ipcRenderer.invoke('restore-backup', pack, fileName),

  // --- BUILDS DIRECTORY & PATH SELECTION ---
  selectFolder: () => ipcRenderer.invoke('select-folder'),
  selectFile: (filters) => ipcRenderer.invoke('select-file', filters),
  getBuildsDir: () => ipcRenderer.invoke('get-builds-dir'),
  getDefaultBuildsDir: () => ipcRenderer.invoke('get-default-builds-dir'),
  setBuildsDir: (dir) => ipcRenderer.invoke('set-builds-dir', dir),

  // --- AUTH TOKEN (для before-quit offline статус) ---
  setAuthToken: (token) => ipcRenderer.send('set-auth-token', token),

  // --- PROMOTE PACK TO R2 (FILE-BASED) ---
  promotePackToR2: (payload) => ipcRenderer.invoke('promote-pack-to-r2', payload),
  cancelPromote: () => ipcRenderer.invoke('cancel-promote'),
  onPromoteProgress: (callback) => {
    const handler = (_event, data) => callback(data);
    ipcRenderer.on('promote-progress', handler);
    return () => ipcRenderer.removeListener('promote-progress', handler);
  },
  r2EnsurePackManifests: (payload) => ipcRenderer.invoke('r2-ensure-pack-manifests', payload),

  // --- PACK INTEGRITY, MAINTENANCE & FILES MANIFEST ---
  checkPackIntegrity: (pack) => ipcRenderer.invoke('check-pack-integrity', pack),
  repairPackIntegrity: (pack, options) => ipcRenderer.invoke('repair-pack-integrity', pack, options),
  onIntegrityProgress: (callback) => {
    const handler = (_event, data) => callback(data);
    ipcRenderer.on('integrity-progress', handler);
    return () => ipcRenderer.removeListener('integrity-progress', handler);
  },
  getPackDiskUsage: (clientDir) => ipcRenderer.invoke('get-pack-disk-usage', clientDir),
  clearPackLogs: (clientDir) => ipcRenderer.invoke('clear-pack-logs', clientDir),
  backupPackSaves: (clientDir, packName) => ipcRenderer.invoke('backup-pack-saves', clientDir, packName),
  importPackAsset: (clientDir, projectType) => ipcRenderer.invoke('import-pack-asset', clientDir, projectType),
  openPackSubfolder: (clientDir, subfolder) => ipcRenderer.invoke('open-pack-subfolder', clientDir, subfolder),
  r2GetFilesManifest: (tokenOrOpts, manifestUrl) => {
    const payload = (tokenOrOpts && typeof tokenOrOpts === 'object')
      ? tokenOrOpts
      : { token: tokenOrOpts, manifestUrl };
    return ipcRenderer.invoke('r2-get-files-manifest', payload);
  },
  r2SaveFilesManifest: (tokenOrOpts, manifestUrl, manifest) => {
    const payload = (tokenOrOpts && typeof tokenOrOpts === 'object')
      ? tokenOrOpts
      : { token: tokenOrOpts, manifestUrl, manifest };
    return ipcRenderer.invoke('r2-save-files-manifest', payload);
  },
  r2SelectPackFiles: (modeOrOpts) => {
    const payload = (modeOrOpts && typeof modeOrOpts === 'object')
      ? modeOrOpts
      : { mode: modeOrOpts };
    return ipcRenderer.invoke('r2-select-pack-files', payload);
  },
  r2UploadPackFiles: (tokenOrOpts, basePrefix, files) => {
    const payload = (tokenOrOpts && typeof tokenOrOpts === 'object')
      ? tokenOrOpts
      : { token: tokenOrOpts, basePrefix, files };
    return ipcRenderer.invoke('r2-upload-pack-files', payload);
  },
});