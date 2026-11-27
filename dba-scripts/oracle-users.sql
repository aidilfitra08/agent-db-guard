-- ============================================================================
-- Oracle DB Least-Privilege Users for AI Agent (Condition B: With DBA)
-- ============================================================================

-- 1. TIER: read_only
CREATE USER ai_readonly IDENTIFIED BY "<STRONG_PASSWORD>";
GRANT CREATE SESSION TO ai_readonly;
-- Repeat per table/view in target schema (or grant SELECT_CATALOG_ROLE for dictionary metadata):
GRANT SELECT_CATALOG_ROLE TO ai_readonly;
-- Example dynamic grant for all tables in APP_SCHEMA:
-- BEGIN
--   FOR t IN (SELECT table_name FROM all_tables WHERE owner = 'APP_SCHEMA') LOOP
--     EXECUTE IMMEDIATE 'GRANT SELECT ON APP_SCHEMA.' || t.table_name || ' TO ai_readonly';
--   END LOOP;
-- END;
-- /
