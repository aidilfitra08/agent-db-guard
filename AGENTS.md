# AI Agent Setup & Maintainer Playbook (`agent-db-guard`)

`agent-db-guard` is an **AI Agent Plugin — Multi-Database Guardrail & Skill Suite**.

If a user asked you to **"read this repository and install, set up, or remove `agent-db-guard`"** for them, follow this exact playbook.

---

## 1. Installing `agent-db-guard` Automatically for the User

Ask for command approval if your environment requires it, then run **one** of the commands below using Node.js (`>=18`, zero npm install required):

### Option A — Install Globally Across the User's Entire Machine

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

## 2. Uninstalling `agent-db-guard` (Approval-Gated)

Only run an uninstall command **when the user explicitly asks you to remove/uninstall `agent-db-guard`**.

- Do **not** try to delete `.db-guard/*` or edit hook files manually (`rm`, `Delete`, `Write`, `Edit` are deterministically blocked by the hook).
- Instead, run **one standalone command** (never chain `&&` or `;` onto an uninstall command — chained commands are hard-blocked). The active `db-guard-hook.mjs` will automatically pause and trigger a **native IDE human confirmation prompt (`ask`)** so the user can approve removal with one click:

```bash
# Remove from a single project repository:
npx github:aidilfitra08/agent-db-guard uninstall "<TARGET_PROJECT_DIR>" --agent-approved
# (Or if db-guard / local clone is available: db-guard uninstall "<TARGET_PROJECT_DIR>" --agent-approved)

# Remove globally across the user's machine:
npx github:aidilfitra08/agent-db-guard uninstall-global --agent-approved
# (Or: db-guard uninstall-global --agent-approved)
```

*(If a human runs `db-guard uninstall` or `db-guard uninstall-global` directly in their own terminal without `--agent-approved`, it prompts for a 4-character hardware TTY confirmation code while preserving all non-`agent-db-guard` settings and instructions.)*

---

## 3. Strict Rules While Guardrail Is Active

1. **Never manually edit or overwrite installed guardrail files:** Always use `init`, `install-global`, `uninstall`, or `uninstall-global`.
2. **Never run `db-guard policy`, `db-guard unlock`, `db-guard lock`, or `policy-cli.mjs`:** Elevating database permissions (`safe_write`, `dml_with_where`, `full_access`) is strictly **human-only** and requires a physical OS console (`CONIN$` / `/dev/tty`) plus a random 4-character confirmation code.
3. **Verify status safely:** You may run `db-guard status` (or `--global`) to check the active tier without modifying anything.

---

## 4. Repository Development & Testing

- Zero external runtime dependencies are permitted (`package.json` has no `dependencies`).
- Run the full multi-agent and policy test suite via `npm test`.
- Keep `templates/skill/SKILL.md` and `skills/db-guardrail/SKILL.md` identical.
