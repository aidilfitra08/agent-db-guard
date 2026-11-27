# AI Agent Setup & Maintainer Playbook (`agent-db-guard`)

If a user asked you to **"read this repository and install / set up `agent-db-guard`"** for them, follow this exact playbook.

---

## 1. Installing `agent-db-guard` Automatically for the User

Ask for command approval if your environment requires it, then run **one** of the commands below using Node.js (`>=18`, zero npm install required):

### Option A — Install Globally Across the User's Entire Machine (Recommended when user wants all projects/agents covered)

Auto-detects every AI coding agent installed in the user's home directory (`~/.cursor`, `~/.claude`, `~/.copilot`, `~/.agents`, `~/.gemini`, `~/.gemini/antigravity`, `~/.hermes`, `~/.codex`, `~/.windsurf`) and installs user-level pre-tool hooks, global skills, and the global `~/.db-guard/` fallback runtime (`defaultTier: "read_only"`):

```bash
# If this repo is cloned locally at <REPO_DIR>:
node "<REPO_DIR>/bin/db-guard.mjs" install-global

# Or directly from GitHub without cloning:
npx github:aidilfitra08/agent-db-guard install-global
```

### Option B — Install Into a Specific Project Repository Only

Installs `.db-guard/` runtime, `policy.json`, and project-scoped agent hooks/skills/rules into `<TARGET_PROJECT_DIR>`:

```bash
# If this repo is cloned locally at <REPO_DIR>:
node "<REPO_DIR>/bin/db-guard.mjs" init "<TARGET_PROJECT_DIR>"

# Or directly from GitHub without cloning:
npx github:aidilfitra08/agent-db-guard init "<TARGET_PROJECT_DIR>"
```

Optional flags for `init`:
- `--agents cursor,claude,copilot,gemini,antigravity,hermes,windsurf,cline,codex` (defaults to `all`)
- `--mcp mysql|postgres|sqlite|mssql|mongodb` (scaffolds a gitignored read-only MCP config)

---

## 2. Strict Rules After Installation (Important!)

1. **Never manually edit or overwrite installed guardrail files:** Always use `bin/db-guard.mjs init` or `bin/db-guard.mjs install-global` (both are idempotent and preserve existing hooks, `CLAUDE.md`, `GEMINI.md`, `AGENTS.md`, and `policy.json`). Once hooks are active, direct AI edits to `.db-guard/*` or hook files are deterministically blocked.
2. **Never run `db-guard policy`, `db-guard unlock`, `db-guard lock`, or `policy-cli.mjs`:** Permission elevation (`safe_write`, `dml_with_where`, `full_access`) is strictly **human-only** and requires a physical OS console (`CONIN$` / `/dev/tty`) plus a random 4-character confirmation code. If the user needs write access, instruct them to run `node .db-guard/policy-cli.mjs` (or `node ~/.db-guard/policy-cli.mjs --global`) in their own terminal.
3. **Verify status safely:** You may run `node "<REPO_DIR>/bin/db-guard.mjs" status` (or `--global`) to confirm the active tier without modifying anything.

---

## 3. Repository Development & Testing

If the user asked you to contribute to `agent-db-guard` itself:
- Zero external runtime dependencies are permitted (`package.json` has no `dependencies`).
- Run the full multi-agent and policy test suite via:
  ```bash
  npm test
  ```
- Keep `templates/skill/SKILL.md` and `skills/db-guardrail/SKILL.md` identical so `db-guard init`, `db-guard install-global`, `skills.sh` (`npx skills add`), Cursor Plugins, and Claude Code Plugins always ship the exact same skill definition.
