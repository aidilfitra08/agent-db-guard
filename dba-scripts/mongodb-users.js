// ============================================================================
// MongoDB Least-Privilege Users for AI Agent (Condition B: With DBA)
// Run in mongosh against admin / target database.
// ============================================================================

// 1. TIER: read_only (single DB or multi-DB readAnyDatabase)
use("admin");
db.createUser({
  user: "ai_readonly",
  pwd: "<STRONG_PASSWORD>",
  roles: [
    { role: "read", db: "<DB_NAME>" }
    // Or across all databases in microservice cluster: { role: "readAnyDatabase", db: "admin" }
  ]
});

// 2. TIER: safe_write (custom role allowing find/insert/update, blocking remove/drop)
// db.createRole({
//   role: "aiSafeWriteRole",
//   privileges: [
//     { resource: { db: "<DB_NAME>", collection: "" }, actions: ["find", "insert", "update", "listCollections", "listIndexes"] }
//   ],
//   roles: []
// });
