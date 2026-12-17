import { existsSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { withinCaps } from '../src/usage.js';

// Only daily aggregate reservations survive a paid run. Never write the normal
// database. A second launcher must not reset or race the off-air spending cap.
export function reserveOffAir(cfg, file, source) {
  return (day, characters, estimate) => {
    const ledger = new DatabaseSync(file, { timeout: 2000 });
    try {
      ledger.exec(`CREATE TABLE IF NOT EXISTS totals (
        day TEXT PRIMARY KEY, calls INTEGER, characters INTEGER, estimate REAL
      ); BEGIN IMMEDIATE;`);
      const current = ledger.prepare('SELECT * FROM totals WHERE day=?').get(day) ||
        { calls: 0, characters: 0, estimate: 0 };
      const total = { ...current };
      if (source && existsSync(source)) {
        const db = new DatabaseSync(source, { readOnly: true });
        try {
          for (const row of db.prepare(`SELECT subject,calls,characters,estimate FROM usage
            JOIN streamers ON owner=id WHERE day=?`).all(day)) {
            total.calls += row.calls;
            total.estimate += row.estimate;
            if (row.subject === 'demo:Makki') {
              current.calls += row.calls;
              current.characters += row.characters;
            }
          }
        } finally { db.close(); }
      }
      withinCaps(cfg, current, total, characters, estimate);
      ledger.prepare(`INSERT INTO totals VALUES(?,1,?,?) ON CONFLICT(day) DO UPDATE SET
        calls=calls+1,characters=characters+excluded.characters,estimate=estimate+excluded.estimate`)
        .run(day, characters, estimate);
      ledger.prepare('DELETE FROM totals WHERE day < ?').run(day);
      ledger.exec('COMMIT');
    } finally { ledger.close(); }
  };
}
