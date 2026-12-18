import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { randomBytes } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { io } from 'socket.io-client';
import { config } from '../src/config.js';
import { createReader } from '../src/server.js';
import { database } from '../src/db.js';
import { PGlite } from '@electric-sql/pglite';

async function until(fn) {
  for (let n = 0; n < 150; n++) {
    const value = await fn();
    if (value) return value;
    await delay(15);
  }
  assert.fail('Timed out waiting for state');
}

async function setup(t, adapters) {
  const cfg = { ...config({ APP_KEY: randomBytes(32).toString('hex') }), file: ':memory:', port: 0 };
  const server = await createReader(cfg, adapters);
  const url = await server.listen();
  const sockets = [];
  t.after(async () => { sockets.forEach(s => s.disconnect()); await server.close(); });
  const call = (path, token, body, headers) => fetch(url + path, {
    method: body ? 'POST' : 'GET', body: body ? JSON.stringify(body) : undefined,
    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token, ...headers }
  });
  async function api(path, token, body) {
    const r = await call('/api/' + path, token, body);
    assert.ok(r.ok, path + ' ' + r.status);
    return r.json();
  }
  async function login(demo) {
    const { token } = await api('session', '', { demo });
    const post = (path, body) => api(path, token, body);
    const state = () => post('state');
    const link = async rotate => (await post('link', { rotate })).link.split('#')[1];
    const send = (amount, payment, original = 'hedhi ahla 7aja', extra = {}) =>
      post('test', { amount, payment, original, ...extra });
    return { token, state, link, send, post };
  }
  function socket(token, role = 'overlay') {
    const s = io(url, { auth: { role, token }, transports: ['websocket'], reconnection: false });
    sockets.push(s);
    return s;
  }
  async function listen(account, auto = true) {
    const s = socket(await account.link());
    const clips = [];
    s.on('begin', clip => clips.push(clip));
    s.on('chunk', (id, data) => {
      assert.equal(data.toString('ascii', 0, 4), 'RIFF');
      s.emit('progress', id, 'playing');
    });
    s.on('end', id => { if (auto) s.emit('progress', id, 'ended'); });
    const ready = once(s, 'active');
    s.emit('ready');
    const [active] = await ready;
    return { s, clips, active };
  }
  return { login, call, listen, socket };
}

test('Gouba 10 / Makki 2 demo, duplicates, competing tabs and isolation', { timeout: 10000 }, async t => {
  const { login, listen, socket, call } = await setup(t);
  const g = await login('Gouba'), m = await login('Makki');
  const first = await listen(g), standby = await listen(g), second = await listen(m);
  assert.ok(first.active && !standby.active && second.active);
  assert.equal((await g.send(5, 'G5')).state, 'skipped');
  const makki = await m.send(5, 'M5');
  const [ten, duplicate] = await Promise.all([g.send(10, 'G10'), g.send(10, 'G10')]);
  assert.equal(ten.id, duplicate.id);
  await until(async () => (await g.state()).history[0].state === 'played' && (await m.state()).history[0].state === 'played');
  assert.deepEqual(first.clips.map(x => x.id), [ten.id]);
  assert.deepEqual(second.clips.map(x => x.id), [makki.id]);
  assert.equal(standby.clips.length, 0);
  assert.equal((await g.state()).history.length, 2);
  assert.equal((await m.state()).history.length, 1);
  first.s.disconnect();
  await once(standby.s, 'active');
  await g.send(10, 'next');
  await until(() => standby.clips.length === 1);
  const old = await g.link();
  const kicked = once(standby.s, 'disconnect');
  await g.link(true);
  await kicked;
  await once(socket(old), 'connect_error');
  assert.equal((await call('/api/state', old)).status, 401);
  assert.equal((await call('/api/control', await m.link(), { action: 'clear' })).status, 401);
});

test('rejects forged webhooks, room claims, cross-account control, expired sessions and the old proxy', { timeout: 10000 }, async t => {
  const { login, socket, call } = await setup(t);
  const g = await login('Gouba'), m = await login('Makki');
  assert.equal((await call('/webhook', '', { paymentID: 1 }, { 'x-ba9chich-signature': 'fake' })).status, 503);
  assert.equal((await call('/audio?text=abc')).status, 404);
  assert.equal((await call('/api/state?room=Makki', g.token)).status, 403);
  assert.equal((await call('/api/state', g.token, null, { 'x-room-id': 'Makki' })).status, 403);
  assert.equal((await call('/api/settings', g.token, { owner: 'Makki' })).status, 403);
  assert.equal((await call('/api/state', g.token, null, { Origin: 'https://other.invalid' })).status, 403);
  const dashboard = socket(g.token, 'dashboard');
  await once(dashboard, 'connect');
  for (const event of ['join_room', 'set_threshold', 'ready']) {
    dashboard.emit(event, 'Makki');
    await once(dashboard, 'forbidden');
  }
  assert.equal((await call('/api/test', m.token, {
    privateTest: true, socket: dashboard.id, amount: 10, original: 'مرحبا'
  })).status, 403);
  assert.equal((await m.state()).settings.minimum, 2);
  const revoked = once(dashboard, 'disconnect');
  await g.post('logout', {});
  await revoked;
  assert.equal((await call('/api/state', g.token)).status, 401);
  await once(socket(g.token, 'dashboard'), 'connect_error');
});

test('ordered delivery, independent rooms, no replay after disconnect, queue controls and moderation', { timeout: 10000 }, async t => {
  const { login, listen } = await setup(t);
  const g = await login('Gouba'), m = await login('Makki');
  const waiting = await g.send(10, 'a', 'مرحبا');
  assert.equal((await g.state()).pending, 1);
  const player = await listen(g, false);
  const next = await g.send(11, 'b', 'أهلا');
  await until(() => player.clips.length === 1);
  const other = await listen(m);
  await m.send(2, 'c');
  await until(() => other.clips.length === 1);
  assert.deepEqual(player.clips.map(x => x.id), [waiting.id]);
  player.s.disconnect();
  const replacement = await listen(g, false);
  await until(() => replacement.clips.length === 1);
  assert.equal(replacement.clips[0].id, next.id);
  await g.send(13, 'd');
  await g.post('control', { action: 'clear' });
  await until(async () => (await g.state()).history.every(row => ['skipped','failed'].includes(row.state)));
  const settings = (await g.state()).settings;
  await g.post('settings', { ...settings, blocked: ['خايب'] });
  assert.equal((await g.send(10, 'e', 'خَايب')).reason, 'Blocked');
  assert.equal((await g.send(10, 'f', '')).reason, 'No message');
  assert.equal((await g.send(10, 'h', 'test', { asset: 'TND' })).reason, 'Other asset');
  await g.post('settings', { ...settings, enabled: false });
  assert.equal((await g.send(10, 'i')).reason, 'TTS disabled');
  assert.equal((await g.state()).usage.calls, 0);
});

test('measurement pages are owner-scoped and represent local conversions independently of audio', async t => {
  const { login, listen, call } = await setup(t);
  const g = await login('Gouba'), m = await login('Makki');
  await listen(g);
  await g.send(10, 'first');
  await until(async () => (await g.state()).history[0]?.state === 'played');
  const first = (await g.post('measurements')).rows[0];
  assert.equal(first.source, 'simulation');
  assert.deepEqual(first.attempts, []);
  assert.equal(first.speech, 'cue');
  assert.equal(first.reservedUsd, 0);
  assert.ok(Number.isFinite(first.latencyMs));
  for (let i = 0; i < 10; i++) await g.send(5, 'skip' + i);
  const page = await g.post('measurements');
  assert.equal(page.rows.length, 10);
  const path = 'measurements?before=' + page.next;
  assert.deepEqual((await g.post(path)).rows, [first]);
  assert.deepEqual((await m.post(path)).rows, []);
  assert.deepEqual((await m.post('measurements')).rows, []);
  assert.equal((await call('/api/measurements', await g.link())).status, 401);
});

test('a failed conversion gives a safe text alert and processing continues', { timeout: 10000 }, async t => {
  const { login, listen } = await setup(t);
  const g = await login('Gouba');
  const p = await listen(g);
  const alert = once(p.s, 'alert');
  await g.send(10, 'a', 'n7eb na9ra');
  await alert;
  await g.send(10, 'b');
  await until(async () => (await g.state()).history[0].state === 'played');
  assert.equal(p.clips.length, 1);
  assert.equal((await g.state()).stats.reduce((n, r) => n + r.failures, 0), 1);
});

test('hosted HTTP flow on embedded PostgreSQL excludes demo sessions and requires authorized credentials', async t => {
  const ids = { a: crypto.randomUUID(), b: crypto.randomUUID() };
  const cfg = config({
    NODE_ENV: 'production', PUBLIC_ORIGIN: 'https://reader.example.org', SUPABASE_URL: 'https://auth.example.org',
    DATABASE_URL: 'postgres://reader:stub@localhost/reader', SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_mock',
    WEBHOOK_PUBLIC_ORIGIN: 'https://hooks.example.org',
    APP_KEY: randomBytes(32).toString('hex'), ALLOWED_USER_IDS: Object.values(ids).join(',')
  });
  const db = await database(cfg, new PGlite());
  const runtime = { ...cfg, port: 0 };
  const server = await createReader(runtime, {
    db, auth: async (_, init) => {
      const { email } = JSON.parse(init.body);
      return Response.json({ user: { id: ids[email[0]], email, email_confirmed_at: 'today' }, expires_in: 300 });
    }
  });
  t.after(() => server.close());
  const url = await server.listen();
  runtime.origin = url;
  const call = (path, body, token) => fetch(url + '/api/' + path, {
    method: body ? 'POST' : 'GET', body: JSON.stringify(body),
    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token }
  });
  assert.deepEqual(await (await call('info')).json(), { demo: false });
  assert.equal((await call('session', { demo: 'Gouba' })).status, 401);
  const login = async email => (await (await call('session', { email, password: 'mock' })).json()).token;
  const a = await login('a@example.org'), b = await login('b@example.org');
  assert.equal((await call('off-air/delivery', {}, a)).status, 404);
  assert.equal((await call('off-air/end', {}, a)).status, 404);
  const state = async token => (await (await call('state', undefined, token)).json());
  assert.equal((await state(a)).name, 'a');
  assert.deepEqual((await (await call('measurements', undefined, a)).json()).rows, []);
  assert.equal((await call('settings', { ...(await state(a)).settings, minimum: 20 }, a)).status, 200);
  assert.equal((await state(b)).settings.minimum, 0);
  assert.equal((await state(a)).settings.minimum, 20);
  assert.equal((await call('test', { original: 'مرحبا', amount: 30, paid: true, speech: 'eleven_v4_turbo' }, a)).status, 404);
  assert.equal((await call('link', {}, a)).status, 200);
});
