-- A routing secret is independent of provider credentials and OBS tokens.
CREATE TABLE IF NOT EXISTS webhook_links (
  owner TEXT PRIMARY KEY REFERENCES streamers(id), link_id TEXT NOT NULL UNIQUE,
  digest TEXT NOT NULL UNIQUE, sealed TEXT NOT NULL, enabled INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS webhook_receipts (
  id TEXT PRIMARY KEY, provider TEXT NOT NULL, owner TEXT NOT NULL REFERENCES streamers(id),
  payment TEXT NOT NULL, received BIGINT NOT NULL, payload TEXT NOT NULL, reason TEXT,
  UNIQUE(provider, owner, payment)
);
-- Retries add a delivery, never rewrite the payment or store another body.
CREATE TABLE IF NOT EXISTS webhook_deliveries (
  seq INTEGER PRIMARY KEY AUTOINCREMENT, id TEXT NOT NULL UNIQUE,
  owner TEXT NOT NULL REFERENCES streamers(id), link_id TEXT NOT NULL,
  receipt TEXT NOT NULL REFERENCES webhook_receipts(id), received BIGINT NOT NULL,
  duplicate INTEGER NOT NULL, signature_hint INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS deliveries_owner ON webhook_deliveries(owner, seq);
CREATE INDEX IF NOT EXISTS deliveries_link ON webhook_deliveries(owner, link_id, seq);
