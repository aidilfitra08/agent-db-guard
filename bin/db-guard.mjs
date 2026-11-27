#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { installGuardrail } from "../src/installer.mjs";
import { lockPolicyNow, printPolicyStatus, runInteractivePolicyWizard } from "../templates/runtime/policy-cli.mjs";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, "..");

function getVersion() {
  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT_DIR, "package.json"), "utf8"));
  return pkg.version;
}

function printHelp() {
  console.log(`
agent-db-guard v${getVersion()} — Multi-Database Safety Guardrails for AI Coding Agents

Usage:
  db-guard init [target-dir] [--mcp mysql|postgres|sqlite|mssql|mongodb]
  db-guard status
  db-guard policy [read_only|safe_write|dml_with_where|full_access] [--ttl 30m|2h|none] [--schema db=tier]
  db-guard lock
  db-guard query "<SQL_OR_NOSQL_QUERY>" [--profile <name>] [--max-rows <n>]
  db-guard --version
  db-guard help
`);
}

async function main() {
  const args = process.argv.slice(2);
  const cmd = args[0] || "help";

  if (cmd === "--version" || cmd === "-v" || cmd === "version") {
    console.log(getVersion());
    return;
  }
  if (cmd === "help" || cmd === "--help" || cmd === "-h") {
    printHelp();
    return;
  }

  if (cmd === "init" || cmd === "install") {
    let targetDir = process.cwd();
    let mcpEngine = null;
    for (let i = 1; i < args.length; i++) {
      if (args[i] === "--mcp" && i + 1 < args.length) mcpEngine = args[++i].toLowerCase();
      else if (!args[i].startsWith("-")) targetDir = args[i];
    }
    installGuardrail({ targetDir, mcpEngine });
    return;
  }

  if (cmd === "status") {
    printPolicyStatus(process.cwd());
    return;
  }

  if (cmd === "lock") {
    lockPolicyNow(process.cwd());
    return;
  }

  if (cmd === "policy" || cmd === "unlock") {
    await runInteractivePolicyWizard(args, process.cwd());
    return;
  }

  if (cmd === "query") {
    const runner = fs.existsSync(path.join(process.cwd(), ".db-guard", "db-query.mjs"))
      ? path.join(process.cwd(), ".db-guard", "db-query.mjs")
      : path.join(ROOT_DIR, "templates", "runtime", "db-query.mjs");
    const res = spawnSync(process.execPath, [runner, ...args.slice(1)], { stdio: "inherit" });
    process.exit(res.status ?? 1);
  }

  console.error(`Unknown command: ${cmd}`);
  printHelp();
  process.exit(1);
}

main().catch((err) => {
  console.error(`Error: ${err.message}`);
  process.exit(1);
});
