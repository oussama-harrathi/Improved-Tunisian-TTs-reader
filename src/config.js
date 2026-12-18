import { randomBytes } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';

export const speechModels = ['eleven_v4_turbo', 'eleven_flash_v2_5', 'eleven_multilingual_v2'];
export const defaultVoice = 'mRdG9GYEjJmIzqbYTidv';
export const voicePattern = /^[a-zA-Z0-9_-]{6,80}$/;

export class Problem extends Error {
  constructor(message, status = 400) {
    super(message);
    this.status = status;
  }
}
export function check(value, message = 'Invalid request', status) {
  if (!value) throw new Problem(message, status);
}

export function config(env = process.env) {
  const hosted = env.NODE_ENV === 'production';
  check(!env.NODE_ENV || ['production','development','test'].includes(env.NODE_ENV), 'Invalid NODE_ENV');
  const users = (env.ALLOWED_USER_IDS || '').split(',').map(x => x.trim()).filter(Boolean);
  const names = new Map();
  const live = env.ALLOW_PAID_TESTS === 'yes';
  const number = (name, fallback) => {
    const n = Number(env[name] ?? fallback);
    check(Number.isFinite(n) && n >= 0, 'Invalid ' + name);
    return n;
  };
  const port = number('PORT', 3000);
  check(Number.isInteger(port) && port > 0 && port <= 65535, 'Invalid PORT');
  const webhookPort = number('WEBHOOK_PORT', 3101);
  check(Number.isInteger(webhookPort) && webhookPort > 0 && webhookPort <= 65535 && webhookPort !== port,
    'WEBHOOK_PORT must be a dedicated port');
  const webhookOrigin = env.WEBHOOK_PUBLIC_ORIGIN || '';
  if (webhookOrigin) {
    check(/^https:\/\/[\w.-]+(:\d+)?$/.test(webhookOrigin) && new URL(webhookOrigin).origin === webhookOrigin,
      'Use an HTTPS origin without a path for WEBHOOK_PUBLIC_ORIGIN');
  }
  const origin = hosted ? env.PUBLIC_ORIGIN : 'http://127.0.0.1:' + port;
  let key = env.APP_KEY;
  const dir = env.DATA_DIR || '.data';
  if (hosted) {
    check(/^https:\/\/[a-z0-9.-]+(:\d+)?$/.test(origin) && new URL(origin).origin === origin &&
      webhookOrigin && new URL(webhookOrigin).hostname !== new URL(origin).hostname && env.DATABASE_URL &&
      /^https:\/\/[\w.-]+$/.test(env.SUPABASE_URL) && env.SUPABASE_PUBLISHABLE_KEY && key,
      'Production needs separate HTTPS origins, PostgreSQL, Supabase Auth and APP_KEY');
    const db = new URL(env.DATABASE_URL);
    check(['postgres:', 'postgresql:'].includes(db.protocol) && db.hostname && db.username && db.password &&
      db.pathname.length > 1 && !db.search && !db.hash && db.port !== '6543' && env.NODE_TLS_REJECT_UNAUTHORIZED !== '0',
      'Use a direct or session PostgreSQL URI with credentials and no query overrides. Verified TLS is required.');
    check(users.length && new Set(users).size === users.length && users.every(id =>
      /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(id)), 'Set unique Supabase UUIDs in ALLOWED_USER_IDS');
    for (const name of ['Makki','Gouba']) {
      const id = env[name.toUpperCase() + '_USER_ID'];
      if (id) {
        check(users.includes(id) && !names.has(id), 'Each streamer needs a separate allowlisted UUID');
        names.set(id, name);
      }
    }
    check(!/^([0-9a-f])\1+$/i.test(key) && /^sb_publishable_[a-zA-Z0-9_-]+$/.test(env.SUPABASE_PUBLISHABLE_KEY),
      'Use a random APP_KEY and a publishable Auth key');
    check(!env.ALLOW_PAID_TESTS || ['yes','no'].includes(env.ALLOW_PAID_TESTS), 'Invalid paid mode');
    if (live) check(env.OPENAI_API_KEY && env.ELEVENLABS_API_KEY && env.ELEVENLABS_VOICE_ID &&
      ['MAX_TEXT_USD_PER_CALL','MAX_SPEECH_USD_PER_1K','DAILY_CALLS','DAILY_CHARACTERS','GLOBAL_DAILY_CALLS',
        'GLOBAL_DAILY_USD'].every(k => number(k, 0) > 0),
      'Paid mode requires provider keys, voice, positive estimates and explicit budget limits');
  } else if (!key) {
    mkdirSync(dir, { recursive: true });
    const file = join(dir, 'app.key');
    if (!existsSync(file)) writeFileSync(file, randomBytes(32).toString('hex'), { mode: 0o600, flag: 'wx' });
    key = readFileSync(file, 'utf8').trim();
  }
  check(/^[0-9a-f]{64}$/i.test(key), 'APP_KEY must be 32 random bytes in hex');
  const voice = env.ELEVENLABS_VOICE_ID || defaultVoice;
  check(voicePattern.test(voice), 'Invalid voice');
  return {
    hosted, live, port, origin, webhookOrigin, webhookPort, host: '127.0.0.1',
    key: Buffer.from(key, 'hex'), file: join(dir, 'reader.sqlite'), database: hosted && env.DATABASE_URL,
    supabase: env.SUPABASE_URL, publishable: env.SUPABASE_PUBLISHABLE_KEY,
    users, names,
    voice, openaiModel: env.OPENAI_MODEL || 'gpt-5.4-mini', fallback: env.GROQ_FALLBACK === 'yes',
    openai: live && env.OPENAI_API_KEY, groq: live && env.GROQ_API_KEY,
    eleven: live && env.ELEVENLABS_API_KEY, timeout: 10000, speechTimeout: 25000,
    calls: number('DAILY_CALLS', 30), chars: number('DAILY_CHARACTERS', 3000),
    globalCalls: number('GLOBAL_DAILY_CALLS', 120), dollars: number('GLOBAL_DAILY_USD', 2),
    // Operator supplied upper estimates per request and per 1,000 characters.
    textRate: number('MAX_TEXT_USD_PER_CALL', 0), speechRate: number('MAX_SPEECH_USD_PER_1K', 0)
  };
}
