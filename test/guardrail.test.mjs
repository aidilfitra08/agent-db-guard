#!/usr/bin/env node
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, "..");
const cliScript = path.join(ROOT_DIR, "bin", "db-guard.mjs");

function runHook(cwd, payload, extraArgs = []) {
  const hookScript = path.join(cwd, ".db-guard", "db-guard-hook.mjs");
  const input = typeof payload === "string" ? payload : JSON.stringify({ ...payload, workspace_roots: [cwd], cwd });
  const res = spawnSync(process.execPath, [hookScript, ...extraArgs], { cwd, input, encoding: "utf8" });
  if (res.status === 2) return { exitCode: 2, permission: "exit2" };
  const parsed = JSON.parse(res.stdout.trim());
  const normalizedPerm =
    parsed.permission ??
    parsed.hookSpecificOutput?.permissionDecision ??
    parsed.permissionDecision ??
    parsed.decision;
  return { exitCode: res.status, permission: normalizedPerm, raw: parsed };
}

function writePolicy(cwd, policyObj) {
  fs.writeFileSync(path.join(cwd, ".db-guard", "policy.json"), JSON.stringify(policyObj, null, 2));
}

function main() {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "agent-db-guard-v030-"));
  try {
    fs.writeFileSync(path.join(tmpDir, ".gitignore"), "node_modules/\n");
    fs.writeFileSync(path.join(tmpDir, "AGENTS.md"), "# Existing Project Agents Guide\n");

    // Run init twice to verify idempotency across all agents
    for (let run = 1; run <= 2; run++) {
      const inst = spawnSync(process.execPath, [cliScript, "init", tmpDir, "--agents", "all", "--mcp", "postgres"], { encoding: "utf8" });
      if (inst.status !== 0) {
        console.error(`FAIL | CLI init run ${run} failed:`, inst.stderr);
        process.exit(1);
      }
    }

    let passed = 0;
    let failed = 0;
    const assertCond = (name, ok, detail = "") => {
      if (ok) passed++;
      else failed++;
      console.log(`${ok ? "PASS" : "FAIL"} | ${name}${detail ? " -> " + detail : ""}`);
    };
    const check = (name, payload, expectedPermission, extraArgs = []) => {
      const actual = runHook(tmpDir, payload, extraArgs);
      assertCond(name, actual.permission === expectedPermission, `got=${actual.permission}, expected=${expectedPermission}`);
      return actual;
    };

    // 1. Verify multi-agent installation files & idempotency
    const expectedFiles = [
      ".db-guard/policy.json",
      ".db-guard/db-guard-hook.mjs",
      ".db-guard/db-query.mjs",
      ".db-guard/policy-cli.mjs",
      ".cursor/hooks.json",
      ".cursor/rules/database-safety.mdc",
      ".cursor/skills/db-guardrail/SKILL.md",
      ".claude/settings.json",
      ".claude/skills/db-guardrail/SKILL.md",
      ".github/hooks/db-guard.json",
      ".github/skills/db-guardrail/SKILL.md",
      ".github/copilot-instructions.md",
      ".gemini/settings.json",
      ".gemini/skills/db-guardrail/SKILL.md",
      ".agent/skills/db-guardrail/SKILL.md",
      ".agent/rules/database-safety.md",
      ".agents/skills/db-guardrail/SKILL.md",
      ".windsurf/rules/database-safety.md",
      ".clinerules/database-safety.md",
      "AGENTS.md",
    ];
    for (const rel of expectedFiles) {
      assertCond(`Installed ${rel}`, fs.existsSync(path.join(tmpDir, rel)));
    }

    const agentsMd = fs.readFileSync(path.join(tmpDir, "AGENTS.md"), "utf8");
    const markerCount = (agentsMd.match(/<!-- agent-db-guard:start -->/g) || []).length;
    assertCond("AGENTS.md preserved existing header and has exactly 1 managed section", agentsMd.includes("# Existing Project Agents Guide") && markerCount === 1);

    const claudeSettings = JSON.parse(fs.readFileSync(path.join(tmpDir, ".claude", "settings.json"), "utf8"));
    assertCond(".claude/settings.json has exactly 1 PreToolUse entry after 2 runs", claudeSettings.hooks.PreToolUse.length === 1);

    // 2. Cursor Protocol Tests
    check("Cursor: Block AI editing .db-guard/policy.json", {
      hook_event_name: "preToolUse",
      tool_name: "Write",
      tool_input: { path: ".db-guard/policy.json", contents: "{}" },
    }, "deny", ["--agent", "cursor"]);

    check("Cursor: Allow MySQL SELECT + REPLACE()", {
      hook_event_name: "beforeMCPExecution",
      tool_name: "mysql_query",
      tool_input: { sql: "SELECT id, REPLACE(code, 'a', 'b') FROM items LIMIT 10" },
    }, "allow", ["--agent", "cursor"]);

    // 3. Claude Code PreToolUse Protocol Tests
    const claudeDeny = check("Claude Code: Block destructive Bash SQL", {
      hook_event_name: "PreToolUse",
      tool_name: "Bash",
      tool_input: { command: "psql -c \"TRUNCATE TABLE users\"" },
    }, "deny", ["--agent", "claude"]);
    assertCond("Claude Code output uses hookSpecificOutput.permissionDecision", claudeDeny.raw?.hookSpecificOutput?.permissionDecision === "deny");

    check("Claude Code: Block editing .claude/settings.json", {
      hook_event_name: "PreToolUse",
      tool_name: "Edit",
      tool_input: { file_path: ".claude/settings.json", new_string: "{}" },
    }, "deny", ["--agent", "claude"]);

    check("Claude Code: Block mcp__postgres__query DELETE in read_only", {
      hook_event_name: "PreToolUse",
      tool_name: "mcp__postgres__query",
      tool_input: { sql: "DELETE FROM users WHERE id = 1" },
    }, "deny", ["--agent", "claude"]);

    check("Claude Code: Allow mcp__postgres__query SELECT", {
      hook_event_name: "PreToolUse",
      tool_name: "mcp__postgres__query",
      tool_input: { sql: "SELECT id, email FROM users LIMIT 5" },
    }, "allow", ["--agent", "claude"]);

    // 4. GitHub Copilot Hook Protocol Tests
    const copilotDeny = check("GitHub Copilot: Block powershell DROP TABLE", {
      toolName: "powershell",
      toolArgs: JSON.stringify({ command: "sqlcmd -Q \"DROP TABLE orders\"" }),
    }, "deny", ["--agent", "copilot"]);
    assertCond("GitHub Copilot output uses permissionDecision", copilotDeny.raw?.permissionDecision === "deny");

    check("GitHub Copilot: Block editing .github/hooks/db-guard.json", {
      toolName: "edit",
      toolArgs: { path: ".github/hooks/db-guard.json", content: "{}" },
    }, "deny", ["--agent", "copilot"]);

    // 5. Gemini CLI / Antigravity BeforeTool Protocol Tests
    const geminiDeny = check("Gemini CLI: Block run_shell_command sqlx database reset", {
      hook_event_name: "BeforeTool",
      tool_name: "run_shell_command",
      tool_input: { command: "cargo sqlx database reset -y" },
    }, "deny", ["--agent", "gemini"]);
    assertCond("Gemini CLI output uses decision field", geminiDeny.raw?.decision === "deny");

    check("Gemini CLI: Block write_file on .gemini/settings.json", {
      hook_event_name: "BeforeTool",
      tool_name: "write_file",
      tool_input: { file_path: ".gemini/settings.json", content: "{}" },
    }, "deny", ["--agent", "gemini"]);

    check("Gemini CLI: Allow postgres_query SELECT", {
      hook_event_name: "BeforeTool",
      tool_name: "postgres_query",
      tool_input: { query: "SELECT pg_get_functiondef(oid) FROM pg_proc LIMIT 1" },
    }, "allow", ["--agent", "gemini"]);

    // 6. Human-Only Policy CLI & TTL Auto-Expiry Tests
    const nonTtyRes = spawnSync(process.execPath, [cliScript, "policy", "full_access"], {
      cwd: tmpDir,
      input: "ABCD\n",
      encoding: "utf8",
      env: { ...process.env, CI: "" },
    });
    assertCond("Policy CLI rejects non-TTY piped stdin (exit 3)", nonTtyRes.status === 3);

    writePolicy(tmpDir, {
      version: 1,
      defaultTier: "safe_write",
      writeConfirmation: "ask",
      schemaOverrides: { prod_core: "read_only" },
      expiresAt: new Date(Date.now() + 60_000).toISOString(),
    });
    check("Claude Code: safe_write returns permissionDecision=ask on bounded UPDATE", {
      hook_event_name: "PreToolUse",
      tool_name: "mcp__mysql__query",
      tool_input: { sql: "UPDATE items SET name = 'ok' WHERE id = 10" },
    }, "ask", ["--agent", "claude"]);

    writePolicy(tmpDir, {
      version: 1,
      defaultTier: "full_access",
      writeConfirmation: "allow",
      expiresAt: new Date(Date.now() - 1000).toISOString(),
    });
    check("Expired TTL reverts full_access back to read_only across agents", {
      hook_event_name: "PreToolUse",
      tool_name: "mcp__mysql__query",
      tool_input: { sql: "INSERT INTO items (name) VALUES ('nope')" },
    }, "deny", ["--agent", "claude"]);

    check("Malformed JSON fails closed (exit 2)", "INVALID_JSON", "exit2");

    // 7. Global Install (`install-global`) + Uninitialized Repo Fallback Tests
    const fakeHome = fs.mkdtempSync(path.join(os.tmpdir(), "agent-db-guard-home-"));
    const uninitRepo = fs.mkdtempSync(path.join(os.tmpdir(), "agent-db-guard-uninit-"));
    try {
      fs.mkdirSync(path.join(fakeHome, ".cursor"), { recursive: true });
      fs.mkdirSync(path.join(fakeHome, ".claude"), { recursive: true });
      fs.writeFileSync(path.join(fakeHome, ".claude", "CLAUDE.md"), "Existing user Claude note\n");
      fs.mkdirSync(path.join(fakeHome, ".gemini", "antigravity"), { recursive: true });
      fs.mkdirSync(path.join(fakeHome, ".copilot"), { recursive: true });

      const globInst = spawnSync(process.execPath, [cliScript, "install-global", "--home", fakeHome], { encoding: "utf8" });
      assertCond("install-global exits cleanly (0)", globInst.status === 0, globInst.stderr);

      const expectedGlobalFiles = [
        ".db-guard/policy.json",
        ".db-guard/db-guard-hook.mjs",
        ".db-guard/db-query.mjs",
        ".agents/skills/db-guardrail/SKILL.md",
        ".cursor/hooks.json",
        ".cursor/skills/db-guardrail/SKILL.md",
        ".claude/settings.json",
        ".claude/skills/db-guardrail/SKILL.md",
        ".claude/CLAUDE.md",
        ".copilot/skills/db-guardrail/SKILL.md",
        ".gemini/settings.json",
        ".gemini/skills/db-guardrail/SKILL.md",
        ".gemini/GEMINI.md",
        ".gemini/antigravity/skills/db-guardrail/SKILL.md",
      ];
      for (const rel of expectedGlobalFiles) {
        assertCond(`Global install created ~/${rel}`, fs.existsSync(path.join(fakeHome, rel)));
      }

      const globalClaudeMd = fs.readFileSync(path.join(fakeHome, ".claude", "CLAUDE.md"), "utf8");
      assertCond("Global ~/.claude/CLAUDE.md preserved existing user notes", globalClaudeMd.includes("Existing user Claude note"));

      // Run global hook from an UNINITIALIZED project directory — should enforce ~/.db-guard/policy.json!
      const globalHook = path.join(fakeHome, ".db-guard", "db-guard-hook.mjs");
      const uninitDeny = spawnSync(
        process.execPath,
        [globalHook, "--agent", "claude"],
        {
          cwd: uninitRepo,
          input: JSON.stringify({
            hook_event_name: "PreToolUse",
            tool_name: "Bash",
            tool_input: { command: "mysql -e \"DROP TABLE accounts\"" },
            cwd: uninitRepo,
          }),
          encoding: "utf8",
          env: { ...process.env, DB_GUARD_USER_HOME: fakeHome },
        }
      );
      const uninitParsed = JSON.parse(uninitDeny.stdout.trim());
      assertCond(
        "Global hook blocks DROP TABLE inside uninitialized project via ~/.db-guard/policy.json fallback",
        uninitParsed.hookSpecificOutput?.permissionDecision === "deny"
      );

      // Verify skills.sh SKILL.md parity with templates/skill/SKILL.md
      const tplSkill = fs.readFileSync(path.join(ROOT_DIR, "templates", "skill", "SKILL.md"), "utf8");
      const pubSkill = fs.readFileSync(path.join(ROOT_DIR, "skills", "db-guardrail", "SKILL.md"), "utf8");
      assertCond("skills/db-guardrail/SKILL.md matches templates/skill/SKILL.md", tplSkill === pubSkill);
      assertCond("AGENTS.md exists at repository root", fs.existsSync(path.join(ROOT_DIR, "AGENTS.md")));

      // 8. Uninstall & Approval-Gate Tests (v1.2.0)
      check("Cursor: Standalone `db-guard uninstall` returns ask (native IDE approval card)", {
        hook_event_name: "beforeShellExecution",
        tool_name: "Shell",
        command: "npx github:aidilfitra08/agent-db-guard uninstall . --agent-approved",
      }, "ask", ["--agent", "cursor"]);

      check("Claude Code: Standalone `db-guard uninstall-global` returns ask", {
        hook_event_name: "PreToolUse",
        tool_name: "Bash",
        tool_input: { command: "db-guard uninstall-global --agent-approved" },
      }, "ask", ["--agent", "claude"]);

      check("Hook DENIES chained command alongside `db-guard uninstall`", {
        hook_event_name: "PreToolUse",
        tool_name: "Bash",
        tool_input: { command: "db-guard uninstall . --agent-approved && psql -c \"DROP TABLE users\"" },
      }, "deny", ["--agent", "claude"]);

      check("Hook ALLOWS JS comment mentioning TypeORM option without false positive", {
        hook_event_name: "preToolUse",
        tool_name: "Write",
        tool_input: { path: "src/notes.ts", contents: "// Never set " + "dropSchema" + ": true in production\nexport const x = 1;\n" },
      }, "allow", ["--agent", "cursor"]);

      check("Hook DENIES real JS config enabling TypeORM option", {
        hook_event_name: "preToolUse",
        tool_name: "Write",
        tool_input: { path: "src/data-source.ts", contents: "export const ds = { " + "dropSchema" + ": true };\n" },
      }, "deny", ["--agent", "cursor"]);

      const nonTtyUninst = spawnSync(process.execPath, [cliScript, "uninstall", tmpDir], {
        cwd: tmpDir,
        input: "ABCD\n",
        encoding: "utf8",
        env: { ...process.env, CI: "" },
      });
      assertCond("`db-guard uninstall` without --agent-approved rejects non-TTY stdin (exit 3)", nonTtyUninst.status === 3);

      // Run uninstall-global on fakeHome and verify clean removal + preserved user notes
      const globUninst = spawnSync(
        process.execPath,
        [cliScript, "uninstall-global", "--home", fakeHome, "--agent-approved"],
        { encoding: "utf8" }
      );
      assertCond("uninstall-global exits cleanly (0)", globUninst.status === 0, globUninst.stderr);
      assertCond("uninstall-global removed ~/.db-guard", !fs.existsSync(path.join(fakeHome, ".db-guard")));
      assertCond("uninstall-global removed ~/.cursor/hooks.json", !fs.existsSync(path.join(fakeHome, ".cursor", "hooks.json")));
      const cleanedClaudeMd = fs.readFileSync(path.join(fakeHome, ".claude", "CLAUDE.md"), "utf8");
      assertCond(
        "uninstall-global preserved user notes in ~/.claude/CLAUDE.md while stripping managed section",
        cleanedClaudeMd.includes("Existing user Claude note") && !cleanedClaudeMd.includes("agent-db-guard:start")
      );

      // Run repo uninstall on tmpDir and verify clean removal + preserved AGENTS.md header
      const repoUninst = spawnSync(
        process.execPath,
        [cliScript, "uninstall", tmpDir, "--agent-approved"],
        { encoding: "utf8" }
      );
      assertCond("repo uninstall exits cleanly (0)", repoUninst.status === 0, repoUninst.stderr);
      assertCond("repo uninstall removed .db-guard", !fs.existsSync(path.join(tmpDir, ".db-guard")));
      assertCond("repo uninstall removed .cursor/hooks.json", !fs.existsSync(path.join(tmpDir, ".cursor", "hooks.json")));
      const cleanedRepoAgentsMd = fs.readFileSync(path.join(tmpDir, "AGENTS.md"), "utf8");
      assertCond(
        "repo uninstall preserved existing AGENTS.md header while stripping managed section",
        cleanedRepoAgentsMd.includes("# Existing Project Agents Guide") && !cleanedRepoAgentsMd.includes("agent-db-guard:start")
      );
    } finally {
      fs.rmSync(fakeHome, { recursive: true, force: true });
      fs.rmSync(uninitRepo, { recursive: true, force: true });
    }

    console.log(`\nSummary: ${passed} passed, ${failed} failed.`);
    process.exit(failed === 0 ? 0 : 1);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

main();
