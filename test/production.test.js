import assert from 'node:assert/strict';
import test from 'node:test';
import { randomBytes, randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { preflight, proxyConfig } from '../deploy/preflight.js';

const makki = randomUUID(), gouba = randomUUID();
const env = { NODE_ENV: 'production', PORT: '3000', WEBHOOK_PORT: '3101', PUBLIC_ORIGIN: 'https://studio.test',
  WEBHOOK_PUBLIC_ORIGIN: 'https://payments.test', DATABASE_URL: 'postgresql://reader:password@database.test:5432/postgres',
  ALLOWED_USER_IDS: [makki, gouba].join(','), MAKKI_USER_ID: makki, GOUBA_USER_ID: gouba,
  SUPABASE_URL: 'https://auth.test', SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_test',
  APP_KEY: randomBytes(32).toString('hex'), ALLOW_PAID_TESTS: 'no' };
const check = patch => preflight(Object.entries({ ...env, ...patch }).map(([k,v]) => k + '=' + v).join('\n'));

test('beta preflight refuses placeholders, missing credentials, ambiguous origins and unsafe database settings', () => {
  assert.throws(() => preflight(readFileSync('deploy/production.env.example', 'utf8')));
  for (const key of Object.keys(env)) assert.throws(() => check({ [key]: '' }), key);
  for (const patch of [
    { NODE_ENV: 'development' }, { WEBHOOK_PUBLIC_ORIGIN: env.PUBLIC_ORIGIN }, { SUPABASE_PUBLISHABLE_KEY: 'sb_secret_no' },
    { WEBHOOK_PORT: '3000' }, { DATABASE_URL: env.DATABASE_URL + '?sslmode=disable' },
    { NODE_TLS_REJECT_UNAUTHORIZED: '0' }, { ALLOW_PAID_TESTS: 'yes' }, { MAKKI_USER_ID: gouba }
  ]) assert.throws(() => check(patch));
});

test('production uses only loopback, private proxy origins and disabled providers by default', () => {
  const cfg = check({});
  assert.equal(cfg.host, '127.0.0.1');
  assert.equal(cfg.live, false);
  const proxy = proxyConfig(cfg);
  for (const value of [cfg.origin, cfg.webhookOrigin, '127.0.0.1:3000', '127.0.0.1:3101']) assert.ok(proxy.includes(value));
  for (const key of ['APP_KEY','DATABASE_URL','MAKKI_USER_ID','SUPABASE_PUBLISHABLE_KEY']) assert.ok(!proxy.includes(env[key]));
  assert.equal(check({ ALLOWED_USER_IDS: gouba, MAKKI_USER_ID: '' }).users.length, 1);
});
