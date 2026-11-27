# Multi-Database Safety & Access Policy (`agent-db-guard`)

Database access is governed by `.db-guard/policy.json` (project-level) or `~/.db-guard/policy.json` (global fallback) and enforced by `db-guard-hook.mjs` + `db-query.mjs`.

1. **Human-Only Access Control (Never Tamper):**
   - Never create, edit, overwrite, move, or delete `.db-guard/*`, `~/.db-guard/*`, or any agent hook/settings/MCP files (`.cursor/hooks*`, `.claude/settings*`, `.gemini/settings*`, `.github/hooks/*`).
   - Only a human user in an interactive terminal may change DB access tiers (`db-guard policy` or `node .db-guard/policy-cli.mjs`).
2. **Default Read-Only Queries & Session-Enforced Runner:**
   - Unless `policy.json` explicitly grants a higher non-expired tier (`safe_write`, `dml_with_where`, `full_access`), run **only** read-only queries (`SELECT`, `WITH..SELECT`, `SHOW`, `DESCRIBE`, `EXPLAIN`, read-only `PRAGMA`, Mongo `find`/`aggregate`, Redis `GET`/`SCAN`).
   - Run ad-hoc database queries via `node .db-guard/db-query.mjs "<QUERY>"` (if present in the project) or `node "$HOME/.db-guard/db-query.mjs" "<QUERY>"` (global fallback). It auto-discovers `.env` / `application*.yml` credentials in the current project and enforces session-level read-only mode.
   - Inspect stored procedures/functions via metadata (`SHOW CREATE PROCEDURE`, `pg_get_functiondef()`, `OBJECT_DEFINITION()`, `ALL_SOURCE`) instead of executing `CALL` / `EXEC`.
   - Always bound exploratory reads with `LIMIT` / `TOP` / `FETCH FIRST`, and never output raw passwords in chat.
3. **Cross-Framework Schema Wipe Protection:**
   - Never run destructive ORM resets or startup drop modes (`ddl-auto: create-drop`, `prisma migrate reset`, `prisma db push --force-reset`, `drizzle-kit drop`, `typeorm schema:drop`, `dropSchema: true`, `sync({ force: true })`, `manage.py flush`, `alembic downgrade base`, `sqlx database reset`, `diesel database reset`, `sea-orm-cli migrate fresh`, `goose reset`, `artisan migrate:fresh`, `rails db:reset`, `dotnet ef database drop`).
