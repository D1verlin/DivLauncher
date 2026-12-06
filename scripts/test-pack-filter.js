const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {
  ALWAYS_EXCLUDED_DIRS,
  ALWAYS_EXCLUDED_FILES,
  DEFAULT_EXPORT_WHITELIST,
  OPTIONAL_CATEGORIES,
  STORE_ONLY_EXTENSIONS,
  PACK_MEDIA_PROPS,
  normalizeRelPath,
  isDefaultExportEntry,
  shouldPruneDir,
  shouldExcludeFile,
  isStoreOnlyFile,
  isRemoteOrInlineAsset,
  decodeLocalAssetUrl,
  resolveLocalAssetPath,
  inferContentType,
} = require('../src/core/packFilter');

test('exports expected constants', () => {
  assert.ok(ALWAYS_EXCLUDED_DIRS instanceof Set);
  assert.ok(ALWAYS_EXCLUDED_FILES instanceof Set);
  assert.ok(DEFAULT_EXPORT_WHITELIST instanceof Set);
  assert.deepEqual(OPTIONAL_CATEGORIES, ['saves', 'screenshots', 'resourcepacks', 'shaderpacks']);
  assert.ok(STORE_ONLY_EXTENSIONS instanceof Set);
});

test('normalizeRelPath normalizes slashes and strips leading ./ or /', () => {
  assert.equal(normalizeRelPath('mods\\sodium.jar'), 'mods/sodium.jar');
  assert.equal(normalizeRelPath('./config//iris.properties'), 'config/iris.properties');
  assert.equal(normalizeRelPath('/saves/world/'), 'saves/world');
  assert.equal(normalizeRelPath(''), '');
  assert.equal(normalizeRelPath(null), '');
});

test('shouldPruneDir prunes engine, cache, log, assets, and backup/junk directories', () => {
  const mustPrune = [
    'versions',
    'versions/1.20.1',
    'libraries',
    'runtime',
    'natives',
    'bin',
    'assets',
    'assets/indexes',
    'assets/objects',
    'assets/skins',
    'assets/virtual',
    'assets/log_configs',
    'logs',
    'crash-reports',
    'debug',
    'backups',
    'simplebackups',
    'XaeroWaypoints_BACKUP240807',
    'XaeroWaypoints',
    'XaeroWorldMap',
    'journeymap',
    'journeymap/data',
    'local',
    'scratch_ic2',
    '.fabric',
    '.mixin.out',
    '.connector',
    'cache',
    '.cache',
    'cachedImages',
    'webcache',
    'webcache2',
    'temp',
    'downloads',
    'Distant_Horizons_server_data',
    'CustomSkinLoader/caches',
  ];

  for (const dir of mustPrune) {
    assert.equal(shouldPruneDir(dir), true, `Expected ${dir} to be pruned`);
  }

  assert.equal(shouldPruneDir('mods'), false);
  assert.equal(shouldPruneDir('config'), false);
  assert.equal(shouldPruneDir('kubejs'), false);
  assert.equal(shouldPruneDir('defaultconfigs'), false);
});

test('isDefaultExportEntry checks whitelist and official pack exclusions', () => {
  assert.equal(isDefaultExportEntry('mods', false), true);
  assert.equal(isDefaultExportEntry('config', false), true);
  assert.equal(isDefaultExportEntry('defaultconfigs', false), true);
  assert.equal(isDefaultExportEntry('kubejs', false), true);
  assert.equal(isDefaultExportEntry('scripts', false), true);
  assert.equal(isDefaultExportEntry('datapacks', false), true);
  assert.equal(isDefaultExportEntry('global_packs', false), true);
  assert.equal(isDefaultExportEntry('patchouli_books', false), true);
  assert.equal(isDefaultExportEntry('openloader', false), true);
  assert.equal(isDefaultExportEntry('paxi', false), true);
  assert.equal(isDefaultExportEntry('options.txt', false), true);
  assert.equal(isDefaultExportEntry('servers.dat', false), true);

  // Official packs do not select mods/config by default
  assert.equal(isDefaultExportEntry('mods', true), false);
  assert.equal(isDefaultExportEntry('config', true), false);
  assert.equal(isDefaultExportEntry('options.txt', true), true);

  // Junk / optional dirs are unchecked by default
  assert.equal(isDefaultExportEntry('simplebackups', false), false);
  assert.equal(isDefaultExportEntry('saves', false), false);
  assert.equal(isDefaultExportEntry('screenshots', false), false);
  assert.equal(isDefaultExportEntry('resourcepacks', false), false);
  assert.equal(isDefaultExportEntry('shaderpacks', false), false);
  assert.equal(isDefaultExportEntry('scratch_ic2', false), false);
  assert.equal(isDefaultExportEntry('local', false), false);
  assert.equal(isDefaultExportEntry('tlm_custom_pack', false), false);
  assert.equal(isDefaultExportEntry('XaeroWaypoints_BACKUP240807', false), false);
});

test('selectedTopLevel strictly restricts export to checked top-level entries while hard-pruning engine dirs', () => {
  const opts = { selectedTopLevel: ['mods', 'config', 'options.txt', 'tlm_custom_pack'] };

  // Checked entries are included
  assert.equal(shouldPruneDir('mods', opts), false);
  assert.equal(shouldPruneDir('config/sub', opts), false);
  assert.equal(shouldPruneDir('tlm_custom_pack', opts), false);
  assert.equal(shouldExcludeFile('mods/sodium.jar', opts), false);
  assert.equal(shouldExcludeFile('config/iris.properties', opts), false);
  assert.equal(shouldExcludeFile('options.txt', opts), false);
  assert.equal(shouldExcludeFile('tlm_custom_pack/pack.mcmeta', opts), false);

  // Unchecked entries are excluded
  assert.equal(shouldPruneDir('simplebackups', opts), true);
  assert.equal(shouldPruneDir('saves', opts), true);
  assert.equal(shouldPruneDir('scratch_ic2', opts), true);
  assert.equal(shouldPruneDir('local', opts), true);
  assert.equal(shouldPruneDir('forge', opts), true);
  assert.equal(shouldExcludeFile('simplebackups/world.zip', opts), true);
  assert.equal(shouldExcludeFile('servers.dat', opts), true);
  assert.equal(shouldExcludeFile('random.txt', opts), true);

  // Hard-excluded engine/assets dirs remain pruned even if explicitly listed in selectedTopLevel
  const withAssets = { selectedTopLevel: ['assets', 'logs', 'cache', 'saves'] };
  assert.equal(shouldPruneDir('assets', withAssets), true);
  assert.equal(shouldExcludeFile('assets/objects/ab/1234', withAssets), true);
  assert.equal(shouldPruneDir('logs', withAssets), true);
  assert.equal(shouldPruneDir('cache', withAssets), true);
  // Explicitly checked saves IS included
  assert.equal(shouldPruneDir('saves', withAssets), false);
  assert.equal(shouldExcludeFile('saves/world/level.dat', withAssets), false);

  // Empty selectedTopLevel excludes everything
  assert.equal(shouldPruneDir('mods', { selectedTopLevel: [] }), true);
  assert.equal(shouldExcludeFile('options.txt', { selectedTopLevel: [] }), true);
});

test('shouldPruneDir respects optional category flags', () => {
  assert.equal(shouldPruneDir('saves'), true);
  assert.equal(shouldPruneDir('saves', { includeSaves: true }), false);

  assert.equal(shouldPruneDir('screenshots'), true);
  assert.equal(shouldPruneDir('screenshots', { includeScreenshots: true }), false);

  assert.equal(shouldPruneDir('resourcepacks'), true);
  assert.equal(shouldPruneDir('resourcepacks', { includeResourcepacks: true }), false);

  assert.equal(shouldPruneDir('shaderpacks'), true);
  assert.equal(shouldPruneDir('shaderpacks', { includeShaderpacks: true }), false);
});

test('shouldPruneDir handles isOfficial flag', () => {
  assert.equal(shouldPruneDir('mods', { isOfficial: true }), true);
  assert.equal(shouldPruneDir('config', { isOfficial: true }), true);
  assert.equal(shouldPruneDir('mods', { isOfficial: false }), false);
  assert.equal(shouldPruneDir('config', { isOfficial: false }), false);
});

test('shouldPruneDir handles forPromote flag', () => {
  assert.equal(shouldPruneDir('assets', { forPromote: true }), true);
  assert.equal(shouldPruneDir('saves', { forPromote: true }), true);
  assert.equal(shouldPruneDir('screenshots', { forPromote: true }), true);
  assert.equal(shouldPruneDir('logs', { forPromote: true }), true);
  assert.equal(shouldPruneDir('libraries', { forPromote: true }), true);
  assert.equal(shouldPruneDir('simplebackups', { forPromote: true }), true);
  assert.equal(shouldPruneDir('XaeroWaypoints_BACKUP240807', { forPromote: true }), true);
  assert.equal(shouldPruneDir('scratch_ic2', { forPromote: true }), true);
  assert.equal(shouldPruneDir('local', { forPromote: true }), true);
  assert.equal(shouldPruneDir('journeymap', { forPromote: true }), true);

  assert.equal(shouldPruneDir('mods', { forPromote: true }), false);
  assert.equal(shouldPruneDir('config', { forPromote: true }), false);
  assert.equal(shouldPruneDir('defaultconfigs', { forPromote: true }), false);
  assert.equal(shouldPruneDir('kubejs', { forPromote: true }), false);
  assert.equal(shouldPruneDir('scripts', { forPromote: true }), false);
  assert.equal(shouldPruneDir('resourcepacks', { forPromote: true }), false);
  assert.equal(shouldPruneDir('shaderpacks', { forPromote: true }), false);
  assert.equal(shouldPruneDir('datapacks', { forPromote: true }), false);
});

test('shouldExcludeFile excludes parent pruned dirs, ephemeral files, logs, junk, and tmp files', () => {
  assert.equal(shouldExcludeFile('logs/latest.log'), true);
  assert.equal(shouldExcludeFile('saves/world/level.dat'), true);
  assert.equal(shouldExcludeFile('saves/world/level.dat', { includeSaves: true }), false);
  assert.equal(shouldExcludeFile('.divlauncher-sync.json'), true);
  assert.equal(shouldExcludeFile('divpack.json'), true);
  assert.equal(shouldExcludeFile('pack_version.txt'), true);
  assert.equal(shouldExcludeFile('patchouli_data.json'), true);
  assert.equal(shouldExcludeFile('win_event123.txt'), true);
  assert.equal(shouldExcludeFile('win_event_log.txt'), true);
  assert.equal(shouldExcludeFile('usercache.json'), true);
  assert.equal(shouldExcludeFile('hs_err_pid12345.log'), true);
  assert.equal(shouldExcludeFile('config/temp.tmp'), true);
  assert.equal(shouldExcludeFile('debug.log'), true);
  assert.equal(shouldExcludeFile('assets/bg.png'), true);
  assert.equal(shouldExcludeFile('assets/objects/ab/abcdef'), true);
  assert.equal(shouldExcludeFile('mods/sodium.jar'), false);
  assert.equal(shouldExcludeFile('config/sodium-options.json'), false);
});

test('shouldExcludeFile handles forPromote exclusions', () => {
  assert.equal(shouldExcludeFile('divpack.json', { forPromote: true }), true);
  assert.equal(shouldExcludeFile('servers.dat', { forPromote: true }), true);
  assert.equal(shouldExcludeFile('servers.dat_old', { forPromote: true }), true);
  assert.equal(shouldExcludeFile('mods/old-mod.jar.disabled', { forPromote: true }), true);
  assert.equal(shouldExcludeFile('customskinloader/customskinloader.json', { forPromote: true }), true);
  assert.equal(shouldExcludeFile('assets/bg.png', { forPromote: true }), true);

  assert.equal(shouldExcludeFile('mods/sodium.jar', { forPromote: true }), false);
  assert.equal(shouldExcludeFile('config/iris.properties', { forPromote: true }), false);
  assert.equal(shouldExcludeFile('resourcepacks/pack.zip', { forPromote: true }), false);
  assert.equal(shouldExcludeFile('shaderpacks/complementary.zip', { forPromote: true }), false);
});

test('forPromote + selectedTopLevel includes explicitly selected entries and enforces packSync blocklist', () => {
  const opts = {
    forPromote: true,
    selectedTopLevel: ['mods', 'config', 'tlm_custom_pack', 'resourcepacks', 'saves', 'backups', 'screenshots', 'logs'],
  };

  // Explicitly selected allowed entries are included
  assert.equal(shouldPruneDir('mods', opts), false);
  assert.equal(shouldPruneDir('config/sub', opts), false);
  assert.equal(shouldPruneDir('tlm_custom_pack', opts), false);
  assert.equal(shouldPruneDir('resourcepacks', opts), false);
  assert.equal(shouldExcludeFile('mods/sodium.jar', opts), false);
  assert.equal(shouldExcludeFile('tlm_custom_pack/pack.mcmeta', opts), false);
  assert.equal(shouldExcludeFile('resourcepacks/faithful.zip', opts), false);

  // Unselected entries are excluded
  assert.equal(shouldPruneDir('simplebackups', opts), true);
  assert.equal(shouldPruneDir('scratch_ic2', opts), true);
  assert.equal(shouldPruneDir('shaderpacks', opts), true);
  assert.equal(shouldExcludeFile('simplebackups/world.zip', opts), true);
  assert.equal(shouldExcludeFile('scratch_ic2/data.bin', opts), true);
  assert.equal(shouldExcludeFile('options.txt', opts), true);

  // packSync.js blocked dirs stay excluded even if passed in selectedTopLevel
  assert.equal(shouldPruneDir('saves', opts), true);
  assert.equal(shouldExcludeFile('saves/world/level.dat', opts), true);
  assert.equal(shouldPruneDir('backups', opts), true);
  assert.equal(shouldExcludeFile('backups/world.zip', opts), true);
  assert.equal(shouldPruneDir('screenshots', opts), true);
  assert.equal(shouldExcludeFile('screenshots/2026.png', opts), true);
  assert.equal(shouldPruneDir('logs', opts), true);
  assert.equal(shouldExcludeFile('logs/latest.log', opts), true);

  // Promote-excluded files remain excluded even inside selected dirs
  assert.equal(shouldExcludeFile('mods/disabled-mod.jar.disabled', opts), true);
  assert.equal(
    shouldExcludeFile('customskinloader/customskinloader.json', {
      forPromote: true,
      selectedTopLevel: ['customskinloader'],
    }),
    true
  );
  assert.equal(
    shouldExcludeFile('servers.dat', {
      forPromote: true,
      selectedTopLevel: ['servers.dat'],
    }),
    true
  );
});

test('shouldExcludeFile respects excludeRelPaths Set and Array', () => {
  const excludeSet = new Set(['mods/sodium.jar', 'resourcepacks/faithful.zip']);
  assert.equal(shouldExcludeFile('mods/sodium.jar', { excludeRelPaths: excludeSet }), true);
  assert.equal(shouldExcludeFile('mods\\Sodium.jar', { excludeRelPaths: excludeSet }), true);
  assert.equal(shouldExcludeFile('mods/custom-local.jar', { excludeRelPaths: excludeSet }), false);

  assert.equal(
    shouldExcludeFile('mods/lithium.jar', { excludeRelPaths: ['mods/lithium.jar'] }),
    true
  );
});

test('isStoreOnlyFile identifies already-compressed extensions', () => {
  assert.equal(isStoreOnlyFile('mods/sodium.jar'), true);
  assert.equal(isStoreOnlyFile('shaderpacks/bsl.ZIP'), true);
  assert.equal(isStoreOnlyFile('assets/icon.png'), true);
  assert.equal(isStoreOnlyFile('assets/bg.mp4'), true);
  assert.equal(isStoreOnlyFile('sounds/click.ogg'), true);
  assert.equal(isStoreOnlyFile('archive.tar.gz'), true);

  assert.equal(isStoreOnlyFile('config/sodium-options.json'), false);
  assert.equal(isStoreOnlyFile('options.txt'), false);
  assert.equal(isStoreOnlyFile('kubejs/server_scripts/recipes.js'), false);
  assert.equal(isStoreOnlyFile('divpack.json'), false);
});

test('isRemoteOrInlineAsset distinguishes remote, data, FontAwesome, and local paths', () => {
  assert.deepEqual(PACK_MEDIA_PROPS, ['bgImage', 'bgVideo', 'icon', 'logo']);
  assert.equal(isRemoteOrInlineAsset('https://mc.diverlin.ru/bg.png'), true);
  assert.equal(isRemoteOrInlineAsset('http://example.com/icon.png'), true);
  assert.equal(isRemoteOrInlineAsset('data:image/png;base64,AAA'), true);
  assert.equal(isRemoteOrInlineAsset('fa-solid fa-dragon'), true);
  assert.equal(isRemoteOrInlineAsset('fa-cube'), true);
  assert.equal(isRemoteOrInlineAsset('local-file://C:/Users/test/bg.png'), false);
  assert.equal(isRemoteOrInlineAsset('C:\\Users\\test\\bg.png'), false);
  assert.equal(isRemoteOrInlineAsset('assets/bg.png'), false);
  assert.equal(isRemoteOrInlineAsset(''), false);
});

test('decodeLocalAssetUrl decodes protocols, percent-encoding, and Windows drive prefixes', () => {
  assert.equal(decodeLocalAssetUrl('local-file:///C:/Users/Test/my%20bg.png'), 'C:/Users/Test/my bg.png');
  assert.equal(decodeLocalAssetUrl('file:///D:/Pack/%D1%84%D0%BE%D0%BD.png'), 'D:/Pack/фон.png');
  assert.equal(decodeLocalAssetUrl('local-file://C|/dir/icon%231.png'), 'C:/dir/icon#1.png');
  assert.equal(decodeLocalAssetUrl('local-file://C/dir/logo.webp'), 'C:/dir/logo.webp');
  assert.equal(decodeLocalAssetUrl('local-file://assets/bg.png'), 'assets/bg.png');
});

test('resolveLocalAssetPath resolves relative, external, and URL-encoded Cyrillic assets', () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'divpack-assets-test-'));
  try {
    const clientDir = path.join(tmpRoot, 'pack-client');
    const assetsDir = path.join(clientDir, 'assets');
    const externalDir = path.join(tmpRoot, 'external');
    fs.mkdirSync(assetsDir, { recursive: true });
    fs.mkdirSync(externalDir, { recursive: true });

    const cyrillicBg = path.join(assetsDir, 'мой фон (1).png');
    const extIcon = path.join(externalDir, 'custom icon.webp');
    fs.writeFileSync(cyrillicBg, 'bg');
    fs.writeFileSync(extIcon, 'icon');

    // Relative portable path from exported divpack.json
    assert.equal(
      resolveLocalAssetPath(`local-file://assets/${encodeURIComponent('мой фон (1).png')}`, clientDir),
      path.resolve(cyrillicBg)
    );
    // Old sender's absolute machine path with URL encoding -> falls back to clientDir/assets/<decoded basename>
    assert.equal(
      resolveLocalAssetPath(`local-file://Z:/OtherUser/old-pack/assets/${encodeURIComponent('мой фон (1).png')}`, clientDir),
      path.resolve(cyrillicBg)
    );
    // External file outside clientDir
    assert.equal(
      resolveLocalAssetPath(`file:///${extIcon.replace(/\\/g, '/').replace(/ /g, '%20')}`, clientDir),
      path.resolve(extIcon)
    );
    // Remote / FA / missing
    assert.equal(resolveLocalAssetPath('https://mc.diverlin.ru/a.png', clientDir), null);
    assert.equal(resolveLocalAssetPath('fa-solid fa-cube', clientDir), null);
    assert.equal(resolveLocalAssetPath('local-file://assets/nonexistent.png', clientDir), null);
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test('inferContentType returns accurate MIME types for pack media and manifests', () => {
  assert.equal(inferContentType('bg.png'), 'image/png');
  assert.equal(inferContentType('bg.JPG'), 'image/jpeg');
  assert.equal(inferContentType('icon.webp'), 'image/webp');
  assert.equal(inferContentType('logo.svg'), 'image/svg+xml');
  assert.equal(inferContentType('video.mp4'), 'video/mp4');
  assert.equal(inferContentType('video.webm'), 'video/webm');
  assert.equal(inferContentType('mods.json'), 'application/json');
  assert.equal(inferContentType('pack.zip'), 'application/zip');
  assert.equal(inferContentType('unknown.xyz'), 'application/octet-stream');
});
