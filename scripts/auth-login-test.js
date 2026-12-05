process.env.NODE_ENV = process.env.NODE_ENV || "test";

const assert = require("node:assert/strict");
const database = require("../src/config/database");
const passwords = require("../src/utils/password");
const jwt = require("../src/utils/jwt");
const tokens = require("../src/utils/token");
const audit = require("../src/services/audit.service");

const loggedAt = new Date("2026-01-02T03:04:05.000Z");
const user = {
  id: "00000000-0000-4000-8000-000000000001",
  email: "login-test@example.test",
  name: "Login Test",
  role: "customer",
  status: "active",
  password_hash: "test-hash",
  last_login_at: null,
};

async function main() {
  passwords.comparePassword = async () => true;
  jwt.signAccessToken = () => "access-token";
  tokens.createOpaqueToken = () => ({ token: "refresh-token", hash: "refresh-hash" });
  audit.logAudit = async () => {};
  database.query = async (sql) => {
    if (sql.includes("SELECT * FROM users WHERE email = $1")) {
      return { rows: [{ ...user }] };
    }
    if (sql.includes("UPDATE users SET last_login_at = NOW()")) {
      return { rows: [{ ...user, last_login_at: loggedAt }] };
    }
    if (sql.includes("INSERT INTO refresh_tokens")) {
      return { rows: [] };
    }
    throw new Error(`Unexpected database query in test: ${sql}`);
  };

  const authService = require("../src/modules/auth/auth.service");
  const result = await authService.login(
    { email: user.email, password: "correct-password" },
    { headers: {}, ip: "127.0.0.1" }
  );

  assert.equal(result.user.lastLoginAt.toISOString(), loggedAt.toISOString());
  assert.equal(result.tokens.accessToken, "access-token");
  console.log("Auth login test passed: response includes the persisted last-login timestamp.");
}

main().catch((error) => {
  console.error("Auth login test failed:", error);
  process.exitCode = 1;
});
