# agent-db-guard

Tamper-proof multi-database safety guardrails and session-enforced read-only query runner for AI coding agents.

Protects **MySQL/MariaDB, PostgreSQL, SQLite, SQL Server, Oracle, ClickHouse/DuckDB, MongoDB, Redis, Neo4j, Cassandra, and DynamoDB** across **Java/Spring, Node/TypeScript, Python, Rust, Go, PHP, Ruby, and .NET** projects.

## Quickstart

Install into any repository:

```bash
npx github:aidilfitra08/agent-db-guard init .
```

Or install globally:

```bash
npm install -g github:aidilfitra08/agent-db-guard
db-guard init /path/to/your-project
```

## Features

- **Human-Only Access Policy (`.db-guard/policy.json`):** 4 tiers (`read_only`, `safe_write`, `dml_with_where`, `full_access`) + per-schema overrides (`schemaOverrides`) + `ask`/`allow` write confirmation. AI agents are deterministically blocked from modifying `.db-guard/*` or hook configs.
- **Works With or Without DBA Access:**
  - **Without DBA Access:** `.db-guard/db-query.mjs` enforces session-level read-only (`SET SESSION TRANSACTION READ ONLY`, `default_transaction_read_only=on`, SQLite `?mode=ro`, etc.) even over existing app credentials.
  - **With DBA Access:** Ready-to-run least-privilege user scripts in `dba-scripts/`.
- **Cross-Framework ORM Wipe Protection:** Blocks destructive startup/CLI resets (`ddl-auto: create-drop`, `prisma migrate reset`, `drizzle-kit drop`, `typeorm schema:drop`, `manage.py flush`, `sqlx database reset`, `artisan migrate:fresh`, `rails db:reset`, `dotnet ef database drop`).

## License

MIT
