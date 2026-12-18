import { randomBytes, randomUUID } from 'node:crypto';
import { check, Problem } from './config.js';
import { accept, allowed, enqueue, isDiamond, profile } from './jobs.js';
import { hash, vault } from './auth.js';

const provider = 'ba9chich';
const purpose = 'ba9chich-webhook';
export const path = '/webhooks/ba9chich/';

export async function manage(db, cfg, owner, action) {
  return db.transaction(async tx => {
    const link = await tx.one('SELECT * FROM webhook_links WHERE owner=$1', owner);
    const store = vault(cfg, owner, purpose);
    const origin = cfg.webhookOrigin || 'http://127.0.0.1:' + cfg.webhookPort;
    if (action === 'create' || action === 'rotate') {
      check(action === 'create' ? !link : link, 'Refresh the connection status', 409);
      const token = randomBytes(32).toString('base64url');
      await tx.one(`INSERT INTO webhook_links(owner,link_id,digest,sealed,enabled) VALUES($1,$2,$3,$4,1)
        ON CONFLICT(owner) DO UPDATE SET link_id=$2,digest=$3,sealed=$4,enabled=1`,
      owner, randomUUID(), hash(token), store.seal(token));
      return { url: origin + path + token };
    }
    check(link, 'No webhook URL', 409);
    if (action === 'copy') return { url: origin + path + store.open(link.sealed) };
    check(['enable', 'disable'].includes(action), 'Invalid webhook action');
    await tx.one('UPDATE webhook_links SET enabled=$1 WHERE owner=$2', action === 'enable' ? 1 : 0, owner);
    return {};
  });
}

export async function disconnect(db, owner) {
  await db.transaction(async tx => {
    await tx.one('DELETE FROM webhook_links WHERE owner=$1', owner);
    await tx.one("DELETE FROM connections WHERE owner=$1 AND provider='ba9chich'", owner);
  });
}

// Reserved for a future documented enrollment contract. A URL is never proof of identity.
export async function replaceCredential(db, cfg, owner, recipient, secret) {
  const sealed = vault(cfg, owner, provider).seal(secret);
  await db.one(`INSERT INTO connections(owner,provider,recipient,ciphertext) VALUES($1,'ba9chich',$2,$3)
    ON CONFLICT(owner,provider) DO UPDATE SET recipient=$2,ciphertext=$3`, owner, recipient, sealed);
}

// Syntax hints only. Never return the value, prefix or decoded bytes.
function encoding(value) {
  const part = value.trim().replace(/^(?:sha\d+|v\d+)=/i, '');
  if (/^(?:[a-f0-9]{2}){8,}$/i.test(part)) return 'hex';
  if (part.length >= 16 && /^[a-zA-Z0-9+/]+={0,2}$/.test(part) &&
      Buffer.from(part, 'base64').toString('base64') === part) return 'Base64';
  if (part.length >= 16 && /[-_]/.test(part) && /^[a-zA-Z0-9_-]+$/.test(part) &&
      Buffer.from(part, 'base64url').toString('base64url') === part) return 'Base64url';
  return 'unknown';
}

export function verifyDelivery({ owner, raw, rawHeaders = [], token }) {
  const signatures = [];
  let timestamp = false;
  for (let i = 0; i < rawHeaders.length; i += 2) {
    const name = rawHeaders[i];
    if (/timestamp|(?:^|[-_])(?:time|date)$/i.test(name)) timestamp = true;
    if (!/signature|hmac|(?:^|[-_])sig(?:$|[-_])/i.test(name)) continue;
    // Header names are untrusted too. Exclude opaque credential-like strings.
    const safe = /^[a-z0-9_-]{1,96}$/i.test(name) && !name.includes(token) &&
      !/sk-|gsk_|[a-z0-9]{32}/i.test(name);
    signatures.push({ name: safe ? name : '[redacted]', encoding: encoding(rawHeaders[i + 1]) });
  }
  return { verified: false, signatures, timestamp };
}

const numeric = Symbol('JSON number');
// Only fixed field names, expected types and shape labels may reach diagnostics.
export class PaymentValidationError extends Problem {
  constructor(field, expected, value) {
    super('Invalid payment', 400);
    const type = value === undefined ? 'missing' : value === null ? 'null' :
      Array.isArray(value) ? 'array' : value?.[numeric] !== undefined ? 'number' : typeof value;
    this.diagnostic = { field, expected, type };
  }
}

function requireField(condition, field, expected, value) {
  if (!condition) throw new PaymentValidationError(field, expected, value);
}

const isObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);

function assetName(asset) {
  const nested = isObject(asset);
  const name = nested ? asset.name : asset;
  requireField(typeof name === 'string' && name.length <= 100,
    nested ? 'asset.name' : 'asset', 'string up to 100 characters', name);
  return name.trim();
}

function numberSource(key, value, context) {
  if (typeof value !== 'number' || !['paymentID', 'amount'].includes(key)) return value;
  return { [numeric]: value, source: context.source };
}

// Compare decimal input to integer thresholds without rounding 9.999999999999999999 up to 10.
function decimal(field, name) {
  const n = field?.[numeric];
  requireField(Number.isFinite(n) && field.source.length <= 128, name, 'finite number', field);
  const [base, exponent = '0'] = field.source.replace(/^-/, '').split(/e/i);
  const [integer, fraction = ''] = base.split('.');
  const digits = integer + fraction;
  const point = integer.length + Number(exponent);
  const whole = !/[1-9]/.test(digits.slice(Math.max(0, point)));
  requireField(n !== 0 || !/[1-9]/.test(digits), name, 'representable number', field);
  const floor = whole ? n : Number(digits.slice(0, Math.max(0, point)) || '0');
  return { n, whole, floor };
}

function payment(raw, token) {
  let data;
  try {
    data = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(raw), numberSource);
  } catch { throw new PaymentValidationError('body', 'valid UTF-8 JSON'); }
  requireField(isObject(data), 'body', 'object', data);
  const id = decimal(data.paymentID, 'paymentID');
  requireField(id.whole && Number.isSafeInteger(id.n), 'paymentID', 'safe integer', data.paymentID);
  const amount = decimal(data.amount, 'amount');
  const asset = assetName(data.asset);
  const { message, donor } = data;
  const optionalText = value => value == null || typeof value === 'string';
  requireField(optionalText(message), 'message', 'string or null', message);
  requireField(donor === undefined || isObject(donor), 'donor', 'object', donor);
  requireField(optionalText(donor?.username), 'donor.username', 'string or null', donor?.username);
  requireField(optionalText(donor?.fullname), 'donor.fullname', 'string or null', donor?.fullname);
  const username = donor?.username?.trim() || 'Anonymous';
  requireField(username.length <= 64, 'donor.username', 'up to 64 characters', username);
  const redact = text => text.replaceAll(token, '[redacted]').replace(/\/webhooks\/ba9chich\/[\w-]+/g, '[redacted]');
  return {
    // The sign is part of the payment identity and says nothing about authenticity or simulation.
    payment: Object.is(id.n, -0) ? '-0' : String(id.n),
    amount: amount.n, amountText: data.amount.source, amountFloor: amount.floor,
    asset: redact(asset), original: redact(message ?? ''), donor: redact(username), review: true
  };
}

// A single transaction resolves the active link and commits an immutable first receipt.
// The public receiver has no reference to the worker or any AI/speech adapter.
export async function receive(db, { token, raw, rawHeaders }, cfg) {
  check(token && raw, 'Legacy webhook disabled', 503);
  return db.transaction(async tx => {
    const link = await tx.one(`SELECT owner,link_id,subject FROM webhook_links JOIN streamers ON owner=id
      WHERE digest=$1 AND enabled=1`, hash(token));
    check(link && (!cfg.hosted || cfg.users.some(id => link.subject === 'supabase:' + id)), 'Unavailable', 404);
    const { owner } = link;
    const event = payment(raw, token);
    const verification = verifyDelivery({ owner, raw, rawHeaders, token });
    const { settings } = await profile(tx, owner);
    const now = Date.now();
    const first = await tx.one(`INSERT INTO webhook_receipts(id,provider,owner,payment,received,payload,reason)
      VALUES($1,$2,$3,$4,$5,$6,$7) ON CONFLICT(provider,owner,payment) DO NOTHING RETURNING id`,
    randomUUID(), provider, owner, event.payment, now, JSON.stringify(event), allowed(settings, event));
    const receipt = first || await tx.one(`SELECT id FROM webhook_receipts
      WHERE provider=$1 AND owner=$2 AND payment=$3`, provider, owner, event.payment);
    const delivery = randomUUID();
    await tx.one(`INSERT INTO webhook_deliveries(id,owner,link_id,receipt,received,duplicate,signature_hint)
      VALUES($1,$2,$3,$4,$5,$6,$7)`, delivery, owner, link.link_id, receipt.id, now,
    first ? 0 : 1, verification.signatures.length ? 1 : 0);
    await tx.one('INSERT INTO webhook_diagnostics(delivery,metadata) VALUES($1,$2)',
      delivery, JSON.stringify(verification));
    return owner;
  });
}

function providerIssue(cfg, settings) {
  if (cfg.hosted && !cfg.live) return 'Paid playback is off. Ask the administrator to enable it after setup.';
  if (!cfg.live) return 'Provider use is disabled. Start the off-air test or enable providers on the server.';
  if (!cfg[settings.donationConverter]) return 'Selected converter unavailable. Check Voice & filters.';
  if (!cfg.eleven) return 'Set ELEVENLABS_API_KEY privately and restart Sout.';
  if (!(cfg.textRate > 0 && cfg.speechRate > 0)) return 'Set both provider cost estimates before approval.';
  return null;
}

function receiptReason(row, event, currentReason) {
  // Reclassify legacy diamond receipts without rewriting the original record.
  return row.reason === 'Unsupported asset' && isDiamond(event.asset) ? currentReason : row.reason;
}

export async function inbox(db, cfg, owner, before) {
  check(before === undefined || (typeof before === 'string' && /^[a-f0-9-]{36}$/.test(before)), 'Invalid delivery cursor');
  return db.transaction(async tx => {
    const link = await tx.one('SELECT link_id,enabled FROM webhook_links WHERE owner=$1', owner);
    const { settings, version } = await profile(tx, owner);
    // Keep Studio's latest receipt live even while browsing older pages in the dialog.
    const page = before ? ` AND (d.seq=(SELECT MAX(seq) FROM webhook_deliveries WHERE owner=$1)
      OR d.seq < (SELECT seq FROM webhook_deliveries WHERE owner=$1 AND id=$2))` : '';
    const rows = await tx.all(`SELECT d.id,d.link_id,d.received,d.duplicate,d.signature_hint,
      r.id AS receipt,r.payment,r.payload,r.reason,j.state AS cue_state,h.metadata,
      a.state AS obs_state,a.reason AS obs_reason
      FROM webhook_deliveries d JOIN webhook_receipts r ON r.id=d.receipt AND r.owner=d.owner
      LEFT JOIN webhook_diagnostics h ON h.delivery=d.id
      LEFT JOIN jobs j ON j.owner=d.owner AND j.provider='ba9chich-cue' AND j.recipient=d.owner AND j.payment=r.payment
      LEFT JOIN jobs a ON a.owner=d.owner AND a.provider='ba9chich-approved' AND a.recipient=d.owner AND a.payment=r.payment
      WHERE d.owner=$1` + page + ' ORDER BY d.seq DESC LIMIT 22', owner, ...(before ? [before] : []));
    const events = rows.map(row => {
      const event = JSON.parse(row.payload);
      const currentReason = allowed(settings, event);
      const reason = receiptReason(row, event, currentReason);
      const eligible = !!link?.enabled && !row.duplicate && !reason && !currentReason;
      const current = link?.link_id === row.link_id;
      return {
        id: row.id, receipt: row.receipt, current,
        received: Number(row.received), paymentID: row.payment, amount: event.amountText, asset: event.asset,
        message: event.original, donor: event.donor === 'Anonymous' ? 'Anonymous' : Array.from(event.donor)[0] + '•••',
        verified: false, signatureHint: !!row.signature_hint, diagnostics: row.metadata ? JSON.parse(row.metadata) : null,
        status: row.duplicate ? 'Duplicated' : reason ? 'Skipped' : 'Accepted for review',
        reason, currentReason, cue: row.cue_state,
        eligible: eligible && !row.cue_state,
        canApprove: eligible && current && !row.obs_state,
        playback: row.obs_state ? { state: row.obs_state, reason: row.obs_reason } : null
      };
    });
    const latest = before ? events.shift() : undefined;
    return { created: !!link, enabled: !!link?.enabled, local: !cfg.webhookOrigin,
      latest, events: events.slice(0, 20), next: events.length > 20 ? events[19].id : null,
      approval: { version, converter: settings.donationConverter, speech: settings.donationSpeech,
        voice: settings.voice, issue: providerIssue(cfg, settings) } };
  });
}

// Only the authenticated dashboard can authorize this transition. The queue key is the
// original signed payment ID scoped to the owner, independent of delivery retries or URL changes.
export async function approve(db, cfg, owner, receipt, version) {
  check(typeof receipt === 'string' && receipt.length === 36 && Number.isSafeInteger(version),
    'Refresh the inbox and confirm the payment again');
  return db.transaction(async tx => {
    const row = await tx.one(`SELECT r.payload,r.reason,r.received,d.link_id FROM webhook_receipts r
      JOIN webhook_deliveries d ON d.receipt=r.id AND d.owner=r.owner AND d.duplicate=0
      WHERE r.owner=$1 AND r.id=$2 AND r.provider='ba9chich'`, owner, receipt);
    check(row, 'Unknown payment', 404);
    const link = await tx.one('SELECT link_id FROM webhook_links WHERE owner=$1 AND enabled=1', owner);
    check(link?.link_id === row.link_id, 'Webhook disabled or replaced', 409);
    const p = await profile(tx, owner);
    check(version === p.version, 'Settings changed. Refresh and confirm again.', 409);
    const issue = providerIssue(cfg, p.settings);
    check(!issue, issue, 403);
    const event = JSON.parse(row.payload);
    const reason = receiptReason(row, event, allowed(p.settings, event));
    check(!reason, reason, 409);
    return enqueue(tx, { owner, provider: 'ba9chich-approved', recipient: owner },
      { ...event, asset: event.asset.trim() }, {
        converter: p.settings.donationConverter, speech: p.settings.donationSpeech,
        voice: p.settings.voice, linkId: row.link_id, delivered: Number(row.received)
      });
  });
}

// A separate payment namespace makes the one private chime idempotent even after rotation.
export async function review(db, owner, receipt, target) {
  check(typeof receipt === 'string' && receipt.length === 36);
  const row = await db.one('SELECT payload,reason FROM webhook_receipts WHERE id=$1 AND owner=$2', receipt, owner);
  check(row, 'Unknown payment', 404);
  const event = JSON.parse(row.payload);
  check(!row.reason || (row.reason === 'Unsupported asset' && isDiamond(event.asset)), row.reason, 409);
  return accept(db, { owner, provider: 'ba9chich-cue', recipient: owner },
    { ...event, asset: event.asset.trim() }, { target, converter: 'demo', speech: 'cue' });
}
