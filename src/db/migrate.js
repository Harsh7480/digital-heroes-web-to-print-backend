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
  await pool.query(
    `CREATE TABLE IF NOT EXISTS schema_migrations (
       filename TEXT PRIMARY KEY,
       applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
     )`
  );

  const migrationsPath = path.join(__dirname, "migrations");
  if (fs.existsSync(migrationsPath)) {
    const migrationFiles = fs
      .readdirSync(migrationsPath)
      .filter((file) => file.endsWith(".sql"))
      .sort();
    for (const file of migrationFiles) {
      const applied = await pool.query(
        "SELECT 1 FROM schema_migrations WHERE filename = $1",
        [file]
      );
      if (applied.rows[0]) continue;

      const client = await pool.connect();
      try {
        await client.query("BEGIN");
        await client.query(fs.readFileSync(path.join(migrationsPath, file), "utf8"));
        await client.query("INSERT INTO schema_migrations (filename) VALUES ($1)", [file]);
        await client.query("COMMIT");
      } catch (error) {
        await client.query("ROLLBACK");
        throw error;
      } finally {
        client.release();
      }
      console.log(`Applied migration ${file}.`);
    }
  }
  console.log("Database schema and migrations applied successfully.");
}

migrate()
  .catch((error) => {
    console.error("Migration failed:", error.message);
    process.exitCode = 1;
  })
  .finally(async () => {
    await closePool();
  });
