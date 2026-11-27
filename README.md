# agent-db-guard

[![CI](https://github.com/aidilfitra08/agent-db-guard/actions/workflows/ci.yml/badge.svg)](https://github.com/aidilfitra08/agent-db-guard/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](./LICENSE)
[![Zero Dependencies](https://img.shields.io/badge/dependencies-0-brightgreen.svg)](./package.json)

**Tamper-proof, multi-database safety guardrails and session-enforced read-only query runner for AI coding agents.**

Give your AI coding agent live context across schemas, views, and cross-database stored procedures — **without risking `DELETE`, `TRUNCATE`, `DROP`, or accidental ORM schema wipes**, and with **human-only permission elevation** that the AI can never override.

---

## Why `agent-db-guard`?

1. **Works Across Every Major AI Coding Agent:** One command configures native pre-execution hooks + agent skills/rules for **Cursor**, **Claude Code**, **GitHub Copilot**, **Gemini CLI**, **Google Antigravity**, **Hermes Agent**, **OpenAI Codex**, **Windsurf**, and **Cline / Roo Code**.
2. **Works With OR Without DBA Access:**
   - **No DBA Access?** Uses your project's existing `.env` or `application*.yml` credentials while enforcing **server/session-level read-only mode** (`SET SESSION TRANSACTION READ ONLY`, `default_transaction_read_only=on`, SQLite `?mode=ro`, etc.).
   - **Have DBA Access?** Includes ready-to-run least-privilege user scripts in [`dba-scripts/`](./dba-scripts).
3. **Human-Only Permission Control (AI Cannot Intervene):** Access tiers live in `.db-guard/policy.json`. Pre-tool hooks block AI agents from editing policy/hook files or calling the policy CLI. Elevating permissions via `db-guard policy` requires a real hardware TTY (`CONIN$` / `/dev/tty`), blocks AI agent environments, prompts a random 4-character confirmation code, and supports **auto-expiring TTLs** (e.g., `--ttl 30m`).
4. **Zero External Dependencies:** Pure Node.js (`>=18`), fast (`<50ms` hook latency), auditable, and cross-platform (Windows, macOS, Linux).

---

## 30-Second Quickstart

### Install into any project (via `npx` — no global install required)

```bash
npx github:aidilfitra08/agent-db-guard init .
```

Or install globally so `db-guard` is available everywhere:

```bash
npm install -g github:aidilfitra08/agent-db-guard
db-guard init .
```

### Target specific AI agents or scaffold a read-only MCP config

```bash
# Install only for Claude Code and Cursor, plus a PostgreSQL read-only MCP config:
db-guard init . --agents cursor,claude --mcp postgres

# Also install globally into ~/.hermes/skills/db-guardrail for Hermes Agent:
db-guard init . --agents hermes --hermes-global
```

---

## Supported AI Agents

| AI Agent | Native Pre-Tool Hook | Agent Skill / Rule Installed |
| --- | --- | --- |
| **Cursor** | `.cursor/hooks.json` (`beforeShellExecution`, `beforeMCPExecution`, `preToolUse`) | `.cursor/skills/db-guardrail/SKILL.md` + `.cursor/rules/database-safety.mdc` |
| **Claude Code** | `.claude/settings.json` (`PreToolUse`: `Bash`, `Edit`, `Write`, `mcp__*`) | `.claude/skills/db-guardrail/SKILL.md` |
| **GitHub Copilot** | `.github/hooks/db-guard.json` (`preToolUse`) | `.github/skills/db-guardrail/SKILL.md` + `.github/copilot-instructions.md` |
| **Gemini CLI** | `.gemini/settings.json` (`BeforeTool`) | `.gemini/skills/db-guardrail/SKILL.md` |
| **Google Antigravity** | `.gemini/settings.json` (when shared) + runner enforcement | `.agent/skills/db-guardrail/SKILL.md` + `.agent/rules/database-safety.md` |
| **Hermes Agent** | Runner enforcement (`.db-guard/db-query.mjs`) | `.agents/skills/db-guardrail/SKILL.md` + `~/.hermes/skills/` (`--hermes-global`) + `AGENTS.md` |
| **OpenAI Codex / Aider / OpenCode** | Runner enforcement (`.db-guard/db-query.mjs`) | `.agents/skills/db-guardrail/SKILL.md` + `AGENTS.md` |
| **Windsurf & Cline / Roo Code** | Runner enforcement (`.db-guard/db-query.mjs`) | `.windsurf/rules/database-safety.md` + `.clinerules/database-safety.md` |

*(Re-running `db-guard init` is completely idempotent: existing hooks in `settings.json`/`hooks.json` and existing content in `AGENTS.md`/`copilot-instructions.md` are preserved.)*

---

## Human-Only Access Control & Interactive CLI

By default, every project starts locked in **`read_only`** mode. AI agents are deterministically blocked from modifying `.db-guard/*` or running `db-guard policy`.

As a human developer in your own terminal, manage permissions effortlessly:

```bash
# Check current effective tier, TTL countdown, and per-schema overrides:
npx github:aidilfitra08/agent-db-guard status
# (or locally inside any initialized repo: node .db-guard/policy-cli.mjs status)

# Launch the interactive human-only wizard (prompts menu + random 4-char challenge code):
node .db-guard/policy-cli.mjs

# Shorthand: grant safe_write for 30 minutes (auto-reverts to read_only after 30m!):
node .db-guard/policy-cli.mjs policy safe_write --ttl 30m

# Grant safe_write on dev_orders while keeping prod_users strictly read_only:
node .db-guard/policy-cli.mjs policy read_only --schema dev_orders=safe_write --schema prod_users=read_only

# Instantly lock everything back to read_only:
node .db-guard/policy-cli.mjs lock
```

### The 4 Access Tiers

| Tier | Permitted Operations | Blocked Operations |
| --- | --- | --- |
| `read_only` *(default)* | `SELECT`, `WITH..SELECT`, `SHOW` (incl. `SHOW CREATE PROCEDURE/TABLE`), `DESCRIBE`, `EXPLAIN`, read-only `PRAGMA`, Cypher `MATCH..RETURN`, Mongo `find`/`aggregate`, Redis `GET`/`SCAN` | All `INSERT`, `UPDATE`, `DELETE`, `TRUNCATE`, `DROP`, `ALTER`, `CALL`/`EXEC`, ORM resets |
| `safe_write` | `read_only` + `INSERT` + bounded `UPDATE ... WHERE ...`, Mongo `insert*`/`update*`, Redis `SET`/`HSET` | Unbounded `UPDATE` (missing `WHERE` or `WHERE 1=1`), `DELETE`, `TRUNCATE`, `DROP`, `ALTER`, ORM resets |
| `dml_with_where` | `safe_write` + bounded `DELETE FROM ... WHERE ...`, `REPLACE INTO` / `MERGE`, Redis `DEL` | Unbounded `DELETE`, `TRUNCATE`, `DROP`, `ALTER`, `FLUSHALL`, ORM resets |
| `full_access` | All DML, DDL (`CREATE`, `ALTER`, `DROP`, `TRUNCATE`), and `CALL`/`EXEC` | AI tampering with `.db-guard/*` or agent hook files (permanently locked!) |

---

## Supported Databases & Framework Wipe Protections

- **Databases:** MySQL / MariaDB, PostgreSQL / CockroachDB / Supabase / Neon, SQLite / LibSQL, SQL Server (MSSQL), Oracle DB, ClickHouse, DuckDB, MongoDB, Redis / Valkey, Neo4j (Cypher), Cassandra / ScyllaDB, and AWS DynamoDB.
- **Cross-Framework ORM Reset Protections:** Automatically blocks AI agents from wiping schemas on startup or via CLI across:
  - **Java / Kotlin:** Hibernate `ddl-auto: create | create-drop`, `spring.sql.init.mode: always`, `liquibase.drop-first: true`, `flyway.clean-disabled: false`, Quarkus `drop-and-create`, `mvn flyway:clean`, `liquibase:dropAll`
  - **Node / TypeScript:** `prisma migrate reset`, `prisma db push --force-reset`, `drizzle-kit drop`, `typeorm schema:drop`, `dropSchema: true`, Sequelize `sync({ force: true })` / `db:drop`, `knex migrate:rollback --all`
  - **Python:** `manage.py flush`, `manage.py reset_db`, `alembic downgrade base`
  - **Rust:** `sqlx database drop/reset`, `diesel database reset`, `sea-orm-cli migrate fresh/reset`
  - **Go:** `goose reset`, `atlas schema clean`, `migrate ... drop`
  - **PHP / Ruby / .NET:** `php artisan migrate:fresh|refresh|db:wipe`, `rails db:drop|reset|schema:load`, `dotnet ef database drop`

---

## Querying Databases (With or Without DBA Access)

### Condition A: Without DBA Access (Existing App Credentials)
`.db-guard/db-query.mjs` auto-discovers credentials from `.env` (`DATABASE_URL` / `DB_*`), Spring `application*.yml` / `.properties`, or `.db-guard/connections.json` (gitignored) **without exposing passwords**, and enforces session-level read-only on the connection:

```bash
node .db-guard/db-query.mjs "SELECT table_name FROM information_schema.tables LIMIT 50"

# Query a secondary microservice database profile defined in .db-guard/connections.json:
node .db-guard/db-query.mjs "SHOW CREATE PROCEDURE billing.sp_invoice_summary" --profile billing
```

### Condition B: With DBA Access (Server-Enforced Roles)
When you have permission to create database users, run the least-privilege script for your engine in [`dba-scripts/`](./dba-scripts):
- [`dba-scripts/mysql-users.sql`](./dba-scripts/mysql-users.sql) (includes `SHOW_ROUTINE` so agents can read stored procedures without `EXECUTE`)
- [`dba-scripts/postgres-users.sql`](./dba-scripts/postgres-users.sql) (enforces `ALTER ROLE ... SET default_transaction_read_only = on`)
- [`dba-scripts/mssql-users.sql`](./dba-scripts/mssql-users.sql) (`db_datareader` + `VIEW DEFINITION`)
- [`dba-scripts/oracle-users.sql`](./dba-scripts/oracle-users.sql)
- [`dba-scripts/mongodb-users.js`](./dba-scripts/mongodb-users.js)

---

## Running Tests

```bash
npm test
```

## License

[MIT](./LICENSE) © Aidil Fitra
