process.env.NODE_ENV = "test";

const assert = require("node:assert/strict");
const http = require("node:http");

const CUSTOMER_ID = "00000000-0000-4000-8000-000000000601";
const ADMIN_ID = "00000000-0000-4000-8000-000000000602";
const TEST_PASSWORD = "Initial-Test-Password1!";
const NEXT_PASSWORD = "Changed-Test-Password2!";

function makeUser(id, email, phone, passwordHash, role = "customer") {
  return {
    id,
    email,
    password_hash: passwordHash,
    name: `${role} user`,
    company: null,
    phone,
    role,
    status: "active",
    avatar_color: "#4f46e5",
    email_verified: false,
    last_login_at: null,
    created_at: new Date("2026-01-01T00:00:00.000Z"),
    updated_at: new Date("2026-01-01T00:00:00.000Z"),
  };
}

function publicUser(user) {
  if (!user) return null;
  const safeUser = { ...user };
  delete safeUser.password_hash;
  return safeUser;
}

function request(server, method, pathUrl, { body, cookie } = {}) {
  const { port } = server.address();
  const payload = body === undefined ? undefined : JSON.stringify(body);
  const headers = {};
  if (payload !== undefined) {
    headers["Content-Type"] = "application/json";
    headers["Content-Length"] = Buffer.byteLength(payload);
  }
  if (cookie) headers.Cookie = cookie;

  return new Promise((resolve, reject) => {
    const req = http.request(
      { host: "127.0.0.1", port, path: pathUrl, method, headers },
      (res) => {
        let responseBody = "";
        res.on("data", (chunk) => {
          responseBody += chunk;
        });
        res.on("end", () => {
          resolve({
            status: res.statusCode,
            headers: res.headers,
            body: responseBody ? JSON.parse(responseBody) : null,
          });
        });
      }
    );
    req.on("error", reject);
    req.setTimeout(8000, () => req.destroy(new Error(`Request timed out: ${method} ${pathUrl}`)));
    if (payload !== undefined) req.write(payload);
    req.end();
  });
}

function cookieHeader(response) {
  const cookies = response.headers["set-cookie"] || [];
  return cookies.map((cookie) => cookie.split(";")[0]).join("; ");
}

async function main() {
  const env = require("../src/config/env");
  const database = require("../src/config/database");
  const passwords = require("../src/utils/password");
  const audit = require("../src/services/audit.service");
  const adminService = require("../src/modules/admin/admin.service");
  const users = new Map();
  const refreshTokens = new Map();
  let registrationSequence = 610;
  let server;

  users.set(
    CUSTOMER_ID,
    makeUser(
      CUSTOMER_ID,
      "existing-customer@example.test",
      "+1 555 000 0601",
      await passwords.hashPassword(TEST_PASSWORD)
    )
  );
  users.set(
    ADMIN_ID,
    makeUser(
      ADMIN_ID,
      "admin@example.test",
      "+1 555 000 0602",
      await passwords.hashPassword(TEST_PASSWORD),
      "admin"
    )
  );

  const original = {
    query: database.query,
    withTransaction: database.withTransaction,
    logAudit: audit.logAudit,
    dashboard: adminService.getDashboard,
    env: {
      nodeEnv: env.nodeEnv,
      isProduction: env.isProduction,
      authRateLimitMax: env.authRateLimitMax,
      jwtAccessSecret: env.jwtAccessSecret,
    },
  };

  function findByEmail(email) {
    return [...users.values()].find((user) => user.email === email);
  }

  function execute(sql, params = []) {
    const normalized = String(sql).toLowerCase().replace(/\s+/g, " ").trim();

    if (normalized.startsWith("select pg_advisory_xact_lock")) {
      return { rows: [] };
    }

    if (normalized.startsWith("select id from users where email = $1 and id <> $2")) {
      const user = findByEmail(params[0]);
      return { rows: user && user.id !== params[1] ? [{ id: user.id }] : [] };
    }

    if (normalized.startsWith("select id from users where email = $1")) {
      const user = findByEmail(params[0]);
      return { rows: user ? [{ id: user.id }] : [] };
    }

    if (normalized.startsWith("select id from users where phone = $1")) {
      const user = [...users.values()].find(
        (candidate) =>
          candidate.phone === params[0] &&
          (!normalized.includes("id <> $2") || candidate.id !== params[1])
      );
      return { rows: user ? [{ id: user.id }] : [] };
    }

    if (normalized.startsWith("insert into users")) {
      const id = `00000000-0000-4000-8000-${String(registrationSequence++).padStart(12, "0")}`;
      const user = makeUser(id, params[0], params[4], params[1]);
      user.name = params[2];
      user.company = params[3];
      users.set(id, user);
      return { rows: [publicUser(user)] };
    }

    if (normalized.startsWith("select password_hash from users where id = $1 for update")) {
      const user = users.get(params[0]);
      return { rows: user ? [{ password_hash: user.password_hash }] : [] };
    }

    if (normalized.startsWith("select * from users where email = $1")) {
      const user = findByEmail(params[0]);
      return { rows: user ? [{ ...user }] : [] };
    }

    if (normalized.startsWith("select id, email, name")) {
      const user = users.get(params[0]);
      return { rows: user ? [publicUser(user)] : [] };
    }

    if (normalized.startsWith("update users set last_login_at = now()")) {
      const user = users.get(params[0]);
      if (!user) return { rows: [] };
      user.last_login_at = new Date();
      return { rows: [publicUser(user)] };
    }

    if (normalized.startsWith("update users set password_hash = $1")) {
      const user = users.get(params[1]);
      if (!user) return { rows: [] };
      user.password_hash = params[0];
      user.updated_at = new Date();
      return { rows: [publicUser(user)] };
    }

    if (normalized.startsWith("update users set ")) {
      const userId = params[params.length - 1];
      const user = users.get(userId);
      if (!user) return { rows: [] };
      const assignments = normalized.match(/set (.*?), updated_at = now\(\)/)[1];
      for (const match of assignments.matchAll(/([a-z_]+)\s*=\s*\$(\d+)/g)) {
        user[match[1]] = params[Number(match[2]) - 1];
      }
      if (assignments.includes("email_verified = false")) user.email_verified = false;
      user.updated_at = new Date();
      return { rows: [publicUser(user)] };
    }

    if (normalized.startsWith("insert into refresh_tokens")) {
      refreshTokens.set(params[1], {
        id: `refresh-${refreshTokens.size + 1}`,
        user_id: params[0],
        expires_at: params[2],
        revoked_at: null,
      });
      return { rows: [] };
    }

    if (normalized.startsWith("select rt.*, u.email, u.name, u.role, u.status")) {
      const token = refreshTokens.get(params[0]);
      if (!token) return { rows: [] };
      const user = users.get(token.user_id);
      return {
        rows: user ? [{ ...token, email: user.email, name: user.name, role: user.role, status: user.status }] : [],
      };
    }

    if (normalized.startsWith("update refresh_tokens set revoked_at = now() where user_id = $1")) {
      for (const token of refreshTokens.values()) {
        if (token.user_id === params[0] && !token.revoked_at) token.revoked_at = new Date();
      }
      return { rows: [] };
    }

    if (normalized.startsWith("update refresh_tokens set revoked_at = now() where id = $1")) {
      for (const token of refreshTokens.values()) {
        if (token.id === params[0] && !token.revoked_at) token.revoked_at = new Date();
      }
      return { rows: [] };
    }

    if (normalized.startsWith("update refresh_tokens set revoked_at = now() where token_hash = $1")) {
      const token = refreshTokens.get(params[0]);
      if (!token || token.revoked_at) return { rows: [], rowCount: 0 };
      token.revoked_at = new Date();
      return { rows: [{ user_id: token.user_id }], rowCount: 1 };
    }

    throw new Error(`Unexpected account workflow test query: ${sql}`);
  }

  try {
    env.nodeEnv = "test";
    env.isProduction = false;
    env.authRateLimitMax = 100;
    env.jwtAccessSecret = "local-account-http-test-only-secret";
    database.query = async (sql, params) => execute(sql, params);
    database.withTransaction = async (callback) => {
      const usersBefore = new Map(
        [...users.entries()].map(([id, user]) => [id, { ...user }])
      );
      const tokensBefore = new Map(
        [...refreshTokens.entries()].map(([hash, token]) => [hash, { ...token }])
      );
      try {
        return await callback({ query: async (sql, params) => execute(sql, params) });
      } catch (error) {
        users.clear();
        for (const [id, user] of usersBefore) users.set(id, user);
        refreshTokens.clear();
        for (const [hash, token] of tokensBefore) refreshTokens.set(hash, token);
        throw error;
      }
    };
    audit.logAudit = async () => {};
    adminService.getDashboard = async () => ({ summary: "admin dashboard ok" });

    for (const modulePath of [
      "../src/middlewares/auth.middleware",
      "../src/modules/auth/auth.service",
      "../src/modules/auth/auth.routes",
      "../src/app",
    ]) {
      delete require.cache[require.resolve(modulePath)];
    }
    const app = require("../src/app");
    server = http.createServer(app);
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));

    const unauthenticatedProfile = await request(server, "GET", "/api/v1/auth/me");
    assert.equal(unauthenticatedProfile.status, 401);
    const unauthenticatedPasswordChange = await request(
      server,
      "POST",
      "/api/v1/auth/change-password",
      { body: { currentPassword: TEST_PASSWORD, newPassword: NEXT_PASSWORD } }
    );
    assert.equal(unauthenticatedPasswordChange.status, 401);

    const invalidRegistration = await request(server, "POST", "/api/v1/auth/register", {
      body: { name: "A", email: "not-an-email", password: "short" },
    });
    assert.equal(invalidRegistration.status, 422);

    const registered = await request(server, "POST", "/api/v1/auth/register", {
      body: {
        name: "  New Customer  ",
        email: "  NEW-CUSTOMER@EXAMPLE.TEST ",
        phone: " +1 555 000 0610 ",
        company: "  Test Studio  ",
        password: TEST_PASSWORD,
      },
    });
    assert.equal(registered.status, 201, registered.body?.message);
    const registeredUser = registered.body.data.user;
    assert.equal(registeredUser.email, "new-customer@example.test");
    assert.equal(registeredUser.name, "New Customer");
    assert.equal(registeredUser.phone, "+1 555 000 0610");
    assert.equal("passwordHash" in registeredUser, false);
    assert.equal("password_hash" in registeredUser, false);
    assert.notEqual(users.get(registeredUser.id).password_hash, TEST_PASSWORD);

    const duplicateEmail = await request(server, "POST", "/api/v1/auth/register", {
      body: {
        name: "Duplicate Email",
        email: "new-customer@example.test",
        phone: "+1 555 000 0611",
        password: TEST_PASSWORD,
      },
    });
    assert.equal(duplicateEmail.status, 409);

    const duplicatePhone = await request(server, "POST", "/api/v1/auth/register", {
      body: {
        name: "Duplicate Phone",
        email: "other-customer@example.test",
        phone: "+1 555 000 0610",
        password: TEST_PASSWORD,
      },
    });
    assert.equal(duplicatePhone.status, 409);

    const registeredCookie = cookieHeader(registered);
    const currentProfile = await request(server, "GET", "/api/v1/auth/me", {
      cookie: registeredCookie,
    });
    assert.equal(currentProfile.status, 200);
    assert.equal(currentProfile.body.data.id, registeredUser.id);

    const updatedProfile = await request(server, "PATCH", "/api/v1/auth/profile", {
      cookie: registeredCookie,
      body: {
        id: ADMIN_ID,
        name: "Updated Customer",
        company: "Updated Studio",
        phone: "+1 555 000 0612",
      },
    });
    assert.equal(updatedProfile.status, 200, updatedProfile.body?.message);
    assert.equal(updatedProfile.body.data.id, registeredUser.id);
    assert.equal(updatedProfile.body.data.name, "Updated Customer");
    assert.equal(updatedProfile.body.data.phone, "+1 555 000 0612");
    assert.equal("passwordHash" in updatedProfile.body.data, false);

    const duplicateProfileEmail = await request(server, "PATCH", "/api/v1/auth/profile", {
      cookie: registeredCookie,
      body: { email: "admin@example.test" },
    });
    assert.equal(duplicateProfileEmail.status, 409);

    const duplicateProfilePhone = await request(server, "PATCH", "/api/v1/auth/profile", {
      cookie: registeredCookie,
      body: { phone: "+1 555 000 0602" },
    });
    assert.equal(duplicateProfilePhone.status, 409);

    const incorrectLogin = await request(server, "POST", "/api/v1/auth/login", {
      body: { email: registeredUser.email, password: "wrong-password" },
    });
    assert.equal(incorrectLogin.status, 401);

    const login = await request(server, "POST", "/api/v1/auth/login", {
      body: { email: " NEW-CUSTOMER@EXAMPLE.TEST ", password: TEST_PASSWORD },
    });
    assert.equal(login.status, 200, login.body?.message);
    assert.equal(login.body.data.user.id, registeredUser.id);
    assert.equal("accessToken" in login.body.data, false);
    assert.equal("refreshToken" in login.body.data, false);
    const loginCookie = cookieHeader(login);

    const invalidNewPassword = await request(server, "POST", "/api/v1/auth/change-password", {
      cookie: loginCookie,
      body: { currentPassword: TEST_PASSWORD, newPassword: "short" },
    });
    assert.equal(invalidNewPassword.status, 422);

    const incorrectCurrentPassword = await request(
      server,
      "POST",
      "/api/v1/auth/change-password",
      {
        cookie: loginCookie,
        body: { currentPassword: "wrong-password", newPassword: NEXT_PASSWORD },
      }
    );
    assert.equal(incorrectCurrentPassword.status, 400);

    const changedPassword = await request(server, "POST", "/api/v1/auth/change-password", {
      cookie: loginCookie,
      body: { currentPassword: TEST_PASSWORD, newPassword: NEXT_PASSWORD },
    });
    assert.equal(changedPassword.status, 200, changedPassword.body?.message);
    assert.equal(changedPassword.body.data.user.id, registeredUser.id);
    assert.equal("passwordHash" in changedPassword.body.data.user, false);
    const activeCustomerSessions = [...refreshTokens.values()].filter(
      (token) => token.user_id === registeredUser.id && !token.revoked_at
    );
    assert.equal(activeCustomerSessions.length, 1);
    assert.ok(
      [...refreshTokens.values()]
        .filter((token) => token.user_id === registeredUser.id)
        .every((token) => token.revoked_at || token === activeCustomerSessions[0])
    );

    const oldPasswordLogin = await request(server, "POST", "/api/v1/auth/login", {
      body: { email: registeredUser.email, password: TEST_PASSWORD },
    });
    assert.equal(oldPasswordLogin.status, 401);

    const newPasswordLogin = await request(server, "POST", "/api/v1/auth/login", {
      body: { email: registeredUser.email, password: NEXT_PASSWORD },
    });
    assert.equal(newPasswordLogin.status, 200);

    const adminLogin = await request(server, "POST", "/api/v1/auth/admin/login", {
      body: { email: "admin@example.test", password: TEST_PASSWORD },
    });
    assert.equal(adminLogin.status, 200);
    assert.equal(adminLogin.body.data.user.role, "admin");
    const adminCookie = cookieHeader(adminLogin);
    assert.ok(adminCookie.includes("dh_access_token="));
    assert.ok(adminCookie.includes("dh_refresh_token="));

    const adminProfile = await request(server, "GET", "/api/v1/auth/me", {
      cookie: adminCookie,
    });
    assert.equal(adminProfile.status, 200, adminProfile.body?.message);
    assert.equal(adminProfile.body.data.id, ADMIN_ID);
    assert.equal(adminProfile.body.data.role, "admin");

    const adminDashboard = await request(server, "GET", "/api/v1/admin/dashboard", {
      cookie: adminCookie,
    });
    assert.equal(adminDashboard.status, 200, adminDashboard.body?.message);
    assert.equal(adminDashboard.body.data.summary, "admin dashboard ok");

    const customerAdminDashboard = await request(server, "GET", "/api/v1/admin/dashboard", {
      cookie: registeredCookie,
    });
    assert.equal(customerAdminDashboard.status, 403);

    const adminRefresh = await request(server, "POST", "/api/v1/auth/refresh-token", {
      cookie: adminCookie,
      body: {},
    });
    assert.equal(adminRefresh.status, 200, adminRefresh.body?.message);
    assert.equal(adminRefresh.body.data.refreshed, true);

    const refreshedAdminProfile = await request(server, "GET", "/api/v1/auth/me", {
      cookie: cookieHeader(adminRefresh),
    });
    assert.equal(refreshedAdminProfile.status, 200, refreshedAdminProfile.body?.message);
    assert.equal(refreshedAdminProfile.body.data.id, ADMIN_ID);
    assert.equal(refreshedAdminProfile.body.data.role, "admin");

    const customerAdminLogin = await request(server, "POST", "/api/v1/auth/admin/login", {
      body: { email: registeredUser.email, password: NEXT_PASSWORD },
    });
    assert.equal(customerAdminLogin.status, 401);

    const changedCookie = cookieHeader(changedPassword);
    const logout = await request(server, "POST", "/api/v1/auth/logout", {
      cookie: changedCookie,
      body: {},
    });
    assert.equal(logout.status, 200);
    assert.equal(logout.body.data.revoked, true);
    assert.ok(logout.headers["set-cookie"].every((cookie) => /dh_(access|refresh)_token=;/i.test(cookie)));

    console.log(
      "Account workflow HTTP tests passed: registration, duplicate handling, login/logout, profile ownership, password change, admin session refresh, and admin dashboard access."
    );
  } finally {
    if (server) {
      await new Promise((resolve, reject) => {
        server.close((error) => (error ? reject(error) : resolve()));
      });
    }
    database.query = original.query;
    database.withTransaction = original.withTransaction;
    audit.logAudit = original.logAudit;
    adminService.getDashboard = original.dashboard;
    env.nodeEnv = original.env.nodeEnv;
    env.isProduction = original.env.isProduction;
    env.authRateLimitMax = original.env.authRateLimitMax;
    env.jwtAccessSecret = original.env.jwtAccessSecret;
  }
}

main().catch((error) => {
  console.error("Account workflow HTTP test failed:", error);
  process.exitCode = 1;
});
