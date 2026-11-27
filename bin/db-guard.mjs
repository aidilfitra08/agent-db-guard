#!/usr/bin/env node
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import {
  installGlobalGuardrail,
  installGuardrail,
  SUPPORTED_AGENTS,
  uninstallGlobalGuardrail,
  uninstallGuardrail,
} from "../src/installer.mjs";
import {
  confirmHumanUninstall,
  lockPolicyNow,
  printPolicyStatus,
  runInteractivePolicyWizard,
} from "../templates/runtime/policy-cli.mjs";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, "..");

function getVersion() {
  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT_DIR, "package.json"), "utf8"));
  return pkg.version;
}

function printHelp() {
  console.log(`
agent-db-guard v${getVersion()} — AI Agent Plugin: Multi-Database Guardrail & Skill Suite

Usage:
  db-guard init [target-dir] [--agents all|${SUPPORTED_AGENTS.join(",")}] [--mcp mysql|postgres|sqlite|mssql|mongodb] [--hermes-global]
  db-guard install-global [--agents auto|all|${SUPPORTED_AGENTS.join(",")}] [--home <dir>]
  db-guard uninstall [target-dir] [--agent-approved]
  db-guard uninstall-global [--home <dir>] [--agent-approved]
  db-guard status [--global]
  db-guard policy [read_only|safe_write|dml_with_where|full_access] [--ttl 30m|2h|none] [--schema db=tier] [--global]
  db-guard lock [--global]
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
    let agents = "all";
    let hermesGlobal = false;

    for (let i = 1; i < args.length; i++) {
      if (args[i] === "--mcp" && i + 1 < args.length) mcpEngine = args[++i].toLowerCase();
      else if (args[i] === "--agents" && i + 1 < args.length) agents = args[++i];
      else if (args[i] === "--hermes-global") hermesGlobal = true;
      else if (!args[i].startsWith("-")) targetDir = args[i];
    }
    installGuardrail({ targetDir, mcpEngine, agents, hermesGlobal });
    return;
  }

  if (cmd === "install-global" || cmd === "global-install") {
    let homeDir = os.homedir();
    let agents = "auto";

    for (let i = 1; i < args.length; i++) {
      if (args[i] === "--agents" && i + 1 < args.length) agents = args[++i];
      else if (args[i] === "--home" && i + 1 < args.length) homeDir = args[++i];
    }
    installGlobalGuardrail({ homeDir, agents });
    return;
  }

  if (cmd === "uninstall" || cmd === "remove") {
    let targetDir = process.cwd();
    let agentApproved = false;

    for (let i = 1; i < args.length; i++) {
      if (args[i] === "--agent-approved") agentApproved = true;
      else if (!args[i].startsWith("-")) targetDir = args[i];
    }

    const resolvedTarget = path.resolve(targetDir);
    if (!agentApproved) {
      await confirmHumanUninstall({ scopeLabel: `Repository (${resolvedTarget})` });
    }
    uninstallGuardrail({ targetDir: resolvedTarget });
    return;
  }

  if (cmd === "uninstall-global" || cmd === "remove-global") {
    let homeDir = os.homedir();
    let agentApproved = false;

    for (let i = 1; i < args.length; i++) {
      if (args[i] === "--home" && i + 1 < args.length) homeDir = args[++i];
      else if (args[i] === "--agent-approved") agentApproved = true;
    }

    const resolvedHome = path.resolve(homeDir);
    if (!agentApproved) {
      await confirmHumanUninstall({ scopeLabel: `Global User Profile (${resolvedHome})` });
    }
    uninstallGlobalGuardrail({ homeDir: resolvedHome });
    return;
  }

  const useGlobal = args.includes("--global") || args.includes("-g");

  if (cmd === "status") {
    printPolicyStatus(process.cwd(), { useGlobal });
    return;
  }

  if (cmd === "lock") {
    lockPolicyNow(process.cwd(), { useGlobal });
    return;
  }

  if (cmd === "policy" || cmd === "unlock") {
    await runInteractivePolicyWizard(args, process.cwd());
    return;
  }

  if (cmd === "query") {
    const localRunner = path.join(process.cwd(), ".db-guard", "db-query.mjs");
    const globalRunner = path.join(os.homedir(), ".db-guard", "db-query.mjs");
    const runner = fs.existsSync(localRunner)
      ? localRunner
      : fs.existsSync(globalRunner)
        ? globalRunner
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
