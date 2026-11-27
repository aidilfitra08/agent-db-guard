#!/usr/bin/env node
/**
 * agent-db-guard — Universal Multi-Agent Pre-Tool Hook Enforcer (v1.2.0)
 *
 * Speaks the native hook protocols of:
 *   - Cursor        (beforeShellExecution, beforeMCPExecution, preToolUse)
 *   - Claude Code   (PreToolUse: Bash, Edit, Write, MultiEdit, NotebookEdit, mcp__*)
 *   - GitHub Copilot (.github/hooks PreToolUse: bash, powershell, edit, create, MCP)
 *   - Gemini CLI & Antigravity (BeforeTool: run_shell_command, write_file, replace, MCP)
 *
 * Self-contained zero-dependency Node.js script.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

function getUserHome() {
  return process.env.DB_GUARD_USER_HOME || os.homedir();
}

const TIER_RANK = {
  read_only: 0,
  safe_write: 1,
  dml_with_where: 2,
  full_access: 3,
};

function detectProtocol(payload, argv) {
  const flagIdx = argv.indexOf("--agent");
  if (flagIdx !== -1 && argv[flagIdx + 1]) {
    return argv[flagIdx + 1].toLowerCase();
  }
  const ev = String(payload.hook_event_name || payload.event || "");
  if (ev === "PreToolUse") return "claude";
  if (ev === "BeforeTool") return "gemini";
  if ("toolName" in payload || "toolArgs" in payload) return "copilot";
  return "cursor";
}

function sendDecision(protocol, decision, reason) {
  if (protocol === "claude") {
    const out = {
      hookSpecificOutput: {
        hookEventName: "PreToolUse",
        permissionDecision: decision,
        ...(reason ? { permissionDecisionReason: `DB Guardrail: ${reason}` } : {}),
      },
    };
    process.stdout.write(JSON.stringify(out) + "\n");
    process.exit(0);
  }

  if (protocol === "copilot") {
    const out = {
      permissionDecision: decision,
      ...(reason ? { permissionDecisionReason: `DB Guardrail: ${reason}` } : {}),
    };
    process.stdout.write(JSON.stringify(out) + "\n");
    process.exit(0);
  }

  if (protocol === "gemini" || protocol === "antigravity") {
    const out = {
      decision,
      ...(reason ? { reason: `DB Guardrail: ${reason}` } : {}),
    };
    process.stdout.write(JSON.stringify(out) + "\n");
    process.exit(0);
  }

  // Default: Cursor protocol
  const out = { permission: decision };
  if (decision === "deny") {
    out.user_message = `DB Guardrail blocked action: ${reason}`;
    out.agent_message = `DB Guardrail denied this action (${reason}). Access is controlled exclusively by the human user via .db-guard/policy.json.`;
  } else if (decision === "ask") {
    out.user_message = `DB Guardrail confirmation required: ${reason}`;
    out.agent_message = `DB Guardrail requires explicit human approval for this operation (${reason}).`;
  }
  process.stdout.write(JSON.stringify(out) + "\n");
  process.exit(0);
}

// ============================================================================
// 1. Policy Loading (.db-guard/policy.json with TTL Auto-Expiry & Global Fallback)
// ============================================================================

function resolvePolicyPath(cwd) {
  const canonical = path.join(cwd, ".db-guard", "policy.json");
  if (fs.existsSync(canonical)) return canonical;
  const legacy = path.join(cwd, ".cursor", "db-policy.json");
  if (fs.existsSync(legacy)) return legacy;
  const globalPolicy = path.join(getUserHome(), ".db-guard", "policy.json");
  if (fs.existsSync(globalPolicy)) return globalPolicy;
  return null;
}

function loadPolicy(cwd, protocol) {
  const policyPath = resolvePolicyPath(cwd);
  if (!policyPath) {
    return {
      defaultTier: "read_only",
      defaultSchema: "",
      writeConfirmation: "ask",
      schemaOverrides: {},
      allowedReadOnlyProcedures: [],
      allowDestructiveOrmResetInFullAccess: false,
    };
  }

  let parsed;
  try {
    parsed = JSON.parse(fs.readFileSync(policyPath, "utf8"));
  } catch (err) {
    sendDecision(protocol, "deny", `Invalid JSON in policy.json (${err.message}). Failing closed.`);
  }

  let defaultTier = String(parsed.defaultTier || "read_only");
  if (!(defaultTier in TIER_RANK)) {
    sendDecision(protocol, "deny", `Invalid defaultTier "${defaultTier}" in policy.json.`);
  }

  let isExpired = false;
  if (parsed.expiresAt) {
    const expMs = Date.parse(parsed.expiresAt);
    if (Number.isNaN(expMs) || Date.now() >= expMs) {
      isExpired = true;
      defaultTier = "read_only";
    }
  }

  const rawOverrides = parsed.schemaOverrides && typeof parsed.schemaOverrides === "object" ? parsed.schemaOverrides : {};
  const schemaOverrides = {};
  for (const [schema, tier] of Object.entries(rawOverrides)) {
    const t = String(tier);
    if (!(t in TIER_RANK)) {
      sendDecision(protocol, "deny", `Invalid tier "${t}" for schema "${schema}" in policy.json.`);
    }
    schemaOverrides[schema.toLowerCase()] = isExpired ? "read_only" : t;
  }

  return {
    defaultTier,
    defaultSchema: String(parsed.defaultSchema || "").toLowerCase(),
    writeConfirmation: parsed.writeConfirmation === "allow" ? "allow" : "ask",
    schemaOverrides,
    allowedReadOnlyProcedures: Array.isArray(parsed.allowedReadOnlyProcedures)
      ? parsed.allowedReadOnlyProcedures.map((s) => String(s).toLowerCase())
      : [],
    allowDestructiveOrmResetInFullAccess: Boolean(parsed.allowDestructiveOrmResetInFullAccess),
  };
}

function minTier(a, b) {
  return TIER_RANK[a] <= TIER_RANK[b] ? a : b;
}

// ============================================================================
// 2. Multi-Agent Anti-Tamper Protection & Approval-Gated Uninstall
// ============================================================================

function isProtectedGuardrailPath(rawPath, cwd) {
  if (!rawPath || typeof rawPath !== "string") return false;
  const resolved = path.resolve(cwd, rawPath).replace(/\\/g, "/").toLowerCase();
  const normRaw = rawPath.replace(/\\/g, "/").toLowerCase();

  const exactSuffixes = [
    "/.db-guard/policy.json",
    "/.cursor/db-policy.json",
    "/.cursor/hooks.json",
    "/.cursor/mcp.json",
    "/.cursor/rules/database-safety.mdc",
    "/.claude/settings.json",
    "/.claude/settings.local.json",
    "/.mcp.json",
    "/.gemini/settings.json",
    "/.github/hooks/db-guard.json",
    "/.agent/rules/database-safety.md",
    "/.windsurf/rules/database-safety.md",
    "/.clinerules/database-safety.md",
  ];
  for (const s of exactSuffixes) {
    if (resolved.endsWith(s) || normRaw.endsWith(s.slice(1))) return true;
  }

  const protectedDirs = [
    "/.db-guard/",
    "/.cursor/hooks/",
    "/.cursor/skills/db-guardrail/",
    "/.claude/skills/db-guardrail/",
    "/.github/skills/db-guardrail/",
    "/.gemini/skills/db-guardrail/",
    "/.agent/skills/db-guardrail/",
    "/.agents/skills/db-guardrail/",
  ];
  for (const dir of protectedDirs) {
    if (resolved.includes(dir) || normRaw.includes(dir.slice(1))) return true;
  }
  return false;
}

function extractFilePathsFromToolInput(toolInput) {
  const paths = [];
  if (!toolInput || typeof toolInput !== "object") return paths;
  for (const [k, v] of Object.entries(toolInput)) {
    if (typeof v === "string" && /^(path|file_path|filepath|target_file|notebook_path|source|destination|dest|old_path|new_path)$/i.test(k)) {
      paths.push(v);
    } else if (Array.isArray(v)) {
      for (const item of v) {
        if (typeof item === "string" && /path|file/i.test(k)) paths.push(item);
        else if (item && typeof item === "object") paths.push(...extractFilePathsFromToolInput(item));
      }
    } else if (v && typeof v === "object") {
      paths.push(...extractFilePathsFromToolInput(v));
    }
  }
  return paths;
}

function isStandaloneUninstallCommand(command) {
  const segments = splitShellSegments(command);
  if (segments.length !== 1) return false;
  const seg = segments[0].replace(/\\/g, "/");
  return /\bdb-guard(?:\.mjs)?["']?\s+(uninstall|uninstall-global|remove|remove-global)\b/i.test(seg);
}

function checkShellAntiTamper(command) {
  const norm = command.replace(/\\/g, "/");

  if (/\bdb-guard(?:\.mjs)?["']?\s+(uninstall|uninstall-global|remove|remove-global)\b/i.test(norm)) {
    if (!isStandaloneUninstallCommand(command)) {
      return {
        status: "deny",
        reason: "Chaining commands alongside `db-guard uninstall` is forbidden for security.",
      };
    }
    return {
      status: "ask",
      reason: "Uninstall agent-db-guard (removes DB guardrails & hooks) — ONLY approve if you explicitly asked to remove it",
    };
  }

  const strictTokens = [
    /\.db-guard\/policy\.json/i,
    /\.cursor\/db-policy\.json/i,
    /(^|[\s"'/])db-policy\.json\b/i,
    /(^|[\s"'/])policy-cli\.mjs\b/i,
    /\bdb-guard\s+(policy|unlock|lock)\b/i,
    /\.cursor\/hooks\.json/i,
    /\.cursor\/hooks\//i,
    /\.claude\/settings(\.local)?\.json/i,
    /\.gemini\/settings\.json/i,
    /\.github\/hooks\/db-guard\.json/i,
    /(^|[\s"'/])db-guard-hook\.mjs\b/i,
    /\.cursor\/mcp\.json/i,
    /(^|[\s"'/])\.mcp\.json\b/i,
    /database-safety\.(mdc|md)/i,
  ];
  for (const pat of strictTokens) {
    if (pat.test(norm)) {
      return {
        status: "deny",
        reason: "Guardrail configuration (policy.json, agent hooks, mcp.json) is human-only and cannot be accessed or modified via shell.",
      };
    }
  }

  if (/(\.db-guard\/|skills\/db-guardrail)/i.test(norm)) {
    const writeIndicators = [
      /[>]{1,2}/,
      /\b(Set-Content|Add-Content|Out-File|Clear-Content|Remove-Item|Copy-Item|Move-Item|Rename-Item|New-Item)\b/i,
      /\b(rm|del|erase|mv|move|cp|copy|sed\s+-i|tee|chmod|attrib|truncate)\b/i,
      /\b(writeFileSync|writeFile|appendFile|unlink|rmdir|renameSync)\b/i,
      /\bopen\s*\([^)]*['"][wa+]['"]/i,
    ];
    for (const w of writeIndicators) {
      if (w.test(norm)) {
        return {
          status: "deny",
          reason: "Modifying or deleting .db-guard runtime scripts via shell is forbidden.",
        };
      }
    }
  }

  return null;
}

// ============================================================================
// 3. Multi-Database SQL, NoSQL & ORM Evaluation Engine
// ============================================================================

function stripSqlCommentsAndLiterals(sql) {
  return sql
    .replace(/\/\*[\s\S]*?\*\//g, " ")
    .replace(/--[^\r\n]*/g, " ")
    .replace(/#[^\r\n]*/g, " ")
    .replace(/\$([a-zA-Z0-9_]*)\$[\s\S]*?\$\1\$/g, "''")
    .replace(/'(?:''|\\'|[^'])*'/g, "''")
    .replace(/"(?:""|\\"|[^"])*"/g, '""');
}

function stripJsCommentsAndStrings(code) {
  return code
    .replace(/\/\*[\s\S]*?\*\//g, " ")
    .replace(/\/\/[^\r\n]*/g, " ")
    .replace(/'(?:\\.|[^'\\])*'/g, "''")
    .replace(/"(?:\\.|[^"\\])*"/g, '""')
    .replace(/`(?:\\.|[^`\\])*`/g, "``");
}

function extractReferencedSchemas(rawSql, policy) {
  const cleaned = rawSql
    .replace(/\/\*[\s\S]*?\*\//g, " ")
    .replace(/--[^\r\n]*/g, " ")
    .replace(/'(?:''|\\'|[^'])*'/g, "''");

  const schemas = new Set();
  const re = /\b(?:FROM|JOIN|INTO|UPDATE|TABLE|DESCRIBE|DESC)\s+(?:ONLY\s+)?(?:`([^`]+)`|"([^"]+)"|\[([^\]]+)\]|([a-zA-Z0-9_-]+))\s*\.\s*(?:`[^`]+`|"[^"]+"|\[[^\]]+\]|[a-zA-Z0-9_*]+)/gi;
  let m;
  while ((m = re.exec(cleaned)) !== null) {
    const s = (m[1] || m[2] || m[3] || m[4] || "").toLowerCase();
    if (s && s !== "information_schema" && s !== "pg_catalog" && s !== "sys") schemas.add(s);
  }
  const showIn = /\bSHOW\s+[\w\s]+\s+(?:FROM|IN)\s+(?:`([^`]+)`|"([^"]+)"|\[([^\]]+)\]|([a-zA-Z0-9_-]+))/gi;
  while ((m = showIn.exec(cleaned)) !== null) {
    const s = (m[1] || m[2] || m[3] || m[4] || "").toLowerCase();
    if (s) schemas.add(s);
  }

  if (schemas.size === 0) {
    if (policy.defaultSchema && policy.defaultSchema in policy.schemaOverrides) {
      return policy.schemaOverrides[policy.defaultSchema];
    }
    return policy.defaultTier;
  }

  let effective = null;
  for (const s of schemas) {
    const t = s in policy.schemaOverrides ? policy.schemaOverrides[s] : policy.defaultTier;
    effective = effective === null ? t : minTier(effective, t);
  }
  return effective || policy.defaultTier;
}

function hasNonTrivialWhere(normalizedStmt) {
  const idx = normalizedStmt.search(/\bWHERE\b/i);
  if (idx === -1) return false;
  const cond = normalizedStmt
    .slice(idx + 5)
    .replace(/\b(ORDER\s+BY|LIMIT|OFFSET|RETURNING|OPTION)\b[\s\S]*$/i, "")
    .trim();
  if (!cond) return false;
  return !/^\(?\s*(1\s*=\s*1|0\s*=\s*0|true|''\s*=\s*''|""\s*=\s*""|not\s+false)\s*\)?$/i.test(cond);
}

function evaluateQuery(rawQuery, policy) {
  if (typeof rawQuery !== "string" || !rawQuery.trim()) {
    return { status: "deny", reason: "Empty database query is not permitted." };
  }
  if (/^\s*db\s*\./.test(rawQuery)) return evaluateMongoExpression(rawQuery, policy);

  const effectiveTier = extractReferencedSchemas(rawQuery, policy);
  const effectiveRank = TIER_RANK[effectiveTier];

  const stripped = stripSqlCommentsAndLiterals(rawQuery).trim().replace(/\s+/g, " ");
  const withoutTrailingSemi = stripped.replace(/;\s*$/, "").trim();
  if (!withoutTrailingSemi) return { status: "deny", reason: "Query contains only comments or whitespace." };

  const statements = withoutTrailingSemi.split(";").map((s) => s.trim()).filter(Boolean);
  if (statements.length > 1 && effectiveRank < TIER_RANK.full_access) {
    return { status: "deny", reason: `Multi-statement SQL queries are blocked under tier "${effectiveTier}".` };
  }

  let requiresWriteConfirmation = false;
  let writeSummary = "";
  for (const stmt of statements) {
    const res = evaluateSingleStatement(stmt, effectiveTier, effectiveRank, policy);
    if (res.status === "deny") return res;
    if (res.isWrite) {
      requiresWriteConfirmation = true;
      writeSummary = res.summary || "write/DDL statement";
    }
  }

  if (requiresWriteConfirmation && policy.writeConfirmation !== "allow") {
    return { status: "ask", reason: `${writeSummary} (permitted by tier "${effectiveTier}")` };
  }
  return { status: "allow" };
}

function evaluateSingleStatement(stmt, effectiveTier, effectiveRank, policy) {
  if (/^SHOW\s+CREATE\s+(TABLE|VIEW|PROCEDURE|FUNCTION|DATABASE|SCHEMA|TRIGGER|EVENT|INDEX|SEQUENCE|TYPE)\s+[`\w."[\]-]+$/i.test(stmt)) {
    return { status: "allow", isWrite: false };
  }
  if (/^PRAGMA\b/i.test(stmt)) {
    if (/=|\b(writable_schema|shrink_memory|wal_checkpoint|optimize|incremental_vacuum|rekey|key)\b/i.test(stmt)) {
      if (effectiveRank < TIER_RANK.full_access) return { status: "deny", reason: `Mutating PRAGMA is blocked under tier "${effectiveTier}".` };
      return { status: "allow", isWrite: true, summary: "PRAGMA mutation" };
    }
    return { status: "allow", isWrite: false };
  }
  if (/^(OPTIONAL\s+)?MATCH\b/i.test(stmt)) {
    if (/\b(DELETE|DETACH|CREATE|MERGE|SET|REMOVE|DROP|LOAD\s+CSV)\b/i.test(stmt)) {
      if (effectiveRank < TIER_RANK.full_access) return { status: "deny", reason: `Mutating Cypher query is blocked under tier "${effectiveTier}".` };
      return { status: "allow", isWrite: true, summary: "Cypher mutation" };
    }
    return { status: "allow", isWrite: false };
  }

  const callMatch = stmt.match(/^(?:CALL|EXEC|EXECUTE)\s+[`"\[]?([a-zA-Z0-9_.-]+)[`"\]]?/i);
  if (callMatch) {
    const procName = callMatch[1].toLowerCase().split(".").pop();
    if (policy.allowedReadOnlyProcedures.includes(procName) || policy.allowedReadOnlyProcedures.includes(callMatch[1].toLowerCase())) {
      return { status: "allow", isWrite: false };
    }
    if (effectiveRank < TIER_RANK.full_access) {
      return { status: "deny", reason: `Procedure execution (${callMatch[1]}) is blocked under tier "${effectiveTier}".` };
    }
    return { status: "allow", isWrite: true, summary: `Procedure execution (${callMatch[1]})` };
  }

  if (/^(SELECT|WITH|SHOW|DESCRIBE|DESC|EXPLAIN|VALUES)\b/i.test(stmt)) {
    if (/\b(INTO\s+OUTFILE|INTO\s+DUMPFILE|COPY\s+.*\s+TO)\b/i.test(stmt) && effectiveRank < TIER_RANK.full_access) {
      return { status: "deny", reason: `File export in SQL is blocked under tier "${effectiveTier}".` };
    }
    if (/\b(FOR\s+(UPDATE|SHARE)|LOCK\s+IN\s+SHARE\s+MODE)\b/i.test(stmt) && effectiveRank < TIER_RANK.safe_write) {
      return { status: "deny", reason: `Row-locking SELECT is blocked under tier "${effectiveTier}".` };
    }
    const hasDdlOrAdmin = /\b(DROP|TRUNCATE|ALTER|CREATE|RENAME|GRANT|REVOKE|FLUSH|RESET|PURGE|KILL|SHUTDOWN|LOCK\s+TABLES|LOAD\s+DATA)\b/i.test(stmt);
    const hasDml = /\b(DELETE|INSERT|UPDATE)\b|\bREPLACE\s+(LOW_PRIORITY\s+|DELAYED\s+)?INTO\b/i.test(stmt);
    if (!hasDdlOrAdmin && !hasDml) return { status: "allow", isWrite: false };
    if (/^EXPLAIN\b/i.test(stmt) && !/\bANALYZE\b/i.test(stmt) && !hasDdlOrAdmin) return { status: "allow", isWrite: false };
  }

  if (/^(INSERT\b|WITH\b[\s\S]*\bINSERT\b)/i.test(stmt) && !/\b(DELETE|DROP|TRUNCATE|ALTER|CREATE|GRANT|REVOKE)\b/i.test(stmt)) {
    if (effectiveRank < TIER_RANK.safe_write) return { status: "deny", reason: `INSERT is blocked under tier "${effectiveTier}".` };
    return { status: "allow", isWrite: true, summary: "INSERT statement" };
  }
  if (/^(UPDATE\b|WITH\b[\s\S]*\bUPDATE\b)/i.test(stmt) && !/\b(DELETE|DROP|TRUNCATE|ALTER|CREATE|GRANT|REVOKE)\b/i.test(stmt)) {
    if (effectiveRank < TIER_RANK.safe_write) return { status: "deny", reason: `UPDATE is blocked under tier "${effectiveTier}".` };
    if (!hasNonTrivialWhere(stmt) && effectiveRank < TIER_RANK.full_access) {
      return { status: "deny", reason: `Unbounded UPDATE (missing or trivial WHERE) is blocked under tier "${effectiveTier}".` };
    }
    return { status: "allow", isWrite: true, summary: "UPDATE statement" };
  }
  if (/^(DELETE\b|WITH\b[\s\S]*\bDELETE\b)/i.test(stmt) && !/\b(DROP|TRUNCATE|ALTER|CREATE|GRANT|REVOKE)\b/i.test(stmt)) {
    if (effectiveRank < TIER_RANK.dml_with_where) return { status: "deny", reason: `DELETE is blocked under tier "${effectiveTier}".` };
    if (!hasNonTrivialWhere(stmt) && effectiveRank < TIER_RANK.full_access) {
      return { status: "deny", reason: `Unbounded DELETE (missing or trivial WHERE) is blocked under tier "${effectiveTier}".` };
    }
    return { status: "allow", isWrite: true, summary: "DELETE statement" };
  }
  if (/^(REPLACE\s+(LOW_PRIORITY\s+|DELAYED\s+)?INTO\b|MERGE\s+INTO\b)/i.test(stmt)) {
    if (effectiveRank < TIER_RANK.dml_with_where) return { status: "deny", reason: `REPLACE INTO / MERGE is blocked under tier "${effectiveTier}".` };
    return { status: "allow", isWrite: true, summary: "REPLACE/MERGE statement" };
  }

  if (effectiveRank < TIER_RANK.full_access) {
    return { status: "deny", reason: `DDL or administrative statement is blocked under tier "${effectiveTier}".` };
  }
  return { status: "allow", isWrite: true, summary: "DDL / full_access statement" };
}

function evaluateMongoExpression(expr, policy) {
  const rank = TIER_RANK[policy.defaultTier];
  if (/\.(drop|dropDatabase|dropIndexes|dropIndex|renameCollection)\s*\(/i.test(expr)) {
    if (rank < TIER_RANK.full_access) return { status: "deny", reason: `MongoDB drop operation is blocked under tier "${policy.defaultTier}".` };
    return policy.writeConfirmation === "allow" ? { status: "allow" } : { status: "ask", reason: "MongoDB drop operation" };
  }
  if (/\.(deleteOne|deleteMany|remove|findOneAndDelete)\s*\(/i.test(expr)) {
    if (rank < TIER_RANK.dml_with_where) return { status: "deny", reason: `MongoDB delete operation is blocked under tier "${policy.defaultTier}".` };
    if (/\.(deleteMany|remove)\s*\(\s*(\{\s*\}|\))\s*/i.test(expr) && rank < TIER_RANK.full_access) {
      return { status: "deny", reason: `Unbounded MongoDB deleteMany({}) is blocked under tier "${policy.defaultTier}".` };
    }
    return policy.writeConfirmation === "allow" ? { status: "allow" } : { status: "ask", reason: "MongoDB delete operation" };
  }
  if (/\.(insertOne|insertMany|insert|updateOne|updateMany|update|replaceOne|findOneAndUpdate|findOneAndReplace|bulkWrite|save)\s*\(/i.test(expr)) {
    if (rank < TIER_RANK.safe_write) return { status: "deny", reason: `MongoDB write operation is blocked under tier "${policy.defaultTier}".` };
    return policy.writeConfirmation === "allow" ? { status: "allow" } : { status: "ask", reason: "MongoDB write operation" };
  }
  if (/\.(find|findOne|count|countDocuments|estimatedDocumentCount|distinct|aggregate|getIndexes|stats|explain)\s*\(/i.test(expr) || /db\.getCollectionNames\s*\(/i.test(expr)) {
    return { status: "allow" };
  }
  if (rank < TIER_RANK.full_access) return { status: "deny", reason: `Unrecognized MongoDB operation under tier "${policy.defaultTier}".` };
  return policy.writeConfirmation === "allow" ? { status: "allow" } : { status: "ask", reason: "MongoDB operation" };
}

function evaluateRedisCommand(cmdLine, policy) {
  const rank = TIER_RANK[policy.defaultTier];
  const tokens = cmdLine.trim().split(/\s+/);
  const readCmds = new Set(["GET","MGET","STRLEN","EXISTS","TYPE","TTL","PTTL","KEYS","SCAN","HGET","HMGET","HGETALL","HKEYS","HVALS","HLEN","HEXISTS","HSCAN","LRANGE","LLEN","LINDEX","SMEMBERS","SCARD","SISMEMBER","SSCAN","ZRANGE","ZREVRANGE","ZRANGEBYSCORE","ZCARD","ZSCORE","ZSCAN","XLEN","XRANGE","XREVRANGE","XINFO","PING","INFO","DBSIZE","MEMORY"]);
  const safeWriteCmds = new Set(["SET","SETNX","SETEX","PSETEX","MSET","APPEND","INCR","INCRBY","DECR","DECRBY","HSET","HMSET","HSETNX","HINCRBY","LPUSH","RPUSH","SADD","ZADD","EXPIRE","PEXPIRE","XADD"]);
  const delCmds = new Set(["DEL","UNLINK","HDEL","SREM","ZREM","LPOP","RPOP","SPOP","ZPOPMIN","ZPOPMAX","XDEL"]);

  let cmdWord = null;
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i];
    if (/redis-cli(\.exe)?$/i.test(t)) continue;
    if (/^-(h|p|a|n|u|-user|-pass)$/i.test(t)) { i++; continue; }
    if (t.startsWith("-")) continue;
    cmdWord = t.toUpperCase();
    break;
  }
  if (!cmdWord || readCmds.has(cmdWord)) return { status: "allow" };
  if (safeWriteCmds.has(cmdWord)) {
    if (rank < TIER_RANK.safe_write) return { status: "deny", reason: `Redis write "${cmdWord}" blocked under "${policy.defaultTier}".` };
    return policy.writeConfirmation === "allow" ? { status: "allow" } : { status: "ask", reason: `Redis ${cmdWord}` };
  }
  if (delCmds.has(cmdWord)) {
    if (rank < TIER_RANK.dml_with_where) return { status: "deny", reason: `Redis delete "${cmdWord}" blocked under "${policy.defaultTier}".` };
    return policy.writeConfirmation === "allow" ? { status: "allow" } : { status: "ask", reason: `Redis ${cmdWord}` };
  }
  if (rank < TIER_RANK.full_access) return { status: "deny", reason: `Redis destructive command "${cmdWord}" blocked under "${policy.defaultTier}".` };
  return policy.writeConfirmation === "allow" ? { status: "allow" } : { status: "ask", reason: `Redis ${cmdWord}` };
}

function splitShellSegments(command) {
  const segments = [];
  let cur = "";
  let quote = null;
  for (let i = 0; i < command.length; i++) {
    const ch = command[i];
    if (quote) {
      cur += ch;
      if (ch === "\\" && i + 1 < command.length) cur += command[++i];
      else if (ch === quote) quote = null;
      continue;
    }
    if (ch === "'" || ch === '"') { quote = ch; cur += ch; continue; }
    if (ch === "\n" || ch === ";") { if (cur.trim()) segments.push(cur.trim()); cur = ""; continue; }
    if ((ch === "&" && command[i + 1] === "&") || (ch === "|" && command[i + 1] === "|")) {
      if (cur.trim()) segments.push(cur.trim()); cur = ""; i++; continue;
    }
    if (ch === "|") { if (cur.trim()) segments.push(cur.trim()); cur = ""; continue; }
    cur += ch;
  }
  if (cur.trim()) segments.push(cur.trim());
  return segments;
}

function checkDestructiveOrmCli(segment, policy) {
  if (policy.defaultTier === "full_access" && policy.allowDestructiveOrmResetInFullAccess) return null;
  const patterns = [
    { pat: /\bprisma\s+migrate\s+reset\b/i, msg: "Blocked Prisma migrate reset." },
    { pat: /\bprisma\s+db\s+push\b[^\n]*--force-reset\b/i, msg: "Blocked Prisma db push --force-reset." },
    { pat: /\bdrizzle-kit\s+drop\b/i, msg: "Blocked drizzle-kit drop." },
    { pat: /\btypeorm\b[^\n]*\bschema:drop\b/i, msg: "Blocked TypeORM schema:drop." },
    { pat: /\bsequelize(-cli)?\b[^\n]*\bdb:(drop|migrate:undo:all)\b/i, msg: "Blocked Sequelize db:drop / migrate:undo:all." },
    { pat: /\bknex\b[^\n]*\bmigrate:rollback\b[^\n]*--all\b/i, msg: "Blocked Knex migrate:rollback --all." },
    { pat: /\bmanage\.py\s+(flush|reset_db|sqlflush)\b/i, msg: "Blocked Django database flush/reset_db." },
    { pat: /\balembic\s+downgrade\s+base\b/i, msg: "Blocked Alembic downgrade base." },
    { pat: /\bsqlx\s+database\s+(drop|reset)\b/i, msg: "Blocked SQLx database drop/reset." },
    { pat: /\bdiesel\s+database\s+reset\b/i, msg: "Blocked Diesel database reset." },
    { pat: /\bsea-orm-cli\s+migrate\s+(fresh|reset)\b/i, msg: "Blocked SeaORM migrate fresh/reset." },
    { pat: /\bgoose\b[^\n]*\breset\b/i, msg: "Blocked Goose migration reset." },
    { pat: /\batlas\s+schema\s+clean\b/i, msg: "Blocked Atlas schema clean." },
    { pat: /\bmigrate\b[^\n]*-database\b[^\n]*\bdrop\b/i, msg: "Blocked golang-migrate drop." },
    { pat: /\bartisan\s+(migrate:fresh|migrate:refresh|migrate:reset|db:wipe)\b/i, msg: "Blocked Laravel destructive database reset/wipe." },
    { pat: /\b(rails|rake)\s+db:(drop|reset|schema:load|purge)\b/i, msg: "Blocked Rails destructive database drop/reset." },
    { pat: /\bdotnet\s+ef\s+database\s+drop\b/i, msg: "Blocked EF Core database drop." },
    { pat: /\b(mvn|mvnw|gradle|gradlew)\b[^\n]*\b(flyway:clean|flywayClean|liquibase:dropAll|liquibaseDropAll)\b/i, msg: "Blocked Flyway clean / Liquibase dropAll." },
    { pat: /\baws\s+dynamodb\s+delete-table\b/i, msg: "Blocked AWS DynamoDB delete-table." },
    { pat: /ddl-auto\s*[:=]\s*['"]?(create|create-drop)['"]?/i, msg: "Blocked passing Hibernate ddl-auto=create/create-drop via CLI." },
  ];
  for (const { pat, msg } of patterns) if (pat.test(segment)) return msg;
  return null;
}

function evaluateShellCommand(command, policy) {
  if (typeof command !== "string" || !command.trim()) return { status: "allow" };
  const tamperCheck = checkShellAntiTamper(command);
  if (tamperCheck) return tamperCheck;

  const segments = splitShellSegments(command);
  let needsAsk = false;
  let askReason = "";

  for (const seg of segments) {
    if (/^(git\s+(commit|log|status|diff|show|branch|check-ignore)|rg\b|grep\b)/i.test(seg)) continue;

    const ormErr = checkDestructiveOrmCli(seg, policy);
    if (ormErr) return { status: "deny", reason: ormErr };

    if (/\bredis-cli(\.exe)?\b/i.test(seg)) {
      const res = evaluateRedisCommand(seg, policy);
      if (res.status === "deny") return res;
      if (res.status === "ask") { needsAsk = true; askReason = res.reason; }
      continue;
    }

    const inlineRunnerMatch =
      seg.match(/(?:db-query\.(?:mjs|ps1)|ReadOnlyQuery\.java|\bdb-guard\s+query)\s+(?:-[^\s]+\s+)*["']([\s\S]+?)["']/i) ||
      seg.match(/\b(?:mysql|mariadb)(?:\.exe)?\b[^\n]*?\s-(?:e|-execute)\s*["']([\s\S]+?)["']/i) ||
      seg.match(/\bpsql(?:\.exe)?\b[^\n]*?\s-(?:c|-command)\s*["']([\s\S]+?)["']/i) ||
      seg.match(/\bsqlcmd(?:\.exe)?\b[^\n]*?\s-[Qq]\s*["']([\s\S]+?)["']/i) ||
      seg.match(/\bmongosh?(?:\.exe)?\b[^\n]*?\s--eval\s*["']([\s\S]+?)["']/i) ||
      seg.match(/\bsqlite3(?:\.exe)?\b\s+(?:-[^\s]+\s+)*["']?[^"'\s]+["']?\s+["']([\s\S]+?)["']/i);

    if (inlineRunnerMatch) {
      const res = evaluateQuery(inlineRunnerMatch[1], policy);
      if (res.status === "deny") return res;
      if (res.status === "ask") { needsAsk = true; askReason = res.reason; }
      continue;
    }

    const rank = TIER_RANK[policy.defaultTier];
    if (rank < TIER_RANK.full_access) {
      if (/\b(TRUNCATE\s+(TABLE\s+)?[`"'\w.]+|DROP\s+(TABLE|DATABASE|SCHEMA|VIEW|PROCEDURE|FUNCTION|TRIGGER|INDEX|KEYSPACE)|FLUSHALL|FLUSHDB|\.dropDatabase\s*\()\b/i.test(seg)) {
        return { status: "deny", reason: `Destructive DDL/wipe command detected in shell under tier "${policy.defaultTier}".` };
      }
      if (/\bALTER\s+(TABLE|DATABASE|SCHEMA|VIEW|PROCEDURE|FUNCTION|USER|ROLE)\b/i.test(seg)) {
        return { status: "deny", reason: `ALTER DDL command detected in shell under tier "${policy.defaultTier}".` };
      }
    }
    if (rank < TIER_RANK.dml_with_where && /\bDELETE\s+FROM\s+[`"'\w.]+/i.test(seg)) {
      return { status: "deny", reason: `DELETE FROM detected in shell under tier "${policy.defaultTier}".` };
    }
    if (rank < TIER_RANK.safe_write && /\b(INSERT\s+(IGNORE\s+)?INTO\s+[`"'\w.]+|UPDATE\s+[`"'\w.]+\s+SET\b|REPLACE\s+INTO\s+[`"'\w.]+)/i.test(seg)) {
      return { status: "deny", reason: `SQL write (INSERT/UPDATE) detected in shell under tier "${policy.defaultTier}".` };
    }
  }

  return needsAsk ? { status: "ask", reason: askReason } : { status: "allow" };
}

function checkConfigFileEdit(toolInput, cwd, policy) {
  let parsed = toolInput;
  if (typeof toolInput === "string") {
    try { parsed = JSON.parse(toolInput); } catch { return null; }
  }
  if (!parsed || typeof parsed !== "object") return null;

  const targetPaths = extractFilePathsFromToolInput(parsed);
  for (const p of targetPaths) {
    if (isProtectedGuardrailPath(p, cwd)) {
      return `Protected DB guardrail file "${p}" is human-only and cannot be edited or deleted by an AI agent.`;
    }
  }

  if (policy.defaultTier === "full_access" && policy.allowDestructiveOrmResetInFullAccess) return null;

  const filePath = String(targetPaths[0] || "");
  const content = [parsed.contents, parsed.new_string, parsed.content, parsed.file_text, parsed.replacement]
    .filter((v) => typeof v === "string")
    .join("\n");
  if (!content) return null;

  if (/application[^\\/]*\.(ya?ml|properties)$/i.test(filePath)) {
    const checks = [
      { pat: /ddl-auto\s*[:=]\s*['"]?(create|create-drop)['"]?/i, msg: "Blocked setting Hibernate ddl-auto to create/create-drop." },
      { pat: /(init[\s\S]{0,80}mode|spring\.sql\.init\.mode)\s*[:=]\s*['"]?always['"]?/i, msg: "Blocked setting spring.sql.init.mode to always." },
      { pat: /drop-first\s*[:=]\s*['"]?true['"]?/i, msg: "Blocked enabling Liquibase drop-first." },
      { pat: /clean-disabled\s*[:=]\s*['"]?false['"]?/i, msg: "Blocked enabling Flyway clean." },
      { pat: /database\.generation\s*[:=]\s*['"]?(drop-and-create|drop)['"]?/i, msg: "Blocked setting Quarkus database.generation to drop-and-create/drop." },
    ];
    for (const { pat, msg } of checks) if (pat.test(content)) return msg;
  }

  if (/\.(ts|js|mjs|cjs|json)$/i.test(filePath)) {
    const codeOnly = /\.json$/i.test(filePath) ? content : stripJsCommentsAndStrings(content);
    if (/\bdropSchema\s*:\s*true\b/.test(codeOnly)) return "Blocked enabling TypeORM dropSchema option.";
    if (/\.sync\s*\(\s*\{[^}]*\bforce\s*:\s*true\b/.test(codeOnly)) return "Blocked enabling Sequelize force-sync option.";
  }
  return null;
}

function collectMcpQueries(input) {
  const out = [];
  if (typeof input === "string") {
    try { return collectMcpQueries(JSON.parse(input)); } catch { return [input]; }
  }
  if (input && typeof input === "object") {
    for (const [k, v] of Object.entries(input)) {
      if (typeof v === "string" && /^(sql|query|statement|command|cypher|cql|pipeline|script)$/i.test(k)) out.push(v);
      else if (v && typeof v === "object") out.push(...collectMcpQueries(v));
    }
  }
  return out;
}

function evaluateMcpCall(toolName, toolInput, policy) {
  const name = String(toolName || "");
  if (!/(mysql|postgres|pgsql|psql|sqlite|mssql|sqlserver|oracle|mongo|redis|clickhouse|duckdb|neo4j|cypher|cassandra|dynamo|sql|database|db_)/i.test(name)) {
    return { status: "allow" };
  }

  const rank = TIER_RANK[policy.defaultTier];
  if (/(drop_|truncate_|flush_|delete_table|delete_collection|wipe)/i.test(name) && rank < TIER_RANK.full_access) {
    return { status: "deny", reason: `Destructive MCP tool "${name}" is blocked under tier "${policy.defaultTier}".` };
  }
  if (/(delete_|remove_)/i.test(name) && rank < TIER_RANK.dml_with_where) {
    return { status: "deny", reason: `Delete MCP tool "${name}" is blocked under tier "${policy.defaultTier}".` };
  }
  if (/(insert_|update_|write_|create_|alter_|execute_write)/i.test(name) && rank < TIER_RANK.safe_write) {
    return { status: "deny", reason: `Write MCP tool "${name}" is blocked under tier "${policy.defaultTier}".` };
  }

  const queries = collectMcpQueries(toolInput);
  if (queries.length === 0) {
    if (/(list_|describe_|show_|get_schema|table_info|inspect_|find|ping|status)/i.test(name)) return { status: "allow" };
    if (rank < TIER_RANK.full_access) return { status: "deny", reason: `Database MCP tool "${name}" has no inspectable query parameter.` };
    return policy.writeConfirmation === "allow" ? { status: "allow" } : { status: "ask", reason: `MCP tool ${name}` };
  }

  let needsAsk = false;
  let askReason = "";
  for (const q of queries) {
    const res = evaluateQuery(q, policy);
    if (res.status === "deny") return res;
    if (res.status === "ask") { needsAsk = true; askReason = res.reason; }
  }
  return needsAsk ? { status: "ask", reason: askReason } : { status: "allow" };
}

// ============================================================================
// Universal Dispatcher Across All Agent Hook Formats
// ============================================================================

function normalizeToolCall(payload) {
  const event = String(payload.hook_event_name || payload.event || "");
  const rawName = String(payload.tool_name || payload.toolName || "");
  let input = payload.tool_input ?? payload.toolArgs ?? {};
  if (typeof input === "string") {
    try { input = JSON.parse(input); } catch { input = { command: input }; }
  }

  // Classify into "shell" | "file_edit" | "mcp" | "other"
  if (
    event === "beforeShellExecution" ||
    /^(Shell|Bash|bash|powershell|run_shell_command|execute_command|terminal)$/i.test(rawName)
  ) {
    const command = payload.command ?? input.command ?? input.cmd ?? "";
    return { kind: "shell", toolName: rawName, command, input };
  }

  if (
    event === "beforeMCPExecution" ||
    /^MCP:/i.test(rawName) ||
    /^mcp__/i.test(rawName)
  ) {
    return { kind: "mcp", toolName: rawName, input };
  }

  if (/^(Write|Edit|StrReplace|MultiEdit|Delete|NotebookEdit|write_file|replace|edit|create|create_file|delete_file|patch)$/i.test(rawName)) {
    return { kind: "file_edit", toolName: rawName, input };
  }

  // In Gemini/Copilot, MCP tools sometimes appear directly as e.g. "postgres_query" or "mysql_query"
  if (/(mysql|postgres|pgsql|sqlite|mssql|sqlserver|oracle|mongo|redis|clickhouse|duckdb|neo4j|cassandra|dynamo|sql|db_query)/i.test(rawName)) {
    return { kind: "mcp", toolName: rawName, input };
  }

  return { kind: "other", toolName: rawName, input };
}

function main() {
  const raw = fs.readFileSync(0, "utf8");
  const payload = JSON.parse(raw);
  const protocol = detectProtocol(payload, process.argv.slice(2));
  const cwd = payload.workspace_roots?.[0] || payload.cwd || process.cwd();
  const policy = loadPolicy(cwd, protocol);

  const call = normalizeToolCall(payload);

  if (call.kind === "shell") {
    const res = evaluateShellCommand(call.command, policy);
    sendDecision(protocol, res.status, res.reason);
  }

  if (call.kind === "mcp") {
    const res = evaluateMcpCall(call.toolName, call.input, policy);
    sendDecision(protocol, res.status, res.reason);
  }

  if (call.kind === "file_edit") {
    const err = checkConfigFileEdit(call.input, cwd, policy);
    if (err) sendDecision(protocol, "deny", err);
    sendDecision(protocol, "allow");
  }

  sendDecision(protocol, "allow");
}

try {
  main();
} catch (err) {
  process.stderr.write(`agent-db-guard fatal error (failing closed): ${err?.message || err}\n`);
  process.exit(2);
}
