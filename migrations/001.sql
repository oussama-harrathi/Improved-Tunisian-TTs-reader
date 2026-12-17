CREATE TABLE IF NOT EXISTS streamers (
  id TEXT PRIMARY KEY, subject TEXT NOT NULL UNIQUE, name TEXT NOT NULL,
  settings TEXT NOT NULL, version INTEGER NOT NULL DEFAULT 1
);
CREATE TABLE IF NOT EXISTS sessions (
  digest TEXT PRIMARY KEY, owner TEXT NOT NULL REFERENCES streamers(id), expires BIGINT NOT NULL
);
CREATE TABLE IF NOT EXISTS overlays (
  owner TEXT PRIMARY KEY REFERENCES streamers(id), nonce TEXT NOT NULL, digest TEXT NOT NULL UNIQUE
);
CREATE TABLE IF NOT EXISTS connections (
  owner TEXT NOT NULL REFERENCES streamers(id), provider TEXT NOT NULL,
  recipient TEXT, ciphertext TEXT, PRIMARY KEY (owner, provider), UNIQUE (provider, recipient)
);
CREATE TABLE IF NOT EXISTS corrections (
  owner TEXT NOT NULL REFERENCES streamers(id), phrase TEXT NOT NULL, reading TEXT NOT NULL,
  PRIMARY KEY (owner, phrase)
);
CREATE TABLE IF NOT EXISTS jobs (
  seq INTEGER PRIMARY KEY AUTOINCREMENT, id TEXT NOT NULL UNIQUE,
  owner TEXT NOT NULL REFERENCES streamers(id), provider TEXT NOT NULL,
  recipient TEXT NOT NULL, payment TEXT NOT NULL, received BIGINT NOT NULL,
  payload TEXT NOT NULL, state TEXT NOT NULL, reason TEXT, metrics TEXT NOT NULL DEFAULT '{}',
  UNIQUE (provider, recipient, payment)
);
CREATE INDEX IF NOT EXISTS pending ON jobs(owner, state, seq);
CREATE INDEX IF NOT EXISTS history ON jobs(owner, seq);
CREATE TABLE IF NOT EXISTS usage (
  owner TEXT NOT NULL REFERENCES streamers(id), day TEXT NOT NULL,
  calls INTEGER NOT NULL, characters INTEGER NOT NULL, estimate DOUBLE PRECISION NOT NULL,
  PRIMARY KEY(owner, day)
);
