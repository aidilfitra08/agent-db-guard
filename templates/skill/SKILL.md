---
name: db-guardrail
description: Safely inspect and query relational and NoSQL databases (MySQL, PostgreSQL, SQLite, SQL Server, Oracle, MongoDB, Redis, etc.) under the human-controlled .db-guard/policy.json guardrail. Use whenever connecting to a database, inspecting tables/views/schemas, tracing cross-microservice stored procedures or functions, or checking database records.
---

# Safe Multi-Database Tracing & Querying

Database access in this repository is governed by `.db-guard/policy.json` (human-only) and enforced by `.db-guard/db-guard-hook.mjs` + session-level database guards.

## Mandatory Safety Rules

1. **Never tamper with guardrail files**: Never attempt to edit, overwrite, move, or delete `.db-guard/*` or agent hook/MCP configuration files. Only the human user may modify `.db-guard/policy.json`.
2. **Check `.db-guard/policy.json` first**: Read `.db-guard/policy.json` if unsure which tier (`read_only`, `safe_write`, `dml_with_where`, `full_access`) or `schemaOverrides` are active.
3. **Never leak secrets**: Never print database passwords or raw connection URLs into chat output.
4. **Always bound reads**: Add `LIMIT` / `TOP` / `FETCH FIRST` (e.g., `LIMIT 50`) on exploratory queries.
5. **Inspect stored routines via metadata (do not execute)**:
   - **MySQL / MariaDB:** `SHOW CREATE PROCEDURE schema.proc_name` / `SHOW CREATE FUNCTION schema.fn_name`
   - **PostgreSQL:** `SELECT pg_get_functiondef(oid) FROM pg_proc WHERE proname = 'fn_name'`
   - **SQL Server (MSSQL):** `SELECT OBJECT_DEFINITION(OBJECT_ID('schema.proc_name')) AS definition`
   - **Oracle:** `SELECT TEXT FROM ALL_SOURCE WHERE OWNER = 'SCHEMA' AND NAME = 'PROC_NAME' ORDER BY LINE`

## Running Queries via the Session-Enforced Runner

When an MCP database tool is not active, run queries through `.db-guard/db-query.mjs`. It auto-detects credentials from `.db-guard/connections.json`, `.env` (`DATABASE_URL`), or Spring `application*.yml`, validates the query against `.db-guard/policy.json`, and enforces **session-level read-only** (`SET SESSION TRANSACTION READ ONLY`, `default_transaction_read_only=on`, SQLite `?mode=ro`, etc.):

```bash
node .db-guard/db-query.mjs "SELECT table_name FROM information_schema.tables LIMIT 50"
```

Select a named connection profile from `.db-guard/connections.json` (for multi-DB microservices):

```bash
node .db-guard/db-query.mjs "SHOW TABLES" --profile secondary --max-rows 100
```
