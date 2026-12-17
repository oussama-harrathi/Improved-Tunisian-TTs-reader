import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { io } from 'socket.io-client';
import { config } from '../src/config.js';
import { database } from '../src/db.js';
import { account, options } from '../src/jobs.js';
import { launch } from '../scripts/off-air.js';
import { reserveOffAir } from '../scripts/off-air-budget.js';

test('off-air aggregate caps include existing usage and survive disposable sessions', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'sout-caps-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const cfg = config({ DATA_DIR: dir, DAILY_CALLS: '3', GLOBAL_DAILY_USD: '1' });
  const db = await database(cfg);
  const m = await account(db, cfg, 'demo:Makki', 'Makki');
  await db.one("INSERT INTO usage VALUES($1,'2026-12-17',1,0,0.2)", m.id);
  await db.close();
  const reserve = () => reserveOffAir(cfg, join(dir, 'budget.sqlite'), cfg.file);
  reserve()('2026-12-17', 0, 0.1);
  assert.throws(() => reserve()('2026-12-17', 0, 0.8), /Daily budget/);
  reserve()('2026-12-17', 12, 0.1);
  assert.throws(() => reserve()('2026-12-17', 0, 0.1), /Daily budget/);
  reserve()('2026-12-18', 0, 0.1);
});

test('disposable off-air launcher isolates settings, requires consent, handles blocked audio and interrupted playback', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'sout-guide-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const cfg = config({ DATA_DIR: dir });
  const db = await database(cfg);
  const m = await account(db, cfg, 'demo:Makki', 'Makki');
  const saved = options(cfg, { voice: 'savedVoice123', minimum: 10 });
  await db.one('UPDATE streamers SET settings=$1 WHERE id=$2', JSON.stringify(saved), m.id);
  await db.close();
  const original = readFileSync(cfg.file);
  const calls = [];
  const env = { PORT: '1', DATA_DIR: dir, WEBHOOK_PORT: '1', WEBHOOK_PUBLIC_ORIGIN: 'https://unused.invalid',
    OPENAI_API_KEY: 'mockSecret', ELEVENLABS_API_KEY: 'mockVoiceSecret',
    MAX_TEXT_USD_PER_CALL: '0.01', MAX_SPEECH_USD_PER_1K: '1', ALLOW_PAID_TESTS: 'no' };
  await assert.rejects(launch({ NODE_ENV: 'production' }, null), /Local use only/);
  const instance = await launch(env, cfg.file, {
    async convert(owner, event) { calls.push(event.original); return 'مرحبا'; },
    async speak(owner, model, settings, reading, metrics, signal, push) {
      assert.equal(settings.voice, saved.voice);
      push(Buffer.from([0xff, 0xfb]));
    }
  });
  const sockets = [];
  t.after(async () => { sockets.forEach(s => s.disconnect()); await instance.close(); });
  const { origin } = instance;
  assert.match(origin, /^http:\/\/127\.0\.0\.1:\d+$/);
  async function api(path, token, body, status = 200) {
    const res = await fetch(origin + '/api/' + path, { method: body ? 'POST' : 'GET',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token }, body: JSON.stringify(body) });
    assert.equal(res.status, status);
    return res.json();
  }
  const makki = (await api('session', '', { demo: 'Makki' })).token;
  const gouba = (await api('session', '', { demo: 'Gouba' })).token;
  const state = () => api('state', makki);
  const until = async predicate => {
    for (let i = 0; i < 80; i++) {
      const data = await state();
      if (predicate(data)) return data;
      await delay(15);
    }
    assert.fail('Timed out waiting for overlay state');
  };
  assert.deepEqual((await state()).settings, saved);
  assert.ok(!(JSON.stringify(await state())).includes('mockSecret'));
  const route = 'off-air/delivery';
  await api(route, gouba, {}, 403);
  await api(route, '', {}, 401);
  await api('test', makki, { paid: true }, 403);
  await api(route, makki, {});
  await api(route, makki, {}, 409);
  const first = (await state()).connection.events[0];
  const approval = { paid: true, receipt: first.receipt, version: (await state()).version, offAirConsent: true };
  const approve = (status, data = approval) => api('ba9chich/approve', makki, data, status);
  await approve(409);
  const token = (await api('link', makki, {})).link.split('#')[1];
  async function connect() {
    const s = io(origin, { auth: { role: 'overlay', token }, transports: ['websocket'], reconnection: false });
    sockets.push(s);
    await once(s, 'connect');
    return s;
  }
  const overlay = await connect();
  overlay.emit('blocked');
  await until(data => data.audio.state === 'blocked');
  await approve(409);
  overlay.emit('ready');
  await until(data => data.online);
  await approve(403, { ...approval, offAirConsent: false });
  const spare = await connect();
  spare.emit('ready');
  await until(data => data.audio.ready === 2);
  await approve(409);
  spare.disconnect();
  await until(data => data.audio.count === 1);
  assert.deepEqual(calls, []);
  const begin = once(overlay, 'begin', { signal: AbortSignal.timeout(3000) });
  const [a, b] = await Promise.all([approve(202), approve(202)]);
  assert.equal(a.id, b.id);
  await begin;
  overlay.disconnect();
  await until(data => data.history[0]?.state === 'failed');
  const next = await connect();
  next.emit('ready');
  await until(data => data.online);
  assert.ok((await approve(202)).duplicate);
  assert.deepEqual(calls, [first.message]);
  assert.equal((await state()).offAir.sends, 1);
  assert.equal((await api('state', gouba)).history.length, 0);
  await api(route, makki, {});
  const second = (await state()).connection.events[0];
  assert.notEqual(second.paymentID, first.paymentID);
  assert.notEqual(second.message, first.message);
  assert.deepEqual(readFileSync(cfg.file), original);
});
