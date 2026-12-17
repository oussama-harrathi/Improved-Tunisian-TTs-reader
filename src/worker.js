import { allowed, profile } from './jobs.js';
import { check, Problem } from './config.js';
import { converter } from './derja.js';
import { synthesizer } from './speech.js';
import { cue } from './simulation.js';

export function worker(db, cfg, io, adapters = {}) {
  const convert = adapters.convert || converter(db, cfg, adapters.conversionRequest);
  const speak = adapters.speak || synthesizer(db, cfg, adapters.speechRequest, adapters.speechSocket);
  const active = new Map(), players = new Map(), dirty = new Set(), tasks = new Set();
  const overlays = new Map(), intervals = new Map();
  const startedAt = Date.now();
  function audio(owner) {
    const sockets = overlays.get(owner);
    const count = sockets?.size || 0;
    const ready = players.get(owner)?.size || 0;
    const blocked = [...(sockets || [])].some(s => s.data.blocked);
    return { count, ready, state: ready ? 'ready' : blocked ? 'blocked' : count ? 'connecting' : 'disconnected' };
  }
  // Integrate only the time a queued item actually had a ready overlay. Old pending
  // manual jobs from another process have no reliable split.
  function waiting(owner, received, privateJob) {
    const now = Date.now();
    if (privateJob) return { wait: now - received, overlayWait: 0 };
    const periods = intervals.get(owner) || [];
    if (received < startedAt || (periods.length === 128 && received < periods[0].start))
      return { wait: null, overlayWait: null };
    const wait = periods.reduce((total, { start, end }) =>
      total + Math.max(0, (end ?? now) - Math.max(start, received)), 0);
    return { wait, overlayWait: Math.max(0, now - received - wait) };
  }
  let scanning = false, stopped = false, generating = 0;
  const update = owner => io.to('dashboard:' + owner).emit('update');
  const player = owner => players.get(owner)?.values().next().value;
  const cancel = (owner, reason) => active.get(owner)?.controller.abort(new Problem(reason));

  function wake(owner) {
    if (stopped) return;
    dirty.add(owner);
    if (!scanning) void scan().catch(() => console.error('Queue scan failed'));
  }
  async function scan() {
    scanning = true;
    try {
      while (!stopped && generating < 4 && dirty.size) {
        const owner = dirty.values().next().value;
        dirty.delete(owner);
        if (active.has(owner)) continue;
        const row = await db.one(`SELECT id,payload,received,provider FROM jobs WHERE owner=$1 AND state='pending'` +
          (player(owner) ? '' : " AND provider IN ('preview','ba9chich-cue')") + ' ORDER BY seq LIMIT 1', owner);
        if (!row || stopped) continue;
        const payload = JSON.parse(row.payload);
        const socket = payload.target ? io.sockets.sockets.get(payload.target) : player(owner);
        if (!socket && !payload.target) continue;
        const job = { owner, socket, payload, id: row.id, received: Number(row.received),
          controller: new AbortController(), provider: row.provider };
        active.set(owner, job);
        generating++;
        const task = run(job).catch(() => console.error('Queue persistence failed')).finally(() => {
          active.delete(owner);
          tasks.delete(task);
          update(owner);
          wake(owner);
        });
        tasks.add(task);
      }
    } finally { scanning = false; }
  }

  async function run(job) {
    const { owner, id, socket, received, payload, controller } = job;
    const approved = job.provider === 'ba9chich-approved';
    const linkActive = () => db.one('SELECT owner FROM webhook_links WHERE owner=$1 AND link_id=$2 AND enabled=1',
      owner, payload.linkId);
    const { signal } = controller;
    const elapsed = () => Date.now() - received;
    const metrics = { ...waiting(owner, received, !!payload.target),
      approvalWait: approved ? Math.max(0, received - payload.delivered) : null,
      converter: payload.converter, speech: payload.speech,
      synthetic: payload.speech === 'cue' || (payload.converter === 'demo' && !payload.reading) };
    job.metrics = metrics;
    let released = false;
    function release() {
      if (released) return;
      released = true;
      generating--;
      wake(owner);
    }
    const save = (state, reason = null) => db.one(
      'UPDATE jobs SET state=$1,reason=$2,metrics=$3 WHERE owner=$4 AND id=$5',
      state, reason, JSON.stringify(metrics), owner, id);
    let timer;
    try {
      const claimed = await db.one("UPDATE jobs SET state='working' WHERE owner=$1 AND id=$2 AND state='pending' RETURNING id", owner, id);
      if (!claimed) return;
      check(socket?.connected && socket.data.owner === owner, 'Playback disconnected');
      const p = await profile(db, owner);
      const reason = allowed(p.settings, payload);
      if (reason) return await save('skipped', reason);
      if (approved) {
        check(payload.review && !payload.target && socket.data.role === 'overlay', 'OBS overlay required');
        if (!await linkActive()) return await save('skipped', 'Webhook disabled or replaced');
        p.settings.voice = payload.voice;
      }
      metrics.voice = p.settings.voice;
      metrics.speed = p.settings.speed;
      update(owner);
      signal.throwIfAborted();
      const started = Date.now();
      try {
        if (job.provider === 'ba9chich-cue') {
          check(payload.review && payload.target === socket.id && socket.data.role === 'dashboard' &&
            payload.speech === 'cue', 'Private cue required');
          metrics.source = 'review';
        } else metrics.reading = await convert(owner, payload, p, metrics, signal);
      } finally { metrics.conversion = Date.now() - started; }
      signal.throwIfAborted();
      const latest = await profile(db, owner);
      check(p.version === latest.version, 'Settings changed');
      check(!allowed(latest.settings, { ...payload, reading: metrics.reading }), 'Blocked reading');
      if (approved && !await linkActive()) return await save('skipped', 'Webhook disabled or replaced');
      const done = Promise.withResolvers();
      job.done = done;
      signal.addEventListener('abort', () => done.resolve(false), { once: true });
      const { volume, speed } = p.settings;
      await save('generating');
      update(owner);
      signal.throwIfAborted();
      const speechStart = Date.now();
      const forward = bytes => {
        signal.throwIfAborted();
        check(socket.connected, 'Playback disconnected');
        if (metrics.firstAudio == null) {
          metrics.firstAudio = elapsed();
          metrics.speechFirst = Date.now() - speechStart;
          if (approved) adapters.onDispatch?.(id, socket.data.owner);
          socket.emit('begin', { id, volume, speed, approved, cue: payload.speech === 'cue', original: payload.original,
            reading: metrics.reading, amount: payload.amount, donor: payload.donor });
        }
        socket.emit('chunk', id, bytes);
      };
      try {
        if (job.provider === 'ba9chich-cue') forward(cue());
        else await speak(owner, payload.speech, p.settings, metrics.reading, metrics, signal, forward);
      } finally { metrics.synthesis = Date.now() - speechStart; }
      signal.throwIfAborted();
      socket.emit('end', id);
      release();
      timer = setTimeout(() => cancel(owner, 'Playback timeout'), 90000);
      const finished = await done.promise;
      signal.throwIfAborted();
      check(finished && metrics.playback != null, 'Browser playback failed');
      await save('played');
    } catch (error) {
      const problem = signal.reason || error;
      const reason = problem instanceof Problem ? problem.message : 'Provider or playback failed';
      socket?.emit('stop', id);
      if (!approved && socket?.connected && reason !== 'Skipped') socket.emit('alert', { text: payload.original, reason });
      await save(reason === 'Skipped' ? 'skipped' : 'failed', reason);
    } finally {
      clearTimeout(timer);
      release();
    }
  }

  function attach(socket) {
    const { owner, role } = socket.data;
    const queue = () => players.get(owner);
    if (role === 'overlay') {
      if (!overlays.has(owner)) overlays.set(owner, new Set());
      overlays.get(owner).add(socket);
      update(owner);
      function unready() {
        if (!queue()?.delete(socket)) return;
        if (!queue().size) {
          players.delete(owner);
          intervals.get(owner).at(-1).end = Date.now();
        }
        player(owner)?.emit('active', true);
        wake(owner);
      }
      socket.on('ready', () => {
        if (!socket.connected) return;
        socket.data.blocked = false;
        if (!players.has(owner)) {
          players.set(owner, new Set());
          const periods = intervals.get(owner) || [];
          periods.push({ start: Date.now() });
          if (periods.length > 128) periods.shift();
          intervals.set(owner, periods);
        }
        queue().add(socket);
        socket.emit('active', player(owner) === socket);
        update(owner);
        wake(owner);
      });
      socket.on('blocked', () => {
        socket.data.blocked = true;
        if (active.get(owner)?.socket === socket) cancel(owner, 'Audio blocked. Enable audio in OBS.');
        unready();
        update(owner);
      });
      socket.on('disconnect', () => {
        const group = overlays.get(owner);
        group.delete(socket);
        if (!group.size) overlays.delete(owner);
        unready();
        update(owner);
      });
    }
    socket.on('progress', (id, state) => {
      const job = active.get(owner);
      if (job?.socket !== socket || job.id !== id || !job.done) return;
      if (state === 'playing' && job.metrics.firstAudio != null && job.metrics.playback == null) {
        job.metrics.playback = Date.now() - job.received;
        job.metrics.buffer = job.metrics.playback - job.metrics.firstAudio;
        // A late or repeated browser event must never reopen a terminal job.
        void db.one("UPDATE jobs SET state='playing',metrics=$1 WHERE owner=$2 AND id=$3 AND state='generating'",
          JSON.stringify(job.metrics), owner, id).then(() => update(owner)).catch(() => cancel(owner, 'Playback state failed'));
      }
      if (state === 'ended') {
        if (job.metrics.playback != null) job.metrics.duration = Date.now() - job.received - job.metrics.playback;
        job.done.resolve(true);
      }
      if (state === 'error') cancel(owner, 'Browser playback failed');
    });
    socket.on('disconnect', () => {
      if (active.get(owner)?.socket === socket) cancel(owner, 'Playback disconnected');
    });
  }
  return {
    wake, attach, update, audio, connected: owner => !!player(owner),
    async control(owner, clear) {
      if (clear) await db.all("UPDATE jobs SET state='skipped',reason='Cleared' WHERE owner=$1 AND state='pending'", owner);
      if (active.has(owner)) cancel(owner, 'Skipped');
      else if (!clear) await db.one(`UPDATE jobs SET state='skipped',reason='Skipped'
        WHERE seq=(SELECT seq FROM jobs WHERE owner=$1 AND state='pending' ORDER BY seq LIMIT 1)`, owner);
      update(owner);
    },
    async stop() {
      stopped = true;
      for (const owner of active.keys()) cancel(owner, 'Server stopping');
      await Promise.allSettled(tasks);
    }
  };
}

export function summarize(rows) {
  const groups = new Map();
  for (const row of rows) {
    const m = row.metrics;
    if (!['failed', 'played'].includes(row.state) || !m.speech) continue;
    const text = m.attempts?.at(-1)?.model || m.cachedModel || m.model || m.source || m.converter;
    const audio = m.speech === 'cue' ? 'Local cue' : m.speech;
    const label = [text || (m.synthetic ? 'Simulation' : 'Provider'),
      audio, m.voice, m.speed + '×', m.cached ? 'cached' : 'uncached',
      m.fallback ? 'fallback' : '', row.original?.length <= 100 ? 'short' : 'long',
      m.wait > 100 ? 'queued' : 'idle'].filter(Boolean).join(' · ');
    if (!groups.has(label)) groups.set(label, []);
    groups.get(label).push(row);
  }
  return Array.from(groups, ([label, sample]) => {
    const successes = sample.filter(row => row.state === 'played');
    const percentile = (key, p) => {
      const values = successes.map(row => row.metrics[key]).filter(Number.isFinite).sort((a,b) => a-b);
      if (p === 0.5 && values.length && !(values.length % 2)) {
        return (values[values.length / 2 - 1] + values[values.length / 2]) / 2;
      }
      return values[Math.ceil(values.length * p) - 1] ?? null;
    };
    return { label, count: sample.length, failures: sample.length - successes.length,
      timings: Object.fromEntries(['conversion','firstAudio','playback','wait'].map(k =>
        [k, [percentile(k, .5), percentile(k, .95)]])) };
  });
}
