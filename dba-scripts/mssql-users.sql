-- ============================================================================
-- SQL Server (MSSQL) Least-Privilege Users for AI Agent (Condition B: With DBA)
-- ============================================================================

USE [master];
CREATE LOGIN [ai_readonly] WITH PASSWORD = N'<STRONG_PASSWORD>';
GO

USE [<DB_NAME>];
CREATE USER [ai_readonly] FOR LOGIN [ai_readonly];

-- 1. TIER: read_only (Tables + Views + Stored Procedure/Function definitions without EXECUTE)
ALTER ROLE [db_datareader] ADD MEMBER [ai_readonly];
GRANT VIEW DEFINITION TO [ai_readonly];
GO

-- 2. TIER: safe_write (SELECT + INSERT + UPDATE only; no DELETE, no DDL)
-- GRANT SELECT, INSERT, UPDATE, VIEW DEFINITION ON SCHEMA::[dbo] TO [ai_safewrite];
-- DENY DELETE, ALTER ON SCHEMA::[dbo] TO [ai_safewrite];

-- 3. TIER: dml_only (SELECT + INSERT + UPDATE + DELETE; no TRUNCATE/DDL)
-- ALTER ROLE [db_datareader] ADD MEMBER [ai_dml];
-- ALTER ROLE [db_datawriter] ADD MEMBER [ai_dml];
-- GRANT VIEW DEFINITION TO [ai_dml];
