#!/usr/bin/env node
/**
 * agent-db-guard — Human-Only Interactive Policy CLI (v0.2.0)
 *
 * Security Guarantees (AI Agents Cannot Elevate Access):
 *   1. Blocked at the pre-execution hook layer across all supported AI agents.
 *   2. Rejects execution if any known AI agent / headless CI environment variable is set
 *      or if stdin/stdout is not attached to a real interactive TTY.
 *   3. Binds directly to the OS console device (CONIN$/CONOUT$ on Windows, /dev/tty on POSIX)
 *      and requires typing a cryptographically random 4-character one-time challenge code
 *      whenever elevating privileges above read_only. No --yes / --force bypass exists.
 *   4. Supports --ttl (e.g. 15m, 30m, 2h) so elevated access automatically expires back to read_only.
 */
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import readline from "node:readline";

function getUserHome() {
  return process.env.DB_GUARD_USER_HOME || os.homedir();
}

const VALID_TIERS = ["read_only", "safe_write", "dml_with_where", "full_access"];

const AGENT_ENV_MARKERS = [
  "CLAUDECODE",
  "CLAUDE_CODE_ENTRYPOINT",
  "CURSOR_TRACE_ID",
  "CURSOR_AGENT",
  "COPILOT_AGENT",
  "GITHUB_COPILOT_TOKEN",
  "GEMINI_CLI",
  "ANTIGRAVITY_AGENT",
  "HERMES_AGENT",
  "AIDER_MODEL",
  "CODEX_SANDBOX",
  "WINDSURF_AGENT",
  "CLINE_TASK_ID",
  "ROO_CODE_TASK",
  "OPENCODE_AGENT",
];

function detectAgentEnvironment() {
  for (const key of AGENT_ENV_MARKERS) {
    if (process.env[key]) return key;
  }
  if (process.env.CI === "true" || process.env.CI === "1") return "CI";
  return null;
}

function assertHumanInteractiveTerminal() {
  const marker = detectAgentEnvironment();
  if (marker) {
    process.stderr.write(
      `[SECURITY BLOCK] Human interactive terminal required (detected automated/agent environment: ${marker}).\n` +
      `AI coding agents are strictly prohibited from modifying database access policies.\n`
    );
    process.exit(3);
  }
  if (!process.stdin.isTTY || !process.stdout.isTTY) {
    process.stderr.write(
      `[SECURITY BLOCK] Human interactive TTY required (stdin/stdout is not a terminal).\n` +
      `Open a real terminal window outside the AI agent tool runner to change DB permissions.\n`
    );
    process.exit(3);
  }
}

function openHardwareTty() {
  const isWin = process.platform === "win32";
  try {
    const inFd = fs.openSync(isWin ? "\\\\.\\CONIN$" : "/dev/tty", "r");
    const outFd = fs.openSync(isWin ? "\\\\.\\CONOUT$" : "/dev/tty", "w");
    const input = fs.createReadStream(null, { fd: inFd });
    const output = fs.createWriteStream(null, { fd: outFd });
    const rl = readline.createInterface({ input, output, terminal: true });
    return {
      rl,
      write: (msg) => output.write(msg),
      close: () => {
        rl.close();
        input.destroy();
        output.end();
      },
    };
  } catch {
    process.stderr.write("[SECURITY BLOCK] Unable to open hardware console device (/dev/tty or CONIN$).\n");
    process.exit(3);
  }
}

function askPrompt(tty, question) {
  return new Promise((resolve) => {
    tty.rl.question(question, (ans) => resolve(ans.trim()));
  });
}

function parseDurationMs(ttlStr) {
  if (!ttlStr || /^(none|off|never|0)$/i.test(ttlStr)) return null;
  const m = String(ttlStr).trim().match(/^(\d+)\s*(m|min|mins|h|hr|hrs|d)$/i);
  if (!m) throw new Error(`Invalid --ttl format "${ttlStr}". Examples: 15m, 30m, 2h, 1d, none`);
  const n = parseInt(m[1], 10);
  const unit = m[2].toLowerCase();
  if (unit.startsWith("m")) return n * 60 * 1000;
  if (unit.startsWith("h")) return n * 60 * 60 * 1000;
  if (unit.startsWith("d")) return n * 24 * 60 * 60 * 1000;
  return null;
}

function resolvePolicyFile(cwd, { useGlobal = false, fallbackGlobal = false } = {}) {
  if (useGlobal) {
    return path.join(getUserHome(), ".db-guard", "policy.json");
  }
  const canonical = path.join(cwd, ".db-guard", "policy.json");
  if (fs.existsSync(canonical)) return canonical;
  const legacy = path.join(cwd, ".cursor", "db-policy.json");
  if (fs.existsSync(legacy)) return legacy;
  if (fallbackGlobal) {
    const globalPolicy = path.join(getUserHome(), ".db-guard", "policy.json");
    if (fs.existsSync(globalPolicy)) return globalPolicy;
  }
  return canonical;
}

function readCurrentPolicy(policyPath) {
  if (!fs.existsSync(policyPath)) {
    return {
      $comment: "HUMAN-ONLY FILE: AI coding agents are deterministically blocked from modifying or deleting this file.",
      version: 1,
      defaultTier: "read_only",
      defaultSchema: "",
      writeConfirmation: "ask",
      expiresAt: null,
      schemaOverrides: {},
      allowedReadOnlyProcedures: [],
      allowDestructiveOrmResetInFullAccess: false,
    };
  }
  return JSON.parse(fs.readFileSync(policyPath, "utf8"));
}

export function printPolicyStatus(cwd = process.cwd(), { useGlobal = false } = {}) {
  const policyPath = resolvePolicyFile(cwd, { useGlobal, fallbackGlobal: true });
  if (!fs.existsSync(policyPath)) {
    console.log("No policy.json found (effective tier: read_only). Run `db-guard init` or `db-guard install-global` first.");
    return;
  }
  const isGlobalFile = path.resolve(policyPath) === path.resolve(path.join(getUserHome(), ".db-guard", "policy.json"));
  const p = readCurrentPolicy(policyPath);
  const now = Date.now();
  const expMs = p.expiresAt ? Date.parse(p.expiresAt) : null;
  const isExpired = expMs !== null && (Number.isNaN(expMs) || now >= expMs);
  const effectiveTier = isExpired ? "read_only (expired)" : p.defaultTier;

  const displayLabel = isGlobalFile ? `${policyPath} [global]` : path.relative(cwd, policyPath);
  console.log(`\nDatabase Guardrail Status (${displayLabel})`);
  console.log(`  Configured Tier   : ${p.defaultTier}`);
  console.log(`  Effective Tier    : ${effectiveTier}`);
  console.log(`  Write Confirmation: ${p.writeConfirmation || "ask"}`);
  if (p.expiresAt) {
    const minsLeft = expMs ? Math.max(0, Math.round((expMs - now) / 60000)) : 0;
    console.log(`  Expires At        : ${p.expiresAt} ${isExpired ? "[EXPIRED]" : `(~${minsLeft}m remaining)`}`);
  } else {
    console.log(`  Expires At        : never`);
  }
  const overrides = Object.entries(p.schemaOverrides || {});
  console.log(`  Schema Overrides  : ${overrides.length ? overrides.map(([k, v]) => `${k}=${v}`).join(", ") : "(none)"}\n`);
}

export function lockPolicyNow(cwd = process.cwd(), { useGlobal = false } = {}) {
  assertHumanInteractiveTerminal();
  const policyPath = resolvePolicyFile(cwd, { useGlobal });
  const policy = readCurrentPolicy(policyPath);
  policy.defaultTier = "read_only";
  policy.expiresAt = null;
  policy.schemaOverrides = {};
  fs.mkdirSync(path.dirname(policyPath), { recursive: true });
  fs.writeFileSync(policyPath, JSON.stringify(policy, null, 2) + "\n");
  console.log(`\n[LOCKED] Database policy reset to "read_only" (${policyPath}).\n`);
}

function generateChallengeCode() {
  const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  const bytes = crypto.randomBytes(4);
  return Array.from(bytes, (b) => alphabet[b % alphabet.length]).join("");
}

export async function runInteractivePolicyWizard(argv = process.argv.slice(2), cwd = process.cwd()) {
  // Reject non-interactive bypass flags explicitly
  if (argv.some((a) => /^(-y|--yes|-f|--force|--non-interactive|--code)$/i.test(a))) {
    process.stderr.write("[SECURITY BLOCK] Non-interactive bypass flags (--yes/--force) are forbidden by design.\n");
    process.exit(3);
  }

  assertHumanInteractiveTerminal();

  let requestedTier = null;
  let requestedTtl = undefined;
  let requestedConfirm = null;
  let useGlobal = false;
  const schemaPairs = [];

  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "policy" || a === "unlock") continue;
    if (a === "--global" || a === "-g") useGlobal = true;
    else if (a === "--ttl" && i + 1 < argv.length) requestedTtl = argv[++i];
    else if (a === "--confirm" && i + 1 < argv.length) requestedConfirm = argv[++i];
    else if (a === "--schema" && i + 1 < argv.length) schemaPairs.push(argv[++i]);
    else if (!a.startsWith("-") && VALID_TIERS.includes(a)) requestedTier = a;
  }

  const policyPath = resolvePolicyFile(cwd, { useGlobal });
  const policy = readCurrentPolicy(policyPath);
  const tty = openHardwareTty();

  try {
    tty.write("\n=== agent-db-guard: Human-Only Database Access Configuration ===\n");
    tty.write(`Target file: ${policyPath}\n`);
    tty.write(`Current tier: ${policy.defaultTier}${policy.expiresAt ? ` (expires ${policy.expiresAt})` : ""}\n\n`);

    // 1. Choose Tier
    if (!requestedTier) {
      tty.write("Select default database access tier:\n");
      tty.write("  1) read_only       — Default. SELECT/SHOW/DESCRIBE/EXPLAIN only\n");
      tty.write("  2) safe_write      — Adds INSERT + bounded UPDATE (requires WHERE)\n");
      tty.write("  3) dml_with_where  — Adds bounded DELETE (requires WHERE); blocks TRUNCATE/DROP/ALTER\n");
      tty.write("  4) full_access     — Allows all DML, DDL (CREATE/ALTER/DROP), and stored procedures\n");
      const choice = await askPrompt(tty, "Enter choice [1-4] (default 1): ");
      const map = { "": "read_only", "1": "read_only", "2": "safe_write", "3": "dml_with_where", "4": "full_access" };
      requestedTier = map[choice] || (VALID_TIERS.includes(choice) ? choice : null);
      if (!requestedTier) {
        tty.write("Invalid selection. Aborted.\n");
        process.exit(1);
      }
    }

    // 2. Choose TTL & Confirmation if elevating above read_only
    let expiresAt = null;
    if (requestedTier !== "read_only") {
      if (requestedTtl === undefined) {
        tty.write("\nSelect auto-expiry duration (automatically reverts to read_only when timer ends):\n");
        tty.write("  1) 15 minutes\n");
        tty.write("  2) 30 minutes (Recommended)\n");
        tty.write("  3) 2 hours\n");
        tty.write("  4) No expiry (stay elevated until `db-guard lock`)\n");
        const ttlChoice = await askPrompt(tty, "Enter choice [1-4] (default 2): ");
        const ttlMap = { "": "30m", "1": "15m", "2": "30m", "3": "2h", "4": "none" };
        requestedTtl = ttlMap[ttlChoice] || ttlChoice;
      }
      const durationMs = parseDurationMs(requestedTtl);
      expiresAt = durationMs ? new Date(Date.now() + durationMs).toISOString() : null;

      if (!requestedConfirm) {
        const confAns = await askPrompt(tty, "\nPrompt in IDE before each write? [1=ask (Recommended), 2=allow] (default 1): ");
        requestedConfirm = confAns === "2" || confAns.toLowerCase() === "allow" ? "allow" : "ask";
      }

      // 3. Human Challenge Code Verification
      const code = generateChallengeCode();
      tty.write(`\n[HUMAN VERIFICATION] Elevating DB access to "${requestedTier}"${expiresAt ? ` until ${expiresAt}` : " (no expiry)"}.\n`);
      const typed = await askPrompt(tty, `Type confirmation code [${code}] to apply: `);
      if (typed.toUpperCase() !== code) {
        tty.write("Confirmation code mismatch. Policy was NOT changed.\n");
        process.exit(1);
      }
    }

    policy.defaultTier = requestedTier;
    policy.expiresAt = expiresAt;
    if (requestedConfirm) policy.writeConfirmation = requestedConfirm === "allow" ? "allow" : "ask";

    if (schemaPairs.length > 0) {
      policy.schemaOverrides = policy.schemaOverrides || {};
      for (const pair of schemaPairs) {
        const [sName, sTier] = pair.split("=");
        if (!sName || !VALID_TIERS.includes(sTier)) {
          throw new Error(`Invalid --schema "${pair}". Expected format: schema_name=read_only|safe_write|dml_with_where|full_access`);
        }
        policy.schemaOverrides[sName.trim()] = sTier;
      }
    }

    fs.mkdirSync(path.dirname(policyPath), { recursive: true });
    fs.writeFileSync(policyPath, JSON.stringify(policy, null, 2) + "\n");
    tty.write(`\nUpdated ${policyPath}:\n  defaultTier       = ${policy.defaultTier}\n  writeConfirmation = ${policy.writeConfirmation}\n  expiresAt         = ${policy.expiresAt || "never"}\n\n`);
  } finally {
    tty.close();
  }
}

export async function confirmHumanUninstall({ scopeLabel }) {
  assertHumanInteractiveTerminal();
  const tty = openHardwareTty();
  try {
    const code = generateChallengeCode();
    tty.write("\n=== agent-db-guard: Human Uninstall Confirmation ===\n");
    tty.write(`Target scope: ${scopeLabel}\n`);
    tty.write("This will remove agent-db-guard hooks, skills, and .db-guard runtime files.\n");
    const typed = await askPrompt(tty, `Type confirmation code [${code}] to uninstall: `);
    if (typed.toUpperCase() !== code) {
      tty.write("Confirmation code mismatch. Uninstall cancelled.\n");
      process.exit(1);
    }
  } finally {
    tty.close();
  }
}

// Allow direct invocation as `node .db-guard/policy-cli.mjs [status|lock|policy ...]`
const isMain = process.argv[1] && path.resolve(process.argv[1]) === path.resolve(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1"));
if (isMain) {
  const sub = process.argv[2] || "policy";
  const useGlobal = process.argv.includes("--global") || process.argv.includes("-g");
  if (sub === "status") {
    printPolicyStatus(process.cwd(), { useGlobal });
  } else if (sub === "lock") {
    lockPolicyNow(process.cwd(), { useGlobal });
  } else {
    runInteractivePolicyWizard(process.argv.slice(2)).catch((err) => {
      process.stderr.write(`Error: ${err.message}\n`);
      process.exit(1);
    });
  }
}
