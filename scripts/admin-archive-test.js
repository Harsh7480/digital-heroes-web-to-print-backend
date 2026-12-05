process.env.NODE_ENV = process.env.NODE_ENV || "test";

const assert = require("node:assert/strict");
const http = require("node:http");
const database = require("../src/config/database");
const env = require("../src/config/env");
const { signAccessToken } = require("../src/utils/jwt");

const adminId = "00000000-0000-4000-8000-000000000501";
const customerId = "00000000-0000-4000-8000-000000000502";
const productId = "00000000-0000-4000-8000-000000000503";
const jobId = "00000000-0000-4000-8000-000000000504";
const calls = [];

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
  if (/SELECT COUNT\(\*\)::int AS total\s+FROM products p/.test(sql)) {
    return { rows: [{ total: 1 }] };
  }
  if (/SELECT p\.\*, c\.name AS category_name/.test(sql)) {
    return {
      rows: [{
        id: productId,
        name: "Archived product",
        slug: "archived-product",
        category_id: productId,
        category_name: "Print",
        category_slug: "print",
        category_active: true,
        base_price: "25.00",
        active: false,
        archived_at: "2026-10-15T12:00:00.000Z",
        metadata: {},
      }],
    };
  }
  if (/SELECT COUNT\(\*\)::int AS total\s+FROM production_jobs j/.test(sql)) {
    return { rows: [{ total: 1 }] };
  }
  if (/SELECT j\.\*, o\.order_number/.test(sql)) {
    return {
      rows: [{
        id: jobId,
        order_id: productId,
        order_number: "DH-ARCHIVE-504",
        order_status: "delivered",
        total: "125.00",
        currency: "INR",
        customer_name: "Archive Test Customer",
        customer_email: "archive-customer@example.test",
        payment_status: "paid",
        payment_provider: "cod",
        stage: "completed",
        status: "completed",
        progress: 100,
        priority: "normal",
        completed_at: "2026-10-16T12:00:00.000Z",
        order_items: [{ productName: "Printed cards", quantity: 5 }],
        total_quantity: 5,
      }],
    };
  }
  throw new Error(`Unexpected admin archive test query: ${sql}`);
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
  const productRoute = `${env.apiPrefix}/admin/products?archived=true&search=Archived&page=1&limit=5`;
  const jobRoute = `${env.apiPrefix}/admin/production/archive?search=ARCHIVE&page=1&limit=5`;
  const customerToken = signAccessToken({
    id: customerId,
    email: "customer@example.test",
    name: "Test Customer",
    role: "customer",
  });
  const adminToken = signAccessToken({
    id: adminId,
    email: "admin@example.test",
    name: "Test Admin",
    role: "admin",
  });

  try {
    for (const route of [productRoute, jobRoute]) {
      const anonymous = await request(server, route);
      assert.equal(anonymous.status, 401, "Anonymous archive reads must be rejected");

      const customer = await request(server, route, customerToken);
      assert.equal(customer.status, 403, "Customer accounts must not read admin archive records");
    }

    const products = await request(server, productRoute, adminToken);
    assert.equal(products.status, 200);
    const productsBody = JSON.parse(products.body);
    assert.equal(productsBody.data[0].name, "Archived product");
    assert.equal(productsBody.data[0].archivedAt, "2026-10-15T12:00:00.000Z");
    const productQuery = calls.find(({ sql }) => /SELECT p\.\*, c\.name AS category_name/.test(sql));
    assert.ok(productQuery);
    assert.match(productQuery.sql, /p\.archived_at IS NOT NULL/);
    assert.deepEqual(productQuery.params, ["%Archived%", 5, 0]);

    const jobs = await request(server, jobRoute, adminToken);
    assert.equal(jobs.status, 200);
    const jobsBody = JSON.parse(jobs.body);
    assert.equal(jobsBody.data[0].orderNumber, "DH-ARCHIVE-504");
    assert.equal(jobsBody.data[0].completedAt, "2026-10-16T12:00:00.000Z");
    assert.equal(jobsBody.data[0].orderItems[0].productName, "Printed cards");
    assert.deepEqual(jobsBody.meta, {
      page: 1,
      limit: 5,
      total: 1,
      totalPages: 1,
      hasNextPage: false,
      hasPreviousPage: false,
    });
    const jobQuery = calls.find(({ sql }) => /SELECT j\.\*, o\.order_number/.test(sql));
    assert.ok(jobQuery);
    assert.match(jobQuery.sql, /j\.stage = 'completed'/);
    assert.match(jobQuery.sql, /u\.name ILIKE/);
    assert.deepEqual(jobQuery.params, ["%ARCHIVE%", 5, 0]);

    console.log("Admin archive tests passed: dynamic product/job reads, filters, pagination, 401, and 403.");
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
}

main().catch((error) => {
  console.error("Admin archive tests failed:", error);
  process.exitCode = 1;
});
