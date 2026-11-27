import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, "..");

function ensureGitignore(targetDir, entries) {
  const gitignorePath = path.join(targetDir, ".gitignore");
  const content = fs.existsSync(gitignorePath) ? fs.readFileSync(gitignorePath, "utf8") : "";
  const lines = new Set(content.split(/\r?\n/).map((l) => l.trim()));
  const missing = entries.filter((e) => !lines.has(e));
  if (missing.length === 0) return;

  const addition =
    (content && !content.endsWith("\n") ? "\n" : "") +
    "\n# Local AI database credentials (never commit)\n" +
    missing.join("\n") +
    "\n";
  fs.writeFileSync(gitignorePath, content + addition);
  console.log(`  [gitignore] Added ${missing.join(", ")}`);
}

function mergeCursorHooks(targetHooksPath) {
  const hookCommand = "node .db-guard/db-guard-hook.mjs";
  const entry = { command: hookCommand, timeout: 5, failClosed: true };
  const events = ["beforeShellExecution", "beforeMCPExecution", "preToolUse"];

  const existing = fs.existsSync(targetHooksPath)
    ? JSON.parse(fs.readFileSync(targetHooksPath, "utf8"))
    : { version: 1, hooks: {} };

  existing.version = existing.version || 1;
  existing.hooks = existing.hooks || {};

  for (const ev of events) {
    existing.hooks[ev] = Array.isArray(existing.hooks[ev]) ? existing.hooks[ev] : [];
    if (!existing.hooks[ev].some((h) => h.command === hookCommand)) {
      existing.hooks[ev].push({ ...entry });
    }
  }

  fs.mkdirSync(path.dirname(targetHooksPath), { recursive: true });
  fs.writeFileSync(targetHooksPath, JSON.stringify(existing, null, 2) + "\n");
  console.log(`  [hook] Configured ${targetHooksPath}`);
}

export function installGuardrail({ targetDir, mcpEngine = null }) {
  const resolvedTarget = path.resolve(targetDir || process.cwd());
  if (!fs.existsSync(resolvedTarget) || !fs.statSync(resolvedTarget).isDirectory()) {
    throw new Error(`Target directory does not exist: ${resolvedTarget}`);
  }

  console.log(`\nInstalling agent-db-guard into: ${resolvedTarget}\n`);

  const dbGuardDir = path.join(resolvedTarget, ".db-guard");
  fs.mkdirSync(dbGuardDir, { recursive: true });

  // 1. Copy core runtime scripts into .db-guard/
  const runtimeSrc = path.join(ROOT_DIR, "templates", "runtime");
  for (const file of ["db-guard-hook.mjs", "db-query.mjs", "policy-cli.mjs", "ReadOnlyQuery.java", "connections.example.json"]) {
    fs.copyFileSync(path.join(runtimeSrc, file), path.join(dbGuardDir, file));
    console.log(`  [runtime] .db-guard/${file}`);
  }

  // 2. Create human-only .db-guard/policy.json ONLY if not present
  const policyPath = path.join(dbGuardDir, "policy.json");
  if (!fs.existsSync(policyPath)) {
    fs.copyFileSync(path.join(runtimeSrc, "policy.default.json"), policyPath);
    console.log(`  [policy] Created .db-guard/policy.json (defaultTier: "read_only")`);
  } else {
    console.log(`  [policy] Preserved existing .db-guard/policy.json`);
  }

  // 3. Install Cursor hooks, rules, and skill
  mergeCursorHooks(path.join(resolvedTarget, ".cursor", "hooks.json"));

  const cursorRulesDir = path.join(resolvedTarget, ".cursor", "rules");
  fs.mkdirSync(cursorRulesDir, { recursive: true });
  fs.copyFileSync(path.join(ROOT_DIR, "templates", "rules", "database-safety.mdc"), path.join(cursorRulesDir, "database-safety.mdc"));
  console.log("  [rule] .cursor/rules/database-safety.mdc");

  const cursorSkillDir = path.join(resolvedTarget, ".cursor", "skills", "db-guardrail");
  fs.mkdirSync(cursorSkillDir, { recursive: true });
  fs.copyFileSync(path.join(ROOT_DIR, "templates", "skill", "SKILL.md"), path.join(cursorSkillDir, "SKILL.md"));
  console.log("  [skill] .cursor/skills/db-guardrail/SKILL.md");

  // 4. Optional MCP template
  if (mcpEngine) {
    const mcpSrc = path.join(ROOT_DIR, "mcp-templates", `${mcpEngine}-readonly.mcp.json`);
    const mcpDest = path.join(resolvedTarget, ".cursor", "mcp.json");
    if (!fs.existsSync(mcpSrc)) {
      console.warn(`  [warn] Unknown --mcp template "${mcpEngine}". Available: mysql, postgres, sqlite, mssql, mongodb`);
    } else if (!fs.existsSync(mcpDest)) {
      fs.copyFileSync(mcpSrc, mcpDest);
      console.log(`  [mcp] Created .cursor/mcp.json from ${mcpEngine} template`);
    } else {
      console.log("  [mcp] Preserved existing .cursor/mcp.json");
    }
  }

  // 5. Gitignore sensitive connection files
  ensureGitignore(resolvedTarget, [".db-guard/connections.json", ".cursor/mcp.json", ".cursor/db-connections.json"]);

  console.log("\nDone! Database guardrails are active (defaultTier: read_only).\n");
}
