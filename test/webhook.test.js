import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter, once } from 'node:events';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { io } from 'socket.io-client';
import { PGlite } from '@electric-sql/pglite';
import { config } from '../src/config.js';
import { database } from '../src/db.js';
import { createReader } from '../src/server.js';
import { submit } from '../scripts/test-delivery.js';

const sample = { paymentID: 71001, amount: 10, asset: 'DiamondsTND',
  message: 'ahla bik ya bro tahki berrasmi?', donor: { username: 'demo_donor', fullname: null } };
const headers = { 'Content-Type': 'application/json' };
const send = (url, event, extra = {}) => fetch(url, {
  method: 'POST', headers: { ...headers, ...extra }, body: typeof event === 'string' ? event : JSON.stringify(event)
});
async function post(url, event, status = 200, extra) {
  const response = await send(url, event, extra);
  assert.equal(response.status, status);
  assert.equal(await response.text(), '');
}

async function setup(t, engine = 'SQLite', adapters) {
  const dir = mkdtempSync(join(tmpdir(), 'sout-webhooks-'));
  const cfg = { ...config({ DATA_DIR: dir }), port: 0, live: true, openai: 'mock', eleven: 'mock',
    speechRate: 1, textRate: 0.05 };
  const pg = engine === 'PostgreSQL' ? new PGlite() : null;
  let reader, origin, providerCalls = 0;
  const sockets = [];
  const fail = async () => { providerCalls++; throw new Error('Unexpected provider call'); };
  async function stop() {
    sockets.splice(0).forEach(s => s.disconnect());
    if (reader) await reader.close();
  }
  t.after(async () => {
    await stop();
    await pg?.close();
    rmSync(dir, { recursive: true, force: true });
  });
  async function start() {
    // Re-open the SQLite file or reconnect to the same embedded PostgreSQL instance.
    const db = await database(cfg, pg && {
      exec: sql => pg.exec(sql), query: (sql, args) => pg.query(sql, args), close: () => {}
    });
    reader = await createReader(cfg, { db, ...(adapters || { convert: fail, speak: fail }) });
    origin = await reader.listen();
  }
  await start();
  const api = (path, token, body) => fetch(origin + '/api/' + path, {
    method: body ? 'POST' : 'GET', headers: { ...headers, Authorization: 'Bearer ' + token },
    body: JSON.stringify(body)
  });
  async function login(demo) {
    const { token } = await (await api('session', '', { demo })).json();
    const call = async (path, body, status = 200) => {
      const r = await api(path, token, body);
      assert.equal(r.status, status);
      return r.json();
    };
    const state = () => call('state');
    const link = async action => (await call('ba9chich/link', { action })).url;
    const event = async () => (await state()).connection.events[0];
    const settings = async patch => call('settings', { ...(await state()).settings, ...patch });
    return { token, call, link, state, event, settings };
  }
  async function player(token, role, autoEnd = true) {
    const s = io(origin, { auth: { role, token }, transports: ['websocket'], reconnection: false });
    sockets.push(s);
    const clips = [];
    s.on('begin', data => clips.push(data));
    s.on('chunk', (id, bytes) => {
      if (clips.at(-1).cue) assert.equal(bytes.toString('ascii', 0, 4), 'RIFF');
      else assert.equal(bytes.readUInt16BE(0), 0xfffb);
      s.emit('progress', id, 'playing');
    });
    s.on('end', id => { if (autoEnd) s.emit('progress', id, 'ended'); });
    await once(s, 'connect');
    if (role === 'overlay') {
      s.emit('ready');
      await once(s, 'active');
    }
    return { s, clips };
  }
  return { cfg, api, login, player, restart: async () => { await stop(); await start(); },
    get db() { return reader.db; }, get calls() { return providerCalls; } };
}

const approval = async g => {
  const { connection } = await g.state();
  return { receipt: connection.events[0].receipt, paid: true, version: connection.approval.version };
};
async function waitState(g, expected) {
  for (let i = 0; i < 100; i++) {
    const e = await g.event();
    if (e.playback?.state === expected) return e;
    await delay(15);
  }
  assert.fail('Timed out waiting for ' + expected + ', got ' + JSON.stringify((await g.event()).playback));
}

for (const engine of ['SQLite', 'PostgreSQL']) {
  test(engine + ' · only explicit approval can convert and stream a payment once, even after restart', async t => {
    const inputs = [], voices = [], speech = [];
    const conversionGate = Promise.withResolvers(), speechGate = Promise.withResolvers();
    const app = await setup(t, engine, {
      async conversionRequest(url, req) {
        const body = JSON.parse(req.body);
        inputs.push({ model: body.model, ...JSON.parse(body.input) });
        await conversionGate.promise;
        return Response.json({ status: 'completed', id: 'resp_mock', model: 'gpt-5.4-mini',
          usage: { input_tokens: 80, output_tokens: 10, total_tokens: 90 },
          output: [{ type: 'message', content: [{ type: 'output_text', text: '{"reading":"أهلا بيك يا برو"}' }] }] });
      },
      async speechRequest(url) {
        voices.push(url.split('/').pop());
        await speechGate.promise;
        return Response.json({ voice_id: voices.at(-1) });
      },
      speechSocket: class extends EventEmitter {
        constructor(url) {
          super();
          assert.equal(new URL(url).searchParams.get('model_id'), 'eleven_v4_turbo');
          queueMicrotask(() => this.emit('open'));
        }
        send(data) {
          const msg = JSON.parse(data);
          if (msg.inputs) speech.push(...msg.inputs);
          if (msg.close_socket) {
            const frame = Buffer.alloc(417);
            frame.set([255, 251, 144, 0]);
            this.emit('message', JSON.stringify({ audio: frame.toString('base64'), is_final: true }));
          }
        }
        close() {}
      }
    });
    const g = await app.login('Gouba'), m = await app.login('Makki');
    const hook = await g.link('create'), route = 'ba9chich/approve';
    const original = { ...sample, paymentID: -2, asset: { name: 'Diamond' }, message: 'ahla bik ya bro' };
    await post(hook, original, 200, { 'X-Message-Signature': Buffer.from('mock signature example').toString('base64') });
    const event = await g.event();
    assert.deepEqual(event.diagnostics, { signatures: [{ name: 'X-Message-Signature', encoding: 'Base64' }],
      timestamp: false, verified: false });
    assert.ok(event.canApprove && !event.playback);
    const old = await approval(g);
    await g.call(route, old, 409);
    const token = (await g.call('link', {})).link.split('#')[1];
    const obs = await app.player(token, 'overlay', false);
    const other = await app.player((await m.call('link', {})).link.split('#')[1], 'overlay');
    assert.equal((await app.api(route, token, old)).status, 401);
    await m.call(route, old, 404);
    await g.call(route, { ...old, paid: false }, 403);
    await g.call(route, { ...old, original: 'replace' }, 400);
    await g.settings({ minimum: 11 });
    await g.call(route, await approval(g), 409);
    await g.settings({ minimum: 10, blocked: ['AHLA'] });
    await g.call(route, await approval(g), 409);
    await g.settings({ blocked: [], voice: 'mockVoiceID' });
    await g.call(route, old, 409);
    const request = await approval(g);
    await g.link('disable');
    await g.call(route, request, 409);
    await g.link('enable');
    app.cfg.live = false;
    await g.call(route, request, 403);
    app.cfg.live = true;
    assert.equal(inputs.length + voices.length + speech.length, 0);
    await post(hook, { ...original, message: 'changed by retry' });
    assert.equal((await g.event()).canApprove, false);
    const approvals = await Promise.all(Array.from({ length: 5 }, () => g.call(route, request, 202)));
    assert.equal(new Set(approvals.map(r => r.id)).size, 1);
    assert.equal(approvals.filter(r => !r.duplicate).length, 1);
    await waitState(g, 'working');
    conversionGate.resolve();
    await waitState(g, 'generating');
    speechGate.resolve();
    await waitState(g, 'playing');
    assert.deepEqual(inputs, [{ model: 'gpt-5.4-mini', message: original.message, pronunciations: { bro: 'برو' } }]);
    assert.deepEqual(voices, ['mockVoiceID']);
    assert.deepEqual(speech, [{ voice_id: 'mockVoiceID', text: 'أهلا بيك يا برو' }]);
    assert.equal(obs.clips.length, 1);
    assert.ok(obs.clips[0].approved && obs.clips[0].original === original.message);
    assert.equal(other.clips.length, 0);
    obs.s.emit('progress', approvals[0].id, 'ended');
    await waitState(g, 'played');
    const report = (await g.call('measurements')).rows[0];
    assert.equal(report.payment, '-2');
    for (const key of ['approvalWait','overlayWait','wait','conversion','speechFirst','synthesis','buffer','duration']) {
      assert.ok(Number.isFinite(report.timings[key]) && report.timings[key] >= 0, key);
    }
    assert.equal(report.provider, 'ba9chich-approved');
    assert.equal(report.attempts[0].usage.total, 90);
    assert.ok(report.latencyMs >= 0 && report.reservedUsd > app.cfg.textRate);
    assert.equal((await g.state()).usage.calls, 2);
    obs.s.on('end', id => obs.s.emit('progress', id, 'ended'));
    await post(hook, { ...original, paymentID: -3 });
    await g.call(route, await approval(g), 202);
    await waitState(g, 'played');
    assert.equal((await g.call('measurements')).rows[0].source, 'cache');
    assert.equal(inputs.length, 1);
    await g.call('correction', { original: original.message, reading: 'عسلامة' });
    await post(hook, { ...original, paymentID: -4 });
    await g.call(route, await approval(g), 202);
    await waitState(g, 'played');
    assert.equal(speech.at(-1).text, 'عسلامة');
    app.cfg.calls = 4;
    await post(hook, { ...original, paymentID: -5 });
    const capped = await approval(g);
    await g.call(route, capped, 202);
    assert.equal((await waitState(g, 'failed')).playback.reason, 'Daily budget reached');
    assert.equal(obs.clips.length, 3);
    await app.restart();
    const reloaded = await app.player(token, 'overlay');
    assert.ok((await g.call(route, capped, 202)).duplicate);
    assert.ok((await g.call(route, { ...request, version: capped.version }, 202)).duplicate);
    assert.equal((await g.state()).history.length, 4);
    assert.equal((await g.state()).settings.voice, 'mockVoiceID');
    assert.equal(reloaded.clips.length, 0);
    assert.equal(speech.length, 3);
  });

  test(engine + ' · observed Ba9chich shape, signed IDs and cross-format retries', async t => {
    const app = await setup(t, engine);
    const g = await app.login('Gouba'), m = await app.login('Makki');
    const url = await g.link('create');
    const observed = { paymentID: -2, amount: 1, asset: { name: 'Diamond' },
      message: 'One diamond', donor: { username: 'example' } };
    const signature = 'ab'.repeat(32);
    const encoded = Buffer.from('local-only-example-value!').toString('base64');
    await post(url, observed, 200, { 'X-Test-Signature': 'sha256=' + signature,
      'Webhook-HMAC': encoded, 'X-Webhook-Timestamp': 'private-time-marker', Authorization: 'private-auth-marker' });
    const first = await g.event();
    assert.equal(first.paymentID, '-2');
    assert.equal(first.asset, 'Diamond');
    assert.equal(first.diagnostics.timestamp, true);
    assert.deepEqual(first.diagnostics.signatures, [
      { name: 'X-Test-Signature', encoding: 'hex' }, { name: 'Webhook-HMAC', encoding: 'Base64' }
    ]);
    const stored = JSON.stringify(await app.db.all('SELECT * FROM webhook_diagnostics'));
    for (const secret of [signature, encoded, 'private-time-marker', 'private-auth-marker', url]) {
      assert.ok(!stored.includes(secret) && !JSON.stringify(first).includes(secret));
    }
    assert.equal(first.status, 'Skipped');
    assert.equal(first.reason, 'Below minimum');
    assert.equal(first.verified, false);
    assert.equal(first.eligible, false);
    assert.equal((await m.state()).connection.events.length, 0);

    await post(url, { ...observed, asset: 'DiamondsTND', amount: 100, message: 'changed' });
    const retry = await g.event();
    assert.equal(retry.status, 'Duplicated');
    assert.deepEqual(retry.diagnostics, { verified: false, signatures: [], timestamp: false });
    assert.equal(retry.receipt, first.receipt);
    assert.equal(retry.amount, '1');
    assert.equal(retry.message, observed.message);
    await post(url, { ...sample, paymentID: 2 });
    assert.equal((await g.event()).paymentID, '2');
    assert.equal((await g.event()).status, 'Accepted for review');
    await post(url, { ...observed, paymentID: 2 });
    assert.equal((await g.event()).status, 'Duplicated');

    await post(url, { ...observed, paymentID: Number.MIN_SAFE_INTEGER, amount: 10, donor: {} });
    const eligible = await g.event();
    assert.equal(eligible.paymentID, String(Number.MIN_SAFE_INTEGER));
    assert.equal(eligible.donor, 'Anonymous');
    assert.equal(eligible.status, 'Accepted for review');
    assert.ok(eligible.eligible && !eligible.verified);
    await post(url, { ...observed, paymentID: -71002, asset: { name: 'PointsTND' }, donor: undefined });
    assert.equal((await g.event()).asset, 'PointsTND');
    assert.equal((await g.event()).reason, 'Unsupported asset');
    await post(await m.link('create'), { ...observed, amount: 2 });
    assert.equal((await m.event()).status, 'Accepted for review');
    assert.equal((await app.db.all('SELECT * FROM jobs')).length, 0);
    assert.equal((await app.db.all('SELECT * FROM usage')).length, 0);
    assert.equal(app.calls, 0);
  });

  test(engine + ' · synthetic payment POSTs, isolation, private cue, retries, rotation and restart', async t => {
    const app = await setup(t, engine);
    const g = await app.login('Gouba'), m = await app.login('Makki');
    const a = await g.link('create'), b = await m.link('create');
    assert.ok(a !== b && new URL(a).port === String(app.cfg.webhookPort));
    assert.equal((await g.state()).connection.events.length, 0);
    const token = (await g.call('link', {})).link.split('#')[1];
    const obs = await app.player(token, 'overlay');
    const privateTab = await app.player(g.token, 'dashboard');
    const makkiTab = await app.player(m.token, 'dashboard');
    const five = { ...sample, amount: 5, room: 'Makki', provider: 'openai', speech: 'eleven_v4_turbo', test: true };
    await post(a + '?room=Makki', five, 200, { 'x-room-id': 'Makki', 'x-ba9chich-signature': 'private-marker' });
    assert.equal((await m.state()).connection.events.length, 0);
    const skipped = await g.event();
    assert.equal(skipped.reason, 'Below minimum');
    assert.equal(skipped.status, 'Skipped');
    assert.equal(skipped.verified, false);
    assert.ok(skipped.signatureHint);
    await post(b, five);
    assert.equal((await m.event()).status, 'Accepted for review');
    await post(a, { ...sample, paymentID: 71002, asset: { name: ' DiaMONd ' } });
    const first = await g.event();
    assert.equal(first.status, 'Accepted for review');
    assert.equal(first.message, sample.message);
    assert.equal(first.amount, '10');
    assert.equal(first.asset, 'DiaMONd');
    assert.ok(first.eligible && !first.verified && first.received);
    const serialized = JSON.stringify(await g.state());
    assert.ok(!serialized.includes('private-marker') && !serialized.includes(new URL(a).pathname.split('/').pop()));
    const retry = { ...sample, paymentID: 71002, message: 'replaced' };
    await Promise.all(Array.from({ length: 5 }, () => post(a, retry)));
    assert.equal((await g.event()).status, 'Duplicated');
    assert.equal((await g.event()).message, sample.message);
    await Promise.all(Array.from({ length: 5 }, () => post(a, { ...sample, paymentID: 71003 })));
    const copies = (await g.state()).connection.events.filter(e => e.paymentID === '71003');
    assert.equal(copies.filter(e => e.status === 'Duplicated').length, 4);
    assert.equal(copies.filter(e => e.eligible).length, 1);
    assert.equal((await g.state()).history.length, 0);
    assert.equal((await m.state()).history.length, 0);
    assert.equal((await app.db.all('SELECT * FROM usage')).length, 0);
    assert.equal(obs.clips.length + privateTab.clips.length + app.calls, 0);

    const review = (account, socket, receipt, status) => account.call('ba9chich/review',
      { socket, receipt, speech: 'eleven_v4_turbo', paid: true }, status);
    await review(m, makkiTab.s.id, first.receipt, 404);
    await review(g, makkiTab.s.id, first.receipt, 403);
    await review(g, privateTab.s.id, skipped.receipt, 409);
    await g.settings({ minimum: 11 });
    await review(g, privateTab.s.id, first.receipt, 409);
    await g.settings({ minimum: 10, blocked: ['AHLA'] });
    await review(g, privateTab.s.id, first.receipt, 409);
    await g.settings({ blocked: [], enabled: false });
    await review(g, privateTab.s.id, first.receipt, 409);
    await g.settings({ enabled: true });
    const jobs = await Promise.all([1, 2, 3].map(() => review(g, privateTab.s.id, first.receipt, 202)));
    assert.equal(new Set(jobs.map(x => x.id)).size, 1);
    for (let i = 0; i < 80 && (await g.state()).history[0]?.state !== 'played'; i++) await delay(15);
    assert.equal((await g.state()).history[0].state, 'played');
    assert.equal(privateTab.clips.length, 1);
    assert.equal(obs.clips.length + makkiTab.clips.length + app.calls, 0);
    assert.equal((await g.state()).usage.calls, 0);

    await g.link('disable');
    await post(a, sample, 404);
    await g.link('enable');
    await post(a, retry);
    const replacement = await g.link('rotate');
    await post(a, sample, 404);
    await post(replacement, retry);
    assert.equal((await g.event()).status, 'Duplicated');
    await app.restart();
    const reopened = await g.link('copy');
    assert.ok(new URL(reopened).pathname === new URL(replacement).pathname);
    await post(reopened, retry);
    const again = await app.player(g.token, 'dashboard');
    assert.ok((await review(g, again.s.id, first.receipt, 202)).duplicate);
    assert.equal((await g.state()).history.length, 1);
    assert.equal(again.clips.length + app.calls, 0);
    await g.call('disconnect', {});
    await post(reopened, retry, 404);
    assert.equal((await g.state()).connection.created, false);
    await post(await g.link('create'), retry);
    assert.equal((await g.event()).status, 'Duplicated');
  });
}

test('older approvals stay reachable through retries, and interrupted paid jobs never resume', async t => {
  const app = await setup(t);
  const g = await app.login('Gouba'), m = await app.login('Makki');
  const hook = await g.link('create');
  const route = 'ba9chich/approve';
  const token = (await g.call('link', {})).link.split('#')[1];
  await app.player(token, 'overlay');
  await g.call('settings', { ...(await g.state()).settings, donationConverter: 'invalid' }, 400);
  await g.call('settings', { ...(await g.state()).settings, donationSpeech: 'cue' }, 400);
  await g.settings({ donationConverter: 'groq', donationSpeech: 'eleven_flash_v2_5' });
  assert.equal((await m.state()).settings.donationConverter, 'openai');
  await post(hook, sample);
  const request = await approval(g);
  await g.call(route, request, 403);
  await g.settings({ donationConverter: 'openai' });
  await post(hook, { ...sample, paymentID: 2, asset: 'Points' });
  await g.call(route, await approval(g), 409);
  await Promise.all(Array.from({ length: 20 }, () => post(hook, sample)));
  const first = (await g.state()).connection;
  assert.equal(first.events.length, 20);
  const page = (await g.call('state?beforeDelivery=' + first.next)).connection;
  assert.equal(page.latest.id, first.events[0].id);
  assert.equal(page.events.length, 2);
  assert.equal(page.events[1].receipt, request.receipt);
  assert.ok(page.events[1].canApprove);
  assert.deepEqual((await m.call('state?beforeDelivery=' + first.next)).connection.events, []);
  await g.link('rotate');
  await g.call(route, { ...request, version: page.approval.version }, 409);
  const owner = (await app.db.one("SELECT id FROM streamers WHERE subject='demo:Gouba'")).id;
  for (const state of ['working', 'pending', 'generating', 'playing']) {
    await app.db.one(`INSERT INTO jobs(id,owner,provider,recipient,payment,received,payload,state)
      VALUES($1,$2,'ba9chich-approved',$2,$1,0,'{}',$1)`, state, owner);
  }
  await app.restart();
  const reconnected = await app.player(token, 'overlay');
  const history = (await g.state()).history;
  assert.equal(history.length, 4);
  assert.ok(history.every(row => row.state === 'failed' && row.reason === 'Interrupted by restart'));
  assert.equal(reconnected.clips.length + app.calls, 0);
});

test('Windows test helper sends only to loopback and cannot trigger providers', async t => {
  const app = await setup(t);
  const g = await app.login('Gouba');
  const url = new URL(await g.link('create'));
  const result = await submit('https://unused.invalid' + url.pathname + '\r\n', app.cfg.webhookPort);
  assert.equal(result.result, 200);
  const delivery = await g.event();
  assert.equal(delivery.paymentID, String(result.paymentID));
  assert.equal(delivery.message, result.message);
  assert.ok(delivery.canApprove && !delivery.playback);
  await assert.rejects(submit('https://unused.invalid/overlay#wrong', app.cfg.webhookPort));
  assert.equal(app.calls, 0);
});

test('legacy Diamond receipts display the current rule without rewriting history', async t => {
  const app = await setup(t);
  const g = await app.login('Gouba');
  const url = await g.link('create');
  await post(url, { ...sample, paymentID: -2, amount: 1, asset: { name: 'Diamond' } });
  await app.db.one("UPDATE webhook_receipts SET reason='Unsupported asset' WHERE payment='-2'");
  await app.db.one('DELETE FROM webhook_diagnostics');
  const old = await g.event();
  assert.equal(old.reason, 'Below minimum');
  assert.equal(old.eligible, false);
  assert.equal(old.diagnostics, null);
  assert.equal((await app.db.one("SELECT reason FROM webhook_receipts WHERE payment='-2'")).reason, 'Unsupported asset');
});

test('validation diagnostics contain only fixed labels, never request fields or private routes', async t => {
  const app = await setup(t);
  const g = await app.login('Gouba');
  const url = await g.link('create');
  const warnings = [];
  t.mock.method(console, 'warn', (...args) => warnings.push(args));
  const marker = 'private-test-marker';
  const event = { ...sample, paymentID: -808080, message: marker,
    donor: { username: marker, fullname: marker }, asset: { name: { [marker]: url } } };
  await post(url + '?private=' + marker, event, 400, { 'x-private': marker });
  await post(url, { ...event, asset: { name: 'DiamondsTND' }, donor: { username: [marker] } }, 400);
  await post(url, '{"' + marker + '":', 400);
  await post(url, event, 415, { 'content-type': 'text/plain' });
  await post(url, { ...event, message: marker.repeat(1500) }, 413);
  await post(url, sample);
  await post(url, sample);
  assert.equal(warnings.length, 5);
  const log = JSON.stringify(warnings);
  for (const sensitive of [marker, url, new URL(url).pathname.split('/').pop(), '/webhooks/', 'http://', '808080']) {
    assert.ok(!log.includes(sensitive), 'Private data in diagnostic output');
  }
  const entries = warnings.map(([line]) => JSON.parse(line));
  assert.deepEqual(entries[0], { event: 'ba9chich_validation_failed', http: 400,
    field: 'asset.name', expected: 'string up to 100 characters', type: 'object' });
  assert.deepEqual(entries.map(row => row.http), [400, 400, 400, 415, 413]);
  assert.equal(entries[1].field, 'donor.username');
  assert.equal(entries[1].type, 'array');
  assert.equal(entries[2].field, 'body');
});

test('schema, precision, optional fields, moderation, filters and storage failure', async t => {
  t.mock.method(console, 'warn', () => {});
  const app = await setup(t);
  const g = await app.login('Gouba');
  const url = await g.link('create');
  for (const patch of [{ paymentID: '77' }, { paymentID: 2.1 }, { paymentID: Number.MAX_SAFE_INTEGER + 1 },
    { paymentID: Number.MIN_SAFE_INTEGER - 1 }, { paymentID: -1.5 },
    { amount: '10' }, { amount: null }, { message: false },
    { asset: null }, { asset: [] }, { asset: {} }, { asset: { name: null } }, { asset: { name: 7 } },
    { asset: { name: {} } }, { asset: { name: 'a'.repeat(101) } },
    { donor: null }, { donor: [] }, { donor: { username: 4 } }, { donor: { fullname: false } }, { asset: undefined }]) {
    await post(url, { ...sample, ...patch }, 400);
  }
  await post(url, '{"paymentID":1,"asset":"DiamondsTND","amount":1e999}', 400);
  await post(url, '{"paymentID":1.00000000000000001,"asset":"DiamondsTND","amount":10}', 400);
  await post(url, '{', 400);
  await post(url, sample, 415, { 'content-type': 'text/plain' });
  await post(url, { ...sample, message: 'a'.repeat(17000) }, 413);
  assert.equal((await g.state()).connection.events.length, 0);
  let id = 1;
  for (const [patch, reason] of [
    [{ asset: 'PointsTND' }, 'Unsupported asset'], [{ asset: 'diamondstnd' }, null],
    [{ asset: ' DiAmOnD ' }, null], [{ asset: { name: ' DIAMONDStnd ' } }, null],
    [{ asset: { name: ' dIAMOND ' }, amount: 9.99 }, 'Below minimum'],
    [{ asset: 'DiamondTND' }, 'Unsupported asset'], [{ asset: 'DiamondBonus' }, 'Unsupported asset'],
    [{ asset: 'diamonds' }, 'Unsupported asset'], [{ asset: 'Unknown' }, 'Unsupported asset'],
    [{ message: undefined }, 'No message'], [{ message: null }, 'No message'], [{ message: '   ' }, 'No message'],
    [{ message: '' }, 'No message'], [{ amount: 0 }, 'Amount must be positive'], [{ amount: -1 }, 'Amount must be positive'],
    [{ amount: 9.99 }, 'Below minimum'], [{ amount: 10.1 }, null], [{ message: '<b>test</b>' }, 'Unsafe text']
  ]) {
    await post(url, { ...sample, paymentID: id++, ...patch });
    assert.equal((await g.event()).reason, reason);
  }
  await post(url, '{"paymentID":500,"asset":"DiamondsTND","amount":9.999999999999999999,"message":"ok"}');
  assert.equal((await g.event()).reason, 'Below minimum');
  assert.equal((await g.event()).amount, '9.999999999999999999');
  for (const donor of [undefined, {}, { username: null }, { fullname: 'Private Person' }, { username: ' ', fullname: 'Private Person' }]) {
    await post(url, { ...sample, paymentID: id++, donor });
    assert.equal((await g.event()).donor, 'Anonymous');
  }
  await g.settings({ blocked: ['ahla'] });
  await post(url, { ...sample, asset: 'Diamond', paymentID: id++ });
  assert.equal((await g.event()).reason, 'Blocked');
  await g.settings({ enabled: false });
  await post(url, { ...sample, paymentID: id++ });
  assert.equal((await g.event()).reason, 'TTS disabled');
  assert.ok(!(await app.db.all('SELECT payload FROM webhook_receipts')).some(r => r.payload.includes('Private Person')));
  await app.db.one("CREATE TRIGGER fail_write BEFORE INSERT ON webhook_deliveries BEGIN SELECT RAISE(FAIL,'fail'); END");
  await post(url, sample, 503);
  assert.equal(await app.db.one("SELECT id FROM webhook_receipts WHERE payment='71001'"), undefined);
});

test('the isolated receiver exposes only POST, no dashboards, socket handlers or OBS credentials', async t => {
  const app = await setup(t);
  const g = await app.login('Gouba');
  const url = await g.link('create');
  const origin = new URL(url).origin;
  for (const path of ['/', '/api/state', '/overlay', '/socket.io/?EIO=4&transport=polling', '/api/session', '/client.js']) {
    assert.equal((await fetch(origin + path)).status, 404);
    await post(origin + path, sample, 404);
  }
  assert.equal((await fetch(url)).status, 404);
  const obs = (await g.call('link', {})).link.split('#')[1];
  await post(origin + '/webhooks/ba9chich/' + obs, sample, 404);
  for (const token of ['', obs]) {
    assert.equal((await app.api('ba9chich/link', token, { action: 'copy' })).status, 401);
    assert.equal((await app.api('ba9chich/review', token, {})).status, 401);
    assert.equal((await app.api('state', token)).status, 401);
  }
  app.cfg.webhookOrigin = 'https://receiver.example.org';
  assert.ok((await g.link('copy')).startsWith('https://receiver.example.org/webhooks/ba9chich/'));
  assert.throws(() => config({ WEBHOOK_PUBLIC_ORIGIN: 'http://example.org' }));
  assert.throws(() => config({ WEBHOOK_PORT: '3000' }));
  for (let i = 0; i < 90; i++) await post(url, sample);
  await post(url, sample, 429);
});
