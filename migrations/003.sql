CREATE TABLE IF NOT EXISTS webhook_diagnostics (
  delivery TEXT PRIMARY KEY REFERENCES webhook_deliveries(id) ON DELETE CASCADE,
  metadata TEXT NOT NULL
);
