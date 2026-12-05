require("dotenv").config();
const { Pool } = require("pg");

const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: {
    rejectUnauthorized: false,
  },
});

async function connectDB() {
  try {
    const result = await pool.query("SELECT NOW()");
    console.log("PostgreSQL Connected Successfully!");
    console.log("Database Time:", result.rows[0].now);
  } catch (error) {
    console.error("Database Connection Failed:", error.message);
  } finally {
    await pool.end();
  }
}

connectDB();
