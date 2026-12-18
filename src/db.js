import { readFileSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import pg from 'pg';
import { createHmac } from 'node:crypto';
import { check } from './config.js';
import { hash, vault } from './auth.js';

const migration = name => readFileSync(new URL('../migrations/' + name + '.sql', import.meta.url), 'utf8');

// Serialize short DB operations on the one backend. No network provider calls inside transactions.
export async function database(cfg, injectedPg) {
  let query, exec, close;
  const schema = ['001', '002', '003'].map(migration).join('\n');
  if (cfg.database || injectedPg) {
    const client = injectedPg || new pg.Client({
      connectionString: cfg.database, ssl: { rejectUnauthorized: true }, connectionTimeoutMillis: 10000
    });
    if (!injectedPg) {
      await client.connect();
      client.on('error', () => { console.error('Database connection lost'); process.exit(1); });
    }
    query = async (sql, args) => (await client.query(sql, args)).rows;
    exec = sql => injectedPg ? client.exec(sql) : client.query(sql);
    close = () => injectedPg ? client.close() : client.end();
    try {
      if (cfg.hosted) {
        const [lock] = await query('SELECT pg_try_advisory_lock(1936684404) AS acquired', []);
        check(lock.acquired, 'Another Sout worker is active');
      }
      if (!(await query("SELECT 1 FROM pg_namespace WHERE nspname='reader'", [])).length)
        await exec('CREATE SCHEMA reader');
      await exec('SET search_path TO reader; BEGIN;\n' + schema.replaceAll('INTEGER PRIMARY KEY AUTOINCREMENT',
        'BIGSERIAL PRIMARY KEY') + '\n' + migration('postgres'));
      if (cfg.hosted) {
        const fingerprint = createHmac('sha256', cfg.key).update('sout/hosted-key/v1').digest('hex');
        const [pin] = await query('SELECT fingerprint FROM key_guard WHERE id=1', []);
        if (pin) check(pin.fingerprint === fingerprint, 'APP_KEY mismatch. Restore the original key.');
        else {
          for (const row of await query('SELECT owner,sealed,digest FROM webhook_links', [])) {
            check(hash(vault(cfg, row.owner, 'ba9chich-webhook').open(row.sealed)) === row.digest, 'APP_KEY mismatch');
          }
          for (const row of await query('SELECT * FROM overlays', [])) {
            const secret = createHmac('sha256', cfg.key).update('obs/' + row.owner + '/' + row.nonce).digest('base64url');
            check(hash(secret) === row.digest, 'APP_KEY mismatch');
          }
          await query('INSERT INTO key_guard VALUES(1,$1)', [fingerprint]);
        }
      }
      await exec('COMMIT');
    } catch (error) {
      await exec('ROLLBACK').catch(() => {});
      await close();
      throw error;
    }
  } else {
    const { DatabaseSync } = await import('node:sqlite');
    mkdirSync(dirname(cfg.file), { recursive: true });
    const client = new DatabaseSync(cfg.file);
    exec = sql => client.exec(sql);
    exec('PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON; BEGIN;\n' + schema + '\nCOMMIT;');
    query = (sql, args) => {
      const bound = [];
      const statement = client.prepare(sql.replace(/\$(\d+)/g, (_, i) => { bound.push(args[i - 1]); return '?'; }));
      return statement.all(...bound);
    };
    close = () => client.close();
  }
  let tail = Promise.resolve();
  function serial(fn) {
    const next = tail.then(fn);
    tail = next.catch(() => {});
    return next;
  }
  const tx = {
    all: (sql, ...args) => query(sql, args),
    one: async (sql, ...args) => (await query(sql, args))[0]
  };
  return {
    one: (...args) => serial(() => tx.one(...args)),
    all: (...args) => serial(() => tx.all(...args)),
    transaction: fn => serial(async () => {
      await exec('BEGIN');
      try {
        const value = await fn(tx);
        await exec('COMMIT');
        return value;
      } catch (error) {
        await exec('ROLLBACK');
        throw error;
      }
    }),
    close: () => serial(close)
  };
}
