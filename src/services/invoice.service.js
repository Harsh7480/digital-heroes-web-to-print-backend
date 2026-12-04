const { query } = require("../config/database");
const { nextInvoiceNumber } = require("../utils/order-number");

async function ensureInvoice(orderId, client = null) {
  const db = client || { query };

  const existing = await db.query("SELECT * FROM invoices WHERE order_id = $1", [orderId]);
  if (existing.rows[0]) return existing.rows[0];

  const orderResult = await db.query("SELECT * FROM orders WHERE id = $1", [orderId]);
  const order = orderResult.rows[0];
  if (!order) return null;

  const invoiceNumber = await nextInvoiceNumber(db);
  const paidStatuses = ["paid", "in_production", "shipped", "delivered"];
  const status =
    order.status === "refunded"
      ? "refunded"
      : order.status === "cancelled"
        ? "cancelled"
        : paidStatuses.includes(order.status)
          ? "paid"
          : "due";

  const result = await db.query(
    `INSERT INTO invoices (
       order_id, invoice_number, amount, gst_amount, tax_type, gst_rate, currency, status, due_date, paid_at
     ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,CURRENT_DATE + INTERVAL '14 days',$9)
     ON CONFLICT (order_id) DO UPDATE SET updated_at = NOW()
     RETURNING *`,
    [
      orderId,
      invoiceNumber,
      order.total,
      order.gst,
      order.tax_type,
      order.gst_rate,
      order.currency,
      status,
      status === "paid" ? new Date() : null,
    ]
  );

  return result.rows[0];
}

async function updateInvoiceStatusForOrder(orderId, status, client = null) {
  const db = client || { query };
  await db.query(
    `UPDATE invoices
     SET status = $2, paid_at = CASE WHEN $2 = 'paid' THEN COALESCE(paid_at, NOW()) ELSE paid_at END,
         updated_at = NOW()
     WHERE order_id = $1`,
    [orderId, status]
  );
}

module.exports = {
  ensureInvoice,
  updateInvoiceStatusForOrder,
};
