import { readFileSync, writeFileSync } from 'node:fs';
import { parseEnv } from 'node:util';
import { check, config, Problem } from '../src/config.js';

export function proxyConfig(cfg) {
  const fields = { PUBLIC_ORIGIN: cfg.origin, WEBHOOK_PUBLIC_ORIGIN: cfg.webhookOrigin,
    PORT: cfg.port, WEBHOOK_PORT: cfg.webhookPort };
  return readFileSync(new URL('./Caddyfile', import.meta.url), 'utf8')
    .replace(/__([A-Z_]+)__/g, (_, field) => fields[field]);
}

export function preflight(raw) {
  const [major, minor] = process.versions.node.split('.').map(Number);
  check(major === 24 && minor >= 14, 'Use Node 24.14 or newer in the 24 series');
  const seen = new Set();
  for (const line of raw.split(/\r?\n/)) {
    if (!line || line.startsWith('#')) continue;
    const key = line.split('=')[0];
    check(/^[A-Z][A-Z_0-9]*=[^\s#'"\\]*$/.test(line) && !seen.has(key), 'Invalid or duplicate environment entry');
    seen.add(key);
  }
  const env = parseEnv(raw);
  check(env.NODE_ENV === 'production' && env.PORT && env.WEBHOOK_PORT, 'Production mode and both ports required');
  check(!Object.values(env).some(v => /REPLACE_|PROJECT_REF|ENCODED_PASSWORD|SESSION_POOLER_HOST|\.example\.com/i.test(v)),
    'Replace production placeholders');
  const cfg = config(env);
  check([cfg.origin, cfg.webhookOrigin].every(s => /^https:\/\/(?:[a-z0-9-]+\.)+[a-z]{2,}$/.test(s)),
    'Use two public DNS names with default HTTPS ports');
  check(cfg.names.size === cfg.users.length && cfg.users.length <= 2, 'Map each allowed UUID to Makki or Gouba');
  check(cfg.port >= 1024 && cfg.webhookPort >= 1024, 'Use unprivileged ports');
  check(env.ALLOW_PAID_TESTS === 'yes' || env.ALLOW_PAID_TESTS === 'no', 'Set ALLOW_PAID_TESTS to yes or no');
  check(!env.NODE_OPTIONS && !env.NODE_TLS_REJECT_UNAUTHORIZED && !env.PGSSLMODE, 'Remove runtime and TLS overrides');
  if (env.NODE_EXTRA_CA_CERTS) readFileSync(env.NODE_EXTRA_CA_CERTS);
  return cfg;
}

if (import.meta.main) {
  try {
    const cfg = preflight(readFileSync(process.argv[2], 'utf8'));
    if (process.argv[3]) writeFileSync(process.argv[3], proxyConfig(cfg), { mode: 0o600 });
    console.log('Production checks passed. Paid generation ' + (cfg.live ? 'enabled with confirmation' : 'disabled'));
  } catch (error) {
    console.error(error instanceof Problem ? error.message : 'Preflight failed. Check environment, file permissions and URI syntax.');
    process.exitCode = 1;
  }
}
