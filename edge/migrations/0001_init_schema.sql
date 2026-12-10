-- ============================================================================
-- RISE & S/4HANA License Optimization Suite — Cloudflare D1 (SQLite) schema
-- Mirrors /database/migration/V1__init_schema.sql (PostgreSQL 16) table-for-table.
-- Differences: TEXT[] -> JSON text, BOOLEAN -> INTEGER 0/1, NUMERIC -> REAL.
-- ============================================================================
PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS tenants (
  tenant_id     INTEGER PRIMARY KEY AUTOINCREMENT,
  tenant_name   TEXT NOT NULL UNIQUE,
  created_at    TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS app_users (
  app_user_id   INTEGER PRIMARY KEY AUTOINCREMENT,
  tenant_id     INTEGER NOT NULL REFERENCES tenants(tenant_id) ON DELETE CASCADE,
  email         TEXT NOT NULL UNIQUE,
  full_name     TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  password_salt TEXT NOT NULL,
  app_role      TEXT NOT NULL DEFAULT 'ANALYST' CHECK (app_role IN ('ADMIN','ANALYST','VIEWER')),
  created_at    TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS landscape_contracts (
  contract_id              INTEGER PRIMARY KEY AUTOINCREMENT,
  tenant_id                INTEGER NOT NULL REFERENCES tenants(tenant_id) ON DELETE CASCADE,
  contract_name            TEXT NOT NULL,
  contracted_fue           REAL NOT NULL DEFAULT 0,
  developer_weight         REAL NOT NULL DEFAULT 2.0,
  advanced_weight          REAL NOT NULL DEFAULT 1.0,
  core_weight              REAL NOT NULL DEFAULT 0.2,
  self_service_weight      REAL NOT NULL DEFAULT 0.0333,
  planned_developer_fue    REAL NOT NULL DEFAULT 0,
  planned_advanced_fue     REAL NOT NULL DEFAULT 0,
  planned_core_fue         REAL NOT NULL DEFAULT 0,
  planned_self_service_fue REAL NOT NULL DEFAULT 0,
  contracted_digital_docs  REAL NOT NULL DEFAULT 0,
  contract_start_date      TEXT NOT NULL,
  contract_end_date        TEXT NOT NULL,
  created_at               TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_contracts_tenant ON landscape_contracts(tenant_id);

CREATE TABLE IF NOT EXISTS fue_classification_ruleset (
  rule_id          INTEGER PRIMARY KEY AUTOINCREMENT,
  ruleset_version  TEXT NOT NULL,
  auth_object      TEXT NOT NULL,
  auth_field       TEXT NOT NULL,
  val_low          TEXT NOT NULL,
  val_high         TEXT NOT NULL DEFAULT '',
  fue_tier         TEXT NOT NULL CHECK (fue_tier IN ('DEVELOPER','ADVANCED','CORE','SELF_SERVICE')),
  tier_priority    INTEGER NOT NULL,
  fue_weight       REAL NOT NULL,
  description      TEXT,
  is_active        INTEGER NOT NULL DEFAULT 1,
  UNIQUE (ruleset_version, auth_object, auth_field, val_low, val_high)
);
CREATE INDEX IF NOT EXISTS idx_ruleset_obj ON fue_classification_ruleset(ruleset_version, auth_object, auth_field);

CREATE TABLE IF NOT EXISTS sap_snapshots (
  snapshot_id          INTEGER PRIMARY KEY AUTOINCREMENT,
  tenant_id            INTEGER NOT NULL REFERENCES tenants(tenant_id) ON DELETE CASCADE,
  contract_id          INTEGER NOT NULL REFERENCES landscape_contracts(contract_id) ON DELETE CASCADE,
  snapshot_name        TEXT NOT NULL,
  extraction_date      TEXT NOT NULL,
  usage_window_months  INTEGER NOT NULL DEFAULT 12,
  status               TEXT NOT NULL DEFAULT 'PROCESSING' CHECK (status IN ('PROCESSING','READY','FAILED')),
  source_type          TEXT NOT NULL DEFAULT 'UPLOAD' CHECK (source_type IN ('UPLOAD','DEMO')),
  ruleset_version      TEXT NOT NULL,
  stats_json           TEXT,
  error_message        TEXT,
  created_at           TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_snapshots_tenant ON sap_snapshots(tenant_id, snapshot_id);

CREATE TABLE IF NOT EXISTS sap_roles (
  snapshot_id    INTEGER NOT NULL REFERENCES sap_snapshots(snapshot_id) ON DELETE CASCADE,
  role_name      TEXT NOT NULL,
  description    TEXT,
  sap_module     TEXT NOT NULL,
  is_composite   INTEGER NOT NULL DEFAULT 0,
  child_roles    TEXT NOT NULL DEFAULT '[]',
  role_fue_tier  TEXT NOT NULL DEFAULT 'NONE',
  PRIMARY KEY (snapshot_id, role_name)
);

CREATE TABLE IF NOT EXISTS sap_consolidated_users (
  snapshot_id              INTEGER NOT NULL REFERENCES sap_snapshots(snapshot_id) ON DELETE CASCADE,
  consolidated_user_id     INTEGER NOT NULL,
  tenant_id                INTEGER NOT NULL,
  user_name                TEXT NOT NULL,
  full_name                TEXT,
  email                    TEXT,
  department               TEXT,
  sap_module_primary       TEXT,
  mapped_sids              TEXT NOT NULL DEFAULT '[]',
  last_logon_date          TEXT,
  assigned_fue_tier        TEXT NOT NULL,
  assigned_fue_weight      REAL NOT NULL,
  active_usage_fue_tier    TEXT NOT NULL,
  active_usage_fue_weight  REAL NOT NULL,
  trimmed_fue_tier         TEXT NOT NULL,
  trimmed_fue_weight       REAL NOT NULL,
  is_dormant               INTEGER NOT NULL DEFAULT 0,
  execution_count_12m      INTEGER NOT NULL DEFAULT 0,
  behavioral_cohort        TEXT NOT NULL,
  PRIMARY KEY (snapshot_id, consolidated_user_id)
);
CREATE INDEX IF NOT EXISTS idx_users_tier ON sap_consolidated_users(snapshot_id, assigned_fue_tier, active_usage_fue_tier);
CREATE INDEX IF NOT EXISTS idx_users_module ON sap_consolidated_users(snapshot_id, sap_module_primary, department);
CREATE INDEX IF NOT EXISTS idx_users_cohort ON sap_consolidated_users(snapshot_id, behavioral_cohort);
CREATE INDEX IF NOT EXISTS idx_users_name ON sap_consolidated_users(snapshot_id, user_name);

CREATE TABLE IF NOT EXISTS sap_excluded_accounts (
  excluded_id    INTEGER PRIMARY KEY AUTOINCREMENT,
  snapshot_id    INTEGER NOT NULL REFERENCES sap_snapshots(snapshot_id) ON DELETE CASCADE,
  user_name      TEXT NOT NULL,
  sap_sid        TEXT NOT NULL,
  user_type      TEXT NOT NULL,
  exclusion_reason TEXT NOT NULL,
  last_logon_date  TEXT
);
CREATE INDEX IF NOT EXISTS idx_excluded_snap ON sap_excluded_accounts(snapshot_id);

CREATE TABLE IF NOT EXISTS role_authorizations (
  auth_id             INTEGER PRIMARY KEY AUTOINCREMENT,
  snapshot_id         INTEGER NOT NULL REFERENCES sap_snapshots(snapshot_id) ON DELETE CASCADE,
  row_key             INTEGER NOT NULL,
  role_name           TEXT NOT NULL,
  is_composite        INTEGER NOT NULL DEFAULT 0,
  source_single_role  TEXT NOT NULL,
  auth_object         TEXT NOT NULL,
  auth_field          TEXT NOT NULL,
  val_low             TEXT NOT NULL DEFAULT '',
  val_high            TEXT NOT NULL DEFAULT '',
  classified_tier     TEXT NOT NULL,
  is_promoting_auth   INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_roleauth_role ON role_authorizations(snapshot_id, role_name, is_composite);
CREATE INDEX IF NOT EXISTS idx_roleauth_obj ON role_authorizations(snapshot_id, auth_object, auth_field);

CREATE TABLE IF NOT EXISTS user_role_assignments (
  assignment_id         INTEGER PRIMARY KEY AUTOINCREMENT,
  snapshot_id           INTEGER NOT NULL REFERENCES sap_snapshots(snapshot_id) ON DELETE CASCADE,
  consolidated_user_id  INTEGER NOT NULL,
  sap_sid               TEXT NOT NULL,
  role_name             TEXT NOT NULL,
  valid_from            TEXT NOT NULL,
  valid_to              TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_ura_user ON user_role_assignments(snapshot_id, consolidated_user_id);
CREATE INDEX IF NOT EXISTS idx_ura_role ON user_role_assignments(snapshot_id, role_name);

CREATE TABLE IF NOT EXISTS sap_auth_check_defaults (
  check_id      INTEGER PRIMARY KEY AUTOINCREMENT,
  snapshot_id   INTEGER NOT NULL REFERENCES sap_snapshots(snapshot_id) ON DELETE CASCADE,
  entry_type    TEXT NOT NULL CHECK (entry_type IN ('TCODE','FIORI_ODATA','RFC')),
  entry_id      TEXT NOT NULL,
  auth_object   TEXT NOT NULL,
  auth_field    TEXT NOT NULL,
  required_val  TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_checks_entry ON sap_auth_check_defaults(snapshot_id, entry_id);

CREATE TABLE IF NOT EXISTS user_execution_logs (
  log_id                INTEGER PRIMARY KEY AUTOINCREMENT,
  snapshot_id           INTEGER NOT NULL REFERENCES sap_snapshots(snapshot_id) ON DELETE CASCADE,
  consolidated_user_id  INTEGER NOT NULL,
  sap_sid               TEXT NOT NULL,
  tcode_or_service      TEXT NOT NULL,
  entry_type            TEXT NOT NULL DEFAULT 'TCODE',
  execution_count       INTEGER NOT NULL,
  last_used_date        TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_exec_user ON user_execution_logs(snapshot_id, consolidated_user_id);
CREATE INDEX IF NOT EXISTS idx_exec_tcode ON user_execution_logs(snapshot_id, tcode_or_service);

CREATE TABLE IF NOT EXISTS sap_interface_registry (
  snapshot_id          INTEGER NOT NULL REFERENCES sap_snapshots(snapshot_id) ON DELETE CASCADE,
  interface_id         INTEGER NOT NULL,
  tech_user_name       TEXT NOT NULL,
  user_type            TEXT NOT NULL CHECK (user_type IN ('B','C','S')),
  sap_sid              TEXT NOT NULL,
  partner_system_name  TEXT NOT NULL,
  origin_category      TEXT NOT NULL CHECK (origin_category IN ('NON_SAP_3RD_PARTY','LICENSED_SAP_APP','INTERNAL_BATCH','UNATTENDED_RPA','MIXED')),
  has_sap_passport     INTEGER NOT NULL DEFAULT 0,
  passport_traffic_pct REAL NOT NULL DEFAULT 0,
  is_billable_da       INTEGER NOT NULL DEFAULT 1,
  PRIMARY KEY (snapshot_id, interface_id)
);

CREATE TABLE IF NOT EXISTS digital_access_consumption (
  da_id               INTEGER PRIMARY KEY AUTOINCREMENT,
  snapshot_id         INTEGER NOT NULL REFERENCES sap_snapshots(snapshot_id) ON DELETE CASCADE,
  interface_id        INTEGER,
  doc_type            TEXT NOT NULL CHECK (doc_type IN ('SALES','INVOICE','PURCHASE','SERVICE_MAINT','MANUFACTURING','QM','TIME','FINANCIAL','MATERIAL')),
  sap_doc_number      TEXT NOT NULL,
  sap_sid             TEXT NOT NULL,
  created_date        TEXT NOT NULL,
  created_by          TEXT NOT NULL,
  operation           TEXT NOT NULL DEFAULT 'CREATE',
  source_table        TEXT NOT NULL,
  preceding_doc       TEXT,
  raw_unit_count      INTEGER NOT NULL DEFAULT 1,
  weight_multiplier   REAL NOT NULL,
  is_downstream_auto  INTEGER NOT NULL DEFAULT 0,
  has_sap_passport    INTEGER NOT NULL DEFAULT 0,
  excluded_reason     TEXT CHECK (excluded_reason IS NULL OR excluded_reason IN ('SAP_APP_PASSPORT','DOWNSTREAM_FOLLOW_ON','INTERNAL_BATCH','NON_CREATE_OPERATION')),
  audit_trail         TEXT,
  weighted_da_units   REAL GENERATED ALWAYS AS (CASE WHEN excluded_reason IS NULL THEN raw_unit_count * weight_multiplier ELSE 0 END) STORED
);
CREATE INDEX IF NOT EXISTS idx_da_type ON digital_access_consumption(snapshot_id, doc_type, excluded_reason);
CREATE INDEX IF NOT EXISTS idx_da_iface ON digital_access_consumption(snapshot_id, interface_id, doc_type);
CREATE INDEX IF NOT EXISTS idx_da_docnum ON digital_access_consumption(snapshot_id, sap_doc_number);

CREATE TABLE IF NOT EXISTS simulation_scenarios (
  scenario_id            INTEGER PRIMARY KEY AUTOINCREMENT,
  tenant_id              INTEGER NOT NULL REFERENCES tenants(tenant_id) ON DELETE CASCADE,
  snapshot_id            INTEGER NOT NULL REFERENCES sap_snapshots(snapshot_id) ON DELETE CASCADE,
  scenario_name          TEXT NOT NULL,
  simulation_mode        TEXT NOT NULL CHECK (simulation_mode IN ('MANUAL','AI_AUTO')),
  ai_strategy_profile    TEXT CHECK (ai_strategy_profile IS NULL OR ai_strategy_profile IN ('CONSERVATIVE','BALANCED','AGGRESSIVE')),
  target_fue_reduction   REAL,
  baseline_total_fue     REAL NOT NULL DEFAULT 0,
  simulated_total_fue    REAL NOT NULL DEFAULT 0,
  fue_saved              REAL NOT NULL DEFAULT 0,
  baseline_da_units      REAL NOT NULL DEFAULT 0,
  simulated_da_units     REAL NOT NULL DEFAULT 0,
  da_units_saved         REAL NOT NULL DEFAULT 0,
  disruption_risk_count  INTEGER NOT NULL DEFAULT 0,
  summary                TEXT,
  cloned_from_id         INTEGER,
  created_at             TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at             TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_scen_snap ON simulation_scenarios(tenant_id, snapshot_id);

CREATE TABLE IF NOT EXISTS simulation_actions (
  action_id                 INTEGER PRIMARY KEY AUTOINCREMENT,
  scenario_id               INTEGER NOT NULL REFERENCES simulation_scenarios(scenario_id) ON DELETE CASCADE,
  seq                       INTEGER NOT NULL,
  action_type               TEXT NOT NULL CHECK (action_type IN ('REMOVE_AUTH_FROM_ROLE','REASSIGN_USER_COHORT','LOCK_DORMANT_USER','ISOLATE_TECHNICAL_USER','BATCH_CHATTY_INTERFACE')),
  title                     TEXT,
  params_json               TEXT NOT NULL,
  is_enabled                INTEGER NOT NULL DEFAULT 1,
  explanation               TEXT,
  confidence_score          REAL,
  fue_saved                 REAL NOT NULL DEFAULT 0,
  da_units_saved            REAL NOT NULL DEFAULT 0,
  affected_user_count       INTEGER NOT NULL DEFAULT 0,
  zero_disruption_verified  INTEGER NOT NULL DEFAULT 0,
  disruption_notes          TEXT
);
CREATE INDEX IF NOT EXISTS idx_actions_scen ON simulation_actions(scenario_id, seq);
