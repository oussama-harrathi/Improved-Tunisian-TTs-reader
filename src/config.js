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
    check(/^https:\/\/[\w.-]+(:\d+)?$/.test(origin) && env.DATABASE_URL &&
      /^https:\/\/[\w.-]+$/.test(env.SUPABASE_URL) && env.SUPABASE_PUBLISHABLE_KEY && key,
      'Production needs HTTPS origin, PostgreSQL, Supabase Auth and APP_KEY');
    const db = new URL(env.DATABASE_URL);
    check(['postgres:', 'postgresql:'].includes(db.protocol) &&
      ![...db.searchParams.keys()].some(k => k.startsWith('ssl')),
      'Use a PostgreSQL connection URI without SSL query overrides. TLS is enforced by the backend.');
    check(env.ALLOWED_USER_IDS?.trim(), 'Set ALLOWED_USER_IDS before enabling hosted login');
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
    hosted, live, port, origin, webhookOrigin, webhookPort, host: hosted ? '0.0.0.0' : '127.0.0.1',
    key: Buffer.from(key, 'hex'), file: join(dir, 'reader.sqlite'), database: hosted && env.DATABASE_URL,
    supabase: env.SUPABASE_URL, publishable: env.SUPABASE_PUBLISHABLE_KEY,
    users: (env.ALLOWED_USER_IDS || '').split(',').map(x => x.trim()).filter(Boolean),
    voice, openaiModel: env.OPENAI_MODEL || 'gpt-5.4-mini', fallback: env.GROQ_FALLBACK === 'yes',
    openai: live && env.OPENAI_API_KEY, groq: live && env.GROQ_API_KEY,
    eleven: live && env.ELEVENLABS_API_KEY, timeout: 10000, speechTimeout: 25000,
    calls: number('DAILY_CALLS', 30), chars: number('DAILY_CHARACTERS', 3000),
    globalCalls: number('GLOBAL_DAILY_CALLS', 120), dollars: number('GLOBAL_DAILY_USD', 2),
    // Operator supplied upper estimates per request and per 1,000 characters.
    textRate: number('MAX_TEXT_USD_PER_CALL', 0), speechRate: number('MAX_SPEECH_USD_PER_1K', 0)
  };
}
