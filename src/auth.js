import { createHash, createHmac, randomBytes, createCipheriv, createDecipheriv } from 'node:crypto';
import { check } from './config.js';
import { account } from './jobs.js';

export const hash = value => createHash('sha256').update(value).digest('hex');
const random = () => randomBytes(32).toString('base64url');
const derive = (cfg, purpose) => createHmac('sha256', cfg.key).update(purpose).digest();
const token = (cfg, owner, nonce) => derive(cfg, 'obs/' + owner + '/' + nonce).toString('base64url');

export async function overlayLink(db, cfg, owner, rotate) {
  return db.transaction(async tx => {
    const row = await tx.one('SELECT nonce,digest FROM overlays WHERE owner=$1', owner);
    const nonce = rotate || !row ? random() : row.nonce;
    const secret = token(cfg, owner, nonce);
    const digest = hash(secret);
    if (row?.digest !== digest) {
      await tx.one(`INSERT INTO overlays(owner,nonce,digest) VALUES($1,$2,$3)
        ON CONFLICT(owner) DO UPDATE SET nonce=$2,digest=$3`, owner, nonce, digest);
    }
    return cfg.origin + '/overlay#' + secret;
  });
}

export async function signIn(db, cfg, body, request = fetch) {
  let user, ttl = 8 * 3600;
  if (!cfg.hosted) {
    check(['Gouba', 'Makki'].includes(body.demo), 'Unknown demo', 401);
    user = await account(db, cfg, 'demo:' + body.demo, body.demo, body.demo === 'Gouba' ? 10 : 2);
  } else {
    check(!('demo' in body) && typeof body.email === 'string' && typeof body.password === 'string', 'Sign in required', 401);
    const response = await request(cfg.supabase + '/auth/v1/token?grant_type=password', {
      method: 'POST', signal: AbortSignal.timeout(7000), redirect: 'error',
      headers: { apikey: cfg.publishable, 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: body.email, password: body.password })
    });
    check(response.ok, 'Sign in failed', 401);
    const { user: identity, expires_in } = await response.json();
    check(identity?.email_confirmed_at && cfg.users.includes(identity.id) && Number.isFinite(expires_in) && expires_in > 0,
      'Account is not enabled', 403);
    ttl = Math.min(3600, expires_in);
    const name = cfg.names?.get(identity.id) || identity.email.split('@')[0];
    user = await account(db, cfg, 'supabase:' + identity.id, name, name === 'Gouba' ? 10 : name === 'Makki' ? 2 : 0);
  }
  const session = random();
  await db.one('INSERT INTO sessions(digest,owner,expires) VALUES($1,$2,$3)',
    hash(session), user.id, Date.now() + ttl * 1000);
  return session;
}

export async function authorize(db, cfg, role, secret) {
  check(['dashboard','overlay'].includes(role) && typeof secret === 'string' &&
    /^[\w-]{43}$/.test(secret), 'Unauthorized', 401);
  const digest = hash(secret);
  const row = role === 'dashboard'
    ? await db.one(`SELECT owner,expires,subject FROM sessions JOIN streamers ON id=owner
        WHERE digest=$1 AND expires>$2`, digest, Date.now())
    : await db.one(`SELECT owner,nonce,subject FROM overlays JOIN streamers ON id=owner
        WHERE digest=$1`, digest);
  check(row && (role === 'dashboard' || token(cfg, row.owner, row.nonce) === secret), 'Unauthorized', 401);
  if (cfg.hosted) check(cfg.users.some(id => row.subject === 'supabase:' + id), 'Access removed', 401);
  return { role, digest, owner: row.owner, expires: Number(row.expires) || null };
}

// For a future documented provider adapter only. Bind ciphertext to this account and provider.
export function vault(cfg, owner, provider) {
  const key = derive(cfg, 'credentials/v1');
  const aad = Buffer.from(JSON.stringify([owner, provider]));
  return {
    seal(value) {
      const iv = randomBytes(12);
      const cipher = createCipheriv('aes-256-gcm', key, iv);
      cipher.setAAD(aad);
      const data = Buffer.concat([cipher.update(value, 'utf8'), cipher.final()]);
      return Buffer.concat([iv, cipher.getAuthTag(), data]).toString('base64');
    },
    open(value) {
      const packed = Buffer.from(value, 'base64');
      const cipher = createDecipheriv('aes-256-gcm', key, packed.subarray(0, 12));
      cipher.setAAD(aad);
      cipher.setAuthTag(packed.subarray(12, 28));
      return Buffer.concat([cipher.update(packed.subarray(28)), cipher.final()]).toString();
    }
  };
}
