process.env.NODE_ENV = process.env.NODE_ENV || "test";

const assert = require("node:assert/strict");
const http = require("node:http");
const database = require("../src/config/database");
const env = require("../src/config/env");
const { adminListOrdersQuerySchema } = require("../src/modules/orders/orders.validation");
const { signAccessToken } = require("../src/utils/jwt");

const adminId = "00000000-0000-4000-8000-000000000301";
const customerId = "00000000-0000-4000-8000-000000000302";
const orderId = "00000000-0000-4000-8000-000000000303";
const calls = [];

assert.deepEqual(
  adminListOrdersQuerySchema.parse({
    paymentStatus: "pending",
    status: "paid",
    stage: "proof",
    search: "customer",
  }),
  {
    page: 1,
    limit: 20,
    paymentStatus: "pending",
    status: "paid",
    stage: "proof",
    search: "customer",
  }
);
assert.throws(() => adminListOrdersQuerySchema.parse({ paymentStatus: "unknown" }));

database.query = async (sql, params = []) => {
  calls.push({ sql, params });
  if (/FROM users WHERE id = \$1/.test(sql)) {
    const isAdmin = params[0] === adminId;
    return {
      rows: [{
        id: params[0],
        email: isAdmin ? "admin@example.test" : "customer@example.test",
        name: isAdmin ? "Test Admin" : "Test Customer",
        company: null,
        phone: null,
        role: isAdmin ? "admin" : "customer",
        status: "active",
        avatar_color: "#4f46e5",
        email_verified: true,
        created_at: "2026-01-01T00:00:00.000Z",
        updated_at: "2026-01-01T00:00:00.000Z",
      }],
    };
  }
  if (/SELECT COUNT\(\*\)::int AS total\s+FROM orders o/.test(sql)) {
    return { rows: [{ total: 1 }] };
  }
  if (/SELECT o\.\*, u\.name AS customer_name/.test(sql)) {
    return {
      rows: [{
        id: orderId,
        order_number: "DH-TEST-303",
        user_id: customerId,
        status: "paid",
        production_stage: "proof",
        subtotal: "100.00",
        discount: "0.00",
        gst: "18.00",
        total: "118.00",
        currency: "INR",
        created_at: "2026-01-02T00:00:00.000Z",
        customer_name: "Test Customer",
        customer_email: "customer@example.test",
        payment_status: "pending",
        payment_provider: "cod",
      }],
    };
  }
  if (/FROM order_items WHERE order_id = ANY/.test(sql)) return { rows: [] };
  throw new Error(`Unexpected admin order test query: ${sql}`);
};

const app = require("../src/app");

function request(server, path, token) {
  const { port } = server.address();
  return new Promise((resolve, reject) => {
    const req = http.get(
      {
        host: "127.0.0.1",
        port,
        path,
        headers: token ? { Authorization: `Bearer ${token}` } : {},
      },
      (res) => {
        let body = "";
        res.on("data", (chunk) => { body += chunk; });
        res.on("end", () => resolve({ status: res.statusCode, body }));
      }
    );
    req.on("error", reject);
  });
}

async function main() {
  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const route = `${env.apiPrefix}/admin/orders?status=paid&stage=proof&paymentStatus=pending&search=customer`;

  try {
    const anonymous = await request(server, `${env.apiPrefix}/admin/orders`);
    assert.equal(anonymous.status, 401, "Anonymous admin order reads must be rejected");

    const customerToken = signAccessToken({
      id: customerId,
      email: "customer@example.test",
      name: "Test Customer",
      role: "customer",
    });
    const customer = await request(server, route, customerToken);
    assert.equal(customer.status, 403, "Customer accounts must not read the admin order list");

    const adminToken = signAccessToken({
      id: adminId,
      email: "admin@example.test",
      name: "Test Admin",
      role: "admin",
    });
    const admin = await request(server, route, adminToken);
    assert.equal(admin.status, 200, "Authenticated administrators must read the admin order list");
    const body = JSON.parse(admin.body);
    assert.equal(body.success, true);
    assert.equal(body.data[0].orderNumber, "DH-TEST-303");
    assert.equal(body.data[0].paymentStatus, "pending");
    assert.deepEqual(body.meta, {
      page: 1,
      limit: 20,
      total: 1,
      totalPages: 1,
      hasNextPage: false,
      hasPreviousPage: false,
    });

    const listQuery = calls.find(({ sql }) => /SELECT o\.\*, u\.name AS customer_name/.test(sql));
    assert.ok(listQuery, "Admin list query should run");
    assert.match(listQuery.sql, /latest_payment\.status = \$3/);
    assert.match(listQuery.sql, /u\.phone ILIKE \$4/);
    assert.match(listQuery.sql, /u\.company ILIKE \$4/);
    assert.deepEqual(listQuery.params, ["paid", "proof", "pending", "%customer%", 20, 0]);
    console.log("Admin order tests passed: filters, pagination, authenticated reads, anonymous 401, and customer 403.");
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
}

main().catch((error) => {
  console.error("Admin order tests failed:", error);
  process.exitCode = 1;
});
