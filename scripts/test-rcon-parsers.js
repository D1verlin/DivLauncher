const test = require('node:test');
const assert = require('node:assert/strict');
const net = require('node:net');

const {
  PACKET_TYPE,
  encodeRconPacket,
  stripMcFormatting,
  parseListOutput,
  parseTpsOutput,
  queryRconServer,
} = require('../backend/utils/rcon');

test('stripMcFormatting strips Minecraft § codes, hex codes, ANSI escapes, and normalizes CRLF', () => {
  assert.equal(stripMcFormatting('§aOnline: §l§6Diverlin§r'), 'Online: Diverlin');
  assert.equal(stripMcFormatting('§x§f§f§0§0§a§aColored'), 'Colored');
  assert.equal(stripMcFormatting('\x1b[32m20.0\x1b[0m TPS\r\nLine 2'), '20.0 TPS\nLine 2');
  assert.equal(stripMcFormatting(''), '');
  assert.equal(stripMcFormatting(null), '');
  assert.equal(stripMcFormatting(undefined), '');
});

test('parseListOutput handles 0, 1, and multiple players in vanilla/Forge/NeoForge format', () => {
  assert.deepEqual(
    parseListOutput('There are 0 of a max of 20 players online:'),
    { playersOnline: 0, maxPlayers: 20, players: [] }
  );

  assert.deepEqual(
    parseListOutput('There are 1 of a max of 20 players online: Diverlin'),
    { playersOnline: 1, maxPlayers: 20, players: ['Diverlin'] }
  );

  assert.deepEqual(
    parseListOutput('There are 3 of a max of 50 players online: Diverlin, Steve_123, Alex'),
    { playersOnline: 3, maxPlayers: 50, players: ['Diverlin', 'Steve_123', 'Alex'] }
  );
});

test('parseListOutput handles formatting codes, older slash syntax, EssentialsX, UUIDs, and unknown text', () => {
  assert.deepEqual(
    parseListOutput('§6There are §c2§6 of a max of §c20§6 players online: §aDiverlin§r, §bAlex§r'),
    { playersOnline: 2, maxPlayers: 20, players: ['Diverlin', 'Alex'] }
  );

  assert.deepEqual(
    parseListOutput('There are 2/20 players online:\nSteve, Alex'),
    { playersOnline: 2, maxPlayers: 20, players: ['Steve', 'Alex'] }
  );

  assert.deepEqual(
    parseListOutput('There are 2 out of maximum 30 players online.\ndefault: PlayerOne, PlayerTwo'),
    { playersOnline: 2, maxPlayers: 30, players: ['PlayerOne', 'PlayerTwo'] }
  );

  assert.deepEqual(
    parseListOutput('There are 1 of a max of 20 players online: Diverlin (069a79f4-44e9-4726-a5be-fca90e38aaf5)'),
    { playersOnline: 1, maxPlayers: 20, players: ['Diverlin'] }
  );

  assert.deepEqual(
    parseListOutput('Unknown command'),
    { playersOnline: 0, maxPlayers: 0, players: [] }
  );

  assert.deepEqual(
    parseListOutput(''),
    { playersOnline: 0, maxPlayers: 0, players: [] }
  );
});

test('parseTpsOutput parses NeoForge and Forge outputs including comma decimals', () => {
  const neoforgeOut = [
    'Dim minecraft:overworld (minecraft:overworld): Mean tick time: 10.123 ms. Mean TPS: 20.000',
    'Dim minecraft:the_nether (minecraft:the_nether): Mean tick time: 0.456 ms. Mean TPS: 20.000',
    'Overall: Mean tick time: 12.345 ms. Mean TPS: 20.000',
  ].join('\n');
  assert.deepEqual(parseTpsOutput(neoforgeOut), { tps: 20, mspt: 12.35 });

  const commaLocaleOut = [
    'Dim minecraft:overworld: Mean tick time: 14,100 ms. Mean TPS: 19,900',
    'Overall: Mean tick time: 14,567 ms. Mean TPS: 19,850',
  ].join('\n');
  assert.deepEqual(parseTpsOutput(commaLocaleOut), { tps: 19.85, mspt: 14.57 });

  const forgeDimOnly = 'Dim 0 (overworld) : Mean tick time: 8.400 ms. Mean TPS: 20.000';
  assert.deepEqual(parseTpsOutput(forgeDimOnly), { tps: 20, mspt: 8.4 });
});

test('parseTpsOutput parses Spark output with TPS and tick duration median MSPT', () => {
  const sparkOut = [
    '§8[§e⚡§8] §7TPS from last 5s, 10s, 1m, 5m, 15m:',
    '§8[§e⚡§8]  §a*20.0§7, §a*20.0§7, §a19.8§7, §a19.9§7, §a20.0',
    '§8[§e⚡§8] §7Tick durations (min/med/95%ile/max ms) from last 10s, 1m:',
    '§8[§e⚡§8]  §a5.2§7/§a8.4§7/§e14.1§7/§c22.3§7; §a5.1§7/§a8.6§7/§e15.0§7/§c25.4',
  ].join('\n');
  assert.deepEqual(parseTpsOutput(sparkOut), { tps: 20, mspt: 8.4 });

  const sparkComma = [
    '[⚡] TPS from last 5s, 10s, 1m, 5m, 15m:',
    '[⚡]  18,5, 19,1, 19,4, 19,8, 20,0',
    '[⚡] Tick durations (min/med/95%ile/max ms) from last 10s, 1m:',
    '[⚡]  10,1/15,6/24,0/41,2',
  ].join('\n');
  assert.deepEqual(parseTpsOutput(sparkComma), { tps: 18.5, mspt: 15.6 });
});

test('parseTpsOutput parses Paper/Spigot output and handles unknown/empty outputs', () => {
  assert.deepEqual(
    parseTpsOutput('§6TPS from last 1m, 5m, 15m: §a*20.0, §a*20.0, §a*20.0'),
    { tps: 20, mspt: null }
  );

  assert.deepEqual(
    parseTpsOutput('TPS from last 1m, 5m, 15m: 16.45, 17.20, 18.10'),
    { tps: 16.45, mspt: null }
  );

  assert.deepEqual(
    parseTpsOutput('Unknown or incomplete command, see below for error\nneoforge tps<--[HERE]'),
    { tps: null, mspt: null }
  );

  assert.deepEqual(parseTpsOutput(''), { tps: null, mspt: null });
  assert.deepEqual(parseTpsOutput(null), { tps: null, mspt: null });
});

test('queryRconServer handles auth, multi-packet responses, auto TPS fallback, and wrong password', async () => {
  const SECRET = 'test-secret-123';

  const server = net.createServer((socket) => {
    let buf = Buffer.alloc(0);
    let authed = false;

    socket.on('data', (chunk) => {
      buf = Buffer.concat([buf, chunk]);
      while (buf.length >= 4) {
        const len = buf.readInt32LE(0);
        if (buf.length < 4 + len) break;
        const id = buf.readInt32LE(4);
        const type = buf.readInt32LE(8);
        const payload = buf.subarray(12, 4 + len - 2).toString('utf8');
        buf = buf.subarray(4 + len);

        if (type === PACKET_TYPE.AUTH) {
          if (payload === SECRET) {
            authed = true;
            socket.write(encodeRconPacket(id, PACKET_TYPE.AUTH_RESPONSE, ''));
          } else {
            socket.write(encodeRconPacket(-1, PACKET_TYPE.AUTH_RESPONSE, ''));
          }
        } else if (type === PACKET_TYPE.EXECCOMMAND) {
          if (!authed) {
            socket.write(encodeRconPacket(-1, PACKET_TYPE.AUTH_RESPONSE, ''));
            continue;
          }
          if (payload === 'list') {
            // Split response across two packets to test multi-packet assembly
            socket.write(encodeRconPacket(id, PACKET_TYPE.RESPONSE_VALUE, 'There are 2 of a max of 20 '));
            socket.write(encodeRconPacket(id, PACKET_TYPE.RESPONSE_VALUE, 'players online: Diverlin, Alex'));
          } else if (payload === 'neoforge tps') {
            socket.write(encodeRconPacket(id, PACKET_TYPE.RESPONSE_VALUE, 'Unknown command'));
          } else if (payload === 'forge tps') {
            socket.write(
              encodeRconPacket(
                id,
                PACKET_TYPE.RESPONSE_VALUE,
                'Overall: Mean tick time: 11.420 ms. Mean TPS: 20.000'
              )
            );
          } else {
            socket.write(encodeRconPacket(id, PACKET_TYPE.RESPONSE_VALUE, 'Unknown command'));
          }
        } else {
          // Vanilla MC replies to dummy RESPONSE_VALUE terminator with "Unknown request 0" and same id
          socket.write(encodeRconPacket(id, PACKET_TYPE.RESPONSE_VALUE, 'Unknown request 0'));
        }
      }
    });
  });

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();

  try {
    const res = await queryRconServer({
      host: '127.0.0.1',
      port,
      password: SECRET,
      tpsCommand: 'auto',
      timeoutMs: 2000,
    });

    assert.equal(res.online, true);
    assert.equal(res.playersOnline, 2);
    assert.equal(res.maxPlayers, 20);
    assert.deepEqual(res.players, ['Diverlin', 'Alex']);
    assert.equal(res.tps, 20);
    assert.equal(res.mspt, 11.42);
    assert.equal(res.detectedTpsCommand, 'forge tps');

    await assert.rejects(
      () =>
        queryRconServer({
          host: '127.0.0.1',
          port,
          password: 'wrong-password',
          timeoutMs: 2000,
        }),
      /Неверный пароль RCON/
    );
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

test('serverStatus mod push helpers validate modes, constant-time tokens, headers, and players', () => {
  const serverStatusRouter = require('../backend/routes/serverStatus');
  const {
    MOD_SNAPSHOT_TTL_MS,
    normalizeMode,
    tokensEqual,
    extractModToken,
    extractPlayerNames,
  } = serverStatusRouter._helpers;

  assert.equal(MOD_SNAPSHOT_TTL_MS, 45_000);

  assert.equal(normalizeMode('mod'), 'mod');
  assert.equal(normalizeMode(' MOD '), 'mod');
  assert.equal(normalizeMode('rcon'), 'rcon');
  assert.equal(normalizeMode(''), 'rcon');
  assert.equal(normalizeMode(undefined), 'rcon');

  assert.equal(tokensEqual('abc123', 'abc123'), true);
  assert.equal(tokensEqual('abc123', 'abc124'), false);
  assert.equal(tokensEqual('short', 'longer-token'), false);
  assert.equal(tokensEqual('', ''), false);
  assert.equal(tokensEqual(null, 'abc'), false);

  assert.equal(
    extractModToken({ headers: { authorization: 'Bearer my-secret-token' } }),
    'my-secret-token'
  );
  assert.equal(
    extractModToken({ headers: { authorization: 'bearer  spaced-token  ' } }),
    'spaced-token'
  );
  assert.equal(
    extractModToken({ headers: { 'x-server-token': 'header-token' } }),
    'header-token'
  );
  assert.equal(extractModToken({ headers: {} }), '');

  assert.deepEqual(
    extractPlayerNames([
      { name: 'Diverlin', uuid: '069a79f4-44e9-4726-a5be-fca90e38aaf5' },
      'Steve',
      { name: '  Alex  ' },
      { name: '' },
      null,
      123,
    ]),
    ['Diverlin', 'Steve', 'Alex']
  );
  assert.deepEqual(extractPlayerNames(null), []);
});
