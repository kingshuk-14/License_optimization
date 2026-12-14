-- ============================================================================
-- V8 — ECC licence AS-IS assessment (v1.7)
-- Every USR02 account of a snapshot with its USR06 licence type (LIC_TYPE) and status, so the
-- ECC → S/4HANA / RISE assessment can show the classic named-user position next to the FUE view.
-- ECC entitlements (ECC_LICENSES extract) are small and stay in sap_snapshots.stats_json.
-- ============================================================================
CREATE TABLE ecc_user_accounts (
    account_id            BIGSERIAL PRIMARY KEY,
    snapshot_id           BIGINT NOT NULL REFERENCES sap_snapshots (snapshot_id) ON DELETE CASCADE,
    tenant_id             BIGINT NOT NULL REFERENCES tenants (tenant_id) ON DELETE CASCADE,
    consolidated_user_id  BIGINT,
    user_name             TEXT   NOT NULL,
    sap_sid               TEXT   NOT NULL,
    user_type             TEXT   NOT NULL,
    lic_type              TEXT   NOT NULL DEFAULT '',
    account_status        TEXT   NOT NULL,
    last_logon_date       DATE
);
CREATE INDEX idx_ecc_accounts_snapshot ON ecc_user_accounts (snapshot_id, account_status);
