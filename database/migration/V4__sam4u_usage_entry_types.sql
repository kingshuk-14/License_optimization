-- ============================================================================
-- V4 — SAM4U extractor support (/SAM4U/BEXDUSE active-usage table)
-- BEXDUSE carries object types the ST03N/SUSG extracts do not:
--   TYP = RE  (ABAP report)                  -> entry_type 'REPORT'
--   TYP = HT + OBJECT_TYPE = WDYA (WebDynpro) -> entry_type 'WEBDYNPRO'
-- Both are kept in the 12-month footprint for reporting; they are classified only through
-- USOBT_C check surfaces (no universal start-authorization object like S_TCODE / S_SERVICE / S_RFC).
-- ============================================================================
ALTER TABLE user_execution_logs DROP CONSTRAINT IF EXISTS user_execution_logs_entry_type_check;
ALTER TABLE user_execution_logs
    ADD CONSTRAINT user_execution_logs_entry_type_check
    CHECK (entry_type IN ('TCODE', 'FIORI_ODATA', 'RFC', 'REPORT', 'WEBDYNPRO'));

COMMENT ON COLUMN user_execution_logs.entry_type IS
    'TCODE | FIORI_ODATA | RFC | REPORT | WEBDYNPRO (REPORT/WEBDYNPRO originate from the SAM4U /SAM4U/BEXDUSE table)';
COMMENT ON COLUMN user_execution_logs.execution_count IS
    'Executions in the window. SAM4U BEXDUSE keeps no counter: each BEXDUSE row is loaded as 1 (= used at least once).';
