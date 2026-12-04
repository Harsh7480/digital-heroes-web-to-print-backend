process.env.NODE_ENV = process.env.NODE_ENV || "test";

const assert = require("node:assert/strict");
const database = require("../src/config/database");
const {
  listCustomersQuerySchema,
  updateCustomerStatusSchema,
} = require("../src/modules/admin/admin.validation");

async function main() {
  assert.deepEqual(
    listCustomersQuerySchema.parse({ search: "555", status: "active", page: "2", limit: "10" }),
    { page: 2, limit: 10, search: "555", status: "active" }
  );
  assert.equal(updateCustomerStatusSchema.parse({ status: "suspended" }).status, "suspended");
  assert.throws(() => updateCustomerStatusSchema.parse({ status: "VIP" }));
  assert.throws(() => listCustomersQuerySchema.parse({ status: "VIP" }));

  const calls = [];
  database.query = async (sql, params = []) => {
    calls.push({ sql, params });
    if (/SELECT COUNT\(\*\)::int AS total FROM users u/.test(sql)) {
      return { rows: [{ total: 1 }] };
    }
    if (/SELECT u\.id, u\.email, u\.name, u\.company, u\.phone/.test(sql)) {
      return {
        rows: [{
          id: "00000000-0000-4000-8000-000000000201",
          email: "customer@example.test",
          name: "Test Customer",
          company: null,
          phone: "+1 555 0100",
          status: "active",
          avatar_color: "#4f46e5",
          email_verified: true,
          last_login_at: null,
          created_at: "2026-01-01T00:00:00.000Z",
          order_count: 2,
          total_spent: "125.50",
        }],
      };
    }
    throw new Error(`Unexpected mocked customer query: ${sql}`);
  };

  const service = require("../src/modules/admin/admin.service");
  const result = await service.listCustomers({
    page: 1,
    limit: 20,
    search: "555",
    status: "active",
  });

  const listCall = calls.find(({ sql }) => /SELECT u\.id, u\.email, u\.name/.test(sql));
  assert.ok(listCall, "Customer listing query should run");
  assert.match(listCall.sql, /u\.phone ILIKE/);
  assert.deepEqual(listCall.params, ["active", "%555%", ["paid", "in_production", "shipped", "delivered"], 20, 0]);
  assert.equal(result.customers[0].phone, "+1 555 0100");
  assert.equal(result.customers[0].totalSpent, 125.5);
  assert.equal("passwordHash" in result.customers[0], false);

  console.log("Customer admin tests passed: supported statuses, phone search, safe customer fields, and list aggregates.");
}

main().catch((error) => {
  console.error("Customer admin tests failed:", error);
  process.exitCode = 1;
});
