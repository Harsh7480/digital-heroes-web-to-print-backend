const fs = require("fs");
const path = require("path");
const { getPool, closePool } = require("../config/database");
const env = require("../config/env");

async function migrate() {
  if (!env.databaseUrl) {
    throw new Error("DATABASE_URL is missing. Add your Neon/Supabase/PostgreSQL connection string to .env");
  }

  const schemaPath = path.join(__dirname, "schema.sql");
  const sql = fs.readFileSync(schemaPath, "utf8");
  const pool = getPool();
  await pool.query(sql);
  console.log("Database schema applied successfully.");
}

migrate()
  .catch((error) => {
    console.error("Migration failed:", error.message);
    process.exitCode = 1;
  })
  .finally(async () => {
    await closePool();
  });
