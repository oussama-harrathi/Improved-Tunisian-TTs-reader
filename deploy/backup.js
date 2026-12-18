import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { parseEnv } from 'node:util';

// No credentials in arguments, output or service logs.
try {
  const env = parseEnv(readFileSync('/etc/sout/production.env', 'utf8'));
  const url = new URL(env.DATABASE_URL);
  const result = spawnSync('/usr/bin/pg_dump', ['-Fc', '--schema=reader', '--no-password', '-f', process.argv[2]], {
    env: { PATH: '/usr/bin:/bin', PGSSLMODE: 'verify-full', PGCONNECT_TIMEOUT: '10',
      PGSSLROOTCERT: env.NODE_EXTRA_CA_CERTS || '/etc/ssl/certs/ca-certificates.crt',
      PGHOST: url.hostname, PGPORT: url.port || '5432', PGDATABASE: decodeURIComponent(url.pathname.slice(1)),
      PGUSER: decodeURIComponent(url.username), PGPASSWORD: decodeURIComponent(url.password) },
    stdio: 'ignore'
  });
  if (result.status !== 0) throw new Error();
} catch {
  console.error('Backup failed. Check pg_dump version, session connection, permissions and verified CA.');
  process.exitCode = 1;
}
