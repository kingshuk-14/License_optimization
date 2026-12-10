-- v1.4: Self-Service FUE weight = exactly 1/30 (was stored as 0.0333).
-- SQLite cannot change a column DEFAULT in place; the API always writes the weight explicitly
-- (default 1/30 in routes/snapshots.ts), so only existing rows are corrected here.
UPDATE landscape_contracts SET self_service_weight = 1.0 / 30 WHERE ABS(self_service_weight - 0.0333) < 1e-9;
UPDATE fue_classification_ruleset SET fue_weight = 1.0 / 30 WHERE fue_tier = 'SELF_SERVICE' AND ABS(fue_weight - 0.0333) < 1e-9;
UPDATE sap_consolidated_users SET assigned_fue_weight     = 1.0 / 30 WHERE assigned_fue_tier     = 'SELF_SERVICE' AND ABS(assigned_fue_weight     - 0.0333) < 1e-9;
UPDATE sap_consolidated_users SET active_usage_fue_weight = 1.0 / 30 WHERE active_usage_fue_tier = 'SELF_SERVICE' AND ABS(active_usage_fue_weight - 0.0333) < 1e-9;
UPDATE sap_consolidated_users SET trimmed_fue_weight      = 1.0 / 30 WHERE trimmed_fue_tier      = 'SELF_SERVICE' AND ABS(trimmed_fue_weight      - 0.0333) < 1e-9;
