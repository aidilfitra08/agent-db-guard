---
name: db-guardrail
description: AI Agent Plugin (Multi-Database Guardrail & Skill Suite) — safely inspect and query relational and NoSQL databases (MySQL, PostgreSQL, SQLite, SQL Server, Oracle, MongoDB, Redis, etc.) under the human-controlled .db-guard/policy.json guardrail. Use whenever connecting to a database, inspecting tables/views/schemas, tracing cross-microservice stored procedures or functions, checking database records, or installing/uninstalling agent-db-guard.
---

# Safe Multi-Database Tracing & Querying (`agent-db-guard`)

Database access is governed by `.db-guard/policy.json` (project-level) or `~/.db-guard/policy.json` (global fallback) and enforced by `db-guard-hook.mjs` + session-level database read-only guards.

## Mandatory Safety Rules

1. **Never tamper with guardrail files**: Never attempt to edit, overwrite, move, or delete `.db-guard/*`, `~/.db-guard/*`, or agent hook/MCP configuration files, and never invoke `db-guard policy` / `policy-cli.mjs`. Only the human user in an interactive terminal may elevate database access tiers.
2. **Check active policy if unsure**: Read `.db-guard/policy.json` (or `~/.db-guard/policy.json` if project-level `.db-guard/` does not exist) to see active tier (`read_only`, `safe_write`, `dml_with_where`, `full_access`) and `schemaOverrides`.
3. **Never leak secrets**: Never print database passwords or raw connection URLs with credentials into chat output.
4. **Always bound reads**: Add `LIMIT` / `TOP` / `FETCH FIRST` (e.g., `LIMIT 50`) on exploratory queries.
5. **Inspect stored routines via metadata (do not execute)**:
   - **MySQL / MariaDB:** `SHOW CREATE PROCEDURE schema.proc_name` / `SHOW CREATE FUNCTION schema.fn_name`
   - **PostgreSQL:** `SELECT pg_get_functiondef(oid) FROM pg_proc WHERE proname = 'fn_name'`
   - **SQL Server (MSSQL):** `SELECT OBJECT_DEFINITION(OBJECT_ID('schema.proc_name')) AS definition`
   - **Oracle:** `SELECT TEXT FROM ALL_SOURCE WHERE OWNER = 'SCHEMA' AND NAME = 'PROC_NAME' ORDER BY LINE`

## Running Queries via the Session-Enforced Runner

When an MCP database tool is not active, run queries through `db-query.mjs` from the target project root. It auto-detects credentials from `.db-guard/connections.json`, `.env` (`DATABASE_URL` / `DB_*`), or Spring `application*.yml` in the current working directory, validates the query against `policy.json`, and enforces **session-level read-only** (`SET SESSION TRANSACTION READ ONLY`, `default_transaction_read_only=on`, SQLite `?mode=ro`, etc.):

```bash
# 1. If initialized in this project (.db-guard/db-query.mjs exists):
node .db-guard/db-query.mjs "SELECT table_name FROM information_schema.tables LIMIT 50"

# 2. If installed globally on this machine (~/.db-guard/db-query.mjs exists):
node ~/.db-guard/db-query.mjs "SELECT table_name FROM information_schema.tables LIMIT 50"
# (On PowerShell: node "$HOME/.db-guard/db-query.mjs" "SELECT table_name FROM information_schema.tables LIMIT 50")
```

Select a named connection profile from `.db-guard/connections.json` (for multi-DB microservices):

```bash
node .db-guard/db-query.mjs "SHOW TABLES" --profile secondary --max-rows 100
```

## Installing or Uninstalling (With User Approval)

- **Bootstrap / Install** (if runtime is not installed yet):
  ```bash
  # Per-repository:
  npx github:aidilfitra08/agent-db-guard init .
  # Or machine-wide across all AI agents:
  npx github:aidilfitra08/agent-db-guard install-global
  ```
- **Uninstall** (only when explicitly requested by the user — run standalone with `--agent-approved`; the pre-tool hook will trigger a native IDE approval prompt before removing hooks/skills while preserving other user settings):
  ```bash
  # Remove from current repository:
  npx github:aidilfitra08/agent-db-guard uninstall . --agent-approved
  # Or remove machine-wide:
  npx github:aidilfitra08/agent-db-guard uninstall-global --agent-approved
  ```
