-- ============================================================================
-- PostgreSQL Least-Privilege Users for AI Agent (Condition B: With DBA)
-- Run while connected to target <DB_NAME> as superuser / admin.
-- ============================================================================

-- 1. TIER: read_only (Recommended default; PostgreSQL 14+ has pg_read_all_data, or per-schema below)
CREATE ROLE ai_readonly WITH LOGIN PASSWORD '<STRONG_PASSWORD>';
GRANT CONNECT ON DATABASE "<DB_NAME>" TO ai_readonly;
GRANT USAGE ON SCHEMA public TO ai_readonly;
GRANT SELECT ON ALL TABLES IN SCHEMA public TO ai_readonly;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT ON TABLES TO ai_readonly;
-- Enforce read-only at the role level as an extra server guarantee:
ALTER ROLE ai_readonly SET default_transaction_read_only = on;

-- 2. TIER: safe_write (Read + INSERT + UPDATE; no DELETE, no TRUNCATE, no DDL)
-- CREATE ROLE ai_safewrite WITH LOGIN PASSWORD '<STRONG_PASSWORD>';
-- GRANT CONNECT ON DATABASE "<DB_NAME>" TO ai_safewrite;
-- GRANT USAGE ON SCHEMA public TO ai_safewrite;
-- GRANT SELECT, INSERT, UPDATE ON ALL TABLES IN SCHEMA public TO ai_safewrite;
-- GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO ai_safewrite;

-- 3. TIER: dml_only (Read + INSERT + UPDATE + DELETE; no TRUNCATE, no DDL)
-- CREATE ROLE ai_dml WITH LOGIN PASSWORD '<STRONG_PASSWORD>';
-- GRANT CONNECT ON DATABASE "<DB_NAME>" TO ai_dml;
-- GRANT USAGE ON SCHEMA public TO ai_dml;
-- GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO ai_dml;
-- GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO ai_dml;
