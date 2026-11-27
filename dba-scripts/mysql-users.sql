-- ============================================================================
-- MySQL / MariaDB Least-Privilege Users for AI Agent (Condition B: With DBA)
-- Pick ONLY the tier you want to grant, replace <STRONG_PASSWORD> & <DB_NAME>.
-- ============================================================================

-- 1. TIER: read_only (Recommended default; supports multi-DB + stored proc inspection)
CREATE USER 'ai_readonly'@'%' IDENTIFIED BY '<STRONG_PASSWORD>';
GRANT SELECT, SHOW VIEW ON `<DB_NAME>`.* TO 'ai_readonly'@'%';
-- Repeat GRANT SELECT, SHOW VIEW for sibling microservice schemas if needed:
-- GRANT SELECT, SHOW VIEW ON `<SIBLING_DB_NAME>`.* TO 'ai_readonly'@'%';

-- Allow SHOW CREATE PROCEDURE / SHOW CREATE FUNCTION without granting EXECUTE (MySQL 8.0.20+):
GRANT SHOW_ROUTINE ON *.* TO 'ai_readonly'@'%';
-- (For MySQL 5.7 instead of SHOW_ROUTINE: GRANT SELECT ON mysql.proc TO 'ai_readonly'@'%';)

-- 2. TIER: safe_write (Read + INSERT + UPDATE; no DELETE, no TRUNCATE, no DDL)
-- CREATE USER 'ai_safewrite'@'%' IDENTIFIED BY '<STRONG_PASSWORD>';
-- GRANT SELECT, SHOW VIEW, INSERT, UPDATE ON `<DB_NAME>`.* TO 'ai_safewrite'@'%';
-- GRANT SHOW_ROUTINE ON *.* TO 'ai_safewrite'@'%';

-- 3. TIER: dml_only (Read + INSERT + UPDATE + DELETE; no TRUNCATE, no DROP/ALTER/CREATE)
-- CREATE USER 'ai_dml'@'%' IDENTIFIED BY '<STRONG_PASSWORD>';
-- GRANT SELECT, SHOW VIEW, INSERT, UPDATE, DELETE ON `<DB_NAME>`.* TO 'ai_dml'@'%';
-- GRANT SHOW_ROUTINE ON *.* TO 'ai_dml'@'%';

-- 4. TIER: full_access (Local throwaway dev DB only)
-- CREATE USER 'ai_dev_full'@'%' IDENTIFIED BY '<STRONG_PASSWORD>';
-- GRANT ALL PRIVILEGES ON `<LOCAL_DEV_DB>`.* TO 'ai_dev_full'@'%';

FLUSH PRIVILEGES;
