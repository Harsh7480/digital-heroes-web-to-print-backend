DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = current_schema() AND table_name = 'orders' AND column_name = 'vat'
  ) AND NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = current_schema() AND table_name = 'orders' AND column_name = 'gst'
  ) THEN
    ALTER TABLE orders RENAME COLUMN vat TO gst;
  END IF;

  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = current_schema() AND table_name = 'order_items' AND column_name = 'vat'
  ) AND NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = current_schema() AND table_name = 'order_items' AND column_name = 'gst'
  ) THEN
    ALTER TABLE order_items RENAME COLUMN vat TO gst;
  END IF;
END
$$;

ALTER TABLE orders ADD COLUMN IF NOT EXISTS tax_type TEXT;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS gst_rate NUMERIC(8, 4);
ALTER TABLE order_items ADD COLUMN IF NOT EXISTS tax_type TEXT;
ALTER TABLE order_items ADD COLUMN IF NOT EXISTS gst_rate NUMERIC(8, 4);

ALTER TABLE payments ADD COLUMN IF NOT EXISTS gst_amount NUMERIC(12, 2);
ALTER TABLE payments ADD COLUMN IF NOT EXISTS tax_type TEXT;
ALTER TABLE payments ADD COLUMN IF NOT EXISTS gst_rate NUMERIC(8, 4);
ALTER TABLE invoices ADD COLUMN IF NOT EXISTS gst_amount NUMERIC(12, 2);
ALTER TABLE invoices ADD COLUMN IF NOT EXISTS tax_type TEXT;
ALTER TABLE invoices ADD COLUMN IF NOT EXISTS gst_rate NUMERIC(8, 4);

UPDATE order_items
SET tax_type = COALESCE(
      tax_type,
      NULLIF(configuration #>> '{pricing,taxType}', ''),
      CASE
        WHEN configuration #>> '{pricing,gstRate}' IS NOT NULL THEN 'GST'
        ELSE 'VAT'
      END
    ),
    gst_rate = COALESCE(
      gst_rate,
      NULLIF(configuration #>> '{pricing,gstRate}', '')::NUMERIC,
      NULLIF(configuration #>> '{pricing,vatRate}', '')::NUMERIC,
      0.2
    )
WHERE tax_type IS NULL OR gst_rate IS NULL;

UPDATE orders o
SET tax_type = COALESCE(
      o.tax_type,
      (SELECT oi.tax_type FROM order_items oi WHERE oi.order_id = o.id ORDER BY oi.created_at LIMIT 1),
      'VAT'
    ),
    gst_rate = COALESCE(
      o.gst_rate,
      (SELECT oi.gst_rate FROM order_items oi WHERE oi.order_id = o.id ORDER BY oi.created_at LIMIT 1),
      0.2
    )
WHERE o.tax_type IS NULL OR o.gst_rate IS NULL;

UPDATE payments p
SET gst_amount = COALESCE(p.gst_amount, o.gst),
    tax_type = COALESCE(p.tax_type, o.tax_type),
    gst_rate = COALESCE(p.gst_rate, o.gst_rate)
FROM orders o
WHERE p.order_id = o.id
  AND (p.gst_amount IS NULL OR p.tax_type IS NULL OR p.gst_rate IS NULL);

UPDATE invoices i
SET gst_amount = COALESCE(i.gst_amount, o.gst),
    tax_type = COALESCE(i.tax_type, o.tax_type),
    gst_rate = COALESCE(i.gst_rate, o.gst_rate)
FROM orders o
WHERE i.order_id = o.id
  AND (i.gst_amount IS NULL OR i.tax_type IS NULL OR i.gst_rate IS NULL);

ALTER TABLE orders ALTER COLUMN tax_type SET DEFAULT 'GST';
ALTER TABLE orders ALTER COLUMN tax_type SET NOT NULL;
ALTER TABLE orders ALTER COLUMN gst_rate SET DEFAULT 0.18;
ALTER TABLE orders ALTER COLUMN gst_rate SET NOT NULL;
ALTER TABLE order_items ALTER COLUMN tax_type SET DEFAULT 'GST';
ALTER TABLE order_items ALTER COLUMN tax_type SET NOT NULL;
ALTER TABLE order_items ALTER COLUMN gst_rate SET DEFAULT 0.18;
ALTER TABLE order_items ALTER COLUMN gst_rate SET NOT NULL;

ALTER TABLE payments ALTER COLUMN gst_amount SET DEFAULT 0;
ALTER TABLE payments ALTER COLUMN gst_amount SET NOT NULL;
ALTER TABLE payments ALTER COLUMN tax_type SET DEFAULT 'GST';
ALTER TABLE payments ALTER COLUMN tax_type SET NOT NULL;
ALTER TABLE payments ALTER COLUMN gst_rate SET DEFAULT 0.18;
ALTER TABLE payments ALTER COLUMN gst_rate SET NOT NULL;
ALTER TABLE invoices ALTER COLUMN gst_amount SET DEFAULT 0;
ALTER TABLE invoices ALTER COLUMN gst_amount SET NOT NULL;
ALTER TABLE invoices ALTER COLUMN tax_type SET DEFAULT 'GST';
ALTER TABLE invoices ALTER COLUMN tax_type SET NOT NULL;
ALTER TABLE invoices ALTER COLUMN gst_rate SET DEFAULT 0.18;
ALTER TABLE invoices ALTER COLUMN gst_rate SET NOT NULL;

ALTER TABLE orders ALTER COLUMN currency SET DEFAULT 'INR';
ALTER TABLE payments ALTER COLUMN currency SET DEFAULT 'INR';
ALTER TABLE invoices ALTER COLUMN currency SET DEFAULT 'INR';
