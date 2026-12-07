process.env.NODE_ENV = process.env.NODE_ENV || "test";

const assert = require("node:assert/strict");
const database = require("../src/config/database");

async function main() {
  const userId = "00000000-0000-4000-8000-000000000301";
  const calls = [];

  database.query = async (sql, params = []) => {
    calls.push({ sql, params });
    if (/LEFT JOIN invoices i ON i\.order_id = o\.id/.test(sql)) {
      return { rows: [] };
    }
    if (/COALESCE\(SUM\(i\.amount\) FILTER \(WHERE i\.status = 'paid'\)/.test(sql)) {
      return { rows: [{ total: 2, paid: "125.50", outstanding: "80.00" }] };
    }
    if (/SELECT i\.\*, o\.order_number, o\.status AS order_status/.test(sql)) {
      return {
        rows: [
          {
            id: "00000000-0000-4000-8000-000000000302",
            order_id: "00000000-0000-4000-8000-000000000303",
            order_number: "DH-20260101-0001",
            order_status: "paid",
            invoice_number: "INV-20260101-0001",
            amount: "125.50",
            gst_amount: "19.15",
            gst_rate: "0.18",
            currency: "INR",
            status: "paid",
            due_date: "2026-01-15",
            issued_at: "2026-01-01T00:00:00.000Z",
            paid_at: "2026-01-01T00:00:00.000Z",
            created_at: "2026-01-01T00:00:00.000Z",
          },
        ],
      };
    }
    throw new Error(`Unexpected mocked invoice query: ${sql}`);
  };

  const service = require("../src/modules/customers/customers.service");
  const result = await service.listInvoices(userId, { page: 1, limit: 20 });

  const listCall = calls.find(({ sql }) => /SELECT i\.\*, o\.order_number/.test(sql));
  assert.ok(listCall, "Customer invoice listing query should run");
  assert.deepEqual(listCall.params, [userId, 20, 0]);
  assert.equal(result.invoices[0].invoiceNumber, "INV-20260101-0001");
  assert.equal(result.invoices[0].orderNumber, "DH-20260101-0001");
  assert.equal(result.invoices[0].amount, 125.5);
  assert.equal(result.invoices[0].gstAmount, 19.15);
  assert.deepEqual(result.meta.summary, { total: 2, paid: 125.5, outstanding: 80 });

  console.log(
    "Customer invoice tests passed: paginated user-scoped invoices, numeric amounts, and summary totals."
  );
}

main().catch((error) => {
  console.error("Customer invoice tests failed:", error);
  process.exitCode = 1;
});
