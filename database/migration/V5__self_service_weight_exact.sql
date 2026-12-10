-- ============================================================================
-- V5 — Self-Service FUE weight = exactly 1/30 (v1.4)
-- V1 stored FUE weights as NUMERIC(8, 4), so 1/30 was persisted as 0.0333 and per-user weights
-- were rounded before SUM() (1,000 Self-Service users = 33.3 instead of 33.333… FUE).
-- Widen the weight columns and replace the 0.0333 approximation with 1/30.
-- ============================================================================
ALTER TABLE landscape_contracts
    ALTER COLUMN developer_weight    TYPE NUMERIC(20, 16),
    ALTER COLUMN advanced_weight     TYPE NUMERIC(20, 16),
    ALTER COLUMN core_weight         TYPE NUMERIC(20, 16),
    ALTER COLUMN self_service_weight TYPE NUMERIC(20, 16),
    ALTER COLUMN self_service_weight SET DEFAULT (1.0 / 30);
UPDATE landscape_contracts SET self_service_weight = 1.0 / 30 WHERE self_service_weight = 0.0333;

ALTER TABLE fue_classification_ruleset ALTER COLUMN fue_weight TYPE NUMERIC(20, 16);
UPDATE fue_classification_ruleset SET fue_weight = 1.0 / 30 WHERE fue_tier = 'SELF_SERVICE' AND fue_weight = 0.0333;

ALTER TABLE sap_consolidated_users
    ALTER COLUMN assigned_fue_weight     TYPE NUMERIC(20, 16),
    ALTER COLUMN active_usage_fue_weight TYPE NUMERIC(20, 16),
    ALTER COLUMN trimmed_fue_weight      TYPE NUMERIC(20, 16);
UPDATE sap_consolidated_users SET assigned_fue_weight     = 1.0 / 30 WHERE assigned_fue_tier     = 'SELF_SERVICE' AND assigned_fue_weight     = 0.0333;
UPDATE sap_consolidated_users SET active_usage_fue_weight = 1.0 / 30 WHERE active_usage_fue_tier = 'SELF_SERVICE' AND active_usage_fue_weight = 0.0333;
UPDATE sap_consolidated_users SET trimmed_fue_weight      = 1.0 / 30 WHERE trimmed_fue_tier      = 'SELF_SERVICE' AND trimmed_fue_weight      = 0.0333;
