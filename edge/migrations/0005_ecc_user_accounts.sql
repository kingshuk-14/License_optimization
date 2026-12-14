-- v1.7 — ECC licence AS-IS assessment (mirrors PostgreSQL V8)
CREATE TABLE IF NOT EXISTS ecc_user_accounts (
  account_id            INTEGER PRIMARY KEY AUTOINCREMENT,
  snapshot_id           INTEGER NOT NULL REFERENCES sap_snapshots(snapshot_id) ON DELETE CASCADE,
  consolidated_user_id  INTEGER,
  user_name             TEXT NOT NULL,
  sap_sid               TEXT NOT NULL,
  user_type             TEXT NOT NULL,
  lic_type              TEXT NOT NULL DEFAULT '',
  account_status        TEXT NOT NULL,
  last_logon_date       TEXT
);
CREATE INDEX IF NOT EXISTS idx_ecc_accounts_snap ON ecc_user_accounts(snapshot_id);
