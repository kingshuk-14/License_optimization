-- ============================================================================
-- RISE & S/4HANA License Optimization Suite — PostgreSQL 16+ schema (Flyway V1)
-- Tenant-isolated: every business table carries tenant_id and/or snapshot_id with
-- foreign keys + composite indexes tuned for the drill-down analytics paths.
-- ============================================================================

-- ---------------------------------------------------------------------------
-- Tenancy & application users
-- ---------------------------------------------------------------------------
CREATE TABLE tenants (
    tenant_id    BIGSERIAL PRIMARY KEY,
    tenant_name  TEXT        NOT NULL UNIQUE,
    created_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE app_users (
    app_user_id    BIGSERIAL PRIMARY KEY,
    tenant_id      BIGINT      NOT NULL REFERENCES tenants (tenant_id) ON DELETE CASCADE,
    email          TEXT        NOT NULL UNIQUE,
    full_name      TEXT        NOT NULL,
    password_hash  TEXT        NOT NULL,
    app_role       TEXT        NOT NULL DEFAULT 'ANALYST' CHECK (app_role IN ('ADMIN', 'ANALYST', 'VIEWER')),
    created_at     TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX idx_app_users_tenant ON app_users (tenant_id);

-- ---------------------------------------------------------------------------
-- 1. landscape_contracts
-- ---------------------------------------------------------------------------
CREATE TABLE landscape_contracts (
    contract_id               BIGSERIAL PRIMARY KEY,
    tenant_id                 BIGINT         NOT NULL REFERENCES tenants (tenant_id) ON DELETE CASCADE,
    contract_name             TEXT           NOT NULL,
    contracted_fue            NUMERIC(12, 2) NOT NULL DEFAULT 0,
    developer_weight          NUMERIC(8, 4)  NOT NULL DEFAULT 2.0,
    advanced_weight           NUMERIC(8, 4)  NOT NULL DEFAULT 1.0,
    core_weight               NUMERIC(8, 4)  NOT NULL DEFAULT 0.2,
    self_service_weight       NUMERIC(8, 4)  NOT NULL DEFAULT 0.0333,
    planned_developer_fue     NUMERIC(12, 2) NOT NULL DEFAULT 0,
    planned_advanced_fue      NUMERIC(12, 2) NOT NULL DEFAULT 0,
    planned_core_fue          NUMERIC(12, 2) NOT NULL DEFAULT 0,
    planned_self_service_fue  NUMERIC(12, 2) NOT NULL DEFAULT 0,
    contracted_digital_docs   NUMERIC(14, 2) NOT NULL DEFAULT 0,
    contract_start_date       DATE           NOT NULL,
    contract_end_date         DATE           NOT NULL,
    created_at                TIMESTAMPTZ    NOT NULL DEFAULT now(),
    CONSTRAINT chk_contract_dates CHECK (contract_end_date >= contract_start_date)
);
CREATE INDEX idx_contracts_tenant ON landscape_contracts (tenant_id, contract_id);

-- ---------------------------------------------------------------------------
-- 8. fue_classification_ruleset (versioned SAM4U / STAR ruleset)
-- ---------------------------------------------------------------------------
CREATE TABLE fue_classification_ruleset (
    rule_id          BIGSERIAL PRIMARY KEY,
    ruleset_version  TEXT          NOT NULL,
    auth_object      TEXT          NOT NULL,
    auth_field       TEXT          NOT NULL,
    val_low          TEXT          NOT NULL,
    val_high         TEXT          NOT NULL DEFAULT '',
    fue_tier         TEXT          NOT NULL CHECK (fue_tier IN ('DEVELOPER', 'ADVANCED', 'CORE', 'SELF_SERVICE')),
    tier_priority    INTEGER       NOT NULL CHECK (tier_priority BETWEEN 1 AND 4),
    fue_weight       NUMERIC(8, 4) NOT NULL,
    description      TEXT,
    is_active        BOOLEAN       NOT NULL DEFAULT TRUE,
    CONSTRAINT uq_ruleset_entry UNIQUE (ruleset_version, auth_object, auth_field, val_low, val_high)
);
CREATE INDEX idx_ruleset_lookup ON fue_classification_ruleset (ruleset_version, auth_object, auth_field) WHERE is_active;

-- ---------------------------------------------------------------------------
-- 2. sap_snapshots
-- ---------------------------------------------------------------------------
CREATE TABLE sap_snapshots (
    snapshot_id          BIGSERIAL PRIMARY KEY,
    tenant_id            BIGINT      NOT NULL REFERENCES tenants (tenant_id) ON DELETE CASCADE,
    contract_id          BIGINT      NOT NULL REFERENCES landscape_contracts (contract_id) ON DELETE CASCADE,
    snapshot_name        TEXT        NOT NULL,
    extraction_date      DATE        NOT NULL,
    usage_window_months  INTEGER     NOT NULL DEFAULT 12 CHECK (usage_window_months BETWEEN 1 AND 36),
    status               TEXT        NOT NULL DEFAULT 'PROCESSING' CHECK (status IN ('PROCESSING', 'READY', 'FAILED')),
    source_type          TEXT        NOT NULL DEFAULT 'UPLOAD' CHECK (source_type IN ('UPLOAD', 'DEMO')),
    ruleset_version      TEXT        NOT NULL,
    stats_json           JSONB,
    error_message        TEXT,
    created_at           TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX idx_snapshots_tenant ON sap_snapshots (tenant_id, snapshot_id DESC);

-- Role catalog per snapshot (AGR_DEFINE + AGR_AGRS)
CREATE TABLE sap_roles (
    id             BIGSERIAL PRIMARY KEY,
    snapshot_id    BIGINT  NOT NULL REFERENCES sap_snapshots (snapshot_id) ON DELETE CASCADE,
    tenant_id      BIGINT  NOT NULL REFERENCES tenants (tenant_id) ON DELETE CASCADE,
    role_name      TEXT    NOT NULL,
    description    TEXT,
    sap_module     TEXT    NOT NULL,
    is_composite   BOOLEAN NOT NULL DEFAULT FALSE,
    child_roles    TEXT[]  NOT NULL DEFAULT '{}',
    role_fue_tier  TEXT    NOT NULL DEFAULT 'NONE',
    CONSTRAINT uq_roles_snapshot UNIQUE (snapshot_id, role_name)
);
CREATE INDEX idx_roles_module ON sap_roles (snapshot_id, sap_module, role_fue_tier);

-- ---------------------------------------------------------------------------
-- 3. sap_consolidated_users (deduplicated human dialog users across SIDs)
-- ---------------------------------------------------------------------------
CREATE TABLE sap_consolidated_users (
    id                        BIGSERIAL PRIMARY KEY,
    snapshot_id               BIGINT        NOT NULL REFERENCES sap_snapshots (snapshot_id) ON DELETE CASCADE,
    tenant_id                 BIGINT        NOT NULL REFERENCES tenants (tenant_id) ON DELETE CASCADE,
    consolidated_user_id      INTEGER       NOT NULL,
    user_name                 TEXT          NOT NULL,
    full_name                 TEXT,
    email                     TEXT,
    department                TEXT,
    sap_module_primary        TEXT,
    mapped_sids               TEXT[]        NOT NULL DEFAULT '{}',
    last_logon_date           DATE,
    assigned_fue_tier         TEXT          NOT NULL,
    assigned_fue_weight       NUMERIC(8, 4) NOT NULL,
    active_usage_fue_tier     TEXT          NOT NULL,
    active_usage_fue_weight   NUMERIC(8, 4) NOT NULL,
    trimmed_fue_tier          TEXT          NOT NULL,
    trimmed_fue_weight        NUMERIC(8, 4) NOT NULL,
    is_dormant                BOOLEAN       NOT NULL DEFAULT FALSE,
    execution_count_12m       BIGINT        NOT NULL DEFAULT 0,
    behavioral_cohort         TEXT          NOT NULL,
    CONSTRAINT uq_users_snapshot UNIQUE (snapshot_id, consolidated_user_id)
);
CREATE INDEX idx_users_tier   ON sap_consolidated_users (snapshot_id, assigned_fue_tier, active_usage_fue_tier);
CREATE INDEX idx_users_module ON sap_consolidated_users (snapshot_id, sap_module_primary, department);
CREATE INDEX idx_users_cohort ON sap_consolidated_users (snapshot_id, behavioral_cohort);
CREATE INDEX idx_users_name   ON sap_consolidated_users (snapshot_id, user_name);
CREATE INDEX idx_users_sids   ON sap_consolidated_users USING GIN (mapped_sids);

-- Locked / expired / reference accounts excluded from direct FUE (audit evidence)
CREATE TABLE sap_excluded_accounts (
    excluded_id       BIGSERIAL PRIMARY KEY,
    snapshot_id       BIGINT NOT NULL REFERENCES sap_snapshots (snapshot_id) ON DELETE CASCADE,
    tenant_id         BIGINT NOT NULL REFERENCES tenants (tenant_id) ON DELETE CASCADE,
    user_name         TEXT   NOT NULL,
    sap_sid           TEXT   NOT NULL,
    user_type         TEXT   NOT NULL,
    exclusion_reason  TEXT   NOT NULL,
    last_logon_date   DATE
);
CREATE INDEX idx_excluded_snapshot ON sap_excluded_accounts (snapshot_id, exclusion_reason);

-- ---------------------------------------------------------------------------
-- 4. role_authorizations (AGR_1251 / AGR_1252, composites flattened via AGR_AGRS)
-- ---------------------------------------------------------------------------
CREATE TABLE role_authorizations (
    auth_id             BIGSERIAL PRIMARY KEY,
    snapshot_id         BIGINT  NOT NULL REFERENCES sap_snapshots (snapshot_id) ON DELETE CASCADE,
    tenant_id           BIGINT  NOT NULL REFERENCES tenants (tenant_id) ON DELETE CASCADE,
    row_key             INTEGER NOT NULL,
    role_name           TEXT    NOT NULL,
    is_composite        BOOLEAN NOT NULL DEFAULT FALSE,
    source_single_role  TEXT    NOT NULL,
    auth_object         TEXT    NOT NULL,
    auth_field          TEXT    NOT NULL,
    val_low             TEXT    NOT NULL DEFAULT '',
    val_high            TEXT    NOT NULL DEFAULT '',
    classified_tier     TEXT    NOT NULL,
    is_promoting_auth   BOOLEAN NOT NULL DEFAULT FALSE,
    CONSTRAINT fk_roleauth_role FOREIGN KEY (snapshot_id, role_name) REFERENCES sap_roles (snapshot_id, role_name) ON DELETE CASCADE
);
CREATE INDEX idx_roleauth_role ON role_authorizations (snapshot_id, role_name, is_composite);
CREATE INDEX idx_roleauth_obj  ON role_authorizations (snapshot_id, auth_object, auth_field);
CREATE INDEX idx_roleauth_promoting ON role_authorizations (snapshot_id, role_name) WHERE is_promoting_auth;

-- ---------------------------------------------------------------------------
-- 5. user_role_assignments (AGR_USERS)
-- ---------------------------------------------------------------------------
CREATE TABLE user_role_assignments (
    assignment_id         BIGSERIAL PRIMARY KEY,
    snapshot_id           BIGINT  NOT NULL,
    tenant_id             BIGINT  NOT NULL REFERENCES tenants (tenant_id) ON DELETE CASCADE,
    consolidated_user_id  INTEGER NOT NULL,
    sap_sid               TEXT    NOT NULL,
    role_name             TEXT    NOT NULL,
    valid_from            DATE    NOT NULL,
    valid_to              DATE    NOT NULL,
    CONSTRAINT fk_ura_user FOREIGN KEY (snapshot_id, consolidated_user_id) REFERENCES sap_consolidated_users (snapshot_id, consolidated_user_id) ON DELETE CASCADE,
    CONSTRAINT fk_ura_role FOREIGN KEY (snapshot_id, role_name) REFERENCES sap_roles (snapshot_id, role_name) ON DELETE CASCADE
);
CREATE INDEX idx_ura_user ON user_role_assignments (snapshot_id, consolidated_user_id);
CREATE INDEX idx_ura_role ON user_role_assignments (snapshot_id, role_name, consolidated_user_id);

-- ---------------------------------------------------------------------------
-- 6. sap_auth_check_defaults (USOBT_C / TSTCA check surfaces)
-- ---------------------------------------------------------------------------
CREATE TABLE sap_auth_check_defaults (
    check_id      BIGSERIAL PRIMARY KEY,
    snapshot_id   BIGINT NOT NULL REFERENCES sap_snapshots (snapshot_id) ON DELETE CASCADE,
    tenant_id     BIGINT NOT NULL REFERENCES tenants (tenant_id) ON DELETE CASCADE,
    entry_type    TEXT   NOT NULL CHECK (entry_type IN ('TCODE', 'FIORI_ODATA', 'RFC')),
    entry_id      TEXT   NOT NULL,
    auth_object   TEXT   NOT NULL,
    auth_field    TEXT   NOT NULL,
    required_val  TEXT   NOT NULL
);
CREATE INDEX idx_checks_entry ON sap_auth_check_defaults (snapshot_id, entry_id);

-- ---------------------------------------------------------------------------
-- 7. user_execution_logs (ST03N / SUSG / STAD, 12-month window)
-- ---------------------------------------------------------------------------
CREATE TABLE user_execution_logs (
    log_id                BIGSERIAL PRIMARY KEY,
    snapshot_id           BIGINT  NOT NULL,
    tenant_id             BIGINT  NOT NULL REFERENCES tenants (tenant_id) ON DELETE CASCADE,
    consolidated_user_id  INTEGER NOT NULL,
    sap_sid               TEXT    NOT NULL,
    tcode_or_service      TEXT    NOT NULL,
    entry_type            TEXT    NOT NULL DEFAULT 'TCODE' CHECK (entry_type IN ('TCODE', 'FIORI_ODATA', 'RFC')),
    execution_count       BIGINT  NOT NULL CHECK (execution_count >= 0),
    last_used_date        DATE    NOT NULL,
    CONSTRAINT fk_exec_user FOREIGN KEY (snapshot_id, consolidated_user_id) REFERENCES sap_consolidated_users (snapshot_id, consolidated_user_id) ON DELETE CASCADE
);
CREATE INDEX idx_exec_user  ON user_execution_logs (snapshot_id, consolidated_user_id);
CREATE INDEX idx_exec_tcode ON user_execution_logs (snapshot_id, tcode_or_service);

-- ---------------------------------------------------------------------------
-- 9. sap_interface_registry (technical / system / communication users)
-- ---------------------------------------------------------------------------
CREATE TABLE sap_interface_registry (
    id                    BIGSERIAL PRIMARY KEY,
    snapshot_id           BIGINT       NOT NULL REFERENCES sap_snapshots (snapshot_id) ON DELETE CASCADE,
    tenant_id             BIGINT       NOT NULL REFERENCES tenants (tenant_id) ON DELETE CASCADE,
    interface_id          INTEGER      NOT NULL,
    tech_user_name        TEXT         NOT NULL,
    user_type             TEXT         NOT NULL CHECK (user_type IN ('B', 'C', 'S')),
    sap_sid               TEXT         NOT NULL,
    partner_system_name   TEXT         NOT NULL,
    origin_category       TEXT         NOT NULL CHECK (origin_category IN ('NON_SAP_3RD_PARTY', 'LICENSED_SAP_APP', 'INTERNAL_BATCH', 'UNATTENDED_RPA', 'MIXED')),
    has_sap_passport      BOOLEAN      NOT NULL DEFAULT FALSE,
    passport_traffic_pct  NUMERIC(5, 1) NOT NULL DEFAULT 0,
    is_billable_da        BOOLEAN      NOT NULL DEFAULT TRUE,
    CONSTRAINT uq_interface_snapshot UNIQUE (snapshot_id, interface_id)
);
CREATE INDEX idx_interface_origin ON sap_interface_registry (snapshot_id, origin_category);

-- ---------------------------------------------------------------------------
-- 10. digital_access_consumption (9 SAP Digital Access document types)
-- ---------------------------------------------------------------------------
CREATE TABLE digital_access_consumption (
    da_id               BIGSERIAL PRIMARY KEY,
    snapshot_id         BIGINT        NOT NULL REFERENCES sap_snapshots (snapshot_id) ON DELETE CASCADE,
    tenant_id           BIGINT        NOT NULL REFERENCES tenants (tenant_id) ON DELETE CASCADE,
    interface_id        INTEGER,
    doc_type            TEXT          NOT NULL CHECK (doc_type IN ('SALES', 'INVOICE', 'PURCHASE', 'SERVICE_MAINT', 'MANUFACTURING', 'QM', 'TIME', 'FINANCIAL', 'MATERIAL')),
    sap_doc_number      TEXT          NOT NULL,
    sap_sid             TEXT          NOT NULL,
    created_date        DATE          NOT NULL,
    created_by          TEXT          NOT NULL,
    operation           TEXT          NOT NULL DEFAULT 'CREATE',
    source_table        TEXT          NOT NULL,
    preceding_doc       TEXT,
    raw_unit_count      INTEGER       NOT NULL DEFAULT 1 CHECK (raw_unit_count >= 0),
    weight_multiplier   NUMERIC(4, 2) NOT NULL CHECK (weight_multiplier IN (1.0, 0.2)),
    is_downstream_auto  BOOLEAN       NOT NULL DEFAULT FALSE,
    has_sap_passport    BOOLEAN       NOT NULL DEFAULT FALSE,
    excluded_reason     TEXT CHECK (excluded_reason IS NULL OR excluded_reason IN ('SAP_APP_PASSPORT', 'DOWNSTREAM_FOLLOW_ON', 'INTERNAL_BATCH', 'NON_CREATE_OPERATION')),
    audit_trail         TEXT,
    weighted_da_units   NUMERIC(12, 2) GENERATED ALWAYS AS (CASE WHEN excluded_reason IS NULL THEN raw_unit_count * weight_multiplier ELSE 0 END) STORED,
    CONSTRAINT fk_da_interface FOREIGN KEY (snapshot_id, interface_id) REFERENCES sap_interface_registry (snapshot_id, interface_id) ON DELETE CASCADE
);
CREATE INDEX idx_da_type     ON digital_access_consumption (snapshot_id, doc_type, excluded_reason);
CREATE INDEX idx_da_iface    ON digital_access_consumption (snapshot_id, interface_id, doc_type);
CREATE INDEX idx_da_docnum   ON digital_access_consumption (snapshot_id, sap_doc_number);
CREATE INDEX idx_da_preceding ON digital_access_consumption (snapshot_id, preceding_doc) WHERE preceding_doc IS NOT NULL;
CREATE INDEX idx_da_date     ON digital_access_consumption (snapshot_id, created_date);

-- ---------------------------------------------------------------------------
-- 11. simulation_scenarios & simulation_actions
-- ---------------------------------------------------------------------------
CREATE TABLE simulation_scenarios (
    scenario_id            BIGSERIAL PRIMARY KEY,
    tenant_id              BIGINT         NOT NULL REFERENCES tenants (tenant_id) ON DELETE CASCADE,
    snapshot_id            BIGINT         NOT NULL REFERENCES sap_snapshots (snapshot_id) ON DELETE CASCADE,
    scenario_name          TEXT           NOT NULL,
    simulation_mode        TEXT           NOT NULL CHECK (simulation_mode IN ('MANUAL', 'AI_AUTO')),
    ai_strategy_profile    TEXT CHECK (ai_strategy_profile IS NULL OR ai_strategy_profile IN ('CONSERVATIVE', 'BALANCED', 'AGGRESSIVE')),
    target_fue_reduction   NUMERIC(12, 2),
    baseline_total_fue     NUMERIC(12, 3) NOT NULL DEFAULT 0,
    simulated_total_fue    NUMERIC(12, 3) NOT NULL DEFAULT 0,
    fue_saved              NUMERIC(12, 3) NOT NULL DEFAULT 0,
    baseline_da_units      NUMERIC(14, 2) NOT NULL DEFAULT 0,
    simulated_da_units     NUMERIC(14, 2) NOT NULL DEFAULT 0,
    da_units_saved         NUMERIC(14, 2) NOT NULL DEFAULT 0,
    disruption_risk_count  INTEGER        NOT NULL DEFAULT 0,
    summary                TEXT,
    cloned_from_id         BIGINT REFERENCES simulation_scenarios (scenario_id) ON DELETE SET NULL,
    created_at             TIMESTAMPTZ    NOT NULL DEFAULT now(),
    updated_at             TIMESTAMPTZ    NOT NULL DEFAULT now()
);
CREATE INDEX idx_scenarios_snapshot ON simulation_scenarios (tenant_id, snapshot_id, scenario_id DESC);

CREATE TABLE simulation_actions (
    action_id                 BIGSERIAL PRIMARY KEY,
    scenario_id               BIGINT         NOT NULL REFERENCES simulation_scenarios (scenario_id) ON DELETE CASCADE,
    seq                       INTEGER        NOT NULL,
    action_type               TEXT           NOT NULL CHECK (action_type IN ('REMOVE_AUTH_FROM_ROLE', 'REASSIGN_USER_COHORT', 'LOCK_DORMANT_USER', 'ISOLATE_TECHNICAL_USER', 'BATCH_CHATTY_INTERFACE')),
    title                     TEXT,
    params_json               JSONB          NOT NULL,
    is_enabled                BOOLEAN        NOT NULL DEFAULT TRUE,
    explanation               TEXT,
    confidence_score          NUMERIC(4, 2),
    fue_saved                 NUMERIC(12, 3) NOT NULL DEFAULT 0,
    da_units_saved            NUMERIC(14, 2) NOT NULL DEFAULT 0,
    affected_user_count       INTEGER        NOT NULL DEFAULT 0,
    zero_disruption_verified  BOOLEAN        NOT NULL DEFAULT FALSE,
    disruption_notes          TEXT
);
CREATE INDEX idx_actions_scenario ON simulation_actions (scenario_id, seq);
