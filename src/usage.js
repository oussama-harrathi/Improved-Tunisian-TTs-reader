import { check } from './config.js';

const day = () => new Date().toISOString().slice(0, 10);
export async function usage(db, owner, date = day()) {
  return await db.one('SELECT calls,characters,estimate FROM usage WHERE owner=$1 AND day=$2', owner, date) ||
    { calls: 0, characters: 0, estimate: 0 };
}

export function withinCaps(cfg, current, total, characters, estimate) {
  check(current.calls + 1 <= cfg.calls && current.characters + characters <= cfg.chars &&
    Number(total.calls) + 1 <= cfg.globalCalls && Number(total.estimate) + estimate <= cfg.dollars,
  'Daily budget reached', 429);
}

// Conservative reservation, never automatically refunded after ambiguous failures.
export async function reserve(db, cfg, owner, metrics, characters = 0) {
  const estimate = characters ? cfg.speechRate * characters / 1000 : cfg.textRate;
  check(cfg.live && estimate > 0, 'Set a positive cost estimate before paid tests', 403);
  const date = day();
  await db.transaction(async tx => {
    const current = await usage(tx, owner, date);
    const total = await tx.one('SELECT SUM(calls) AS calls, SUM(estimate) AS estimate FROM usage WHERE day=$1', date);
    withinCaps(cfg, current, total, characters, estimate);
    await tx.one(`INSERT INTO usage (owner,day,calls,characters,estimate) VALUES($1,$2,1,$3,$4)
      ON CONFLICT(owner,day) DO UPDATE SET calls=usage.calls+1,
      characters=usage.characters+$3, estimate=usage.estimate+$4`, owner, date, characters, estimate);
    cfg.reserveOffAir?.(date, characters, estimate);
  });
  metrics.reservedUsd = (metrics.reservedUsd || 0) + estimate;
  metrics.calls = (metrics.calls || 0) + 1;
  metrics.characters = (metrics.characters || 0) + characters;
}
