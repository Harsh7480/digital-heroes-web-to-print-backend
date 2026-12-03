async function nextOrderNumber(client) {
  const result = await client.query(
    "SELECT TO_CHAR(NOW(), 'YYYYMMDD') || '-' || LPAD(nextval('order_number_seq')::text, 4, '0') AS order_number"
  );
  return result.rows[0].order_number;
}

async function nextInvoiceNumber(client) {
  const result = await client.query(
    "SELECT 'INV-' || TO_CHAR(NOW(), 'YYYYMMDD') || '-' || LPAD(nextval('invoice_number_seq')::text, 4, '0') AS invoice_number"
  );
  return result.rows[0].invoice_number;
}

module.exports = {
  nextOrderNumber,
  nextInvoiceNumber,
};
