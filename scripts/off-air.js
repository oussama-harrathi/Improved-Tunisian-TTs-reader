import { randomBytes, randomInt } from 'node:crypto';
import { spawn } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { parseEnv } from 'node:util';
import { DatabaseSync } from 'node:sqlite';
import { check, config } from '../src/config.js';
import { database } from '../src/db.js';
import { account, options } from '../src/jobs.js';
import { manage } from '../src/ba9chich.js';
import { createReader } from '../src/server.js';
import { submit } from './test-delivery.js';
import { reserveOffAir } from './off-air-budget.js';

const source = fileURLToPath(new URL('../.data/webhook-test/reader.sqlite', import.meta.url));

// No sessions, routing secrets, provider credentials or historical jobs from the normal database.
function savedProfile(file) {
  if (!file || !existsSync(file)) return null;
  const db = new DatabaseSync(file, { readOnly: true });
  try {
    const row = db.prepare("SELECT settings FROM streamers WHERE subject='demo:Makki'").get();
    return row && JSON.parse(row.settings);
  } finally { db.close(); }
}

export async function launch(env, file = source, adapters = {}, budgetFile) {
  check(env.NODE_ENV !== 'production', 'Local use only');
  // This dedicated process permits only individually confirmed synthetic approvals.
  // Do not import .env ports, host, datastore, app key, fallback or public URLs.
  const keys = ['OPENAI_API_KEY', 'OPENAI_MODEL', 'GROQ_API_KEY', 'ELEVENLABS_API_KEY',
    'ELEVENLABS_VOICE_ID', 'MAX_TEXT_USD_PER_CALL', 'MAX_SPEECH_USD_PER_1K',
    'DAILY_CALLS', 'DAILY_CHARACTERS', 'GLOBAL_DAILY_CALLS', 'GLOBAL_DAILY_USD'];
  const cfg = config({ ...Object.fromEntries(keys.map(k => [k, env[k]])),
    APP_KEY: randomBytes(32).toString('hex'), ALLOW_PAID_TESTS: 'yes' });
  cfg.port = 0;
  cfg.file = ':memory:';
  if (budgetFile) cfg.reserveOffAir = reserveOffAir(cfg, budgetFile, file);
  const saved = savedProfile(file);
  const settings = options(cfg, saved || { minimum: 2 });
  const db = await database(cfg);
  const { id: owner } = await account(db, cfg, 'demo:Makki', 'Makki');
  await account(db, cfg, 'demo:Gouba', 'Gouba', 10);
  await db.one('UPDATE streamers SET settings=$1 WHERE id=$2', JSON.stringify(settings), owner);
  const dispatched = [];
  let number = randomInt(10, 100), current, sending = false, closing = false;
  const guide = {
    owner,
    async deliver() {
      check(!sending && !closing, 'Test already in progress', 409);
      sending = true;
      try {
        if (current) {
          const previous = await db.one("SELECT state FROM jobs WHERE owner=$1 AND provider='ba9chich-approved' AND payment=$2",
            owner, current.payment);
          check(current.reason || ['failed', 'skipped', 'played'].includes(previous?.state),
            'Finish the pending donation first', 409);
        }
        const { url } = await manage(db, cfg, owner, 'copy');
        const delivery = await submit(url, cfg.webhookPort, number++);
        check(delivery.result === 200, 'Local receiver did not accept the test', 503);
        const payment = String(delivery.paymentID);
        const row = await db.one("SELECT id,reason,payload FROM webhook_receipts WHERE owner=$1 AND payment=$2 AND provider='ba9chich'",
          owner, payment);
        check(row && JSON.parse(row.payload).original === delivery.message, 'Delivery mismatch', 409);
        current = { receipt: row.id, payment, reason: row.reason };
        return { payment };
      } finally { sending = false; }
    },
    confirm(body, audio) {
      check(!closing && current && current.receipt === body.receipt && body.offAirConsent === true,
        'Confirm charges for the current synthetic payment', 403);
      check(audio.count === 1 && audio.ready === 1, 'Keep exactly one ready OBS source', 409);
    },
    async status() {
      const report = { saved: !!saved, payment: current?.payment };
      if (!current) return report;
      const jobs = await db.all("SELECT id,owner FROM jobs WHERE provider='ba9chich-approved' AND payment=$1", current.payment);
      const sent = dispatched.filter(event => jobs.some(j => j.id === event.id));
      return { ...report, jobs: jobs.length, sends: sent.length,
        isolated: jobs.every(j => j.owner === owner) && sent.every(event => event.owner === owner) };
    },
    close() {
      if (!closing) {
        closing = true;
        return reader.close();
      }
    }
  };
  const reader = await createReader(cfg, { ...adapters, db, guide,
    onDispatch: (id, destination) => dispatched.push({ id, owner: destination }) });
  const origin = await reader.listen();
  await manage(db, cfg, owner, 'create');
  return { origin, close: guide.close };
}

async function main() {
  if (process.argv[2] === '--smoke') {
    const test = await launch({}, null);
    try {
      const info = await (await fetch(test.origin + '/api/info')).json();
      check(info.offAir && info.demo);
      console.log('Isolated launcher OK');
    } finally { await test.close(); }
    return;
  }
  const path = new URL('../.env', import.meta.url);
  const env = existsSync(path) ? parseEnv(readFileSync(path, 'utf8')) : {};
  check(process.env.NODE_ENV !== 'production', 'Local use only');
  const test = await launch(env, source, {}, fileURLToPath(new URL('../.tools/off-air-budget.sqlite', import.meta.url)));
  process.once('SIGINT', test.close);
  process.once('SIGTERM', test.close);
  console.log('Sout off-air test', test.origin, '· Choose Makki. Ctrl+C ends this instance.');
  const open = spawn('rundll32.exe', ['url.dll,FileProtocolHandler', test.origin], {
    windowsHide: true, stdio: 'ignore', env: { ...process.env, NODE_OPTIONS: '' }
  });
  open.on('error', () => console.log('Open the loopback address above in your browser.'));
  open.unref();
}

if (import.meta.main) main().catch(() => {
  console.error('Cannot start the off-air test. Check the local .env, saved settings and Node 24 installation.');
  process.exitCode = 1;
});
