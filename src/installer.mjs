import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, "..");

export const SUPPORTED_AGENTS = [
  "cursor",
  "claude",
  "copilot",
  "gemini",
  "antigravity",
  "hermes",
  "windsurf",
  "cline",
  "codex",
];

const MANAGED_START = "<!-- agent-db-guard:start -->";
const MANAGED_END = "<!-- agent-db-guard:end -->";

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

function copyFileMkdir(src, dest, label) {
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  fs.copyFileSync(src, dest);
  console.log(`  [${label}] ${dest}`);
}

function rmPathIfExists(targetPath, label) {
  if (!fs.existsSync(targetPath)) return false;
  fs.rmSync(targetPath, { recursive: true, force: true });
  console.log(`  [removed:${label}] ${targetPath}`);
  return true;
}

function pruneEmptyParentDirs(startDir, stopAtDir) {
  let cur = path.resolve(startDir);
  const stop = path.resolve(stopAtDir);
  while (cur.startsWith(stop) && cur !== stop) {
    if (!fs.existsSync(cur)) {
      cur = path.dirname(cur);
      continue;
    }
    try {
      const entries = fs.readdirSync(cur);
      if (entries.length === 0) {
        fs.rmdirSync(cur);
        cur = path.dirname(cur);
      } else {
        break;
      }
    } catch {
      break;
    }
  }
}

function upsertManagedMarkdownBlock(filePath, markdownBody, label) {
  const block = `${MANAGED_START}\n${markdownBody.trim()}\n${MANAGED_END}`;
  if (!fs.existsSync(filePath)) {
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    fs.writeFileSync(filePath, block + "\n");
    console.log(`  [${label}] Created ${filePath}`);
    return;
  }

  const existing = fs.readFileSync(filePath, "utf8");
  if (existing.includes(MANAGED_START) && existing.includes(MANAGED_END)) {
    const startIdx = existing.indexOf(MANAGED_START);
    const endIdx = existing.indexOf(MANAGED_END) + MANAGED_END.length;
    const updated = existing.slice(0, startIdx) + block + existing.slice(endIdx);
    fs.writeFileSync(filePath, updated);
    console.log(`  [${label}] Updated managed section in ${filePath}`);
  } else {
    const sep = existing.endsWith("\n") ? "\n" : "\n\n";
    fs.writeFileSync(filePath, existing + sep + block + "\n");
    console.log(`  [${label}] Appended managed section to ${filePath}`);
  }
}

function removeManagedMarkdownBlock(filePath, label, rootStopDir) {
  if (!fs.existsSync(filePath)) return;
  const existing = fs.readFileSync(filePath, "utf8");
  if (!existing.includes(MANAGED_START) || !existing.includes(MANAGED_END)) return;

  const startIdx = existing.indexOf(MANAGED_START);
  const endIdx = existing.indexOf(MANAGED_END) + MANAGED_END.length;
  const cleaned = (existing.slice(0, startIdx) + existing.slice(endIdx)).replace(/\n{3,}/g, "\n\n").trim();

  if (!cleaned) {
    fs.rmSync(filePath, { force: true });
    console.log(`  [removed:${label}] ${filePath}`);
    if (rootStopDir) pruneEmptyParentDirs(path.dirname(filePath), rootStopDir);
  } else {
    fs.writeFileSync(filePath, cleaned + "\n");
    console.log(`  [cleaned:${label}] Removed managed section from ${filePath}`);
  }
}

function mergeCursorHooks(targetHooksPath, hookCommand = "node .db-guard/db-guard-hook.mjs --agent cursor") {
  const entry = { command: hookCommand, timeout: 5, failClosed: true };
  const events = ["beforeShellExecution", "beforeMCPExecution", "preToolUse"];

  const existing = fs.existsSync(targetHooksPath)
    ? JSON.parse(fs.readFileSync(targetHooksPath, "utf8"))
    : { version: 1, hooks: {} };
  existing.version = existing.version || 1;
  existing.hooks = existing.hooks || {};

  for (const ev of events) {
    existing.hooks[ev] = Array.isArray(existing.hooks[ev])
      ? existing.hooks[ev].filter((h) => !String(h.command || "").includes("db-guard-hook.mjs"))
      : [];
    existing.hooks[ev].push({ ...entry });
  }

  fs.mkdirSync(path.dirname(targetHooksPath), { recursive: true });
  fs.writeFileSync(targetHooksPath, JSON.stringify(existing, null, 2) + "\n");
  console.log(`  [cursor] ${targetHooksPath}`);
}

function removeCursorHooks(targetHooksPath, rootStopDir) {
  if (!fs.existsSync(targetHooksPath)) return;
  let existing;
  try {
    existing = JSON.parse(fs.readFileSync(targetHooksPath, "utf8"));
  } catch {
    return;
  }
  if (!existing?.hooks || typeof existing.hooks !== "object") return;

  let changed = false;
  for (const ev of Object.keys(existing.hooks)) {
    if (!Array.isArray(existing.hooks[ev])) continue;
    const before = existing.hooks[ev].length;
    existing.hooks[ev] = existing.hooks[ev].filter((h) => !String(h.command || "").includes("db-guard-hook.mjs"));
    if (existing.hooks[ev].length !== before) changed = true;
    if (existing.hooks[ev].length === 0) delete existing.hooks[ev];
  }
  if (!changed) return;

  const remainingKeys = Object.keys(existing).filter((k) => k !== "version" && k !== "hooks");
  if (Object.keys(existing.hooks).length === 0 && remainingKeys.length === 0) {
    fs.rmSync(targetHooksPath, { force: true });
    console.log(`  [removed:cursor] ${targetHooksPath}`);
    if (rootStopDir) pruneEmptyParentDirs(path.dirname(targetHooksPath), rootStopDir);
  } else {
    fs.writeFileSync(targetHooksPath, JSON.stringify(existing, null, 2) + "\n");
    console.log(`  [cleaned:cursor] Removed db-guard hook from ${targetHooksPath}`);
  }
}

function mergeClaudeSettings(settingsPath, hookCommand = "node .db-guard/db-guard-hook.mjs --agent claude") {
  const existing = fs.existsSync(settingsPath) ? JSON.parse(fs.readFileSync(settingsPath, "utf8")) : {};
  existing.hooks = existing.hooks || {};
  existing.hooks.PreToolUse = Array.isArray(existing.hooks.PreToolUse)
    ? existing.hooks.PreToolUse.filter(
        (entry) => !Array.isArray(entry.hooks) || !entry.hooks.some((h) => String(h.command || "").includes("db-guard-hook.mjs"))
      )
    : [];

  existing.hooks.PreToolUse.push({
    matcher: "Bash|Edit|Write|MultiEdit|NotebookEdit|mcp__.*",
    hooks: [{ type: "command", command: hookCommand, timeout: 5 }],
  });

  fs.mkdirSync(path.dirname(settingsPath), { recursive: true });
  fs.writeFileSync(settingsPath, JSON.stringify(existing, null, 2) + "\n");
  console.log(`  [claude] ${settingsPath}`);
}

function removeClaudeSettings(settingsPath, rootStopDir) {
  if (!fs.existsSync(settingsPath)) return;
  let existing;
  try {
    existing = JSON.parse(fs.readFileSync(settingsPath, "utf8"));
  } catch {
    return;
  }
  if (!Array.isArray(existing?.hooks?.PreToolUse)) return;

  const before = existing.hooks.PreToolUse.length;
  existing.hooks.PreToolUse = existing.hooks.PreToolUse.filter(
    (entry) => !Array.isArray(entry.hooks) || !entry.hooks.some((h) => String(h.command || "").includes("db-guard-hook.mjs"))
  );
  if (existing.hooks.PreToolUse.length === before) return;

  if (existing.hooks.PreToolUse.length === 0) delete existing.hooks.PreToolUse;
  if (Object.keys(existing.hooks).length === 0) delete existing.hooks;

  if (Object.keys(existing).length === 0) {
    fs.rmSync(settingsPath, { force: true });
    console.log(`  [removed:claude] ${settingsPath}`);
    if (rootStopDir) pruneEmptyParentDirs(path.dirname(settingsPath), rootStopDir);
  } else {
    fs.writeFileSync(settingsPath, JSON.stringify(existing, null, 2) + "\n");
    console.log(`  [cleaned:claude] Removed db-guard hook from ${settingsPath}`);
  }
}

function writeCopilotHooks(hooksPath, hookCmd = "node .db-guard/db-guard-hook.mjs --agent copilot") {
  const cfg = {
    version: 1,
    hooks: {
      preToolUse: [
        {
          type: "command",
          bash: hookCmd,
          powershell: hookCmd,
          timeoutSec: 5,
        },
      ],
    },
  };
  fs.mkdirSync(path.dirname(hooksPath), { recursive: true });
  fs.writeFileSync(hooksPath, JSON.stringify(cfg, null, 2) + "\n");
  console.log(`  [copilot] ${hooksPath}`);
}

function mergeGeminiSettings(settingsPath, hookCommand = "node .db-guard/db-guard-hook.mjs --agent gemini") {
  const existing = fs.existsSync(settingsPath) ? JSON.parse(fs.readFileSync(settingsPath, "utf8")) : {};
  existing.hooks = existing.hooks || {};
  existing.hooks.BeforeTool = Array.isArray(existing.hooks.BeforeTool)
    ? existing.hooks.BeforeTool.filter(
        (entry) => !Array.isArray(entry.hooks) || !entry.hooks.some((h) => String(h.command || "").includes("db-guard-hook.mjs"))
      )
    : [];

  existing.hooks.BeforeTool.push({
    matcher: ".*",
    hooks: [{ name: "agent-db-guard", type: "command", command: hookCommand, timeout: 5000 }],
  });

  fs.mkdirSync(path.dirname(settingsPath), { recursive: true });
  fs.writeFileSync(settingsPath, JSON.stringify(existing, null, 2) + "\n");
  console.log(`  [gemini] ${settingsPath}`);
}

function removeGeminiSettings(settingsPath, rootStopDir) {
  if (!fs.existsSync(settingsPath)) return;
  let existing;
  try {
    existing = JSON.parse(fs.readFileSync(settingsPath, "utf8"));
  } catch {
    return;
  }
  if (!Array.isArray(existing?.hooks?.BeforeTool)) return;

  const before = existing.hooks.BeforeTool.length;
  existing.hooks.BeforeTool = existing.hooks.BeforeTool.filter(
    (entry) => !Array.isArray(entry.hooks) || !entry.hooks.some((h) => String(h.command || "").includes("db-guard-hook.mjs"))
  );
  if (existing.hooks.BeforeTool.length === before) return;

  if (existing.hooks.BeforeTool.length === 0) delete existing.hooks.BeforeTool;
  if (Object.keys(existing.hooks).length === 0) delete existing.hooks;

  if (Object.keys(existing).length === 0) {
    fs.rmSync(settingsPath, { force: true });
    console.log(`  [removed:gemini] ${settingsPath}`);
    if (rootStopDir) pruneEmptyParentDirs(path.dirname(settingsPath), rootStopDir);
  } else {
    fs.writeFileSync(settingsPath, JSON.stringify(existing, null, 2) + "\n");
    console.log(`  [cleaned:gemini] Removed db-guard hook from ${settingsPath}`);
  }
}

function resolveAgentsList(agentsOption) {
  if (!agentsOption || agentsOption === "all") return new Set(SUPPORTED_AGENTS);
  const selected = new Set();
  for (const raw of String(agentsOption).split(",")) {
    const a = raw.trim().toLowerCase();
    if (!a) continue;
    if (a === "all") return new Set(SUPPORTED_AGENTS);
    if (!SUPPORTED_AGENTS.includes(a)) {
      throw new Error(`Unknown agent "${a}". Supported: all, ${SUPPORTED_AGENTS.join(", ")}`);
    }
    selected.add(a);
  }
  return selected;
}

function detectInstalledGlobalAgents(homeDir) {
  const detected = new Set();
  if (fs.existsSync(path.join(homeDir, ".cursor"))) detected.add("cursor");
  if (fs.existsSync(path.join(homeDir, ".claude"))) detected.add("claude");
  if (fs.existsSync(path.join(homeDir, ".copilot")) || fs.existsSync(path.join(homeDir, ".agents"))) detected.add("copilot");
  if (fs.existsSync(path.join(homeDir, ".gemini"))) detected.add("gemini");
  if (fs.existsSync(path.join(homeDir, ".gemini", "antigravity"))) detected.add("antigravity");
  if (fs.existsSync(path.join(homeDir, ".hermes"))) detected.add("hermes");
  if (fs.existsSync(path.join(homeDir, ".codex"))) detected.add("codex");
  if (fs.existsSync(path.join(homeDir, ".windsurf")) || fs.existsSync(path.join(homeDir, ".codeium", "windsurf"))) detected.add("windsurf");

  if (detected.size === 0) {
    for (const def of ["cursor", "claude", "copilot", "gemini"]) detected.add(def);
  }
  return detected;
}

function copyRuntimeFiles(dbGuardDir, labelPrefix = ".db-guard") {
  fs.mkdirSync(dbGuardDir, { recursive: true });
  const runtimeSrc = path.join(ROOT_DIR, "templates", "runtime");
  for (const file of ["db-guard-hook.mjs", "db-query.mjs", "policy-cli.mjs", "ReadOnlyQuery.java", "connections.example.json"]) {
    fs.copyFileSync(path.join(runtimeSrc, file), path.join(dbGuardDir, file));
    console.log(`  [runtime] ${labelPrefix}/${file}`);
  }

  const policyPath = path.join(dbGuardDir, "policy.json");
  if (!fs.existsSync(policyPath)) {
    fs.copyFileSync(path.join(runtimeSrc, "policy.default.json"), policyPath);
    console.log(`  [policy] Created ${labelPrefix}/policy.json (defaultTier: "read_only")`);
  } else {
    console.log(`  [policy] Preserved existing ${labelPrefix}/policy.json`);
  }
}

export function installGuardrail({ targetDir, mcpEngine = null, agents = "all", hermesGlobal = false }) {
  const resolvedTarget = path.resolve(targetDir || process.cwd());
  if (!fs.existsSync(resolvedTarget) || !fs.statSync(resolvedTarget).isDirectory()) {
    throw new Error(`Target directory does not exist: ${resolvedTarget}`);
  }

  const activeAgents = resolveAgentsList(agents);
  console.log(`\nInstalling agent-db-guard into: ${resolvedTarget}`);
  console.log(`Target agents: ${Array.from(activeAgents).join(", ")}\n`);

  const dbGuardDir = path.join(resolvedTarget, ".db-guard");
  copyRuntimeFiles(dbGuardDir, ".db-guard");

  const skillSrc = path.join(ROOT_DIR, "templates", "skill", "SKILL.md");
  const mdRuleSrc = path.join(ROOT_DIR, "templates", "rules", "database-safety.md");
  const mdRuleContent = fs.readFileSync(mdRuleSrc, "utf8");

  if (activeAgents.has("cursor")) {
    mergeCursorHooks(path.join(resolvedTarget, ".cursor", "hooks.json"));
    copyFileMkdir(path.join(ROOT_DIR, "templates", "rules", "database-safety.mdc"), path.join(resolvedTarget, ".cursor", "rules", "database-safety.mdc"), "cursor");
    copyFileMkdir(skillSrc, path.join(resolvedTarget, ".cursor", "skills", "db-guardrail", "SKILL.md"), "cursor");
  }

  if (activeAgents.has("claude")) {
    mergeClaudeSettings(path.join(resolvedTarget, ".claude", "settings.json"));
    copyFileMkdir(skillSrc, path.join(resolvedTarget, ".claude", "skills", "db-guardrail", "SKILL.md"), "claude");
  }

  if (activeAgents.has("copilot")) {
    writeCopilotHooks(path.join(resolvedTarget, ".github", "hooks", "db-guard.json"));
    copyFileMkdir(skillSrc, path.join(resolvedTarget, ".github", "skills", "db-guardrail", "SKILL.md"), "copilot");
    upsertManagedMarkdownBlock(path.join(resolvedTarget, ".github", "copilot-instructions.md"), mdRuleContent, "copilot");
  }

  if (activeAgents.has("gemini")) {
    mergeGeminiSettings(path.join(resolvedTarget, ".gemini", "settings.json"));
    copyFileMkdir(skillSrc, path.join(resolvedTarget, ".gemini", "skills", "db-guardrail", "SKILL.md"), "gemini");
  }

  if (activeAgents.has("antigravity")) {
    copyFileMkdir(skillSrc, path.join(resolvedTarget, ".agent", "skills", "db-guardrail", "SKILL.md"), "antigravity");
    copyFileMkdir(mdRuleSrc, path.join(resolvedTarget, ".agent", "rules", "database-safety.md"), "antigravity");
  }

  if (activeAgents.has("hermes") || activeAgents.has("codex")) {
    copyFileMkdir(skillSrc, path.join(resolvedTarget, ".agents", "skills", "db-guardrail", "SKILL.md"), "agents-skill");
    upsertManagedMarkdownBlock(path.join(resolvedTarget, "AGENTS.md"), mdRuleContent, "agents-md");
  }

  if (hermesGlobal) {
    const hermesDest = path.join(os.homedir(), ".hermes", "skills", "db-guardrail", "SKILL.md");
    copyFileMkdir(skillSrc, hermesDest, "hermes-global");
  }

  if (activeAgents.has("windsurf")) {
    copyFileMkdir(mdRuleSrc, path.join(resolvedTarget, ".windsurf", "rules", "database-safety.md"), "windsurf");
  }

  if (activeAgents.has("cline")) {
    copyFileMkdir(mdRuleSrc, path.join(resolvedTarget, ".clinerules", "database-safety.md"), "cline");
  }

  if (mcpEngine) {
    const mcpSrc = path.join(ROOT_DIR, "mcp-templates", `${mcpEngine}-readonly.mcp.json`);
    if (!fs.existsSync(mcpSrc)) {
      console.warn(`  [warn] Unknown --mcp template "${mcpEngine}". Available: mysql, postgres, sqlite, mssql, mongodb`);
    } else {
      const mcpDest = path.join(resolvedTarget, ".cursor", "mcp.json");
      if (!fs.existsSync(mcpDest)) {
        copyFileMkdir(mcpSrc, mcpDest, "mcp");
      }
      if (activeAgents.has("claude")) {
        const claudeMcpDest = path.join(resolvedTarget, ".mcp.json");
        if (!fs.existsSync(claudeMcpDest)) copyFileMkdir(mcpSrc, claudeMcpDest, "mcp");
      }
    }
  }

  ensureGitignore(resolvedTarget, [
    ".db-guard/connections.json",
    ".cursor/mcp.json",
    ".cursor/db-connections.json",
    ".mcp.json",
  ]);

  console.log("\nDone! Multi-agent database guardrails are active (defaultTier: read_only).\n");
}

export function installGlobalGuardrail({ homeDir = os.homedir(), agents = "auto" } = {}) {
  const resolvedHome = path.resolve(homeDir);
  if (!fs.existsSync(resolvedHome) || !fs.statSync(resolvedHome).isDirectory()) {
    throw new Error(`Home directory does not exist: ${resolvedHome}`);
  }

  const activeAgents =
    !agents || agents === "auto"
      ? detectInstalledGlobalAgents(resolvedHome)
      : resolveAgentsList(agents);

  console.log(`\nInstalling global user-level agent-db-guard into: ${resolvedHome}`);
  console.log(`Active global agents: ${Array.from(activeAgents).join(", ")}\n`);

  const globalDbGuardDir = path.join(resolvedHome, ".db-guard");
  copyRuntimeFiles(globalDbGuardDir, "~/.db-guard");

  const globalHookScript = path.join(globalDbGuardDir, "db-guard-hook.mjs").replace(/\\/g, "/");
  const skillSrc = path.join(ROOT_DIR, "templates", "skill", "SKILL.md");
  const mdRuleSrc = path.join(ROOT_DIR, "templates", "rules", "database-safety.md");
  const mdRuleContent = fs.readFileSync(mdRuleSrc, "utf8");

  copyFileMkdir(skillSrc, path.join(resolvedHome, ".agents", "skills", "db-guardrail", "SKILL.md"), "shared-agents-skill");

  if (activeAgents.has("cursor")) {
    mergeCursorHooks(
      path.join(resolvedHome, ".cursor", "hooks.json"),
      `node "${globalHookScript}" --agent cursor`
    );
    copyFileMkdir(skillSrc, path.join(resolvedHome, ".cursor", "skills", "db-guardrail", "SKILL.md"), "cursor-global");

    const cursorStoresRoot = path.join(resolvedHome, "AppData", "Local", "Cursor", "AgentStores", "cursor_agent_stores");
    if (fs.existsSync(cursorStoresRoot)) {
      for (const entry of fs.readdirSync(cursorStoresRoot, { withFileTypes: true })) {
        if (entry.isDirectory() && /-u\d+$/i.test(entry.name)) {
          const personalStoreFiles = path.join(cursorStoresRoot, entry.name, "files");
          if (fs.existsSync(personalStoreFiles)) {
            copyFileMkdir(skillSrc, path.join(personalStoreFiles, "skills", "db-guardrail", "SKILL.md"), "cursor-personal-store");
          }
        }
      }
    }
  }

  if (activeAgents.has("claude")) {
    mergeClaudeSettings(
      path.join(resolvedHome, ".claude", "settings.json"),
      `node "${globalHookScript}" --agent claude`
    );
    copyFileMkdir(skillSrc, path.join(resolvedHome, ".claude", "skills", "db-guardrail", "SKILL.md"), "claude-global");
    upsertManagedMarkdownBlock(path.join(resolvedHome, ".claude", "CLAUDE.md"), mdRuleContent, "claude-global");
  }

  if (activeAgents.has("copilot")) {
    copyFileMkdir(skillSrc, path.join(resolvedHome, ".copilot", "skills", "db-guardrail", "SKILL.md"), "copilot-global");
    upsertManagedMarkdownBlock(path.join(resolvedHome, ".copilot", "copilot-instructions.md"), mdRuleContent, "copilot-global");
  }

  if (activeAgents.has("gemini") || activeAgents.has("antigravity")) {
    mergeGeminiSettings(
      path.join(resolvedHome, ".gemini", "settings.json"),
      `node "${globalHookScript}" --agent gemini`
    );
    copyFileMkdir(skillSrc, path.join(resolvedHome, ".gemini", "skills", "db-guardrail", "SKILL.md"), "gemini-global");
    upsertManagedMarkdownBlock(path.join(resolvedHome, ".gemini", "GEMINI.md"), mdRuleContent, "gemini-global");
  }

  if (activeAgents.has("antigravity")) {
    copyFileMkdir(skillSrc, path.join(resolvedHome, ".gemini", "antigravity", "skills", "db-guardrail", "SKILL.md"), "antigravity-global");
  }

  if (activeAgents.has("hermes")) {
    copyFileMkdir(skillSrc, path.join(resolvedHome, ".hermes", "skills", "db-guardrail", "SKILL.md"), "hermes-global");
  }

  if (activeAgents.has("codex")) {
    copyFileMkdir(skillSrc, path.join(resolvedHome, ".codex", "skills", "db-guardrail", "SKILL.md"), "codex-global");
    upsertManagedMarkdownBlock(path.join(resolvedHome, ".codex", "AGENTS.md"), mdRuleContent, "codex-global");
  }

  if (activeAgents.has("windsurf")) {
    upsertManagedMarkdownBlock(
      path.join(resolvedHome, ".codeium", "windsurf", "memories", "global_rules.md"),
      mdRuleContent,
      "windsurf-global"
    );
  }

  console.log("\nDone! Global user-level database guardrails are active across your machine (defaultTier: read_only).\n");
}

export function uninstallGuardrail({ targetDir } = {}) {
  const resolvedTarget = path.resolve(targetDir || process.cwd());
  if (!fs.existsSync(resolvedTarget) || !fs.statSync(resolvedTarget).isDirectory()) {
    throw new Error(`Target directory does not exist: ${resolvedTarget}`);
  }

  console.log(`\nUninstalling agent-db-guard from repository: ${resolvedTarget}\n`);

  rmPathIfExists(path.join(resolvedTarget, ".db-guard"), "runtime");

  // Cursor
  removeCursorHooks(path.join(resolvedTarget, ".cursor", "hooks.json"), resolvedTarget);
  rmPathIfExists(path.join(resolvedTarget, ".cursor", "rules", "database-safety.mdc"), "cursor");
  rmPathIfExists(path.join(resolvedTarget, ".cursor", "skills", "db-guardrail"), "cursor");
  pruneEmptyParentDirs(path.join(resolvedTarget, ".cursor", "rules"), resolvedTarget);
  pruneEmptyParentDirs(path.join(resolvedTarget, ".cursor", "skills"), resolvedTarget);

  // Claude Code
  removeClaudeSettings(path.join(resolvedTarget, ".claude", "settings.json"), resolvedTarget);
  rmPathIfExists(path.join(resolvedTarget, ".claude", "skills", "db-guardrail"), "claude");
  pruneEmptyParentDirs(path.join(resolvedTarget, ".claude", "skills"), resolvedTarget);

  // GitHub Copilot
  rmPathIfExists(path.join(resolvedTarget, ".github", "hooks", "db-guard.json"), "copilot");
  rmPathIfExists(path.join(resolvedTarget, ".github", "skills", "db-guardrail"), "copilot");
  removeManagedMarkdownBlock(path.join(resolvedTarget, ".github", "copilot-instructions.md"), "copilot", resolvedTarget);
  pruneEmptyParentDirs(path.join(resolvedTarget, ".github", "hooks"), resolvedTarget);
  pruneEmptyParentDirs(path.join(resolvedTarget, ".github", "skills"), resolvedTarget);

  // Gemini CLI & Antigravity
  removeGeminiSettings(path.join(resolvedTarget, ".gemini", "settings.json"), resolvedTarget);
  rmPathIfExists(path.join(resolvedTarget, ".gemini", "skills", "db-guardrail"), "gemini");
  pruneEmptyParentDirs(path.join(resolvedTarget, ".gemini", "skills"), resolvedTarget);

  rmPathIfExists(path.join(resolvedTarget, ".agent", "skills", "db-guardrail"), "antigravity");
  rmPathIfExists(path.join(resolvedTarget, ".agent", "rules", "database-safety.md"), "antigravity");
  pruneEmptyParentDirs(path.join(resolvedTarget, ".agent", "skills"), resolvedTarget);
  pruneEmptyParentDirs(path.join(resolvedTarget, ".agent", "rules"), resolvedTarget);

  // Hermes / Codex / Windsurf / Cline
  rmPathIfExists(path.join(resolvedTarget, ".agents", "skills", "db-guardrail"), "agents-skill");
  pruneEmptyParentDirs(path.join(resolvedTarget, ".agents", "skills"), resolvedTarget);
  removeManagedMarkdownBlock(path.join(resolvedTarget, "AGENTS.md"), "agents-md", resolvedTarget);

  rmPathIfExists(path.join(resolvedTarget, ".windsurf", "rules", "database-safety.md"), "windsurf");
  pruneEmptyParentDirs(path.join(resolvedTarget, ".windsurf", "rules"), resolvedTarget);

  rmPathIfExists(path.join(resolvedTarget, ".clinerules", "database-safety.md"), "cline");
  pruneEmptyParentDirs(path.join(resolvedTarget, ".clinerules"), resolvedTarget);

  console.log("\nDone! Removed agent-db-guard from repository (preserved all other user settings and instructions).\n");
}

export function uninstallGlobalGuardrail({ homeDir = os.homedir() } = {}) {
  const resolvedHome = path.resolve(homeDir);
  if (!fs.existsSync(resolvedHome) || !fs.statSync(resolvedHome).isDirectory()) {
    throw new Error(`Home directory does not exist: ${resolvedHome}`);
  }

  console.log(`\nUninstalling global user-level agent-db-guard from: ${resolvedHome}\n`);

  rmPathIfExists(path.join(resolvedHome, ".db-guard"), "global-runtime");
  rmPathIfExists(path.join(resolvedHome, ".agents", "skills", "db-guardrail"), "shared-agents-skill");

  // Cursor
  removeCursorHooks(path.join(resolvedHome, ".cursor", "hooks.json"), resolvedHome);
  rmPathIfExists(path.join(resolvedHome, ".cursor", "skills", "db-guardrail"), "cursor-global");
  const cursorStoresRoot = path.join(resolvedHome, "AppData", "Local", "Cursor", "AgentStores", "cursor_agent_stores");
  if (fs.existsSync(cursorStoresRoot)) {
    for (const entry of fs.readdirSync(cursorStoresRoot, { withFileTypes: true })) {
      if (entry.isDirectory() && /-u\d+$/i.test(entry.name)) {
        rmPathIfExists(path.join(cursorStoresRoot, entry.name, "files", "skills", "db-guardrail"), "cursor-personal-store");
      }
    }
  }

  // Claude Code
  removeClaudeSettings(path.join(resolvedHome, ".claude", "settings.json"), resolvedHome);
  rmPathIfExists(path.join(resolvedHome, ".claude", "skills", "db-guardrail"), "claude-global");
  removeManagedMarkdownBlock(path.join(resolvedHome, ".claude", "CLAUDE.md"), "claude-global", resolvedHome);

  // GitHub Copilot
  rmPathIfExists(path.join(resolvedHome, ".copilot", "skills", "db-guardrail"), "copilot-global");
  removeManagedMarkdownBlock(path.join(resolvedHome, ".copilot", "copilot-instructions.md"), "copilot-global", resolvedHome);

  // Gemini CLI & Antigravity
  removeGeminiSettings(path.join(resolvedHome, ".gemini", "settings.json"), resolvedHome);
  rmPathIfExists(path.join(resolvedHome, ".gemini", "skills", "db-guardrail"), "gemini-global");
  rmPathIfExists(path.join(resolvedHome, ".gemini", "antigravity", "skills", "db-guardrail"), "antigravity-global");
  removeManagedMarkdownBlock(path.join(resolvedHome, ".gemini", "GEMINI.md"), "gemini-global", resolvedHome);

  // Hermes / Codex / Windsurf
  rmPathIfExists(path.join(resolvedHome, ".hermes", "skills", "db-guardrail"), "hermes-global");
  rmPathIfExists(path.join(resolvedHome, ".codex", "skills", "db-guardrail"), "codex-global");
  removeManagedMarkdownBlock(path.join(resolvedHome, ".codex", "AGENTS.md"), "codex-global", resolvedHome);
  removeManagedMarkdownBlock(path.join(resolvedHome, ".codeium", "windsurf", "memories", "global_rules.md"), "windsurf-global", resolvedHome);

  console.log("\nDone! Removed global agent-db-guard hooks, skills, and ~/.db-guard runtime.\n");
}
