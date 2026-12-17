import { randomUUID } from 'node:crypto';
import { check, speechModels, voicePattern } from './config.js';

const normalized = text => text.normalize('NFKD').replace(/[\p{M}\p{Cf}ـ]/gu, '').toLowerCase();
const diamondAssets = new Set(['diamond', 'diamondstnd']);
export const isDiamond = asset => diamondAssets.has(asset.trim().toLowerCase());

export function allowed(settings, event) {
  if (!settings.enabled) return 'TTS disabled';
  if (event.review) {
    if (!isDiamond(event.asset)) return 'Unsupported asset';
    if (event.amount <= 0) return 'Amount must be positive';
    if (event.amount > 1e8 || event.original.length > 350) return 'Outside preview limits';
  } else if (!/^diamonds?$/i.test(event.asset)) return 'Other asset';
  if ((event.amountFloor ?? event.amount) < settings.minimum) return 'Below minimum';
  if (!/[\p{L}\p{N}]/u.test(event.original)) return 'No message';
  const content = normalized([event.original, event.reading, event.donor].join(' '));
  if (settings.blocked.some(word => content.includes(normalized(word)))) return 'Blocked';
  if (/[<>\[\]{}\x00-\x1f\u202a-\u202e]/u.test(event.original)) return 'Unsafe text';
  return null;
}

// Supply defaults when reading existing accounts without rewriting their settings.
const donationDefaults = { donationConverter: 'openai', donationSpeech: 'eleven_v4_turbo' };

export function options(cfg, values = {}) {
  const s = {
    minimum: 0, voice: cfg.voice, speed: 1, volume: 0.8, enabled: true, blocked: [],
    nicknames: { bro: 'برو' }, ...donationDefaults, ...values
  };
  check(['openai', 'groq'].includes(s.donationConverter) && speechModels.includes(s.donationSpeech),
    'Invalid donation models');
  check(Number.isSafeInteger(s.minimum) && s.minimum >= 0 && s.minimum <= 1e6 &&
    typeof s.voice === 'string' && voicePattern.test(s.voice) && typeof s.enabled === 'boolean' &&
    Number.isFinite(s.speed) && s.speed >= 0.7 && s.speed <= 1.2 &&
    Number.isFinite(s.volume) && s.volume >= 0 && s.volume <= 1, 'Invalid playback settings');
  check(Array.isArray(s.blocked) && s.blocked.length <= 60 &&
    s.blocked.every(x => typeof x === 'string' && x.length <= 40 && normalized(x).trim()), 'Invalid blocked words');
  check(s.nicknames && typeof s.nicknames === 'object' && !Array.isArray(s.nicknames) &&
    Object.keys(s.nicknames).length <= 30 && Object.entries(s.nicknames).every(([k, v]) =>
      /^[\p{L}\d_-]{1,24}$/u.test(k) && typeof v === 'string' && /^[\p{L}\p{M} \d_-]{1,40}$/u.test(v) && v.trim()),
    'Invalid nickname corrections');
  return s;
}

export async function account(db, cfg, subject, name, minimum = 0) {
  await db.one(`INSERT INTO streamers (id,subject,name,settings) VALUES ($1,$2,$3,$4)
    ON CONFLICT(subject) DO NOTHING`, randomUUID(), subject, name, JSON.stringify(options(cfg, { minimum })));
  return db.one('SELECT id,name FROM streamers WHERE subject=$1', subject);
}

export async function profile(db, owner) {
  const row = await db.one('SELECT name,settings,version FROM streamers WHERE id=$1', owner);
  check(row, 'Unknown destination', 404);
  return { ...row, settings: { ...donationDefaults, ...JSON.parse(row.settings) } };
}

// Only a trusted adapter supplies recipient and owner. No request fields are spread into the job.
export function accept(db, destination, event, test = {}) {
  return db.transaction(tx => enqueue(tx, destination, event, test));
}

export async function enqueue(tx, { owner, provider, recipient }, event, test) {
  const { payment, amount, asset, original = '', donor = 'Anonymous' } = event;
  check(typeof payment === 'string' && /^[\w:.-]{1,100}$/.test(payment) &&
    Number.isFinite(amount) && amount >= 0 && amount <= 1e8 &&
    typeof asset === 'string' && /^[a-zA-Z]{1,20}$/.test(asset) &&
    typeof original === 'string' && original.length <= 350 &&
    typeof donor === 'string' && donor.length <= 64 && typeof recipient === 'string' && recipient.length,
    'Invalid donation');
  const { converter = 'demo', speech = 'cue', reading = '', target = null } = test;
  check(['demo', 'openai', 'groq'].includes(converter) && ['cue', ...speechModels].includes(speech) &&
    typeof reading === 'string' && reading.length <= 700, 'Invalid test settings');
  const approved = provider === 'ba9chich-approved';
  const review = approved || provider === 'ba9chich-cue';
  if (approved) check(!target && !reading && test.linkId && converter !== 'demo' && speech !== 'cue',
    'Donation approval required', 403);
  else if (review) check(target && converter === 'demo' && speech === 'cue' && !reading, 'Private cue required');
  const payload = { amount, asset, original, donor, converter, speech, reading, target,
    ...(review ? { review: true, amountFloor: event.amountFloor } : {}),
    ...(approved ? { linkId: test.linkId, voice: test.voice, delivered: test.delivered } : {}) };
  const { settings } = await profile(tx, owner);
  const reason = allowed(settings, payload);
  if (review) {
    check(!reason, reason, 409);
    check(await tx.one('SELECT owner FROM webhook_links WHERE owner=$1 AND enabled=1', owner),
      'Webhook disabled', 409);
  }
  const existing = async () => {
    const row = await tx.one('SELECT id,state,owner FROM jobs WHERE provider=$1 AND recipient=$2 AND payment=$3',
      provider, recipient, payment);
    if (!row) return null;
    check(row.owner === owner, 'Recipient mismatch', 403);
    return { id: row.id, state: row.state, duplicate: true };
  };
  const previous = await existing();
  if (previous) return previous;
  const count = await tx.one("SELECT count(*) AS n FROM jobs WHERE owner=$1 AND state='pending'", owner);
  check(Number(count.n) < 40, 'Queue full', 429);
  const result = await tx.one(`INSERT INTO jobs(id,owner,provider,recipient,payment,received,payload,state,reason)
    VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9) ON CONFLICT(provider,recipient,payment) DO NOTHING RETURNING id,state`,
  randomUUID(), owner, provider, recipient, payment, Date.now(), JSON.stringify(payload), reason ? 'skipped' : 'pending', reason);
  return result ? { ...result, reason } : existing();
}
export async function recover(db) {
  await db.all(`UPDATE jobs SET state='failed', reason='Interrupted by restart'
    WHERE state IN ('working','generating','playing')
    OR (state='pending' AND provider IN ('preview','ba9chich-cue','ba9chich-approved'))`);
  await db.all("DELETE FROM sessions WHERE expires <= $1", Date.now());
}
