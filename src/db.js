import { readFileSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import pg from 'pg';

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
    await exec('CREATE SCHEMA IF NOT EXISTS reader; SET search_path TO reader;');
    await exec('BEGIN;\n' + schema.replaceAll('INTEGER PRIMARY KEY AUTOINCREMENT',
      'BIGSERIAL PRIMARY KEY') + '\n' + migration('postgres') + '\nCOMMIT;');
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
