// Real Caddy HTTPS + WebSocket proxy and two isolated Edge contexts. Only loopback TLS
// uses the ephemeral Caddy CA. Neither Auth nor a generation provider can reach the internet.
import assert from 'node:assert/strict';
import { chromium } from 'playwright-core';
import { PGlite } from '@electric-sql/pglite';
import { execFileSync, spawn } from 'node:child_process';
import { EventEmitter, once } from 'node:events';
import { randomBytes, randomUUID } from 'node:crypto';
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { request } from 'node:https';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';

const root = resolve(process.env.SOUT_RELEASE || '.');
const load = name => import(pathToFileURL(join(root, name)));
const { preflight, proxyConfig } = await load('deploy/preflight.js');
const { createReader } = await load('src/server.js');
const { database } = await load('src/db.js');
const bundled = resolve('.tools/caddy-2.11.9/caddy.exe');
const caddy = process.env.CADDY_BIN || (existsSync(bundled) ? bundled : 'caddy');
const temp = mkdtempSync(join(tmpdir(), 'sout-proxy-'));
const ids = { Makki: randomUUID(), Gouba: randomUUID() };
const ports = [];
for (let i = 0; i < 3; i++) {
  const server = createServer().listen(0, '127.0.0.1');
  await once(server, 'listening');
  ports.push(server.address().port);
  server.close();
}
const [port, webhook, edge] = ports;
const config = preflight(Object.entries({
  NODE_ENV: 'production', PORT: port, WEBHOOK_PORT: webhook,
  PUBLIC_ORIGIN: 'https://studio.localhost', WEBHOOK_PUBLIC_ORIGIN: 'https://hooks.localhost',
  SUPABASE_URL: 'https://auth.invalid', SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_mock',
  ALLOWED_USER_IDS: Object.values(ids).join(','), MAKKI_USER_ID: ids.Makki, GOUBA_USER_ID: ids.Gouba,
  APP_KEY: randomBytes(32).toString('hex'), DATABASE_URL: 'postgres://reader:mock@localhost/reader',
  ALLOW_PAID_TESTS: 'yes', OPENAI_API_KEY: 'mock-only', ELEVENLABS_API_KEY: 'mock-only',
  ELEVENLABS_VOICE_ID: 'voiceTest', MAX_TEXT_USD_PER_CALL: '0.05', MAX_SPEECH_USD_PER_1K: '1',
  DAILY_CALLS: '3', DAILY_CHARACTERS: '1000', GLOBAL_DAILY_CALLS: '10', GLOBAL_DAILY_USD: '2'
}).map(([k, v]) => k + '=' + v).join('\n'));
config.origin += ':' + edge;
config.webhookOrigin += ':' + edge;
const pg = new PGlite();
const injected = { query: (sql, args) => pg.query(sql, args), exec: sql => pg.exec(sql),
  close: () => pg.query('SELECT pg_advisory_unlock_all()') };
let reader, proxy, browser, logs = '', conversions = 0, speech = 0;
const dispatches = [], errors = [];
async function start(cfg = config) {
  const db = await database(cfg, injected);
  reader = await createReader(cfg, {
    db, onDispatch: (id, owner) => dispatches.push({ id, owner }),
    async auth(url, init) {
      const { email } = JSON.parse(init.body);
      const [name, short] = email.split('@')[0].split('+');
      return Response.json({ user: { id: ids[name], email, email_confirmed_at: 'confirmed' }, expires_in: short ? 3 : 3600 });
    },
    async conversionRequest(url, req) {
      conversions++;
      const message = JSON.parse(JSON.parse(req.body).input).message;
      if (message.includes('error')) return new Response('private-error-body', { status: 500 });
      assert.equal(message, 'ahla bik ya bro');
      return Response.json({ status: 'completed', model: 'gpt-5.4-mini', id: 'resp_local_mock',
        usage: { input_tokens: 90, output_tokens: 10, total_tokens: 100 },
        output: [{ type: 'message', content: [{ type: 'output_text', text: '{"reading":"أهلا بيك يا برو"}' }] }] });
    },
    speechRequest: async () => Response.json({ voice_id: 'betaVoice' }),
    speechSocket: class extends EventEmitter {
      constructor() { super(); speech++; queueMicrotask(() => this.emit('open')); }
      send(data) {
        if (!JSON.parse(data).close_socket) return;
        const frame = Buffer.alloc(417);
        frame.set([255,251,144,0]);
        this.emit('message', JSON.stringify({ audio: Buffer.concat(Array(35).fill(frame)).toString('base64'), is_final: true }));
      }
      close() {}
    }
  });
  await reader.listen();
}
function call(origin, path, method = 'GET', body) {
  const { host, hostname } = new URL(origin);
  assert.ok(hostname.endsWith('.localhost'));
  return new Promise((resolve, reject) => {
    const req = request({ hostname: '127.0.0.1', servername: hostname, port: edge,
      method, path, rejectUnauthorized: false, agent: false, signal: AbortSignal.timeout(4000),
      headers: { Host: host, ...(body ? { 'Content-Type': 'application/json' } : {}), 'X-Message-Signature': 'private-test-signature' }
    }, res => { res.resume(); resolve(res.statusCode); });
    req.on('error', reject);
    req.end(body && JSON.stringify(body));
  });
}
async function proxyStart() {
  const file = join(temp, 'Caddyfile');
  const env = { ...process.env, APPDATA: temp, LOCALAPPDATA: temp, HOME: temp, XDG_DATA_HOME: temp, XDG_CONFIG_HOME: temp };
  writeFileSync(file, proxyConfig(config));
  execFileSync(caddy, ['validate','--config', file], { env, stdio: 'pipe' });
  // Keep the release matchers and upstreams identical. No public ACME, trust-store changes or non-loopback binds.
  writeFileSync(file, proxyConfig(config).replace('auto_https disable_redirects',
    'auto_https disable_redirects\n local_certs\n default_bind 127.0.0.1\n skip_install_trust'));
  proxy = spawn(caddy, ['run', '--config', file], { env, windowsHide: true });
  for (const stream of [proxy.stdout, proxy.stderr]) stream.on('data', chunk => { logs += chunk; });
  for (let i = 0; i < 100; i++) {
    const status = await call(config.origin, '/readyz').catch(e => e.code);
    if (status === 200) return;
    await delay(80);
  }
  throw new Error('Local Caddy failed readiness');
}
async function user(name) {
  const ctx = await browser.newContext({ ignoreHTTPSErrors: true });
  ctx.setDefaultTimeout(12000);
  const page = await ctx.newPage();
  const sockets = [];
  page.on('websocket', ws => sockets.push(ws.url().startsWith('wss://studio.localhost:')));
  page.on('pageerror', err => errors.push(err.name));
  await page.goto(config.origin);
  await page.fill('input[name=email]', name + '@example.org');
  await page.fill('input[name=password]', 'stub-only');
  await page.click('#credentials button');
  await page.locator('#setup').waitFor();
  assert.equal(await page.textContent('#name'), name);
  assert.equal(await page.isVisible('#send'), false);
  const api = async (path, body, expected = 200) => {
    const response = await page.evaluate(async ({ path, body }) => {
      const res = await fetch('/api/' + path, { method: body ? 'POST' : 'GET',
        headers: { Authorization: 'Bearer ' + sessionStorage.dashboard, 'Content-Type': 'application/json' },
        body: JSON.stringify(body) });
      return { status: res.status, data: res.ok ? await res.json() : null };
    }, { path, body });
    assert.equal(response.status, expected);
    return response.data;
  };
  if (name === 'Makki') {
    await page.click('#setupSettings');
    await page.fill('[name=voice]', 'betaVoice');
    await page.fill('[name=minimum]', '10');
    await page.click('#settings button');
    await page.getByText('Settings saved for Makki').waitFor();
    await page.click('[data-page=studio]');
  }
  const opened = page.waitForEvent('popup');
  await page.click('#open');
  const player = await opened;
  await player.waitForFunction(() => /Audio (ready|blocked)/.test(document.querySelector('#overlayStatus')?.textContent));
  if (await player.isVisible('#unlock')) await player.click('#unlock');
  await page.getByText('Overlay ready', { exact: true }).waitFor();
  assert.ok(sockets.includes(true));
  assert.equal(await player.evaluate(() => sessionStorage.getItem('dashboard')), null);
  const { url } = await api('ba9chich/link', { action: 'create' });
  assert.ok(url.startsWith(config.webhookOrigin + '/webhooks/ba9chich/'));
  return { page, player, api, path: new URL(url).pathname };
}
try {
  await start();
  await proxyStart();
  assert.equal(await call(config.origin, '/healthz'), 200);
  assert.equal(await call(config.webhookOrigin, '/webhooks/ba9chich/' + 'a'.repeat(43), 'POST'), 415);
  assert.equal(await call(config.origin, '/api/test', 'POST', {}), 404);
  assert.equal(await call(config.origin, '/api/session', 'POST', { demo: 'Gouba' }), 401);
  browser = await chromium.launch({ channel: 'msedge', headless: true,
    args: ['--no-proxy-server','--autoplay-policy=user-gesture-required'] });
  const m = await user('Makki'), g = await user('Gouba');
  console.log('Both HTTPS dashboards and browser players connected');
  for (const path of ['/', '/api/state', '/socket.io/', '/healthz', m.path + '/', m.path + '?extra',
    '/other/../' + m.path.slice(1), m.path.replace('webhooks', '%77ebhooks')]) {
    assert.equal(await call(config.webhookOrigin, path, 'POST', {}), 404);
  }
  for (const method of ['GET','PUT','HEAD','OPTIONS']) assert.equal(await call(config.webhookOrigin, m.path, method), 404);
  assert.equal(await call(config.origin, m.path, 'POST', {}), 404);
  const send = async (paymentID, amount, message = 'ahla bik ya bro') => {
    assert.equal(await call(config.webhookOrigin, m.path, 'POST', { paymentID, amount, message, asset: { name: ' Diamond ' } }), 200);
  };
  const approval = async () => {
    const { connection } = await m.api('state');
    return { receipt: connection.events[0].receipt, paid: true, version: connection.approval.version };
  };
  const route = 'ba9chich/approve';
  await send(-2, 1);
  await send(-2, 10, 'private-test-body');
  const first = (await m.api('state')).connection.events[0];
  assert.equal(first.status, 'Duplicated');
  assert.equal(first.reason, 'Below minimum');
  await m.api(route, await approval(), 409);
  await send(47001, 10);
  await m.page.locator('#lastDelivery').getByText('Pending approval').waitFor();
  assert.equal(conversions, 0);
  const body = await approval();
  await g.api(route, body, 404);
  const results = await Promise.all([m.api(route, body, 202), m.api(route, body, 202)]);
  assert.equal(results[0].id, results[1].id);
  await m.page.locator('#lastDelivery').getByText('Completed').waitFor();
  assert.equal((await m.api('measurements')).rows[0].attempts[0].usage.total, 100);
  assert.ok(await g.player.isHidden('#alert'));
  assert.equal((await g.api('state')).history.length, 0);
  assert.equal((await g.api('state')).connection.events.length, 0);
  await m.page.reload();
  await m.page.locator('#lastDelivery').getByText('Completed').waitFor();
  await m.player.reload();
  await m.player.waitForFunction(() => /Audio (ready|blocked)/.test(document.querySelector('#overlayStatus')?.textContent));
  if (await m.player.isVisible('#unlock')) await m.player.click('#unlock');
  await m.player.getByText(/Audio ready/).waitFor();
  await m.page.getByText('Overlay ready', { exact: true }).waitFor();
  assert.ok((await m.api(route, body, 202)).duplicate);
  assert.equal(speech, 1);
  assert.equal(dispatches.length, 1);
  const { id } = await reader.db.one('SELECT id FROM streamers WHERE subject=$1', 'supabase:' + ids.Makki);
  assert.equal(dispatches[0].owner, id);
  console.log('One completed Makki event, zero Gouba deliveries, no replay after refresh');
  const short = await m.page.context().newPage();
  await short.goto(config.origin);
  await short.fill('input[name=email]', 'Makki+short@example.org');
  await short.fill('input[name=password]', 'stub-only');
  await short.click('#credentials button');
  await short.locator('#setup').waitFor();
  await short.locator('#loginHelp').filter({ hasText: 'session ended' }).waitFor();
  assert.equal((await m.api('state')).audio.ready, 1);
  await short.close();
  await send(47002, 10, 'provider error');
  await m.api(route, await approval(), 202);
  await m.page.locator('#lastDelivery').getByText(/Failed · Converter unavailable/).waitFor();
  await send(47003, 10, 'new message');
  await m.api(route, await approval(), 202);
  await m.page.locator('#lastDelivery').getByText(/Failed · Daily budget reached/).waitFor();
  assert.equal(conversions, 2);
  assert.equal(speech, 1);
  await m.api('link', { rotate: true });
  await m.player.getByText(/Access revoked/).waitFor();
  await m.player.reload();
  await m.player.getByText(/Link expired/).waitFor();
  await m.api('ba9chich/link', { action: 'rotate' });
  assert.equal(await call(config.webhookOrigin, m.path, 'POST', {}), 404);
  await reader.db.one('UPDATE sessions SET expires=0 WHERE owner=$1', id);
  await m.page.reload();
  await m.page.locator('#credentials').waitFor();
  await reader.close();
  reader = null;
  await assert.rejects(database({ ...config, key: randomBytes(32) }, injected), /APP_KEY/);
  await start({ ...config, users: [ids.Makki] });
  await g.page.reload();
  await g.page.locator('#credentials').waitFor();
  assert.equal(await call(config.webhookOrigin, g.path, 'POST', {}), 404);
  assert.equal((await reader.db.one("SELECT count(*) AS n FROM jobs WHERE state='played'")).n, 1);
  assert.equal(dispatches.length, 1);
  assert.deepEqual(errors, []);
  assert.ok(![m.path, 'private-test-body', 'private-test-signature', 'stub-only', 'Bearer '].some(s => logs.includes(s)));
  console.log('Proxy restrictions, provider failure, caps, rotation, expiry, key guard, restart and removal passed');
} finally {
  await browser?.close();
  if (proxy && proxy.exitCode === null) {
    const closed = once(proxy, 'close');
    proxy.kill();
    await closed;
  }
  await reader?.close();
  await pg.close();
  rmSync(temp, { recursive: true, force: true });
}
