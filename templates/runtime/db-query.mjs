#!/usr/bin/env node
/**
 * agent-db-guard — Universal Multi-Database Session-Enforced Query Runner
 *
 * Works WITH or WITHOUT DBA access to create dedicated read-only users:
 *   1. Reads .db-guard/policy.json (fallback .cursor/db-policy.json) directly from disk.
 *   2. Validates SQL / NoSQL against active tier + schemaOverrides before opening a socket.
 *   3. Enforces database-session read-only mode whenever effective tier is read_only
 *      (MySQL SET SESSION TRANSACTION READ ONLY, Postgres default_transaction_read_only=on,
 *       SQLite ?mode=ro + PRAGMA query_only=ON, Oracle SET TRANSACTION READ ONLY, MSSQL ReadOnly).
 */
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { spawnSync } from "node:child_process";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const TIER_RANK = { read_only: 0, safe_write: 1, dml_with_where: 2, full_access: 3 };

function fail(msg, code = 1) {
  process.stderr.write(`${msg}\n`);
  process.exit(code);
}

function parseArgs(argv) {
  let query = null;
  let profile = null;
  let maxRows = 200;
  for (let i = 2; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--profile" && i + 1 < argv.length) profile = argv[++i];
    else if (arg === "--max-rows" && i + 1 < argv.length) maxRows = Math.min(1000, Math.max(1, parseInt(argv[++i], 10) || 200));
    else if (!query) query = arg;
  }
  if (!query || !query.trim()) {
    fail("Usage: node db-query.mjs \"<QUERY>\" [--profile <name>] [--max-rows <n>]");
  }
  return { query: query.trim(), profile, maxRows };
}

function getUserHome() {
  return process.env.DB_GUARD_USER_HOME || os.homedir();
}

function resolvePolicyPath(cwd) {
  const canonical = path.join(cwd, ".db-guard", "policy.json");
  if (fs.existsSync(canonical)) return canonical;
  const legacy = path.join(cwd, ".cursor", "db-policy.json");
  if (fs.existsSync(legacy)) return legacy;
  const globalPolicy = path.join(getUserHome(), ".db-guard", "policy.json");
  if (fs.existsSync(globalPolicy)) return globalPolicy;
  return null;
}

function loadPolicy(cwd) {
  const p = resolvePolicyPath(cwd);
  if (!p) return { defaultTier: "read_only", defaultSchema: "", schemaOverrides: {}, allowedReadOnlyProcedures: [] };
  const raw = JSON.parse(fs.readFileSync(p, "utf8"));
  let defaultTier = String(raw.defaultTier || "read_only");
  if (!(defaultTier in TIER_RANK)) fail(`Invalid defaultTier "${defaultTier}" in policy.json`, 2);

  // Enforce TTL auto-expiry if present
  if (raw.expiresAt) {
    const exp = Date.parse(raw.expiresAt);
    if (Number.isNaN(exp) || Date.now() >= exp) {
      defaultTier = "read_only";
      raw.schemaOverrides = {};
    }
  }

  const schemaOverrides = {};
  for (const [k, v] of Object.entries(raw.schemaOverrides || {})) {
    if (!(String(v) in TIER_RANK)) fail(`Invalid schemaOverride tier "${v}" for "${k}"`, 2);
    schemaOverrides[k.toLowerCase()] = String(v);
  }
  return {
    defaultTier,
    defaultSchema: String(raw.defaultSchema || "").toLowerCase(),
    schemaOverrides,
    allowedReadOnlyProcedures: Array.isArray(raw.allowedReadOnlyProcedures)
      ? raw.allowedReadOnlyProcedures.map((x) => String(x).toLowerCase())
      : [],
  };
}

function stripLiterals(sql) {
  return sql
    .replace(/\/\*[\s\S]*?\*\//g, " ")
    .replace(/--[^\r\n]*/g, " ")
    .replace(/#[^\r\n]*/g, " ")
    .replace(/\$([a-zA-Z0-9_]*)\$[\s\S]*?\$\1\$/g, "''")
    .replace(/'(?:''|\\'|[^'])*'/g, "''")
    .replace(/"(?:""|\\"|[^"])*"/g, '""');
}

function resolveEffectiveTier(rawSql, policy) {
  const cleaned = rawSql.replace(/\/\*[\s\S]*?\*\//g, " ").replace(/--[^\r\n]*/g, " ").replace(/'(?:''|\\'|[^'])*'/g, "''");
  const schemas = new Set();
  const re = /\b(?:FROM|JOIN|INTO|UPDATE|TABLE|DESCRIBE|DESC)\s+(?:ONLY\s+)?(?:`([^`]+)`|"([^"]+)"|\[([^\]]+)\]|([a-zA-Z0-9_-]+))\s*\.\s*(?:`[^`]+`|"[^"]+"|\[[^\]]+\]|[a-zA-Z0-9_*]+)/gi;
  let m;
  while ((m = re.exec(cleaned)) !== null) {
    const s = (m[1] || m[2] || m[3] || m[4] || "").toLowerCase();
    if (s && s !== "information_schema" && s !== "pg_catalog" && s !== "sys") schemas.add(s);
  }
  if (schemas.size === 0) {
    return policy.defaultSchema && policy.defaultSchema in policy.schemaOverrides
      ? policy.schemaOverrides[policy.defaultSchema]
      : policy.defaultTier;
  }
  let tier = null;
  for (const s of schemas) {
    const t = s in policy.schemaOverrides ? policy.schemaOverrides[s] : policy.defaultTier;
    tier = tier === null ? t : TIER_RANK[t] < TIER_RANK[tier] ? t : tier;
  }
  return tier || policy.defaultTier;
}

function hasNonTrivialWhere(stmt) {
  const idx = stmt.search(/\bWHERE\b/i);
  if (idx === -1) return false;
  const cond = stmt.slice(idx + 5).replace(/\b(ORDER\s+BY|LIMIT|OFFSET|RETURNING|OPTION)\b[\s\S]*$/i, "").trim();
  if (!cond) return false;
  return !/^\(?\s*(1\s*=\s*1|0\s*=\s*0|true|''\s*=\s*''|""\s*=\s*""|not\s+false)\s*\)?$/i.test(cond);
}

function enforceQueryPolicy(rawQuery, policy) {
  if (/^\s*db\s*\./.test(rawQuery)) {
    const rank = TIER_RANK[policy.defaultTier];
    if (/\.(find|findOne|count|countDocuments|estimatedDocumentCount|distinct|aggregate|getIndexes|stats|explain)\s*\(/i.test(rawQuery) || /db\.getCollectionNames\s*\(/i.test(rawQuery)) {
      return { effectiveTier: policy.defaultTier, isReadOnlyQuery: true };
    }
    if (/\.(insertOne|insertMany|updateOne|updateMany|replaceOne)\s*\(/i.test(rawQuery) && rank >= TIER_RANK.safe_write) {
      return { effectiveTier: policy.defaultTier, isReadOnlyQuery: false };
    }
    if (/\.(deleteOne|deleteMany|findOneAndDelete)\s*\(/i.test(rawQuery) && rank >= TIER_RANK.dml_with_where) {
      if (/\.(deleteMany)\s*\(\s*\{\s*\}\s*\)/i.test(rawQuery) && rank < TIER_RANK.full_access) {
        fail("BLOCKED BY DB POLICY: Unbounded deleteMany({}) requires full_access.", 2);
      }
      return { effectiveTier: policy.defaultTier, isReadOnlyQuery: false };
    }
    if (rank >= TIER_RANK.full_access) return { effectiveTier: policy.defaultTier, isReadOnlyQuery: false };
    fail(`BLOCKED BY DB POLICY: MongoDB query not permitted under tier "${policy.defaultTier}".`, 2);
  }

  const effectiveTier = resolveEffectiveTier(rawQuery, policy);
  const rank = TIER_RANK[effectiveTier];
  const stripped = stripLiterals(rawQuery).trim().replace(/\s+/g, " ").replace(/;\s*$/, "").trim();
  if (!stripped) fail("BLOCKED BY DB POLICY: Empty SQL query.", 2);

  const stmts = stripped.split(";").map((s) => s.trim()).filter(Boolean);
  if (stmts.length > 1 && rank < TIER_RANK.full_access) {
    fail(`BLOCKED BY DB POLICY: Multi-statement queries are forbidden under tier "${effectiveTier}".`, 2);
  }

  let isReadOnlyQuery = true;
  for (const stmt of stmts) {
    if (/^SHOW\s+CREATE\s+(TABLE|VIEW|PROCEDURE|FUNCTION|DATABASE|SCHEMA|TRIGGER|EVENT|INDEX|SEQUENCE|TYPE)\s+[`\w."[\]-]+$/i.test(stmt)) continue;
    if (/^PRAGMA\b/i.test(stmt)) {
      if (/=|\b(writable_schema|wal_checkpoint|optimize|rekey|key)\b/i.test(stmt)) {
        if (rank < TIER_RANK.full_access) fail(`BLOCKED BY DB POLICY: Mutating PRAGMA blocked under "${effectiveTier}".`, 2);
        isReadOnlyQuery = false;
      }
      continue;
    }
    const callMatch = stmt.match(/^(?:CALL|EXEC|EXECUTE)\s+[`"\[]?([a-zA-Z0-9_.-]+)[`"\]]?/i);
    if (callMatch) {
      const pName = callMatch[1].toLowerCase().split(".").pop();
      if (policy.allowedReadOnlyProcedures.includes(pName) || policy.allowedReadOnlyProcedures.includes(callMatch[1].toLowerCase())) continue;
      if (rank < TIER_RANK.full_access) fail(`BLOCKED BY DB POLICY: Stored procedure execution (${callMatch[1]}) blocked under "${effectiveTier}".`, 2);
      isReadOnlyQuery = false;
      continue;
    }
    if (/^(SELECT|WITH|SHOW|DESCRIBE|DESC|EXPLAIN|VALUES)\b/i.test(stmt)) {
      if (/\b(INTO\s+OUTFILE|INTO\s+DUMPFILE|COPY\s+.*\s+TO)\b/i.test(stmt) && rank < TIER_RANK.full_access) fail(`BLOCKED BY DB POLICY: File export blocked under "${effectiveTier}".`, 2);
      if (/\b(FOR\s+(UPDATE|SHARE)|LOCK\s+IN\s+SHARE\s+MODE)\b/i.test(stmt) && rank < TIER_RANK.safe_write) fail(`BLOCKED BY DB POLICY: Row-locking SELECT blocked under "${effectiveTier}".`, 2);
      const hasMutation = /\b(DELETE|TRUNCATE|DROP|ALTER|INSERT|UPDATE|CREATE|RENAME|GRANT|REVOKE|REPLACE\s+INTO)\b/i.test(stmt);
      if (!hasMutation || (/^EXPLAIN\b/i.test(stmt) && !/\bANALYZE\b/i.test(stmt) && !/\b(DROP|TRUNCATE|ALTER|CREATE)\b/i.test(stmt))) continue;
    }
    isReadOnlyQuery = false;
    if (/^(INSERT\b|WITH\b[\s\S]*\bINSERT\b)/i.test(stmt) && !/\b(DELETE|DROP|TRUNCATE|ALTER|CREATE)\b/i.test(stmt)) {
      if (rank < TIER_RANK.safe_write) fail(`BLOCKED BY DB POLICY: INSERT requires "safe_write" or higher (current: "${effectiveTier}").`, 2);
      continue;
    }
    if (/^(UPDATE\b|WITH\b[\s\S]*\bUPDATE\b)/i.test(stmt) && !/\b(DELETE|DROP|TRUNCATE|ALTER|CREATE)\b/i.test(stmt)) {
      if (rank < TIER_RANK.safe_write) fail(`BLOCKED BY DB POLICY: UPDATE requires "safe_write" or higher (current: "${effectiveTier}").`, 2);
      if (!hasNonTrivialWhere(stmt) && rank < TIER_RANK.full_access) fail(`BLOCKED BY DB POLICY: UPDATE without non-trivial WHERE blocked under "${effectiveTier}".`, 2);
      continue;
    }
    if (/^(DELETE\b|WITH\b[\s\S]*\bDELETE\b)/i.test(stmt) && !/\b(DROP|TRUNCATE|ALTER|CREATE)\b/i.test(stmt)) {
      if (rank < TIER_RANK.dml_with_where) fail(`BLOCKED BY DB POLICY: DELETE requires "dml_with_where" or higher (current: "${effectiveTier}").`, 2);
      if (!hasNonTrivialWhere(stmt) && rank < TIER_RANK.full_access) fail(`BLOCKED BY DB POLICY: DELETE without non-trivial WHERE blocked under "${effectiveTier}".`, 2);
      continue;
    }
    if (/^(REPLACE\s+INTO|MERGE\s+INTO)\b/i.test(stmt)) {
      if (rank < TIER_RANK.dml_with_where) fail(`BLOCKED BY DB POLICY: REPLACE/MERGE requires "dml_with_where" or higher (current: "${effectiveTier}").`, 2);
      continue;
    }
    if (rank < TIER_RANK.full_access) fail(`BLOCKED BY DB POLICY: DDL or administrative SQL requires "full_access" (current: "${effectiveTier}").`, 2);
  }

  return { effectiveTier, isReadOnlyQuery };
}

function parseDotEnv(filePath) {
  const vars = {};
  if (!fs.existsSync(filePath)) return vars;
  for (const line of fs.readFileSync(filePath, "utf8").split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const eq = trimmed.indexOf("=");
    if (eq === -1) continue;
    const k = trimmed.slice(0, eq).replace(/^export\s+/, "").trim();
    let v = trimmed.slice(eq + 1).trim();
    if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) v = v.slice(1, -1);
    vars[k] = v;
  }
  return vars;
}

function parseSpringYamlDatasource(ymlPath) {
  if (!fs.existsSync(ymlPath)) return null;
  const lines = fs.readFileSync(ymlPath, "utf8").split(/\r?\n/);
  let inDs = false, dsIndent = -1, url = null, username = null, password = "";
  for (const line of lines) {
    if (!line.trim() || line.trim().startsWith("#")) continue;
    const indent = line.match(/^ */)[0].length;
    const t = line.trim();
    if (!inDs) { if (t === "datasource:") { inDs = true; dsIndent = indent; } continue; }
    if (indent <= dsIndent) break;
    if (indent === dsIndent + 2) {
      const unq = (s) => s.replace(/^['"]|['"]$/g, "");
      if (t.startsWith("url:")) url = unq(t.slice(4).trim());
      else if (t.startsWith("jdbc-url:")) url = unq(t.slice(9).trim());
      else if (t.startsWith("username:")) username = unq(t.slice(9).trim());
      else if (t.startsWith("password:")) password = unq(t.slice(9).trim());
    }
  }
  return url ? { engine: detectEngineFromUrl(url), jdbcUrl: url, url, username: username || "", password } : null;
}

function parseSpringPropertiesDatasource(propPath) {
  if (!fs.existsSync(propPath)) return null;
  const vars = parseDotEnv(propPath);
  const url = vars["spring.datasource.url"] || vars["spring.datasource.jdbc-url"] || vars["quarkus.datasource.jdbc.url"];
  if (!url) return null;
  return {
    engine: detectEngineFromUrl(url),
    jdbcUrl: url,
    url,
    username: vars["spring.datasource.username"] || vars["quarkus.datasource.username"] || "",
    password: vars["spring.datasource.password"] || vars["quarkus.datasource.password"] || "",
  };
}

function detectEngineFromUrl(url) {
  const u = String(url || "").toLowerCase();
  if (u.startsWith("jdbc:mysql:") || u.startsWith("jdbc:mariadb:") || u.startsWith("mysql://") || u.startsWith("mariadb://")) return "mysql";
  if (u.startsWith("jdbc:postgresql:") || u.startsWith("postgres://") || u.startsWith("postgresql://")) return "postgres";
  if (u.startsWith("jdbc:sqlite:") || u.startsWith("sqlite:") || u.startsWith("file:") || u.endsWith(".db") || u.endsWith(".sqlite") || u.endsWith(".sqlite3")) return "sqlite";
  if (u.startsWith("jdbc:sqlserver:") || u.startsWith("sqlserver://") || u.startsWith("mssql://")) return "mssql";
  if (u.startsWith("jdbc:oracle:") || u.startsWith("oracle://")) return "oracle";
  if (u.startsWith("mongodb://") || u.startsWith("mongodb+srv://")) return "mongodb";
  if (u.startsWith("redis://") || u.startsWith("rediss://")) return "redis";
  return "unknown";
}

function resolveConnection(cwd, requestedProfile) {
  const candidates = [
    path.join(cwd, ".db-guard", "connections.json"),
    path.join(cwd, ".cursor", "db-connections.json"),
    path.join(getUserHome(), ".db-guard", "connections.json"),
  ];
  const connFile = candidates.find((c) => fs.existsSync(c));
  if (connFile) {
    const cfg = JSON.parse(fs.readFileSync(connFile, "utf8"));
    const profName = requestedProfile || cfg.defaultProfile || Object.keys(cfg.profiles || {})[0];
    const prof = cfg.profiles?.[profName];
    if (!prof) fail(`Connection profile "${profName}" not found in ${path.relative(cwd, connFile)}`);

    if (prof.springConfig) {
      const sp = path.resolve(cwd, prof.springConfig);
      const parsed = sp.endsWith(".properties") ? parseSpringPropertiesDatasource(sp) : parseSpringYamlDatasource(sp);
      if (parsed) return parsed;
    }
    if (prof.envFile || prof.envVar) {
      const envVars = parseDotEnv(path.resolve(cwd, prof.envFile || ".env"));
      const rawUrl = envVars[prof.envVar || "DATABASE_URL"];
      if (rawUrl) return { engine: prof.engine && prof.engine !== "auto" ? prof.engine : detectEngineFromUrl(rawUrl), url: rawUrl, file: prof.file };
    }
    if (prof.file) return { engine: "sqlite", file: path.resolve(cwd, prof.file), url: prof.file };
    if (prof.url) {
      return {
        engine: prof.engine && prof.engine !== "auto" ? prof.engine : detectEngineFromUrl(prof.url),
        url: prof.url,
        jdbcUrl: prof.url.startsWith("jdbc:") ? prof.url : undefined,
        username: prof.username || "",
        password: prof.password || "",
      };
    }
  }

  for (const envName of [".env.local", ".env.development", ".env"]) {
    const vars = parseDotEnv(path.join(cwd, envName));
    const dbUrl = vars.DATABASE_URL || vars.DB_URL || vars.POSTGRES_URL || vars.MYSQL_URL || vars.MONGODB_URI || vars.REDIS_URL;
    if (dbUrl) return { engine: detectEngineFromUrl(dbUrl), url: dbUrl };
    if (vars.DB_HOST && (vars.DB_CONNECTION || vars.DB_DRIVER || vars.DB_PORT)) {
      const eng = detectEngineFromUrl(`${vars.DB_CONNECTION || vars.DB_DRIVER || "mysql"}://`);
      const port = vars.DB_PORT || (eng === "postgres" ? "5432" : "3306");
      const built = `${eng === "postgres" ? "postgresql" : "mysql"}://${encodeURIComponent(vars.DB_USERNAME || vars.DB_USER || "root")}:${encodeURIComponent(vars.DB_PASSWORD || vars.DB_PASS || "")}@${vars.DB_HOST}:${port}/${vars.DB_DATABASE || vars.DB_NAME || ""}`;
      return { engine: eng, url: built };
    }
  }

  const springCandidates = [
    "src/main/resources/application-dev.yml",
    "src/main/resources/application-local.yml",
    "src/main/resources/application.yml",
    "src/main/resources/application-dev.properties",
    "src/main/resources/application.properties",
  ];
  for (const rel of springCandidates) {
    const full = path.join(cwd, rel);
    const parsed = full.endsWith(".properties") ? parseSpringPropertiesDatasource(full) : parseSpringYamlDatasource(full);
    if (parsed) return parsed;
  }

  fail("Could not auto-detect database configuration. Copy .db-guard/connections.example.json to .db-guard/connections.json (gitignored).");
}

function tryRequireFromProject(cwd, pkgName) {
  try {
    return createRequire(path.join(cwd, "package.json"))(pkgName);
  } catch {
    return null;
  }
}

function findExecutable(names, versionFlag = "--version") {
  const isWin = process.platform === "win32";
  for (const name of names) {
    const res = spawnSync(isWin ? "where" : "which", [name], { encoding: "utf8" });
    if (res.status === 0 && res.stdout.trim()) {
      for (const candidate of res.stdout.trim().split(/\r?\n/)) {
        const bin = candidate.trim();
        if (!bin) continue;
        if (versionFlag) {
          const check = spawnSync(bin, [versionFlag], { encoding: "utf8", timeout: 3000 });
          if (check.status !== 0) continue;
        }
        return bin;
      }
    }
  }
  return null;
}

function findJava11Plus() {
  const candidates = [];
  if (process.env.JAVA_HOME) candidates.push(path.join(process.env.JAVA_HOME, "bin", process.platform === "win32" ? "java.exe" : "java"));
  candidates.push("java");
  for (const bin of candidates) {
    const res = spawnSync(bin, ["-version"], { encoding: "utf8" });
    const out = `${res.stdout || ""}\n${res.stderr || ""}`;
    const verMatch = out.match(/version\s+"(\d+)/);
    if (verMatch && parseInt(verMatch[1], 10) >= 11) return bin;
  }
  return null;
}

function findJdbcJar(engine) {
  const m2 = path.join(os.homedir(), ".m2", "repository");
  if (!fs.existsSync(m2)) return null;
  const searchDirs = {
    mysql: [path.join(m2, "com", "mysql", "mysql-connector-j"), path.join(m2, "mysql", "mysql-connector-java"), path.join(m2, "org", "mariadb", "jdbc")],
    postgres: [path.join(m2, "org", "postgresql", "postgresql")],
    mssql: [path.join(m2, "com", "microsoft", "sqlserver", "mssql-jdbc")],
    oracle: [path.join(m2, "com", "oracle", "database", "jdbc")],
  }[engine] || [];

  for (const dir of searchDirs) {
    const dirJars = [];
    const walk = (d) => {
      if (!fs.existsSync(d)) return;
      for (const entry of fs.readdirSync(d, { withFileTypes: true })) {
        const p = path.join(d, entry.name);
        if (entry.isDirectory()) walk(p);
        else if (entry.name.endsWith(".jar") && !/(sources|javadoc|tests)\.jar$/i.test(entry.name) && fs.statSync(p).size > 10000) {
          dirJars.push(p);
        }
      }
    };
    walk(dir);
    if (dirJars.length > 0) {
      dirJars.sort().reverse();
      return dirJars[0];
    }
  }
  return null;
}

function toJdbcConnection(conn) {
  if (conn.jdbcUrl) return { jdbcUrl: conn.jdbcUrl, username: conn.username || "", password: conn.password || "" };
  const u = new URL(conn.url);
  const username = decodeURIComponent(u.username || conn.username || "");
  const password = decodeURIComponent(u.password || conn.password || "");
  const dbName = u.pathname.replace(/^\//, "");
  const hostPort = u.port ? `${u.hostname}:${u.port}` : u.hostname;
  if (conn.engine === "mysql") return { jdbcUrl: `jdbc:mysql://${hostPort}/${dbName}`, username, password };
  if (conn.engine === "postgres") return { jdbcUrl: `jdbc:postgresql://${hostPort}/${dbName}`, username, password };
  if (conn.engine === "mssql") return { jdbcUrl: `jdbc:sqlserver://${hostPort};databaseName=${dbName};trustServerCertificate=true`, username, password };
  return null;
}

function runViaJavaJdbc(conn, query, maxRows, sessionReadOnly) {
  const javaBin = findJava11Plus();
  const jar = findJdbcJar(conn.engine);
  const jdbc = toJdbcConnection(conn);
  if (!javaBin || !jar || !jdbc) return false;

  const javaScript = path.join(__dirname, "ReadOnlyQuery.java");
  const res = spawnSync(javaBin, ["-cp", jar, javaScript, query, String(maxRows)], {
    encoding: "utf8",
    env: {
      ...process.env,
      GUARD_JDBC_URL: jdbc.jdbcUrl,
      GUARD_JDBC_USER: jdbc.username,
      GUARD_JDBC_PASS: jdbc.password,
      GUARD_SESSION_READ_ONLY: sessionReadOnly ? "true" : "false",
    },
  });
  if (res.stdout) process.stdout.write(res.stdout);
  if (res.stderr) process.stderr.write(res.stderr);
  process.exit(res.status ?? 1);
}

function parseJdbcMysqlUrl(conn) {
  const clean = conn.jdbcUrl.replace(/^jdbc:(mysql|mariadb):\/\//i, "http://").split("?")[0];
  const parsed = new URL(clean);
  parsed.username = conn.username || "";
  parsed.password = conn.password || "";
  return parsed;
}

async function runMysql(cwd, conn, query, maxRows, sessionReadOnly) {
  const mysql2 = tryRequireFromProject(cwd, "mysql2/promise");
  if (mysql2) {
    const u = conn.url.startsWith("jdbc:") ? parseJdbcMysqlUrl(conn) : new URL(conn.url);
    const connection = await mysql2.createConnection({
      host: u.hostname,
      port: Number(u.port || 3306),
      user: decodeURIComponent(u.username || conn.username || ""),
      password: decodeURIComponent(u.password || conn.password || ""),
      database: (u.pathname || "").replace(/^\//, ""),
      multipleStatements: false,
      connectTimeout: 10000,
    });
    try {
      if (sessionReadOnly) await connection.query("SET SESSION TRANSACTION READ ONLY");
      const [rows] = await connection.query(query);
      process.stdout.write(JSON.stringify(Array.isArray(rows) ? rows.slice(0, maxRows) : rows, null, 2) + "\n");
      return;
    } finally {
      await connection.end();
    }
  }

  runViaJavaJdbc(conn, query, maxRows, sessionReadOnly);

  const mysqlBin = findExecutable(["mysql", "mariadb"]);
  if (mysqlBin) {
    const u = conn.url.startsWith("jdbc:") ? parseJdbcMysqlUrl(conn) : new URL(conn.url);
    const args = [`-h${u.hostname}`, `-P${u.port || 3306}`, `-u${decodeURIComponent(u.username || conn.username || "")}`, "--batch", "--raw"];
    if (sessionReadOnly) args.push("--init-command=SET SESSION TRANSACTION READ ONLY");
    const dbName = (u.pathname || "").replace(/^\//, "");
    if (dbName) args.push(dbName);
    args.push("-e", query);
    const res = spawnSync(mysqlBin, args, { encoding: "utf8", env: { ...process.env, MYSQL_PWD: decodeURIComponent(u.password || conn.password || "") } });
    if (res.stdout) process.stdout.write(res.stdout);
    if (res.stderr) process.stderr.write(res.stderr);
    process.exit(res.status ?? 1);
  }
  fail("No MySQL driver found (checked project mysql2, Java 11+ JDBC jar, and mysql CLI).");
}

async function runPostgres(cwd, conn, query, maxRows, sessionReadOnly) {
  const pg = tryRequireFromProject(cwd, "pg");
  if (pg) {
    const connStr = conn.url.startsWith("jdbc:") ? conn.url.replace(/^jdbc:/i, "") : conn.url;
    const client = new pg.Client({ connectionString: connStr, user: conn.username || undefined, password: conn.password || undefined, connectionTimeoutMillis: 10000, statement_timeout: 15000 });
    await client.connect();
    try {
      if (sessionReadOnly) await client.query("SET SESSION CHARACTERISTICS AS TRANSACTION READ ONLY");
      const res = await client.query(query);
      process.stdout.write(JSON.stringify(Array.isArray(res.rows) ? res.rows.slice(0, maxRows) : res, null, 2) + "\n");
      return;
    } finally {
      await client.end();
    }
  }

  runViaJavaJdbc(conn, query, maxRows, sessionReadOnly);

  const psqlBin = findExecutable(["psql"]);
  if (psqlBin) {
    const connStr = conn.url.startsWith("jdbc:") ? conn.url.replace(/^jdbc:/i, "") : conn.url;
    const pgOptions = sessionReadOnly ? "-c default_transaction_read_only=on -c statement_timeout=15000" : "-c statement_timeout=15000";
    const res = spawnSync(psqlBin, [connStr, "-P", "pager=off", "-c", query], { encoding: "utf8", env: { ...process.env, PGOPTIONS: pgOptions, PGPASSWORD: conn.password || process.env.PGPASSWORD || "" } });
    if (res.stdout) process.stdout.write(res.stdout);
    if (res.stderr) process.stderr.write(res.stderr);
    process.exit(res.status ?? 1);
  }
  fail("No PostgreSQL driver found (checked project pg, Java 11+ JDBC jar, and psql CLI).");
}

function runSqlite(cwd, conn, query, maxRows, sessionReadOnly) {
  const rawFile = conn.file || conn.url.replace(/^(jdbc:)?sqlite:(?:\/\/)?/i, "").replace(/^file:/i, "").split("?")[0];
  const dbFile = path.resolve(cwd, rawFile);
  if (!fs.existsSync(dbFile)) fail(`SQLite file not found: ${dbFile}`);

  const pyBin = findExecutable(["python3", "python", "py"]);
  if (pyBin) {
    const pyScript = `
import json, sqlite3, sys
from pathlib import Path
p = Path(sys.argv[1]).resolve().as_uri()
ro = sys.argv[4] == "true"
conn = sqlite3.connect(p + ("?mode=ro" if ro else ""), uri=True, timeout=10)
conn.row_factory = sqlite3.Row
cur = conn.cursor()
if ro:
    cur.execute("PRAGMA query_only = ON")
cur.execute(sys.argv[2])
if cur.description:
    print(json.dumps([dict(r) for r in cur.fetchmany(int(sys.argv[3]))], indent=2, default=str))
else:
    conn.commit()
    print(json.dumps({"changes": conn.total_changes}))
conn.close()
`;
    const res = spawnSync(pyBin, ["-c", pyScript, dbFile, query, String(maxRows), sessionReadOnly ? "true" : "false"], { encoding: "utf8" });
    if (res.status === 0) { process.stdout.write(res.stdout); return; }
    if (res.stderr) process.stderr.write(res.stderr);
    process.exit(res.status ?? 1);
  }

  const sqliteBin = findExecutable(["sqlite3"]);
  if (sqliteBin) {
    const args = sessionReadOnly ? ["-readonly", "-json", dbFile, query] : ["-json", dbFile, query];
    const res = spawnSync(sqliteBin, args, { encoding: "utf8" });
    if (res.stdout) process.stdout.write(res.stdout);
    if (res.stderr) process.stderr.write(res.stderr);
    process.exit(res.status ?? 1);
  }
  fail("No SQLite runner found (checked Python sqlite3 and sqlite3 CLI).");
}

function runMssqlOrOracle(conn, query, maxRows, sessionReadOnly) {
  runViaJavaJdbc(conn, query, maxRows, sessionReadOnly);
  if (conn.engine === "mssql") {
    const sqlcmd = findExecutable(["sqlcmd"], "-?");
    if (sqlcmd) {
      const u = new URL(conn.url.replace(/^sqlserver:/i, "http:"));
      const args = ["-S", `${u.hostname},${u.port || 1433}`, "-U", decodeURIComponent(u.username || conn.username), "-P", decodeURIComponent(u.password || conn.password), "-W", "-Q", query];
      if (sessionReadOnly) args.push("-K", "ReadOnly");
      const res = spawnSync(sqlcmd, args, { encoding: "utf8" });
      if (res.stdout) process.stdout.write(res.stdout);
      if (res.stderr) process.stderr.write(res.stderr);
      process.exit(res.status ?? 1);
    }
  }
  fail(`No ${conn.engine.toUpperCase()} driver found.`);
}

function runMongo(conn, query) {
  const mongosh = findExecutable(["mongosh", "mongo"]);
  if (!mongosh) fail("mongosh CLI not found on PATH.");
  const res = spawnSync(mongosh, [conn.url, "--quiet", "--eval", `JSON.stringify(${query}, null, 2)`], { encoding: "utf8" });
  if (res.stdout) process.stdout.write(res.stdout);
  if (res.stderr) process.stderr.write(res.stderr);
  process.exit(res.status ?? 1);
}

function runRedis(conn, query, policy) {
  const redisCli = findExecutable(["redis-cli"]);
  if (!redisCli) fail("redis-cli not found on PATH.");
  const parts = query.trim().split(/\s+/);
  const cmd = (parts[0] || "").toUpperCase();
  const readOnlyCmds = new Set(["GET","MGET","EXISTS","TYPE","TTL","PTTL","KEYS","SCAN","HGET","HGETALL","LRANGE","LLEN","SMEMBERS","SCARD","ZRANGE","ZCARD","INFO","DBSIZE","PING"]);
  if (TIER_RANK[policy.defaultTier] === TIER_RANK.read_only && !readOnlyCmds.has(cmd)) {
    fail(`BLOCKED BY DB POLICY: Redis command "${cmd}" is not permitted in read_only tier.`, 2);
  }
  const res = spawnSync(redisCli, ["-u", conn.url, ...parts], { encoding: "utf8" });
  if (res.stdout) process.stdout.write(res.stdout);
  if (res.stderr) process.stderr.write(res.stderr);
  process.exit(res.status ?? 1);
}

async function main() {
  const cwd = process.cwd();
  const { query, profile, maxRows } = parseArgs(process.argv);
  const policy = loadPolicy(cwd);
  const { effectiveTier, isReadOnlyQuery } = enforceQueryPolicy(query, policy);
  const sessionReadOnly = effectiveTier === "read_only" || isReadOnlyQuery;
  const conn = resolveConnection(cwd, profile);

  switch (conn.engine) {
    case "mysql": await runMysql(cwd, conn, query, maxRows, sessionReadOnly); break;
    case "postgres": await runPostgres(cwd, conn, query, maxRows, sessionReadOnly); break;
    case "sqlite": runSqlite(cwd, conn, query, maxRows, sessionReadOnly); break;
    case "mssql":
    case "oracle": runMssqlOrOracle(conn, query, maxRows, sessionReadOnly); break;
    case "mongodb": runMongo(conn, query); break;
    case "redis": runRedis(conn, query, policy); break;
    default: fail(`Unsupported database engine "${conn.engine}".`);
  }
}

main().catch((err) => fail(`Query failed: ${err?.message || err}`, 1));
