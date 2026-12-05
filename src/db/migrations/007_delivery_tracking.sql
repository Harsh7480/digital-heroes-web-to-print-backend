ALTER TABLE orders
  ADD COLUMN IF NOT EXISTS delivery_status TEXT NOT NULL DEFAULT 'order_placed';

ALTER TABLE orders
  DROP CONSTRAINT IF EXISTS orders_delivery_status_check;

ALTER TABLE orders
  ADD CONSTRAINT orders_delivery_status_check
  CHECK (delivery_status IN (
    'order_placed', 'processing', 'shipped_in_transit', 'out_for_delivery',
    'delivered', 'delivery_failed', 'returned'
  ));

UPDATE orders
SET delivery_status = CASE status
  WHEN 'in_production' THEN 'processing'
  WHEN 'shipped' THEN 'shipped_in_transit'
  WHEN 'delivered' THEN 'delivered'
  ELSE 'order_placed'
END;

CREATE TABLE IF NOT EXISTS order_delivery_status_history (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id UUID NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  delivery_status TEXT NOT NULL CHECK (delivery_status IN (
    'order_placed', 'processing', 'shipped_in_transit', 'out_for_delivery',
    'delivered', 'delivery_failed', 'returned'
  )),
  note TEXT,
  changed_by UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_order_delivery_status_history_order_id
  ON order_delivery_status_history(order_id);

INSERT INTO order_delivery_status_history (order_id, delivery_status, note, changed_by, created_at)
SELECT id, delivery_status, 'Delivery tracking initialized', user_id, created_at
FROM orders
WHERE NOT EXISTS (
  SELECT 1
  FROM order_delivery_status_history history
  WHERE history.order_id = orders.id
);
