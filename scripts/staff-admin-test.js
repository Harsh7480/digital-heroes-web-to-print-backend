process.env.NODE_ENV = "test";
process.env.JWT_ACCESS_SECRET = "staff-admin-test-only-secret";

require("dotenv").config = () => ({});

const assert = require("node:assert/strict");
const database = require("../src/config/database");
const passwords = require("../src/utils/password");
const { signAccessToken } = require("../src/utils/jwt");

const adminId = "00000000-0000-4000-8000-000000000101";
const staffId = "00000000-0000-4000-8000-000000000102";
const customerId = "00000000-0000-4000-8000-000000000103";
const newStaffId = "00000000-0000-4000-8000-000000000104";
const duplicateStaffId = "00000000-0000-4000-8000-000000000105";

const users = new Map([
  [adminId, {
    id: adminId,
    email: "admin@example.test",
    name: "Test Administrator",
    role: "admin",
    status: "active",
    avatar_color: "#4f46e5",
    password_hash: "test-hash",
  }],
  [staffId, {
    id: staffId,
    email: "staff@example.test",
    name: "Test Staff",
    role: "staff",
    status: "active",
    avatar_color: "#0d9488",
    password_hash: "test-hash",
    created_at: "2026-01-01T00:00:00.000Z",
  }],
  [customerId, {
    id: customerId,
    email: "customer@example.test",
    name: "Test Customer",
    role: "customer",
    status: "active",
    avatar_color: "#7c3aed",
    password_hash: "test-hash",
  }],
]);

const revokedUsers = [];
let nextUserId = newStaffId;
const publicFields = (user) => {
  const { password_hash, ...safeUser } = user;
  return { ...safeUser };
};

function filterStaff(sql, values) {
  let members = [...users.values()].filter((user) => user.role === "staff");
  if (sql.includes("u.status =")) {
    const status = values.find((value) => ["active", "inactive", "suspended"].includes(value));
    members = members.filter((user) => user.status === status);
  }
  const term = values.find((value) => typeof value === "string" && value.startsWith("%"));
  if (term) {
    const normalized = term.slice(1, -1).toLowerCase();
    members = members.filter((user) =>
      [user.name, user.email, user.phone, user.company]
        .filter(Boolean)
        .some((value) => value.toLowerCase().includes(normalized))
    );
  }
  return members;
}

database.query = async (sql, values = []) => {
  if (sql.includes("SELECT * FROM users WHERE email = $1")) {
    const user = [...users.values()].find((member) => member.email === values[0]);
    return { rows: user ? [{ ...user }] : [] };
  }
  if (sql.includes("FROM refresh_tokens rt")) {
    const user = users.get(newStaffId);
    return {
      rows: [{
        id: "00000000-0000-4000-8000-000000000107",
        user_id: newStaffId,
        token_hash: "mocked-refresh-token-hash",
        expires_at: new Date(Date.now() + 60_000),
        revoked_at: new Date(),
        email: user.email,
        name: user.name,
        role: user.role,
        status: user.status,
      }],
    };
  }
  if (sql.includes("UPDATE users SET last_login_at = NOW()")) {
    const user = users.get(values[0]);
    if (!user) return { rows: [] };
    user.last_login_at = new Date().toISOString();
    return { rows: [publicFields(user)] };
  }
  if (sql.includes("INSERT INTO refresh_tokens")) return { rows: [] };
  if (/FROM users WHERE id = \$1/.test(sql)) {
    const user = users.get(values[0]);
    return { rows: user ? [publicFields(user)] : [] };
  }
  if (sql.includes("INSERT INTO audit_logs")) return { rows: [] };
  if (sql.includes("INSERT INTO users")) {
    const [email, passwordHash, name, company, phone, status] = values;
    if ([...users.values()].some((user) => user.email === email)) return { rows: [] };
    const user = {
      id: nextUserId,
      email,
      password_hash: passwordHash,
      name,
      company,
      phone,
      role: "staff",
      status,
      avatar_color: "#4f46e5",
      email_verified: false,
      last_login_at: null,
      created_at: "2026-01-02T00:00:00.000Z",
      updated_at: "2026-01-02T00:00:00.000Z",
    };
    users.set(user.id, user);
    nextUserId = duplicateStaffId;
    return { rows: [publicFields(user)] };
  }
  if (sql.startsWith("SELECT COUNT(*)::int AS total FROM users u")) {
    return { rows: [{ total: filterStaff(sql, values).length }] };
  }
  if (sql.includes("FROM users u") && sql.includes("ORDER BY u.created_at DESC")) {
    const members = filterStaff(sql, values);
    const limit = values[values.length - 2];
    const offset = values[values.length - 1];
    return { rows: members.slice(offset, offset + limit).map(publicFields) };
  }
  if (sql.startsWith("UPDATE users")) {
    const id = values[values.length - 1];
    const user = users.get(id);
    if (!user || user.role !== "staff") return { rows: [] };
    if (sql.includes("AND status = 'active'") && user.status !== "active") return { rows: [] };
    const updatedEmail = [...sql.matchAll(/email = \$(\d+)/g)]
      .map(([, position]) => values[Number(position) - 1])
      .pop();
    if (
      updatedEmail &&
      [...users.values()].some((other) => other.id !== id && other.email === updatedEmail)
    ) {
      throw Object.assign(new Error("Duplicate email"), { code: "23505" });
    }
    const assignments = [...sql.matchAll(/([a-z_]+) = \$(\d+)/g)];
    for (const [, column, position] of assignments) {
      if (column === "updated_at") continue;
      user[column] = values[Number(position) - 1];
    }
    return { rows: [publicFields(user)] };
  }
  if (sql.startsWith("UPDATE refresh_tokens")) {
    revokedUsers.push(values[0]);
    return { rows: [] };
  }
  throw new Error(`Unexpected mocked staff query: ${sql}`);
};

async function main() {
  passwords.comparePassword = async () => true;
  const app = require("../src/app");
  const server = app.listen(0, "127.0.0.1");
  await new Promise((resolve, reject) => {
    server.once("listening", resolve);
    server.once("error", reject);
  });

  const tokens = {
    admin: signAccessToken(users.get(adminId)),
    staff: signAccessToken(users.get(staffId)),
    customer: signAccessToken(users.get(customerId)),
  };
  const baseUrl = `http://127.0.0.1:${server.address().port}/api/v1`;
  const request = (path, role, method = "GET", body) =>
    fetch(`${baseUrl}${path}`, {
      method,
      headers: {
        ...(role ? { Authorization: `Bearer ${tokens[role]}` } : {}),
        ...(body ? { "Content-Type": "application/json" } : {}),
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });

  try {
    assert.equal((await request("/admin/staff")).status, 401);
    assert.equal((await request("/admin/staff", "customer")).status, 403);
    assert.equal((await request("/admin/staff", "staff")).status, 403);
    assert.equal((await request("/admin/customers", "staff")).status, 403);
    assert.equal((await request("/admin/templates", "staff")).status, 403);
    assert.equal((await request("/admin/orders", "staff")).status, 403);
    assert.equal(
      (
        await request(
          "/admin/production/jobs/00000000-0000-4000-8000-000000000106/status",
          "staff",
          "PATCH",
          { stage: "not-a-valid-stage" }
        )
      ).status,
      422,
      "staff can access the operational status route, but inputs remain validated"
    );
    assert.equal((await request(`/admin/staff/${staffId}`, "staff", "PATCH", { role: "admin" })).status, 403);
    assert.equal((await request(`/admin/staff/${adminId}`, "staff", "PATCH", { status: "inactive" })).status, 403);

    const customerLogin = await request("/auth/login", null, "POST", {
      email: "customer@example.test",
      password: "valid-password",
    });
    assert.equal(customerLogin.status, 200);
    assert.equal((await customerLogin.json()).data.user.role, "customer");
    const staffLogin = await request("/auth/login", null, "POST", {
      email: "staff@example.test",
      password: "valid-password",
    });
    assert.equal(staffLogin.status, 200);
    assert.equal((await staffLogin.json()).data.user.role, "staff");
    const adminLogin = await request("/auth/admin/login", null, "POST", {
      email: "admin@example.test",
      password: "valid-password",
    });
    assert.equal(adminLogin.status, 200);
    assert.equal((await adminLogin.json()).data.user.role, "admin");
    assert.equal(
      (
        await request("/auth/admin/login", null, "POST", {
          email: "staff@example.test",
          password: "valid-password",
        })
      ).status,
      401,
      "staff accounts must not authenticate through the administrator-only login"
    );

    const duplicate = await request("/admin/staff", "admin", "POST", {
      name: "Duplicate Staff",
      email: "staff@example.test",
      password: "a-strong-password",
    });
    assert.equal(duplicate.status, 409);

    const forbiddenRole = await request("/admin/staff", "admin", "POST", {
      name: "Attempted Admin",
      email: "attempted-admin@example.test",
      password: "a-strong-password",
      role: "admin",
    });
    assert.equal(forbiddenRole.status, 422, "staff creation must not accept client-selected privilege");

    const createdResponse = await request("/admin/staff", "admin", "POST", {
      name: "New Staff",
      email: "new-staff@example.test",
      password: "a-strong-password",
      company: "Digital Heroes",
      phone: "+1 555 0123",
    });
    assert.equal(createdResponse.status, 201);
    const created = (await createdResponse.json()).data;
    assert.equal(created.role, "staff");
    assert.equal(created.status, "active");
    assert.equal("passwordHash" in created, false);
    assert.notEqual(users.get(newStaffId).password_hash, "a-strong-password");
    tokens.newStaff = signAccessToken(created);

    const listResponse = await request("/admin/staff?search=new-staff&status=active", "admin");
    assert.equal(listResponse.status, 200);
    const listed = (await listResponse.json()).data;
    assert.deepEqual(listed.map((member) => member.id), [newStaffId]);
    assert.equal((await request("/admin/staff?status=unknown", "admin")).status, 422);

    assert.equal(
      (await request(`/admin/staff/${adminId}`, "admin", "PATCH", { status: "inactive" })).status,
      404,
      "administrator accounts must not be mutable through staff endpoints"
    );
    assert.equal(
      (await request(`/admin/staff/${customerId}`, "admin", "PATCH", { status: "inactive" })).status,
      404,
      "customer accounts must not be mutable through staff endpoints"
    );
    assert.equal(users.get(adminId).status, "active");
    assert.equal(users.get(customerId).status, "active");

    const deactivated = await request(
      `/admin/staff/${newStaffId}`,
      "admin",
      "PATCH",
      { status: "inactive" }
    );
    assert.equal(deactivated.status, 200);
    assert.equal((await deactivated.json()).data.status, "inactive");
    assert.ok(revokedUsers.includes(newStaffId), "deactivation should revoke refresh tokens");
    assert.equal(
      (await request("/auth/me", "newStaff")).status,
      403,
      "deactivated staff must lose access through already-issued access tokens"
    );
    assert.equal(
      (
        await request("/auth/login", null, "POST", {
          email: "new-staff@example.test",
          password: "valid-password",
        })
      ).status,
      403,
      "deactivated staff must not be able to log in"
    );
    assert.equal(
      (
        await request("/auth/refresh-token", null, "POST", {
          refreshToken: "mocked-refresh-token-value-123456789",
        })
      ).status,
      401,
      "deactivation must revoke existing refresh tokens"
    );
    assert.equal((await request("/admin/staff", "staff")).status, 403);
    assert.equal(
      (
        await request(`/admin/staff/${newStaffId}`, "admin", "PATCH", { role: "admin" })
      ).status,
      404,
      "inactive staff cannot be promoted to an inactive administrator account"
    );
    const reactivated = await request(
      `/admin/staff/${newStaffId}`,
      "admin",
      "PATCH",
      { status: "active" }
    );
    assert.equal((await reactivated.json()).data.status, "active");

    assert.equal(
      (
        await request(
          `/admin/staff/${newStaffId}`,
          "admin",
          "PATCH",
          { email: "staff@example.test" }
        )
      ).status,
      409,
      "email collisions should be returned as a conflict"
    );

    const promoted = await request(
      `/admin/staff/${staffId}`,
      "admin",
      "PATCH",
      { role: "admin" }
    );
    assert.equal(promoted.status, 200);
    assert.equal((await promoted.json()).data.role, "admin");
    assert.equal(
      (await request(`/admin/staff/${adminId}`, "admin", "PATCH", { role: "staff" })).status,
      404,
      "existing administrator accounts must not be demoted through staff endpoints"
    );
    assert.equal(users.get(adminId).role, "admin");

    console.log("Staff admin tests passed: admin-only access, staff-scoped CRUD, privilege boundaries, role assignment, filters, and deactivation.");
  } finally {
    await new Promise((resolve, reject) => {
      server.close((error) => (error ? reject(error) : resolve()));
    });
  }
}

main().catch((error) => {
  console.error("Staff admin tests failed:", error);
  process.exitCode = 1;
});
