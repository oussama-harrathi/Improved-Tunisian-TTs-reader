import test from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { config } from '../src/config.js';
import { database } from '../src/db.js';
import { authorize, overlayLink, signIn, vault } from '../src/auth.js';
import { receive, replaceCredential, disconnect } from '../src/ba9chich.js';

test('hashed sessions, scoped vault, revocation and unverified deliveries', async t => {
  const cfg = { ...config({ APP_KEY: randomBytes(32).toString('hex') }), file: ':memory:' };
  const db = await database(cfg);
  t.after(() => db.close());
  const session = await signIn(db, cfg, { demo: 'Gouba' });
  const { owner } = await authorize(db, cfg, 'dashboard', session);
  const link = await overlayLink(db, cfg, owner);
  const obs = link.split('#')[1];
  assert.equal((await authorize(db, cfg, 'overlay', obs)).owner, owner);
  await assert.rejects(authorize(db, cfg, 'dashboard', obs));
  assert.equal(link, await overlayLink(db, cfg, owner));
  await overlayLink(db, cfg, owner, true);
  await assert.rejects(authorize(db, cfg, 'overlay', obs));
  await replaceCredential(db, cfg, owner, '1', 'first');
  await replaceCredential(db, cfg, owner, '1', 'second');
  const { ciphertext } = await db.one('SELECT ciphertext FROM connections');
  assert.equal(vault(cfg, owner, 'ba9chich').open(ciphertext), 'second');
  assert.throws(() => vault(cfg, 'other', 'ba9chich').open(ciphertext));
  await assert.rejects(receive(db, {}), /disabled/);
  await disconnect(db, owner);
  assert.equal(await db.one('SELECT owner FROM connections'), undefined);
});

test('hosted accounts require verified, allowlisted Supabase identities', async t => {
  assert.throws(() => config({ NODE_ENV: 'production' }));
  const db = await database({ file: ':memory:' });
  t.after(() => db.close());
  const cfg = { hosted: true, users: ['user-id'], voice: 'validvoice' };
  await assert.rejects(signIn(db, cfg, { demo: 'Makki' }));
  const body = { email: 'test@example.org', password: 'example' };
  const auth = id => async () => Response.json({
    user: { id, email: body.email, email_confirmed_at: 'today' }, expires_in: 300
  });
  await assert.rejects(signIn(db, cfg, body, auth('other')));
  const session = await signIn(db, cfg, body, auth('user-id'));
  assert.ok((await authorize(db, cfg, 'dashboard', session)).owner);
  await assert.rejects(authorize(db, { ...cfg, users: [] }, 'dashboard', session), /removed/);
});
