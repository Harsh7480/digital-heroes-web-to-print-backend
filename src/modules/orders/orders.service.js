const { query, withTransaction } = require("../../config/database");
const env = require("../../config/env");
const ApiError = require("../../utils/ApiError");
const { camelizeRow, camelizeRows } = require("../../utils/serializers");
const { getPagination, buildMeta } = require("../../utils/pagination");
const { roundMoney } = require("../../utils/measure");
const { nextOrderNumber } = require("../../utils/order-number");
const pricingService = require("../pricing/pricing.service");
const { ensureJob, transitionStage, cancelJob } = require("../../services/production-workflow.service");
const { createNotification, notifyRoles } = require("../../services/notification.service");
const { ensureInvoice } = require("../../services/invoice.service");
const productionFiles = require("../production-files/production-files.service");

const ORDER_STATUS_TRANSITIONS = {
  pending_payment: ["paid", "cancelled", "cancellation_requested"],
  paid: ["in_production", "cancelled", "cancellation_requested", "refunded"],
  in_production: ["shipped", "cancelled", "refunded"],
  shipped: ["delivered", "refunded"],
  delivered: ["refunded"],
  cancellation_requested: ["cancelled", "paid"],
  cancelled: [],
  refunded: [],
};

const DELIVERY_STATUS_TRANSITIONS = {
  order_placed: ["processing"],
  processing: ["shipped_in_transit"],
  shipped_in_transit: ["out_for_delivery", "delivery_failed"],
  out_for_delivery: ["delivered", "delivery_failed"],
  delivered: ["returned"],
  delivery_failed: ["shipped_in_transit", "returned"],
  returned: [],
};

function canAccessOrder(order, userId, role) {
  if (["admin", "staff"].includes(role)) return true;
  return order.user_id === userId;
}

async function loadOrder(orderId, client = null) {
  const db = client || { query };
  const result = await db.query("SELECT * FROM orders WHERE id = $1", [orderId]);
  const order = result.rows[0];
  if (!order) throw ApiError.notFound("Order not found");
  return order;
}

async function loadItemsForOrders(orderIds, client = null) {
  if (!orderIds.length) return {};
  const db = client || { query };
  const result = await db.query(
    "SELECT * FROM order_items WHERE order_id = ANY($1::uuid[]) ORDER BY created_at ASC",
    [orderIds]
  );

  return result.rows.reduce((acc, row) => {
    if (!acc[row.order_id]) acc[row.order_id] = [];
    acc[row.order_id].push(camelizeRow(row));
    return acc;
  }, {});
}

function attachItems(orders, itemsByOrder) {
  return orders.map((order) => {
    const mapped = camelizeRow(order);
    mapped.items = itemsByOrder[order.id] || [];
    return mapped;
  });
}

async function resolveProductId(item, client) {
  if (item.productId) return item.productId;
  const result = await client.query(
    `SELECT p.id
     FROM products p
     JOIN categories c ON c.id = p.category_id
     WHERE p.slug = $1 AND p.active = TRUE AND p.archived_at IS NULL AND c.active = TRUE`,
    [item.productSlug]
  );
  if (!result.rows[0]) throw ApiError.notFound(`Product not found: ${item.productSlug}`);
  return result.rows[0].id;
}

async function assertOwnedReferences(item, userId, role, client) {
  if (item.designId) {
    const design = await client.query(
      role === "admin"
        ? "SELECT id FROM designs WHERE id = $1 AND deleted_at IS NULL"
        : "SELECT id FROM designs WHERE id = $1 AND user_id = $2 AND deleted_at IS NULL",
      role === "admin" ? [item.designId] : [item.designId, userId]
    );
    if (!design.rows[0]) throw ApiError.unprocessable("Design not found");
  }

  if (item.uploadId) {
    const upload = await client.query(
      role === "admin"
        ? "SELECT id, user_id, kind, review_status FROM uploads WHERE id = $1 AND deleted_at IS NULL"
        : "SELECT id, user_id, kind, review_status FROM uploads WHERE id = $1 AND user_id = $2 AND deleted_at IS NULL",
      role === "admin" ? [item.uploadId] : [item.uploadId, userId]
    );
    if (!upload.rows[0]) throw ApiError.unprocessable("Upload not found");
    if (upload.rows[0].kind !== "artwork") {
      throw ApiError.unprocessable("Only artwork uploads can be attached to an order");
    }
    if (upload.rows[0].review_status === "changes_required") {
      throw ApiError.conflict("This artwork needs changes before it can be used");
    }
  }
}

function itemConfiguration(item) {
  const config = { ...(item.configuration || {}) };
  const keys = ["size", "material", "stock", "finish", "turnaround", "orientation", "width", "height", "unit"];
  for (const key of keys) {
    if (item[key] !== undefined) config[key] = item[key];
  }
  return config;
}

async function createOrder(userId, payload, role = "customer", req = null) {
  const paymentMethod = payload.paymentMethod || "cod";
  const paymentProvider = paymentMethod === "online" ? "online" : "cod";
  const orderId = await withTransaction(async (client) => {
    const lines = [];
    let subtotal = 0;
    let discount = 0;
    let gst = 0;
    let gstRate = env.gstRate;
    let taxType = env.taxType;
    let total = 0;
    let currency = env.currency;

    for (const item of payload.items) {
      await assertOwnedReferences(item, userId, role, client);
      const productId = await resolveProductId(item, client);
      const config = itemConfiguration(item);
      const pricing = await pricingService.calculatePrice(
        { productId, quantity: item.quantity, configuration: config },
        client
      );

      lines.push({
        productId,
        productName: pricing.productName,
        quantity: item.quantity,
        unitPrice: pricing.unitPrice,
        subtotal: pricing.subtotal,
        discount: pricing.discount,
        gst: pricing.gst,
        gstRate: pricing.gstRate,
        taxType: pricing.taxType,
        total: pricing.total,
        designId: item.designId || null,
        uploadId: item.uploadId || null,
        configuration: {
          ...config,
          resolved: pricing.configuration,
          pricing: {
            unitPrice: pricing.unitPrice,
            subtotal: pricing.subtotal,
            discountRate: pricing.discountRate,
            discount: pricing.discount,
            taxType: pricing.taxType,
            gstRate: pricing.gstRate,
            gst: pricing.gst,
            total: pricing.total,
            tierLabel: pricing.tierLabel,
          },
        },
      });

      currency = pricing.currency;
      subtotal += pricing.subtotal;
      discount += pricing.discount;
      gst += pricing.gst;
      gstRate = pricing.gstRate;
      taxType = pricing.taxType;
      total += pricing.total;
    }

    if (payload.expectedTotal !== undefined) {
      const expectedTotal = roundMoney(payload.expectedTotal);
      const currentTotal = roundMoney(total);
      if (expectedTotal !== currentTotal) {
        throw ApiError.conflict("Cart prices changed. Review your cart and try again.", {
          expectedTotal,
          currentTotal,
        });
      }
    }

    const orderNumber = await nextOrderNumber(client);
    const orderResult = await client.query(
      `INSERT INTO orders (
         order_number, user_id, status, production_stage, subtotal, discount, gst, tax_type, gst_rate, total,
         currency, shipping_address, billing_address, notes
       ) VALUES ($1,$2,'pending_payment','quote',$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)
       RETURNING *`,
      [
        orderNumber,
        userId,
        roundMoney(subtotal),
        roundMoney(discount),
        roundMoney(gst),
        taxType,
        gstRate,
        roundMoney(total),
        currency,
        payload.shippingAddress || {},
        payload.billingAddress || {},
        payload.notes || null,
      ]
    );

    const order = orderResult.rows[0];

    await client.query(
      `INSERT INTO payments (
         order_id, user_id, provider, amount, gst_amount, tax_type, gst_rate, currency, status, raw_event
       ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,'pending',$9)`,
      [
        order.id,
        userId,
        paymentProvider,
        order.total,
        order.gst,
        order.tax_type,
        order.gst_rate,
        order.currency,
        { paymentMethod },
      ]
    );

    for (const line of lines) {
      await client.query(
        `INSERT INTO order_items (
           order_id, product_id, product_name, configuration, quantity, unit_price,
           subtotal, discount, gst, tax_type, gst_rate, total, design_id, upload_id
         ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)`,
        [
          order.id,
          line.productId,
          line.productName,
          line.configuration,
          line.quantity,
          line.unitPrice,
          line.subtotal,
          line.discount,
          line.gst,
          line.taxType,
          line.gstRate,
          line.total,
          line.designId,
          line.uploadId,
        ]
      );
    }

    await client.query(
      `INSERT INTO order_status_history (order_id, status, production_stage, note, changed_by)
       VALUES ($1, 'pending_payment', 'quote', 'Order created', $2)`,
      [order.id, userId]
    );
    await client.query(
      `INSERT INTO order_delivery_status_history (order_id, delivery_status, note, changed_by)
       VALUES ($1, 'order_placed', 'Order placed', $2)`,
      [order.id, userId]
    );

    await ensureJob(order.id, client, { stage: "quote" });

    const paymentGuidance =
      paymentMethod === "online"
        ? "Complete payment to confirm your order."
        : "Payment is due on delivery.";
    await client.query(
      `INSERT INTO notifications (user_id, title, body, type, data)
       VALUES ($1, 'Order received', $2, 'order', $3)`,
      [userId, `Order ${order.order_number} has been created. ${paymentGuidance}`, { orderId: order.id }]
    );
    await client.query(
      `INSERT INTO notifications (user_id, title, body, type, data)
       SELECT id, $1, $2, 'order', $3 FROM users
       WHERE role = ANY($4::text[]) AND status = 'active'`,
      [
        `New ${paymentMethod === "online" ? "online" : "COD"} order ${order.order_number}`,
        `A new order worth ${order.currency} ${order.total} is waiting for ${paymentMethod === "online" ? "payment" : "processing"}.`,
        { orderId: order.id },
        ["admin", "staff"],
      ]
    );

    return order.id;
  });

  return getOrder(orderId, userId, role);
}

async function listUserOrders(userId, params = {}) {
  const { page, limit, offset } = getPagination(params);
  const conditions = ["o.user_id = $1"];
  const values = [userId];

  if (params.status) {
    values.push(params.status);
    conditions.push(`o.status = $${values.length}`);
  }

  if (params.search) {
    values.push(`%${params.search}%`);
    conditions.push(`o.order_number ILIKE $${values.length}`);
  }

  const where = `WHERE ${conditions.join(" AND ")}`;
  const countResult = await query(`SELECT COUNT(*)::int AS total FROM orders o ${where}`, values);
  const result = await query(
    `SELECT o.* FROM orders o ${where} ORDER BY o.created_at DESC LIMIT $${values.length + 1} OFFSET $${values.length + 2}`,
    [...values, limit, offset]
  );

  const orderIds = result.rows.map((row) => row.id);
  const itemsByOrder = await loadItemsForOrders(orderIds);
  const payments = orderIds.length
    ? await query(
        `SELECT DISTINCT ON (order_id) order_id, provider, status, amount, currency, created_at
         FROM payments
         WHERE order_id = ANY($1::uuid[])
         ORDER BY order_id, created_at DESC`,
        [orderIds]
      )
    : { rows: [] };
  const paymentsByOrder = payments.rows.reduce((acc, row) => {
    acc[row.order_id] = camelizeRow(row);
    return acc;
  }, {});

  return {
    orders: attachItems(result.rows, itemsByOrder).map((order) => ({
      ...order,
      payment: paymentsByOrder[order.id] || null,
    })),
    meta: buildMeta({ page, limit, total: countResult.rows[0].total }),
  };
}

async function getOrder(orderId, userId, role = "customer", client = null) {
  const db = client || { query };
  const result = await db.query(
    `SELECT o.*, u.name AS customer_name, u.email AS customer_email,
            u.phone AS customer_phone, u.company AS customer_company
     FROM orders o
     JOIN users u ON u.id = o.user_id
     WHERE o.id = $1`,
    [orderId]
  );

  const order = result.rows[0];
  if (!order) throw ApiError.notFound("Order not found");
  if (!canAccessOrder(order, userId, role)) throw ApiError.forbidden("You cannot access this order");

  const itemsByOrder = await loadItemsForOrders([order.id], client);
  const mapped = attachItems([order], itemsByOrder)[0];

  const job = await db.query("SELECT * FROM production_jobs WHERE order_id = $1", [order.id]);
  const payment = await db.query("SELECT * FROM payments WHERE order_id = $1 ORDER BY created_at DESC LIMIT 1", [
    order.id,
  ]);

  mapped.productionJob = job.rows[0] ? camelizeRow(job.rows[0]) : null;
  mapped.payment = payment.rows[0] ? camelizeRow(payment.rows[0]) : null;

  return mapped;
}

async function getOrderStatus(orderId, userId, role) {
  const order = await loadOrder(orderId);
  if (!canAccessOrder(order, userId, role)) throw ApiError.forbidden("You cannot access this order");

  const job = await query("SELECT * FROM production_jobs WHERE order_id = $1", [orderId]);
  const history = await query(
    "SELECT * FROM order_status_history WHERE order_id = $1 ORDER BY created_at ASC",
    [orderId]
  );
  const deliveryHistory = await query(
    "SELECT * FROM order_delivery_status_history WHERE order_id = $1 ORDER BY created_at ASC",
    [orderId]
  );
  const productionHistory = job.rows[0]
    ? await query(
        "SELECT * FROM production_job_history WHERE job_id = $1 ORDER BY created_at ASC",
        [job.rows[0].id]
      )
    : { rows: [] };

  return {
    orderId: order.id,
    orderNumber: order.order_number,
    status: order.status,
    deliveryStatus: order.delivery_status,
    productionStage: order.production_stage,
    progress: job.rows[0]?.progress || 0,
    job: job.rows[0] ? camelizeRow(job.rows[0]) : null,
    history: camelizeRows(history.rows),
    deliveryHistory: camelizeRows(deliveryHistory.rows),
    productionHistory: camelizeRows(productionHistory.rows),
    updatedAt: order.updated_at,
  };
}

async function reorder(orderId, userId, role) {
  const original = await getOrder(orderId, userId, role);
  if (!original.items.length) throw ApiError.conflict("This order has no items to reorder");

  const items = original.items.map((item) => ({
    productId: item.productId,
    quantity: item.quantity,
    configuration: item.configuration,
    designId: item.designId,
    uploadId: item.uploadId,
  }));

  if (items.some((item) => !item.productId)) {
    throw ApiError.conflict("One or more products from this order are no longer available");
  }

  return createOrder(
    userId,
    {
      items,
      shippingAddress: original.shippingAddress,
      billingAddress: original.billingAddress,
      notes: `Reorder of ${original.orderNumber}`,
    },
    "customer"
  );
}

async function getInvoice(orderId, userId, role) {
  const order = await getOrder(orderId, userId, role);
  const invoice = await ensureInvoice(orderId);
  return {
    invoice: camelizeRow(invoice),
    order: {
      id: order.id,
      orderNumber: order.orderNumber,
      status: order.status,
      total: order.total,
      currency: order.currency,
      items: order.items,
      shippingAddress: order.shippingAddress,
      billingAddress: order.billingAddress,
      createdAt: order.createdAt,
    },
  };
}

async function cancelOrder(orderId, userId, role, payload) {
  await withTransaction(async (client) => {
    const result = await client.query("SELECT * FROM orders WHERE id = $1 FOR UPDATE", [orderId]);
    const order = result.rows[0];
    if (!order) throw ApiError.notFound("Order not found");
    if (!canAccessOrder(order, userId, role)) throw ApiError.forbidden("You cannot cancel this order");
    if (["cancelled", "refunded"].includes(order.status)) {
      throw ApiError.conflict(`Order is already ${order.status}`);
    }

    if (order.status === "pending_payment") {
      await client.query(
        "UPDATE orders SET status = 'cancelled', cancellation_reason = $2, updated_at = NOW() WHERE id = $1",
        [orderId, payload.reason || "Cancelled before payment"]
      );
      await cancelJob(orderId, client, {
        actorId: userId,
        note: payload.reason || "Order cancelled before payment",
      });
      await client.query(
        "UPDATE payments SET status = 'cancelled', updated_at = NOW() WHERE order_id = $1 AND status = 'pending'",
        [orderId]
      );
      await client.query(
        `INSERT INTO order_status_history (order_id, status, production_stage, note, changed_by)
         VALUES ($1, 'cancelled', $2, $3, $4)`,
        [orderId, order.production_stage, payload.reason || "Cancelled before payment", userId]
      );
      await createNotification(order.user_id, {
        title: "Order cancelled",
        body: `Order ${order.order_number} was cancelled.`,
        type: "order",
        data: { orderId },
      }, client);
      return;
    }

    if (order.status === "paid" && ["quote", "order"].includes(order.production_stage)) {
      await client.query(
        `UPDATE orders SET status = 'cancellation_requested', cancellation_reason = $2, updated_at = NOW()
         WHERE id = $1`,
        [orderId, payload.reason || null]
      );
      await client.query(
        `INSERT INTO order_status_history (order_id, status, production_stage, note, changed_by)
         VALUES ($1, 'cancellation_requested', $2, $3, $4)`,
        [orderId, order.production_stage, payload.reason || "Cancellation requested", userId]
      );
      await notifyRoles(["admin", "staff"], {
        title: `Cancellation requested for ${order.order_number}`,
        body: payload.reason || "Customer requested cancellation.",
        type: "order",
        data: { orderId },
      }, client);
      await createNotification(order.user_id, {
        title: "Cancellation requested",
        body: `Your cancellation request for ${order.order_number} has been received.`,
        type: "order",
        data: { orderId },
      }, client);
      return;
    }

    throw ApiError.conflict("This order is already in production. Please contact support.");
  });

  return getOrder(orderId, userId, role);
}

async function adminListOrders(params = {}) {
  const { page, limit, offset } = getPagination(params);
  const conditions = [];
  const values = [];
  const latestPaymentJoin = `LEFT JOIN LATERAL (
    SELECT pay.status, pay.provider
    FROM payments pay
    WHERE pay.order_id = o.id
    ORDER BY pay.created_at DESC
    LIMIT 1
  ) latest_payment ON TRUE`;

  if (params.status) {
    values.push(params.status);
    conditions.push(`o.status = $${values.length}`);
  }

  if (params.stage) {
    values.push(params.stage);
    conditions.push(`o.production_stage = $${values.length}`);
  }

  if (params.paymentStatus) {
    values.push(params.paymentStatus);
    conditions.push(`latest_payment.status = $${values.length}`);
  }

  if (params.search) {
    values.push(`%${params.search}%`);
    conditions.push(
      `(o.order_number ILIKE $${values.length} OR u.name ILIKE $${values.length} OR u.email ILIKE $${values.length} OR u.phone ILIKE $${values.length} OR u.company ILIKE $${values.length})`
    );
  }

  if (params.customer) {
    values.push(`%${params.customer}%`);
    conditions.push(`(u.name ILIKE $${values.length} OR u.email ILIKE $${values.length} OR u.phone ILIKE $${values.length} OR u.company ILIKE $${values.length})`);
  }

  if (params.dateFrom) {
    values.push(params.dateFrom);
    conditions.push(`o.created_at >= $${values.length}`);
  }

  if (params.dateTo) {
    values.push(params.dateTo);
    conditions.push(`o.created_at <= $${values.length}`);
  }

  const where = conditions.length ? `WHERE ${conditions.join(" AND ")}` : "";
  const countResult = await query(
    `SELECT COUNT(*)::int AS total
     FROM orders o
     JOIN users u ON u.id = o.user_id
     ${latestPaymentJoin}
     ${where}`,
    values
  );

  const result = await query(
    `SELECT o.*, u.name AS customer_name, u.email AS customer_email,
            u.phone AS customer_phone, u.company AS customer_company,
            latest_payment.status AS payment_status,
            latest_payment.provider AS payment_provider
     FROM orders o
     JOIN users u ON u.id = o.user_id
     ${latestPaymentJoin}
     ${where}
     ORDER BY o.created_at DESC
     LIMIT $${values.length + 1} OFFSET $${values.length + 2}`,
    [...values, limit, offset]
  );

  const itemsByOrder = await loadItemsForOrders(result.rows.map((row) => row.id));
  return {
    orders: attachItems(result.rows, itemsByOrder),
    meta: buildMeta({ page, limit, total: countResult.rows[0].total }),
  };
}

async function updateOrderStatus(orderId, status, payload, actorId) {
  if (status === "in_production") {
    const readiness = await productionFiles.getProductionReadiness(orderId);
    if (!readiness.eligible) {
      throw ApiError.conflict("Order is not eligible to enter production", {
        reasons: readiness.reasons,
      });
    }
  }

  await withTransaction(async (client) => {
    const result = await client.query("SELECT * FROM orders WHERE id = $1 FOR UPDATE", [orderId]);
    const order = result.rows[0];
    if (!order) throw ApiError.notFound("Order not found");
    if (order.status === status) return;

    const allowed = ORDER_STATUS_TRANSITIONS[order.status] || [];
    if (!allowed.includes(status)) {
      throw ApiError.conflict(`Cannot change order status from ${order.status} to ${status}`, {
        currentStatus: order.status,
        allowedStatuses: allowed,
      });
    }

    if (status === "in_production") {
      const readiness = await productionFiles.getProductionReadiness(orderId, client, {
        verifyStoredAssets: false,
      });
      if (!readiness.eligible) {
        throw ApiError.conflict("Order is not eligible to enter production", {
          reasons: readiness.reasons,
        });
      }
    }

    const paidAt = ["paid", "in_production"].includes(status) ? new Date() : null;
    await client.query(
      `UPDATE orders
       SET status = $2,
           paid_at = COALESCE(paid_at, $3),
           cancellation_reason = CASE WHEN $2 = 'cancelled' THEN COALESCE($4, cancellation_reason) ELSE cancellation_reason END,
           updated_at = NOW()
       WHERE id = $1`,
      [orderId, status, paidAt, payload.note || null]
    );

    await client.query(
      `INSERT INTO order_status_history (order_id, status, production_stage, note, changed_by)
       VALUES ($1, $2, $3, $4, $5)`,
      [orderId, status, order.production_stage, payload.note || null, actorId]
    );

    if (status === "paid") {
      await client.query(
        `UPDATE payments
         SET status = 'paid', paid_at = COALESCE(paid_at, NOW()), updated_at = NOW()
         WHERE order_id = $1 AND status = 'pending'`,
        [orderId]
      );
    } else if (status === "cancelled") {
      await client.query(
        "UPDATE payments SET status = 'cancelled', updated_at = NOW() WHERE order_id = $1 AND status = 'pending'",
        [orderId]
      );
    }

    if (status === "paid" && order.production_stage === "quote") {
      await transitionStage(orderId, "order", client, {
        actorId,
        note: "Payment confirmed",
        allowOnHold: true,
      });
    }
    if (status === "in_production") {
      await transitionStage(orderId, "in_production", client, {
        actorId,
        note: payload.note || "Moved to production",
      });
    }
    if (status === "shipped") {
      await transitionStage(orderId, "dispatched", client, {
        actorId,
        note: payload.note || "Order dispatched",
      });
    }
    if (status === "delivered") {
      await transitionStage(orderId, "completed", client, {
        actorId,
        note: payload.note || "Order delivered",
      });
    }
    if (["cancelled", "refunded"].includes(status)) {
      await cancelJob(orderId, client, {
        actorId,
        note: payload.note || `Order ${status}`,
      });
    }

    await client.query(
      `INSERT INTO notifications (user_id, title, body, type, data)
       VALUES ($1, $2, $3, 'order', $4)`,
      [
        order.user_id,
        `Order ${order.order_number} updated`,
        `Your order status is now ${status.replaceAll("_", " ")}.`,
        { orderId, status },
      ]
    );
    await client.query(
      `INSERT INTO notifications (user_id, title, body, type, data)
       SELECT id, $1, $2, 'production', $3 FROM users
       WHERE role = ANY($4::text[]) AND status = 'active'`,
      [
        `Order ${order.order_number} moved to ${status.replaceAll("_", " ")}`,
        payload.note || `The order status was updated to ${status.replaceAll("_", " ")}.`,
        { orderId, status },
        ["admin", "staff"],
      ]
    );
  });

  const order = await getOrder(orderId, null, "admin");
  return order;
}

async function updateOrderDeliveryStatus(orderId, status, payload, actorId) {
  await withTransaction(async (client) => {
    const result = await client.query(
      "SELECT id, user_id, order_number, status, delivery_status FROM orders WHERE id = $1 FOR UPDATE",
      [orderId]
    );
    const order = result.rows[0];
    if (!order) throw ApiError.notFound("Order not found");
    if (["cancelled", "refunded"].includes(order.status)) {
      throw ApiError.conflict("Delivery status cannot be changed for a cancelled or refunded order");
    }
    if (order.delivery_status === status) return;

    const allowed = DELIVERY_STATUS_TRANSITIONS[order.delivery_status] || [];
    if (!allowed.includes(status)) {
      throw ApiError.conflict(
        `Cannot change delivery status from ${order.delivery_status} to ${status}`,
        { currentStatus: order.delivery_status, allowedStatuses: allowed }
      );
    }

    await client.query(
      "UPDATE orders SET delivery_status = $2, updated_at = NOW() WHERE id = $1",
      [orderId, status]
    );
    await client.query(
      `INSERT INTO order_delivery_status_history (order_id, delivery_status, note, changed_by)
       VALUES ($1, $2, $3, $4)`,
      [orderId, status, payload.note || null, actorId]
    );
    await client.query(
      `INSERT INTO notifications (user_id, title, body, type, data)
       VALUES ($1, $2, $3, 'order', $4)`,
      [
        order.user_id,
        `Delivery update for order ${order.order_number}`,
        payload.note || `Delivery status is now ${status.replaceAll("_", " ")}.`,
        { orderId, deliveryStatus: status },
      ]
    );
  });

  return getOrder(orderId, null, "admin");
}

async function updateItemArtwork(orderId, itemId, userId, uploadId) {
  return withTransaction(async (client) => {
    const orderResult = await client.query(
      "SELECT id, user_id, status FROM orders WHERE id = $1 FOR UPDATE",
      [orderId]
    );
    const order = orderResult.rows[0];
    if (!order) throw ApiError.notFound("Order not found");
    if (order.user_id !== userId) throw ApiError.forbidden("You cannot update this order");
    if (!["pending_payment", "paid"].includes(order.status)) {
      throw ApiError.conflict("Artwork can no longer be changed for this order");
    }

    const itemResult = await client.query(
      "SELECT id FROM order_items WHERE id = $1 AND order_id = $2 FOR UPDATE",
      [itemId, orderId]
    );
    if (!itemResult.rows[0]) throw ApiError.notFound("Order item not found");

    if (uploadId) {
      const uploadResult = await client.query(
        "SELECT id, kind, review_status FROM uploads WHERE id = $1 AND user_id = $2 AND deleted_at IS NULL",
        [uploadId, userId]
      );
      const upload = uploadResult.rows[0];
      if (!upload) throw ApiError.unprocessable("Artwork upload not found");
      if (upload.kind !== "artwork") {
        throw ApiError.unprocessable("Only artwork uploads can be attached to an order");
      }
      if (upload.review_status === "changes_required") {
        throw ApiError.conflict("This artwork needs changes before it can be used");
      }
    }

    const updated = await client.query(
      "UPDATE order_items SET upload_id = $3 WHERE id = $1 AND order_id = $2 RETURNING *",
      [itemId, orderId, uploadId]
    );
    return camelizeRow(updated.rows[0]);
  });
}

module.exports = {
  createOrder,
  listUserOrders,
  getOrder,
  getOrderStatus,
  reorder,
  getInvoice,
  cancelOrder,
  adminListOrders,
  updateOrderStatus,
  updateOrderDeliveryStatus,
  updateItemArtwork,
  ORDER_STATUS_TRANSITIONS,
  DELIVERY_STATUS_TRANSITIONS,
  canAccessOrder,
  loadOrder,
  resolveProductId,
  itemConfiguration,
};
