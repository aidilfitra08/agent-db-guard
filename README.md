# agent-db-guard

[![CI](https://github.com/aidilfitra08/agent-db-guard/actions/workflows/ci.yml/badge.svg)](https://github.com/aidilfitra08/agent-db-guard/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](./LICENSE)
[![Zero Dependencies](https://img.shields.io/badge/dependencies-0-brightgreen.svg)](./package.json)

**AI Agent Plugin — Multi-Database Guardrail & Skill Suite**

Tamper-proof pre-tool safety hooks, cross-framework ORM wipe protection, and a session-enforced read-only query runner for AI coding agents — give your agent live context across schemas, views, and cross-database stored procedures **without risking `DELETE`, `TRUNCATE`, `DROP`, or accidental schema resets**, backed by **human-only permission tiers**.

---

## Why `agent-db-guard`?

1. **More Than a Prompt Skill (Full AI Agent Plugin & Guardrail Suite):** Combines Agent Skills (`SKILL.md`), deterministic pre-execution hooks (`db-guard-hook.mjs`), a session-enforced multi-DB query runner (`db-query.mjs`), and a hardware-TTY policy CLI (`policy-cli.mjs`).
2. **Works Across Every Major AI Coding Agent:** One command configures native pre-execution hooks + agent skills/rules for **Cursor**, **Claude Code**, **GitHub Copilot**, **Gemini CLI**, **Google Antigravity**, **Hermes Agent**, **OpenAI Codex**, **Windsurf**, and **Cline / Roo Code**.
3. **Machine-Wide (`install-global`) OR Per-Repo (`init`):** Install once into your user profile (`~/.db-guard/`, `~/.cursor/`, `~/.claude/`, `~/.gemini/`, `~/.agents/`) so **every project on your laptop** is automatically protected, or install locally per repository (`init`) — project-level `.db-guard/policy.json` takes precedence over global fallback.
4. **Works With OR Without DBA Access:**
   - **No DBA Access?** Uses your project's existing `.env` or `application*.yml` credentials while enforcing **server/session-level read-only mode** (`SET SESSION TRANSACTION READ ONLY`, `default_transaction_read_only=on`, SQLite `?mode=ro`, etc.).
   - **Have DBA Access?** Includes ready-to-run least-privilege user scripts in [`dba-scripts/`](./dba-scripts).
5. **Human-Only Permission Control (AI Cannot Self-Elevate):** Access tiers live in `policy.json`. Pre-tool hooks block AI agents from editing policy/hook files or calling `db-guard policy`. Elevating permissions requires a real hardware TTY (`CONIN$` / `/dev/tty`), blocks AI agent environments, prompts a random 4-character confirmation code, and supports **auto-expiring TTLs** (e.g., `--ttl 30m`).
6. **Zero External Dependencies:** Pure Node.js (`>=18`), fast (`<50ms` hook latency), auditable, and cross-platform (Windows, macOS, Linux).

---

## 30-Second Quickstart

### Option A: Protect Every Project & AI Agent on Your Machine (`install-global`)

Auto-detects installed AI agents in your home directory and sets up global hooks, global skills, and `~/.db-guard/policy.json` (`read_only` fallback):

```bash
npx github:aidilfitra08/agent-db-guard install-global
```

### Option B: Install Locally Into a Single Repository (`init`)

```bash
npx github:aidilfitra08/agent-db-guard init .

# Target specific agents or scaffold a read-only MCP config:
npx github:aidilfitra08/agent-db-guard init . --agents cursor,claude --mcp postgres
```

### Option C: Let Your AI Agent Install It for You (Zero-Effort Prompt)

Paste this into Cursor, Claude Code, Copilot, Gemini CLI, or Antigravity (or point it at a local `git clone` of this repo):

> *"Read https://github.com/aidilfitra08/agent-db-guard (see `AGENTS.md`) and run `install-global` so all AI agents on my machine use safe read-only database guardrails."*

Or install the skill via [`skills.sh`](https://skills.sh) / Claude Code Plugins:

```bash
npx skills add aidilfitra08/agent-db-guard
```

---

## Supported AI Agents

| AI Agent | Native Pre-Tool Hook (Repo / Global) | Agent Skill / Rule Installed |
| --- | --- | --- |
| **Cursor** | `.cursor/hooks.json` / `~/.cursor/hooks.json` | `.cursor/skills/db-guardrail/` + `.cursor/rules/database-safety.mdc` |
| **Claude Code** | `.claude/settings.json` / `~/.claude/settings.json` (`PreToolUse`) | `.claude/skills/db-guardrail/` + `~/.claude/CLAUDE.md` |
| **GitHub Copilot** | `.github/hooks/db-guard.json` (`preToolUse`) | `.github/skills/db-guardrail/` + `~/.agents/skills/` + `copilot-instructions.md` |
| **Gemini CLI** | `.gemini/settings.json` / `~/.gemini/settings.json` (`BeforeTool`) | `.gemini/skills/db-guardrail/` + `~/.gemini/GEMINI.md` |
| **Google Antigravity** | `~/.gemini/settings.json` + runner enforcement | `.agent/skills/db-guardrail/` + `~/.gemini/antigravity/skills/` |
| **Hermes Agent** | Runner enforcement (`db-query.mjs`) | `.agents/skills/db-guardrail/` + `~/.hermes/skills/` + `AGENTS.md` |
| **OpenAI Codex / Aider / OpenCode** | Runner enforcement (`db-query.mjs`) | `.agents/skills/db-guardrail/` + `~/.codex/skills/` + `AGENTS.md` |
| **Windsurf & Cline / Roo Code** | Runner enforcement (`db-query.mjs`) | `.windsurf/rules/` + `~/.codeium/windsurf/memories/global_rules.md` + `.clinerules/` |

*(Re-running `init` or `install-global` is completely idempotent: existing hooks in `settings.json`/`hooks.json` and existing content in `CLAUDE.md`/`GEMINI.md`/`AGENTS.md`/`copilot-instructions.md` are preserved.)*

---

## Uninstalling Cleanly (Human TTY or Approval-Gated AI Uninstall)

`agent-db-guard` removes only its own hooks, skills, `.db-guard/` runtime, and managed markdown sections — leaving all your other hooks, settings, and notes untouched.

### 1. In Your Own Terminal (Prompts 4-Char Hardware TTY Confirmation Code)

```bash
# Remove from the current repository:
npx github:aidilfitra08/agent-db-guard uninstall .

# Remove globally across your machine:
npx github:aidilfitra08/agent-db-guard uninstall-global
```

### 2. Asking Your AI Agent to Uninstall It for You

AI agents are hard-blocked from silently deleting `.db-guard/*` or editing hook files (`rm`, `Write`, `Edit` are denied). However, if you explicitly ask your AI *"uninstall `agent-db-guard` for me"*, it runs `db-guard uninstall . --agent-approved` (standalone — command chaining is blocked), which triggers a **mandatory native IDE confirmation card (`ask`)** so nothing is removed unless you click **Approve**.

---

## Human-Only Access Control & Interactive CLI

By default, every project and global profile starts locked in **`read_only`** mode. AI agents are deterministically blocked from modifying `.db-guard/*`, `~/.db-guard/*`, or running `db-guard policy`.

As a human developer in your own terminal, manage permissions effortlessly:

```bash
# Check current effective tier, TTL countdown, and per-schema overrides:
node .db-guard/policy-cli.mjs status
# (Or check global machine-wide policy: node ~/.db-guard/policy-cli.mjs status --global)

# Launch the interactive human-only wizard (prompts menu + random 4-char challenge code):
node .db-guard/policy-cli.mjs

# Shorthand: grant safe_write for 30 minutes (auto-reverts to read_only after 30m!):
node .db-guard/policy-cli.mjs policy safe_write --ttl 30m

# Grant safe_write on dev_orders while keeping prod_users strictly read_only:
node .db-guard/policy-cli.mjs policy read_only --schema dev_orders=safe_write --schema prod_users=read_only

# Instantly lock back to read_only:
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
  - **Node / TypeScript:** `prisma migrate reset`, `prisma db push --force-reset`, `drizzle-kit drop`, `typeorm schema:drop`, TypeORM `dropSchema`, Sequelize force-sync / `db:drop`, `knex migrate:rollback --all`
  - **Python:** `manage.py flush`, `manage.py reset_db`, `alembic downgrade base`
  - **Rust:** `sqlx database drop/reset`, `diesel database reset`, `sea-orm-cli migrate fresh/reset`
  - **Go:** `goose reset`, `atlas schema clean`, `migrate ... drop`
  - **PHP / Ruby / .NET:** `php artisan migrate:fresh|refresh|db:wipe`, `rails db:drop|reset|schema:load`, `dotnet ef database drop`

---

## Querying Databases (With or Without DBA Access)

### Condition A: Without DBA Access (Existing App Credentials)
`db-query.mjs` auto-discovers credentials from `.env` (`DATABASE_URL` / `DB_*`), Spring `application*.yml` / `.properties`, or `.db-guard/connections.json` (gitignored) **without exposing passwords**, and enforces session-level read-only on the connection:

```bash
# Project-local runner (or ~/.db-guard/db-query.mjs when installed globally):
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
