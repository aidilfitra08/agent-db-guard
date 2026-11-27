# Security Policy

## Threat Model & Defense-in-Depth

`agent-db-guard` protects development, staging, UAT, and production databases from accidental or hallucinated destructive actions by AI coding agents through four layers:

1. **Deterministic Pre-Execution Hooks (Fail-Closed):** Intercepts shell commands, file writes/edits, and MCP database calls before execution across Cursor, Claude Code, GitHub Copilot, and Gemini CLI / Antigravity. Any parse/runtime error exits with code `2` (fail-closed).
2. **Human-Only Policy Lock:** AI agents are blocked from modifying `.db-guard/policy.json`, hook configurations, or invoking `db-guard policy`. Elevating access via CLI requires a physical/interactive OS console (`CONIN$` on Windows, `/dev/tty` on Linux/macOS), rejects AI agent environment variables, and requires typing a cryptographically random one-time confirmation code.
3. **Session-Level Read-Only Enforcement (No DBA Required):** `.db-guard/db-query.mjs` enforces server/driver read-only transaction modes (`SET SESSION TRANSACTION READ ONLY`, `default_transaction_read_only=on`, SQLite `?mode=ro` + `PRAGMA query_only=ON`, Oracle `SET TRANSACTION READ ONLY`, MSSQL `ApplicationIntent=ReadOnly`) even when using application credentials.
4. **Database Server Least-Privilege Roles (When DBA Access Exists):** Ready-to-run role creation scripts in `dba-scripts/` provide server-enforced privilege boundaries.

> **Important:** Client-side agent hooks are a strong guardrail against accidental/agentic mistakes, not a replacement for network segmentation or least-privilege database credentials in high-security production environments. Whenever you have DBA access, combine `agent-db-guard` with the least-privilege users in `dba-scripts/`.

## Supported Versions

| Version | Supported |
| ------- | --------- |
| `1.0.x` | Yes       |
| `< 1.0` | Upgrade to `1.0.x` |

## Reporting a Vulnerability

Please **do not** open a public GitHub issue for guardrail bypass vulnerabilities. Instead, use **GitHub Private Vulnerability Reporting** (`Security` tab → `Report a vulnerability`) on the repository so a fix and regression test can be released before public disclosure.
