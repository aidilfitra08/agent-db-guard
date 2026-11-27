# Changelog

All notable changes to `agent-db-guard` are documented in this file following [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and [Semantic Versioning](https://semver.org/).

## [1.2.0] - 2026-11-27

### Added
- **Clean Uninstall Commands (`db-guard uninstall` & `db-guard uninstall-global`)**: Surgically removes `agent-db-guard` hooks, skills, `.db-guard/` runtime, and managed markdown sections while preserving all other user hooks, settings, and notes (`AGENTS.md`, `CLAUDE.md`, `GEMINI.md`, `copilot-instructions.md`).
- **Dual-Mode Uninstall Security (Hardware TTY + Native IDE Approval Gate)**:
  - Running `uninstall` / `uninstall-global` in a terminal prompts for a 4-character hardware TTY confirmation code (`CONIN$` / `/dev/tty`).
  - When a user asks their AI agent to uninstall `agent-db-guard`, `db-guard-hook.mjs` intercepts standalone `db-guard uninstall [--agent-approved]` commands and returns `ask` across Cursor, Claude Code, GitHub Copilot, and Gemini CLI — forcing a native IDE human confirmation card while hard-blocking (`deny`) any chained commands (`&&`, `;`, `|`) or direct file deletions.
- **Plugin & Suite Positioning**: Updated `package.json`, `.cursor-plugin/plugin.json`, `.claude-plugin/plugin.json`, `README.md`, and `AGENTS.md` to position `agent-db-guard` v1 as an **AI Agent Plugin — Multi-Database Guardrail & Skill Suite**.

### Fixed
- Stripped JS/TS comments and string literals before checking TypeORM `dropSchema` and Sequelize force-sync flags in `db-guard-hook.mjs`, eliminating false positives when editing comments, tests, or error messages.

## [1.1.0] - 2026-11-27

### Added
- **Machine-Wide Global Installer (`db-guard install-global`)**: Auto-detects installed AI coding agents in the user profile (`~/.cursor`, `~/.claude`, `~/.copilot`, `~/.agents`, `~/.gemini`, `~/.gemini/antigravity`, `~/.hermes`, `~/.codex`, `~/.windsurf`) and installs global user-level pre-tool hooks, global skills, and `~/.db-guard/` fallback runtime + `policy.json`.
- **Global Fallback Policy & Connections**: `db-guard-hook.mjs`, `db-query.mjs`, and `policy-cli.mjs` (`--global` / `-g`) now automatically fall back to `~/.db-guard/policy.json` and `~/.db-guard/connections.json` whenever a project does not have a local `.db-guard/` folder.
- **AI Self-Install Playbook (`AGENTS.md`)**: Root instructions enabling any AI coding agent to autonomously install `agent-db-guard` (globally or per-project) when pointed to a local clone or GitHub URL.
- **Ecosystem & Marketplace Manifests**: Added `skills/db-guardrail/SKILL.md` (`skills.sh` / `npx skills add` compatible), `.cursor-plugin/plugin.json`, and `.claude-plugin/plugin.json`.

## [1.0.0] - 2026-11-27

### Added
- Cross-platform GitHub Actions CI matrix (`ubuntu-latest`, `windows-latest`, `macos-latest` on Node.js 20 & 22).
- Automated GitHub Release workflow triggered on SemVer `v*.*.*` tags.
- Open-source governance & security documentation (`SECURITY.md`, `CONTRIBUTING.md`, `CODE_OF_CONDUCT.md`, `.github/CODEOWNERS`, issue & PR templates).
- Complete multi-agent, multi-database, and human-only CLI documentation in `README.md`.

## [0.3.0] - 2026-11-27

### Added
- Universal multi-agent support via `db-guard init --agents all|<list>`:
  - **Cursor:** `.cursor/hooks.json`, `.cursor/rules/database-safety.mdc`, `.cursor/skills/db-guardrail/SKILL.md`
  - **Claude Code:** `.claude/settings.json` (`PreToolUse` hook protocol) & `.claude/skills/db-guardrail/SKILL.md`
  - **GitHub Copilot:** `.github/hooks/db-guard.json`, `.github/skills/db-guardrail/SKILL.md`, & idempotent `.github/copilot-instructions.md` section
  - **Gemini CLI:** `.gemini/settings.json` (`BeforeTool` hook protocol) & `.gemini/skills/db-guardrail/SKILL.md`
  - **Google Antigravity:** `.agent/skills/db-guardrail/SKILL.md` & `.agent/rules/database-safety.md`
  - **Hermes Agent & OpenAI Codex:** `.agents/skills/db-guardrail/SKILL.md`, optional `--hermes-global` (`~/.hermes/skills/`), & idempotent `AGENTS.md` section
  - **Windsurf & Cline / Roo Code:** `.windsurf/rules/database-safety.md` & `.clinerules/database-safety.md`
- Anti-tamper protection extended across all multi-agent hook and settings files.

## [0.2.0] - 2026-11-27

### Added
- Human-only interactive TTY Policy CLI (`db-guard policy`, `db-guard status`, `db-guard lock`) bound directly to OS console (`CONIN$` / `/dev/tty`) with AI-agent environment rejection and random 4-character confirmation codes.
- Auto-expiring temporary permission elevation (`--ttl 15m|30m|2h` / `expiresAt` in `.db-guard/policy.json`) that automatically reverts effective permissions back to `read_only` upon expiration.

## [0.1.0] - 2026-11-27

### Added
- Core 4-tier database policy engine (`read_only`, `safe_write`, `dml_with_where`, `full_access`) with per-schema overrides (`schemaOverrides`) and `ask`/`allow` write confirmation.
- Session-enforced multi-database query runner (`.db-guard/db-query.mjs` + `ReadOnlyQuery.java` JDBC fallback) supporting MySQL/MariaDB, PostgreSQL, SQLite, SQL Server, Oracle, MongoDB, and Redis without requiring DBA role creation.
- Cross-framework ORM & config wipe protection across Spring/Hibernate, Quarkus, Prisma, Drizzle, TypeORM, Sequelize, Knex, Django, Alembic, SQLx, Diesel, SeaORM, Goose, Atlas, Laravel, Rails, EF Core, Flyway, and Liquibase.
- Ready-to-run DBA least-privilege user scripts (`dba-scripts/`) and read-only MCP templates (`mcp-templates/`).
