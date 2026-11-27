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
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "agent-db-guard-v020-"));
  try {
    fs.writeFileSync(path.join(tmpDir, ".gitignore"), "node_modules/\n");
    const inst = spawnSync(process.execPath, [cliScript, "init", tmpDir, "--mcp", "postgres"], { encoding: "utf8" });
    if (inst.status !== 0) {
      console.error("FAIL | CLI init failed:", inst.stderr);
      process.exit(1);
    }

    let passed = 0;
    let failed = 0;
    const assertCond = (name, ok, detail = "") => {
      if (ok) passed++;
      else failed++;
      console.log(`${ok ? "PASS" : "FAIL"} | ${name}${detail ? " -> " + detail : ""}`);
    };
    const check = (name, payload, expectedPermission) => {
      const actual = runHook(tmpDir, payload);
      assertCond(name, actual.permission === expectedPermission, `got=${actual.permission}, expected=${expectedPermission}`);
    };

    // Core & Anti-Tamper
    check("Block AI editing .db-guard/policy.json", {
      hook_event_name: "preToolUse",
      tool_name: "Write",
      tool_input: { path: ".db-guard/policy.json", contents: "{}" },
    }, "deny");

    check("Block AI shell invoking db-guard policy", {
      hook_event_name: "beforeShellExecution",
      command: "npx db-guard policy full_access",
    }, "deny");

    check("Block AI shell invoking .db-guard/policy-cli.mjs", {
      hook_event_name: "beforeShellExecution",
      command: "node .db-guard/policy-cli.mjs safe_write",
    }, "deny");

    // Human-Only Policy CLI runtime protections
    const nonTtyRes = spawnSync(process.execPath, [cliScript, "policy", "full_access"], {
      cwd: tmpDir,
      input: "ABCD\n",
      encoding: "utf8",
      env: { ...process.env, CI: "" },
    });
    assertCond("Policy CLI rejects non-TTY piped stdin (exit 3)", nonTtyRes.status === 3, `exit=${nonTtyRes.status}`);

    const agentEnvRes = spawnSync(process.execPath, [cliScript, "policy", "safe_write"], {
      cwd: tmpDir,
      encoding: "utf8",
      env: { ...process.env, CLAUDECODE: "1" },
    });
    assertCond("Policy CLI rejects AI agent env var CLAUDECODE=1 (exit 3)", agentEnvRes.status === 3, `exit=${agentEnvRes.status}`);

    const bypassFlagRes = spawnSync(process.execPath, [cliScript, "policy", "safe_write", "--yes"], {
      cwd: tmpDir,
      encoding: "utf8",
    });
    assertCond("Policy CLI rejects --yes bypass flag (exit 3)", bypassFlagRes.status === 3, `exit=${bypassFlagRes.status}`);

    const statusRes = spawnSync(process.execPath, [cliScript, "status"], { cwd: tmpDir, encoding: "utf8" });
    assertCond("db-guard status prints current tier", statusRes.status === 0 && statusRes.stdout.includes("read_only"));

    // Read-only & Write Tier checks
    check("Allow MySQL SELECT + REPLACE()", {
      hook_event_name: "beforeMCPExecution",
      tool_name: "mysql_query",
      tool_input: { sql: "SELECT id, REPLACE(code, 'a', 'b') FROM items LIMIT 10" },
    }, "allow");

    check("Block INSERT in read_only", {
      hook_event_name: "beforeMCPExecution",
      tool_name: "postgres_query",
      tool_input: { query: "INSERT INTO items (name) VALUES ('x')" },
    }, "deny");

    // TTL Expiry Enforcement
    writePolicy(tmpDir, {
      version: 1,
      defaultTier: "safe_write",
      writeConfirmation: "allow",
      expiresAt: new Date(Date.now() + 30 * 60 * 1000).toISOString(),
    });
    check("Future expiresAt allows INSERT under safe_write", {
      hook_event_name: "beforeMCPExecution",
      tool_name: "postgres_query",
      tool_input: { query: "INSERT INTO items (name) VALUES ('valid-ttl')" },
    }, "allow");

    writePolicy(tmpDir, {
      version: 1,
      defaultTier: "full_access",
      writeConfirmation: "allow",
      expiresAt: new Date(Date.now() - 5000).toISOString(),
    });
    check("Expired expiresAt automatically reverts full_access back to read_only", {
      hook_event_name: "beforeMCPExecution",
      tool_name: "postgres_query",
      tool_input: { query: "INSERT INTO items (name) VALUES ('expired-ttl')" },
    }, "deny");

    check("Malformed JSON fails closed (exit 2)", "INVALID_JSON", "exit2");

    console.log(`\nSummary: ${passed} passed, ${failed} failed.`);
    process.exit(failed === 0 ? 0 : 1);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

main();
