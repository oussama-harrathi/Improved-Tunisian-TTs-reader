import express from 'express';
import { createServer } from 'node:http';
import { fileURLToPath } from 'node:url';
import { randomUUID } from 'node:crypto';
import { Server } from 'socket.io';
import { database } from './db.js';
import { check, Problem, speechModels } from './config.js';
import { authorize, overlayLink, signIn } from './auth.js';
import { recover, profile, accept, options } from './jobs.js';
import { worker, summarize } from './worker.js';
import { usage } from './usage.js';
import { conversionReport, safeIdentifier } from './conversion-metrics.js';
import { correct, groqModel, validate } from './derja.js';
import { examples } from './simulation.js';
import * as ba9chich from './ba9chich.js';
import { receiver } from './receiver.js';

const root = fileURLToPath(new URL('../public/', import.meta.url));
export async function createReader(cfg, adapters = {}) {
  const guide = adapters.guide;
  if (guide) check(!cfg.hosted && cfg.host === '127.0.0.1' && cfg.port === 0 && cfg.file === ':memory:' && !cfg.database,
    'Off-air test requires an isolated local instance');
  const db = adapters.db || await database(cfg);
  await recover(db);
  if (cfg.hosted) {
    const subjects = cfg.users.map(id => 'supabase:' + id);
    await db.one('DELETE FROM sessions WHERE owner IN (SELECT id FROM streamers WHERE subject <> ALL($1::text[]))', subjects);
    await db.one("UPDATE jobs SET state='failed', reason='Local test disabled' WHERE provider='simulation' AND state='pending'");
  }
  const app = express();
  const http = createServer(app);
  const sameOrigin = req => (!req.headers.origin || req.headers.origin === cfg.origin) &&
    req.headers.host === new URL(cfg.origin).host;
  const io = new Server(http, { maxHttpBufferSize: 16384, allowRequest: (req, cb) => cb(null, sameOrigin(req)) });
  const queue = worker(db, cfg, io, adapters);
  const webhook = receiver(db, cfg, queue.update);
  const authenticate = socket => {
    const { role, token } = socket.handshake.auth;
    return authorize(db, cfg, role, token);
  };
  io.use(async (socket, next) => {
    try { socket.data = await authenticate(socket); next(); }
    catch { next(new Error('Unauthorized')); }
  });
  io.on('connection', socket => {
    const { role, owner, expires } = socket.data;
    socket.join(role + ':' + owner);
    if (expires) {
      const timer = setTimeout(() => socket.disconnect(true), Math.max(0, expires - Date.now()));
      socket.on('disconnect', () => clearTimeout(timer));
    }
    socket.use(async ([event], next) => {
      try {
        const auth = await authenticate(socket);
        check(auth.owner === owner && auth.role === role, 'Unauthorized');
        if (event === 'progress' || (role === 'overlay' && ['ready', 'blocked'].includes(event))) return next();
        socket.emit('forbidden');
      } catch { socket.disconnect(true); }
    });
    queue.attach(socket);
  });
  app.disable('x-powered-by');
  if (cfg.hosted) app.set('trust proxy', 'loopback');
  let stopping = false;
  app.get('/healthz', (_, res) => res.status(stopping ? 503 : 200).end());
  app.get('/readyz', async (_, res) => {
    let timer;
    try {
      const ok = !stopping && webhook.listening && await Promise.race([
        db.one('SELECT 1 AS ok FROM streamers LIMIT 1').then(() => true),
        new Promise(resolve => { timer = setTimeout(() => resolve(false), 2500); })
      ]);
      res.status(ok ? 200 : 503).end();
    } catch { res.status(503).end(); } finally { clearTimeout(timer); }
  });
  const hits = new Map();
  function limit(key, maximum) {
    const now = Date.now();
    let bucket = hits.get(key);
    if (!bucket || bucket.until < now) {
      if (hits.size > 4096) hits.delete(hits.keys().next().value);
      hits.set(key, bucket = { until: now + 60000, n: 0 });
    }
    check(++bucket.n <= maximum, 'Too many requests. Wait a minute.', 429);
  }
  app.use((req, res, next) => {
    res.set({
      'Content-Security-Policy': "default-src 'self'; connect-src 'self' " + cfg.origin.replace(/^http/, 'ws') +
        "; media-src 'self' blob: data:; frame-ancestors 'none'; base-uri 'none'; object-src 'none'; form-action 'self'",
      'Referrer-Policy': 'no-referrer', 'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'no-store'
    });
    check(sameOrigin(req), 'Invalid origin', 403);
    check(!('room' in req.query) && !req.headers['x-room-id'], 'Room selection forbidden', 403);
    next();
  });
  app.get('/ba9chich', (_, res) => res.redirect('/'));
  if (!cfg.hosted) app.post('/webhook', (_, res) => res.sendStatus(503));
  app.get('/overlay', (_, res) => res.sendFile('overlay.html', { root }));
  app.use(express.static(root, { cacheControl: false }));
  app.use('/api', express.json({ limit: '12kb' }), (req, res, next) => {
    if (req.method !== 'GET') check(req.is('application/json') && req.body &&
      typeof req.body === 'object' && !Array.isArray(req.body), 'JSON required');
    next();
  });
  app.get('/api/info', (_, res) => res.json({ demo: !cfg.hosted, offAir: guide ? true : undefined }));
  app.post('/api/session', async (req, res) => {
    limit('login:' + req.ip, 30);
    res.json({ token: await signIn(db, cfg, req.body, adapters.auth) });
  });
  app.use('/api', async (req, res, next) => {
    req.user = await authorize(db, cfg, 'dashboard', req.headers.authorization?.match(/^Bearer (.+)$/)?.[1]);
    if (req.method !== 'GET') {
      limit(req.user.owner, 60);
      if (guide) check(['/logout', '/settings', '/link', '/ba9chich/approve', '/off-air/delivery', '/off-air/end',
        '/control'].includes(req.path), 'Unavailable in the isolated test', 403);
      check(!['owner','room','recipient','provider','streamerId'].some(k => k in req.body), 'Forbidden destination', 403);
    }
    next();
  });
  if (guide) {
    app.post('/api/off-air/delivery', async ({ user }, res) => {
      check(user.owner === guide.owner, 'Select Makki for this test', 403);
      res.json(await guide.deliver());
      queue.update(user.owner);
    });
    app.post('/api/off-air/end', ({ user }, res) => {
      check(user.owner === guide.owner, 'Select Makki for this test', 403);
      res.once('finish', () => void guide.close());
      res.json({});
    });
  }
  app.post('/api/logout', async ({ user }, res) => {
    await db.one('DELETE FROM sessions WHERE digest=$1', user.digest);
    for (const s of io.sockets.sockets.values()) if (s.data.digest === user.digest) s.disconnect(true);
    res.json({});
  });
  app.get('/api/measurements', async ({ user: { owner }, query }, res) => {
    const { before } = query;
    check(before === undefined || (typeof before === 'string' && /^[a-f0-9-]{36}$/.test(before)), 'Invalid cursor');
    const rows = await db.all(`SELECT id,received,state,reason,metrics,payload,provider,payment FROM jobs WHERE owner=$1` +
      (before ? ' AND seq < (SELECT seq FROM jobs WHERE owner=$1 AND id=$2)' : '') +
      ' ORDER BY seq DESC LIMIT 11', owner, ...(before ? [before] : []));
    res.json({ rows: rows.slice(0, 10).map(conversionReport), next: rows.length > 10 ? rows[9].id : null });
  });
  app.get('/api/state', async ({ user: { owner, expires }, query }, res) => {
    const p = await profile(db, owner);
    const rows = await db.all(`SELECT id,received,state,reason,metrics,payload,provider,payment FROM jobs
      WHERE owner=$1 ORDER BY seq DESC LIMIT 200`, owner);
    const history = rows.map(row => {
      const { original, amount, asset, donor } = JSON.parse(row.payload);
      const { id, state, reason, provider } = row;
      return { id, state, reason, provider, payment: row.payment, original, amount, asset, donor, metrics: JSON.parse(row.metrics) };
    });
    const waiting = await db.one("SELECT count(*) AS n FROM jobs WHERE owner=$1 AND state='pending'", owner);
    const { calls, characters, estimate: reservedUsd } = await usage(db, owner);
    res.json({ ...p, hosted: cfg.hosted, expires, offAir: guide && owner === guide.owner ? await guide.status() : undefined,
      history: history.slice(0, 25), stats: summarize(history), usage: { calls, characters, reservedUsd },
      pending: Number(waiting.n), online: queue.connected(owner), audio: queue.audio(owner),
      connection: await ba9chich.inbox(db, cfg, owner, query.beforeDelivery),
      caps: { calls: cfg.calls, chars: cfg.chars }, examples: cfg.hosted ? [] : examples.map(([text]) => text),
      converters: ['demo', ...['openai','groq'].filter(k => cfg.live && cfg[k])],
      donationModels: { openai: safeIdentifier(cfg.openaiModel, cfg.openai) || 'Configured OpenAI model',
        groq: groqModel, speech: speechModels },
      voices: ['cue', ...(cfg.live && cfg.eleven ? speechModels : [])] });
  });
  app.post('/api/settings', async ({ user: { owner }, body }, res) => {
    const { voice, volume, speed, enabled, minimum, blocked, nicknames } = body;
    const previous = (await profile(db, owner)).settings;
    const { donationConverter = previous.donationConverter, donationSpeech = previous.donationSpeech } = body;
    const settings = options(cfg, { voice, volume, speed, enabled, minimum, blocked, nicknames,
      donationConverter, donationSpeech });
    await db.one('UPDATE streamers SET settings=$1,version=version+1 WHERE id=$2', JSON.stringify(settings), owner);
    if (!enabled) await queue.control(owner, true);
    queue.update(owner);
    res.json({ settings });
  });
  app.post('/api/correction', async ({ user: { owner }, body }, res) => {
    await correct(db, owner, body.original, body.reading);
    queue.update(owner);
    res.json({});
  });
  app.post('/api/link', async ({ user: { owner }, body }, res) => {
    const rotate = body.rotate === true;
    const link = await overlayLink(db, cfg, owner, rotate);
    if (rotate) io.in('overlay:' + owner).disconnectSockets(true);
    res.json({ link });
  });
  app.post('/api/ba9chich/link', async ({ user: { owner }, body }, res) => {
    const result = await ba9chich.manage(db, cfg, owner, body.action);
    if (body.action !== 'copy') queue.update(owner);
    res.json(result);
  });
  app.post('/api/ba9chich/approve', async ({ user: { owner }, body }, res) => {
    check(body.paid === true, 'Confirm provider use for this payment', 403);
    const fields = ['receipt', 'version', 'paid'];
    if (guide) {
      check(owner === guide.owner, 'Select Makki for this test', 403);
      guide.confirm(body, queue.audio(owner));
      fields.push('offAirConsent');
    }
    check(Object.keys(body).every(key => fields.includes(key)), 'Unexpected approval fields');
    check(queue.connected(owner), 'Open your player and enable audio before approving', 409);
    const result = await ba9chich.approve(db, cfg, owner, body.receipt, body.version);
    if (!result.duplicate) {
      queue.update(owner);
      queue.wake(owner);
    }
    res.status(202).json(result);
  });
  app.post('/api/ba9chich/review', async ({ user, body }, res) => {
    const target = io.sockets.sockets.get(body.socket);
    check(target && target.data.digest === user.digest && target.data.role === 'dashboard', 'Invalid private player', 403);
    const result = await ba9chich.review(db, user.owner, body.receipt, target.id);
    if (!result.duplicate) {
      queue.update(user.owner);
      queue.wake(user.owner);
    }
    res.status(202).json(result);
  });
  app.post('/api/disconnect', async ({ user: { owner } }, res) => {
    await ba9chich.disconnect(db, owner);
    queue.update(owner);
    res.json({});
  });
  app.post('/api/control', async ({ user: { owner }, body }, res) => {
    check(['skip', 'clear'].includes(body.action));
    await queue.control(owner, body.action === 'clear');
    res.json({});
  });
  if (!cfg.hosted) app.post('/api/test', async ({ user, body }, res) => {
    const { owner } = user;
    const { converter = 'demo', speech = 'cue', original, amount, reading = '', privateTest = false } = body;
    check(typeof privateTest === 'boolean' && typeof original === 'string', 'Invalid test event');
    if (converter !== 'demo') check(['openai', 'groq'].includes(converter) && cfg.live && cfg[converter], 'Converter disabled', 403);
    if (speech !== 'cue') check(cfg.live && cfg.eleven, 'Speech disabled', 403);
    if (speech !== 'cue' || converter !== 'demo') check(body.paid === true, 'Confirm provider use', 403);
    if (reading) validate(reading);
    const target = privateTest ? io.sockets.sockets.get(body.socket) : null;
    if (privateTest) check(target && target.data.digest === user.digest && target.data.role === 'dashboard', 'Invalid private player', 403);
    const provider = privateTest ? 'preview' : 'simulation';
    const result = await accept(db, { owner, recipient: owner, provider }, {
      payment: body.payment ?? randomUUID(), original, amount, asset: body.asset ?? 'diamonds', donor: 'Test donor'
    }, { converter, speech, reading, target: target?.id });
    res.status(202).json(result);
    if (!result.duplicate) {
      queue.update(owner);
      queue.wake(owner);
    }
  });
  app.use((_, res) => res.sendStatus(404));
  app.use((error, req, res, next) => {
    const safe = error instanceof Problem;
    res.status(safe ? error.status : error.status === 413 ? 413 : error.status === 400 ? 400 : 500)
      .json({ error: safe ? error.message : 'Request failed' });
  });
  return {
    http, db, webhook,
    async listen() {
      await new Promise((resolve, reject) => {
        webhook.once('error', reject);
        webhook.listen(cfg.port === 0 ? 0 : cfg.webhookPort, '127.0.0.1', resolve);
      });
      cfg.webhookPort = webhook.address().port;
      await new Promise((resolve, reject) => {
        http.once('error', error => { webhook.close(); reject(error); });
        http.listen(cfg.port, cfg.host, resolve);
      });
      const local = 'http://127.0.0.1:' + http.address().port;
      if (!cfg.port && !cfg.hosted) cfg.origin = local;
      return cfg.port ? cfg.origin : local;
    },
    async close() {
      stopping = true;
      await new Promise(resolve => webhook.close(resolve));
      await queue.stop();
      await io.close();
      await db.close();
    }
  };
}
