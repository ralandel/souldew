// This build's identity (shared/edition.mjs) – kept in step with package.json, and apart from the official app's.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { EDITION, syncOrigins } from '../shared/edition.mjs';
import { LINKS } from '../shared/links.mjs';
import { BROKERS, P2P_CONFIG } from '../web/lib/sync.mjs';

const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));

test('package.json carries the same name and app id as the edition', () => {
  assert.equal(pkg.build.productName, EDITION.name);
  assert.equal(pkg.build.appId, EDITION.appId);
  assert.equal(pkg.build.nsis.shortcutName, EDITION.name);
  assert.equal(pkg.build.nsis.uninstallDisplayName, EDITION.name);
});

test('installs, data and network never collide with the official souldew app', () => {
  // official: appId studio.soullink.app, Windows folder Programs\souldew (= package name), data folder "SoulLink Studio",
  // .deb package souldew, desktop file souldew.desktop, port 47390, Trystero app id soullink-studio-v1, topics slstudio/…
  assert.notEqual(EDITION.appId, 'studio.soullink.app');
  assert.notEqual(pkg.name, 'souldew');
  assert.notEqual(EDITION.dataFolder, 'SoulLink Studio');
  assert.notEqual(pkg.desktopName, 'souldew.desktop');
  assert.notEqual(pkg.build.linux.executableName, 'souldew');
  assert.notEqual(EDITION.port, 47390);
  assert.notEqual(EDITION.netId, 'soullink-studio-v1');
  assert.ok(!EDITION.topicRoot.startsWith('slstudio'));
});

test('sync uses only the edition servers', () => {
  assert.ok(EDITION.brokers.length >= 1);
  for (const u of [...EDITION.brokers, ...EDITION.signalRelays]) assert.equal(new URL(u).protocol, 'wss:', u);
  assert.deepEqual(BROKERS, EDITION.brokers);
  assert.deepEqual(P2P_CONFIG.relayConfig.urls, EDITION.signalRelays);
  assert.deepEqual(P2P_CONFIG.rtcConfig.iceServers, EDITION.iceServers);
  // the VPS broker's ACL only lets `souldew/#` through
  assert.match(EDITION.topicRoot, /^souldew\/[a-z0-9-]+$/);
  assert.ok(syncOrigins().length >= 1);
});

test('the official online services stay off unless the edition names them', () => {
  assert.equal(EDITION.liveRunsUrl, null);
  assert.equal(EDITION.presence, false);
  for (const [k, u] of Object.entries(LINKS)) if (k !== 'coffee') assert.ok(!/souldewapp|souldew\.app/.test(u), `${k}: ${u}`);
  assert.equal(pkg.updates.repo, 'ralandel/souldew');
});

test('no souldew account (3.0): the server says so, every other account route is refused, nothing goes out', async () => {
  assert.equal(EDITION.accounts, false);
  const { createAccounts } = await import('../server/lib/accounts/index.mjs');
  const calls = [];
  const a = createAccounts({ port: () => 1, env: {}, fetchImpl: async (u) => { calls.push(u); throw new Error('no network'); } });
  assert.equal(a.off, true);
  const find = (method, path) => a.routes.find((r) => r.method === method && r.pattern.test(path));
  const status = await find('GET', '/api/account').handler();
  assert.equal(status.session.signedIn, false);
  assert.equal(status.session.off, true);
  assert.equal(status.session.loaded, true, 'final: the page never waits for a keychain');
  assert.equal(status.service, '');
  const refused = [['POST', '/api/account/login'], ['GET', '/api/account/friends'], ['POST', '/api/account/presence'],
    ['POST', '/api/account/trial'], ['POST', '/api/account/lfg']];
  for (const [m, p] of refused) {
    assert.throws(() => find(m, p).handler(), (e) => e.status === 404 && e.code === 'acctOff', `${m} ${p}`);
  }
  assert.equal(find('GET', '/api/account/diagnostics'), undefined, 'diagnostics stay with the server');
  assert.deepEqual(a.diagnostics(), { signedIn: false, tier: null, off: true });
  await a.loadSession();
  assert.equal(await a.goOffline(), false);
  assert.deepEqual(calls, []);
});

test('3.0.1: no daily usage count and no partner finder in this build', () => {
  const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
  assert.match(read('server/app.mjs'), /createUsage\(\{[^\n]*allowed: EDITION\.presence && \(/, 'allowed false: no timer, no request, no usage.json');
  assert.match(read('web/views/findpartner.mjs'), /export function FindPartnerLink\([\s\S]*if \(!EDITION\.accounts \|\| !acct\.known\) return null;/);
});

test('Play together and the 3.0 multiplayer modules take every slot of 8', async () => {
  const { MODES } = await import('../shared/slots.mjs');
  assert.ok(MODES.includes('together'));
  const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
  assert.match(read('web/lib/linksession.mjs'), /const SLOT_RE = \/\^p\[1-8\]\$\/;/);
  assert.match(read('shared/raid.mjs'), /const SLOTS = ALL_SLOTS;/);
  assert.match(read('web/views/playtogether.mjs'), /length: MAX_PLAYERS - 1/);
});

test('3.0.2 data folder move: its pointer and its maintenance profile are this build\'s own, never the official app\'s', async () => {
  // both sit in the OS app-data folder next to the official app's: souldew-data-folder.json, souldew-maintenance
  const { POINTER_FILE } = await import('../server/lib/datamove.mjs');
  assert.equal(POINTER_FILE, EDITION.dataPointer);
  assert.notEqual(POINTER_FILE, 'souldew-data-folder.json');
  assert.notEqual(EDITION.maintenanceFolder, 'souldew-maintenance');
  assert.notEqual(EDITION.maintenanceFolder, EDITION.dataFolder);
  const main = readFileSync(new URL('../electron/main.mjs', import.meta.url), 'utf8');
  assert.match(main, /const DEFAULT_DATA = join\(APP_DATA, EDITION\.dataFolder\);/);
  assert.doesNotMatch(main, /'SoulLink Studio'|'souldew-maintenance'|\|\| 47390\b/);
  assert.match(main, /\|\| EDITION\.port;/);
});

test('3.0.3: the run overview window carries this build\'s name', () => {
  const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
  assert.doesNotMatch(read('electron/main.mjs'), /title: 'souldew'/);
  assert.match(read('web/overview.html'), new RegExp(`<title>${EDITION.name}</title>`));
  assert.doesNotMatch(read('web/overview.mjs'), /: 'souldew';/);
});

test('3.1: no Discord Rich Presence under the official souldew Discord app – never touched, setting hidden', () => {
  // server/lib/discordactivity.mjs: the official app's client id, "Get souldew" → souldew.app, its pictures from souldew.app
  assert.equal(EDITION.discordActivity, false);
  const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
  const app = read('server/app.mjs');
  assert.match(app, /discordActivity\(\{[^\n]*allowed: EDITION\.discordActivity && discord === true/);
  assert.match(app, /discordActivity: EDITION\.discordActivity && config\.discordActivity !== false,/, 'the page is told it is off: it reports nothing');
  assert.match(read('web/views/settings/online.mjs'), /\$\{EDITION\.discordActivity && html`<\$\{Item\} id="discord-activity">/);
  assert.match(read('web/lib/settingsindex.mjs'), /id: 'discord-activity', section: 'online', hidden: !EDITION\.discordActivity/);
});

test('3.1 at 8 players: the Type lottery route takes p1–p8, partner video stays capped for big groups', () => {
  const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
  const app = read('server/app.mjs');
  assert.ok(app.includes(String.raw`\/wild\/(p[1-8])$/`), 'GET /api/runs/<id>/wild/<slot> for every slot of 8');
  assert.doesNotMatch(app, /\(p\[1-4\]\)/);
  const sync = read('web/lib/sync.mjs');
  assert.match(sync, /maxVideoWatchers: 3,/);
  assert.match(sync, /\.slice\(0, SCREEN\.maxVideoWatchers\)/);
});

test('3.3: the update check asks only this build\'s GitHub releases – never souldew\'s counting server', async () => {
  // upstream's updates.countFeed (the official bot's /update/latest.json) would count every check of this build there
  assert.equal(pkg.updates.countFeed, undefined);
  const { feedUrlsFrom } = await import('../shared/update.mjs');
  for (const start of [true, false]) {
    const urls = feedUrlsFrom(pkg.updates, { version: pkg.version, platform: 'win32', arch: 'x64', start });
    assert.deepEqual(urls, ['https://github.com/ralandel/souldew/releases/latest/download/latest.json']);
  }
});

test('3.2: no Community hub – no rail entry, no route, no souldew.app legal pages; rule templates stay on this computer', async () => {
  const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
  const app = read('web/app.mjs');
  assert.match(app, /\.\.\.\(EDITION\.accounts \? \[\{ id: 'community',/);
  assert.match(app, /community: EDITION\.accounts \? CommunityView : LibraryView,/);
  assert.match(app, /useHubBadge\(EDITION\.accounts && /);
  assert.match(read('web/views/settings/about.mjs'), /\$\{EDITION\.accounts && html`<div class="row small">\n {10}\$\{\[\['imprint'/);
  assert.match(read('web/views/templatebar.mjs'), /\$\{EDITION\.accounts && html`<div class="seg" role="tablist"/, 'no "Popular" tab (the account service\'s)');
  // the server: the hub's routes are refused like the rest of the account; the templates work from a local file
  const { mkdtempSync, rmSync, existsSync } = await import('node:fs');
  const { join } = await import('node:path');
  const { tmpdir } = await import('node:os');
  const dir = mkdtempSync(join(tmpdir(), 'sdr-tpl-'));
  try {
    const { accountsOff } = await import('../server/lib/accounts/index.mjs');
    const a = accountsOff({ hubDir: dir });
    const find = (method, path) => a.routes.find((r) => r.method === method && r.pattern.test(path));
    for (const [m, p] of [['GET', '/api/account/hub/me'], ['GET', '/api/account/hub/channels'], ['GET', '/api/account/hub/lobbies'], ['POST', '/api/account/hub/report']]) {
      assert.throws(() => find(m, p).handler(), (e) => e.status === 404 && e.code === 'acctOff', `${m} ${p}`);
    }
    assert.equal(typeof a.pinUpload, 'function');
    assert.equal(typeof a.pinMedia, 'function');
    const url = (q) => new URL(`http://x/api/account/hub/templates${q}`);
    const list = (q = '') => find('GET', url(q).pathname).handler({}, null, url(q));
    assert.deepEqual((await list()).templates, []);
    await assert.rejects(list('?scope=popular'), (e) => e.status === 401, 'other players\' templates need the account');
    const body = { name: 'Nuzlocke du groupe', mode: 'soullink', keys: { dupes: true } };
    const req = { headers: { 'content-length': '' }, async *[Symbol.asyncIterator]() { yield Buffer.from(JSON.stringify(body)); } };
    const made = await find('POST', '/api/account/hub/templates').handler(req, ['/api/account/hub/templates']);
    assert.equal(made.template?.local, true);
    assert.equal((await list()).templates.length, 1);
    assert.ok(existsSync(join(dir, 'hub-templates.json')));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('3.3: no daily usage statistics – no one-time question, no switch, the page is told it is off', () => {
  const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
  assert.equal(EDITION.presence, false);
  assert.match(read('web/app.mjs'), /const usageFree = \(\) => EDITION\.presence && /);
  const app = read('server/app.mjs');
  assert.match(app, /usageCount: EDITION\.presence && config\.usageCount === true,/);
  assert.match(app, /createUsage\(\{[^\n]*allowed: EDITION\.presence && \(/);
  assert.match(read('web/views/settings/online.mjs'), /\$\{EDITION\.presence && html`<\$\{Item\} id="presence">[\s\S]*<\$\{Item\} id="usage-count">[\s\S]*<\/label><\/\/>`\}/);
  assert.match(read('web/lib/settingsindex.mjs'), /id: 'usage-count', section: 'online', hidden: !EDITION\.presence/);
});

test('3.2.2: no "Star souldew on GitHub" – neither the one-time question nor Help\'s button', () => {
  const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
  assert.equal(EDITION.starAsk, false);
  assert.match(read('web/app.mjs'), /return EDITION\.starAsk && !starDone\.current && /);
  assert.match(read('web/views/guide.mjs'), /\$\{EDITION\.starAsk && html`<button class="btn small ghost" onClick=\$\{openStarPage\}/);
});

test('3.3 at 8 players: the partner pictures reach the area windows for every slot of 8', async () => {
  const { SLOTS, cleanRelayMessage } = await import('../web/lib/relaymsg.mjs');
  const { ALL_SLOTS } = await import('../shared/slots.mjs');
  assert.deepEqual(SLOTS, ALL_SLOTS);
  assert.equal(SLOTS.length, EDITION.maxPlayers);
  assert.deepEqual(cleanRelayMessage({ type: 'view', slot: 'p8', view: { mode: 'image' } })?.slot, 'p8');
});
