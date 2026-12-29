CREATE TABLE purchases (
  id TEXT PRIMARY KEY NOT NULL,
  last_verified_at INTEGER NOT NULL
);

CREATE TABLE sessions (
  token_digest TEXT PRIMARY KEY NOT NULL,
  purchase_id TEXT NOT NULL REFERENCES purchases(id),
  expires_at INTEGER NOT NULL
);
CREATE INDEX sessions_expires_at ON sessions(expires_at);
CREATE INDEX sessions_purchase_id ON sessions(purchase_id);

CREATE TABLE receipts (
  id TEXT PRIMARY KEY NOT NULL,
  purchase_id TEXT NOT NULL REFERENCES purchases(id),
  pdf_digest TEXT NOT NULL,
  issued_at INTEGER NOT NULL,
  UNIQUE(purchase_id, pdf_digest)
);
