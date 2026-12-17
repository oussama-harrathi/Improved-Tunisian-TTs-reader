import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PGlite } from '@electric-sql/pglite';
import { database } from '../src/db.js';
import { config } from '../src/config.js';
import { account, accept, profile, recover } from '../src/jobs.js';
import { reserve, usage } from '../src/usage.js';
import { summarize } from '../src/worker.js';

const event = { payment: 'A', amount: 5, asset: 'diamonds', original: 'مرحبا' };
for (const kind of ['SQLite', 'PostgreSQL']) {
  test(kind + ' enforces scoped atomic deduplication, inclusive limits and recovery', async t => {
    const dir = mkdtempSync(join(tmpdir(), 'reader-'));
    const cfg = config({ DATA_DIR: dir });
    let db = await database(cfg, kind === 'PostgreSQL' ? new PGlite() : null);
    t.after(async () => { await db.close(); rmSync(dir, { recursive: true, force: true }); });
    const demo = async (name, min) => {
      const { id } = await account(db, cfg, name, name, min);
      return { owner: id, recipient: id, provider: 'simulation' };
    };
    const g = await demo('Gouba', 10), m = await demo('Makki', 2);
    const rates = { ...cfg, live: true, globalCalls: 2, speechRate: 1, textRate: 0.1 };
    await reserve(db, rates, g.owner, {});
    await reserve(db, rates, g.owner, {}, 15);
    await assert.rejects(reserve(db, rates, m.owner, {}), /budget/);
    assert.equal((await usage(db, g.owner)).characters, 15);
    assert.equal((await accept(db, g, event)).reason, 'Below minimum');
    assert.equal((await accept(db, m, event)).state, 'pending');
    const both = await Promise.all([1, 2].map(() => accept(db, g, { ...event, payment: 'B', amount: 10 })));
    assert.equal(both[0].id, both[1].id);
    assert.ok(both[1].duplicate);
    await assert.rejects(accept(db, { ...g, owner: 'unknown' }, event), /destination/);
    await db.all("UPDATE jobs SET state='playing' WHERE owner=$1", m.owner);
    if (kind === 'SQLite') {
      await db.close();
      db = await database(cfg);
    }
    await recover(db);
    assert.equal((await profile(db, g.owner)).settings.minimum, 10);
    assert.equal((await profile(db, m.owner)).settings.minimum, 2);
    assert.deepEqual((await db.all('SELECT state FROM jobs ORDER BY seq')).map(x => x.state),
      ['skipped', 'failed', 'pending']);
  });
}

test('median and nearest-rank p95 isolate mock, cached, long, queued and failed tests', () => {
  const sample = (playback, metrics, state = 'played', original = 'hi') => ({
    original, state, metrics: { playback, speech: 'model', wait: 0, ...metrics }
  });
  const reports = summarize([sample(100), sample(400), sample(1000, {}, 'failed'), sample(1, { synthetic: true }),
    sample(50, { cached: true }), sample(450, { wait: 300 }), sample(1400, {}, 'played', 'a'.repeat(101))]);
  assert.equal(reports.length, 5);
  assert.deepEqual(reports[0].timings.playback, [250, 400]);
  assert.equal(reports[0].failures, 1);
});
