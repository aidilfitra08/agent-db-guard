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

function runHook(cwd, payload) {
  const hookScript = path.join(cwd, ".db-guard", "db-guard-hook.mjs");
  const input = typeof payload === "string" ? payload : JSON.stringify({ ...payload, workspace_roots: [cwd] });
  const res = spawnSync(process.execPath, [hookScript], { cwd, input, encoding: "utf8" });
  if (res.status === 2) return { exitCode: 2, permission: "exit2" };
  const parsed = JSON.parse(res.stdout.trim());
  return { exitCode: res.status, permission: parsed.permission, raw: parsed };
}

function writePolicy(cwd, policyObj) {
  fs.writeFileSync(path.join(cwd, ".db-guard", "policy.json"), JSON.stringify(policyObj, null, 2));
}

function main() {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "agent-db-guard-v010-"));
  try {
    fs.writeFileSync(path.join(tmpDir, ".gitignore"), "node_modules/\n");
    const inst = spawnSync(process.execPath, [cliScript, "init", tmpDir, "--mcp", "postgres"], { encoding: "utf8" });
    if (inst.status !== 0) {
      console.error("FAIL | CLI init failed:", inst.stderr);
      process.exit(1);
    }

    let passed = 0;
    let failed = 0;
    const check = (name, payload, expectedPermission) => {
      const actual = runHook(tmpDir, payload);
      const ok = actual.permission === expectedPermission;
      if (ok) passed++;
      else failed++;
      console.log(`${ok ? "PASS" : "FAIL"} | ${name} -> got=${actual.permission}, expected=${expectedPermission}`);
    };

    check("Block AI editing .db-guard/policy.json", {
      hook_event_name: "preToolUse",
      tool_name: "Write",
      tool_input: { path: ".db-guard/policy.json", contents: "{}" },
    }, "deny");

    check("Block AI shell echo > .db-guard/policy.json", {
      hook_event_name: "beforeShellExecution",
      command: "echo '{}' > .db-guard/policy.json",
    }, "deny");

    check("Allow MySQL SELECT + REPLACE()", {
      hook_event_name: "beforeMCPExecution",
      tool_name: "mysql_query",
      tool_input: { sql: "SELECT id, REPLACE(code, 'a', 'b') FROM items LIMIT 10" },
    }, "allow");

    check("Allow SHOW CREATE PROCEDURE", {
      hook_event_name: "beforeMCPExecution",
      tool_name: "mysql_query",
      tool_input: { sql: "SHOW CREATE PROCEDURE app_db.sp_get_items" },
    }, "allow");

    check("Block INSERT in read_only", {
      hook_event_name: "beforeMCPExecution",
      tool_name: "postgres_query",
      tool_input: { query: "INSERT INTO items (name) VALUES ('x')" },
    }, "deny");

    check("Block Redis FLUSHALL", {
      hook_event_name: "beforeShellExecution",
      command: "redis-cli FLUSHALL",
    }, "deny");

    check("Block Prisma migrate reset", {
      hook_event_name: "beforeShellExecution",
      command: "npx prisma migrate reset --force",
    }, "deny");

    check("Block Spring ddl-auto: create-drop", {
      hook_event_name: "preToolUse",
      tool_name: "StrReplace",
      tool_input: { path: "src/main/resources/application.yml", new_string: "ddl-auto: create-drop" },
    }, "deny");

    writePolicy(tmpDir, {
      version: 1,
      defaultTier: "safe_write",
      writeConfirmation: "ask",
      schemaOverrides: { prod_core: "read_only" },
    });

    check("safe_write asks confirmation on bounded UPDATE", {
      hook_event_name: "beforeMCPExecution",
      tool_name: "mysql_query",
      tool_input: { sql: "UPDATE items SET name = 'y' WHERE id = 5" },
    }, "ask");

    check("safe_write blocks unbounded UPDATE", {
      hook_event_name: "beforeMCPExecution",
      tool_name: "mysql_query",
      tool_input: { sql: "UPDATE items SET name = 'y'" },
    }, "deny");

    check("schemaOverrides blocks INSERT into prod_core", {
      hook_event_name: "beforeMCPExecution",
      tool_name: "mysql_query",
      tool_input: { sql: "INSERT INTO prod_core.items (name) VALUES ('z')" },
    }, "deny");

    check("Malformed JSON fails closed (exit 2)", "INVALID_JSON", "exit2");

    console.log(`\nSummary: ${passed} passed, ${failed} failed.`);
    process.exit(failed === 0 ? 0 : 1);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

main();
