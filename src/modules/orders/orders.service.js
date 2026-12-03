const { query, withTransaction } = require("../../config/database");
const env = require("../../config/env");
const ApiError = require("../../utils/ApiError");
const { camelizeRow, camelizeRows } = require("../../utils/serializers");
const { getPagination, buildMeta } = require("../../utils/pagination");
const { roundMoney } = require("../../utils/measure");
const { nextOrderNumber } = require("../../utils/order-number");
const pricingService = require("../pricing/pricing.service");
const { ensureJob, transitionStage } = require("../../services/production-workflow.service");
const { createNotification, notifyRoles } = require("../../services/notification.service");
const { sendOrderConfirmationEmail, sendOrderStatusEmail } = require("../../services/email.service");
const { ensureInvoice } = require("../../services/invoice.service");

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
    "SELECT id FROM products WHERE slug = $1 AND active = TRUE AND archived_at IS NULL",
    [item.productSlug]
  );
  if (!result.rows[0]) throw ApiError.notFound(`Product not found: ${item.productSlug}`);
  return result.rows[0].id;
}

async function assertOwnedReferences(item, userId, role, client) {
  if (item.designId) {
    const design = await client.query(
      "SELECT id FROM designs WHERE id = $1 AND deleted_at IS NULL",
      [item.designId]
    );
    if (!design.rows[0]) throw ApiError.unprocessable("Design not found");
    if (role !== "admin") {
      const owner = await client.query("SELECT user_id FROM designs WHERE id = $1", [item.designId]);
      if (owner.rows[0].user_id !== userId) throw ApiError.forbidden("Design does not belong to you");
    }
  }

  if (item.uploadId) {
    const upload = await client.query("SELECT id, user_id FROM uploads WHERE id = $1 AND deleted_at IS NULL", [
      item.uploadId,
    ]);
    if (!upload.rows[0]) throw ApiError.unprocessable("Upload not found");
    if (role !== "admin" && upload.rows[0].user_id !== userId) {
      throw ApiError.forbidden("Upload does not belong to you");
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
  const orderId = await withTransaction(async (client) => {
    const lines = [];
    let subtotal = 0;
    let discount = 0;
    let vat = 0;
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
        vat: pricing.vat,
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
            vatRate: pricing.vatRate,
            vat: pricing.vat,
            total: pricing.total,
            tierLabel: pricing.tierLabel,
          },
        },
      });

      currency = pricing.currency;
      subtotal += pricing.subtotal;
      discount += pricing.discount;
      vat += pricing.vat;
      total += pricing.total;
    }

    const orderNumber = await nextOrderNumber(client);
    const orderResult = await client.query(
      `INSERT INTO orders (
         order_number, user_id, status, production_stage, subtotal, discount, vat, total,
         currency, shipping_address, billing_address, notes
       ) VALUES ($1,$2,'pending_payment','quote',$3,$4,$5,$6,$7,$8,$9,$10)
       RETURNING *`,
      [
        orderNumber,
        userId,
        roundMoney(subtotal),
        roundMoney(discount),
        roundMoney(vat),
        roundMoney(total),
        currency,
        payload.shippingAddress || {},
        payload.billingAddress || {},
        payload.notes || null,
      ]
    );

    const order = orderResult.rows[0];

    for (const line of lines) {
      await client.query(
        `INSERT INTO order_items (
           order_id, product_id, product_name, configuration, quantity, unit_price,
           subtotal, discount, vat, total, design_id, upload_id
         ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)`,
        [
          order.id,
          line.productId,
          line.productName,
          line.configuration,
          line.quantity,
          line.unitPrice,
          line.subtotal,
          line.discount,
          line.vat,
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

    await ensureJob(order.id, client, { stage: "quote" });

    const userResult = await client.query("SELECT email, name FROM users WHERE id = $1", [userId]);
    const user = userResult.rows[0];
    if (user) {
      sendOrderConfirmationEmail(user, order);
    }

    await createNotification(userId, {
      title: "Order received",
      body: `Order ${order.order_number} has been created and is awaiting payment.`,
      type: "order",
      data: { orderId: order.id },
    });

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

  const itemsByOrder = await loadItemsForOrders(result.rows.map((row) => row.id));
  return {
    orders: attachItems(result.rows, itemsByOrder),
    meta: buildMeta({ page, limit, total: countResult.rows[0].total }),
  };
}

async function getOrder(orderId, userId, role = "customer", client = null) {
  const db = client || { query };
  const result = await db.query(
    `SELECT o.*, u.name AS customer_name, u.email AS customer_email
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

  return {
    orderId: order.id,
    orderNumber: order.order_number,
    status: order.status,
    productionStage: order.production_stage,
    progress: job.rows[0]?.progress || 0,
    job: job.rows[0] ? camelizeRow(job.rows[0]) : null,
    history: camelizeRows(history.rows),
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
      await client.query(
        "UPDATE production_jobs SET status = 'cancelled', updated_at = NOW() WHERE order_id = $1",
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
      });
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
      });
      await createNotification(order.user_id, {
        title: "Cancellation requested",
        body: `Your cancellation request for ${order.order_number} has been received.`,
        type: "order",
        data: { orderId },
      });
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

  if (params.status) {
    values.push(params.status);
    conditions.push(`o.status = $${values.length}`);
  }

  if (params.stage) {
    values.push(params.stage);
    conditions.push(`o.production_stage = $${values.length}`);
  }

  if (params.search) {
    values.push(`%${params.search}%`);
    conditions.push(
      `(o.order_number ILIKE $${values.length} OR u.name ILIKE $${values.length} OR u.email ILIKE $${values.length})`
    );
  }

  if (params.customer) {
    values.push(`%${params.customer}%`);
    conditions.push(`(u.name ILIKE $${values.length} OR u.email ILIKE $${values.length})`);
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
    `SELECT COUNT(*)::int AS total FROM orders o JOIN users u ON u.id = o.user_id ${where}`,
    values
  );

  const result = await query(
    `SELECT o.*, u.name AS customer_name, u.email AS customer_email
     FROM orders o
     JOIN users u ON u.id = o.user_id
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

    if (status === "paid" && order.production_stage === "quote") {
      await transitionStage(orderId, "order", client, { actorId, note: "Payment confirmed" });
    }
    if (status === "in_production") {
      await transitionStage(orderId, "production", client, {
        actorId,
        note: payload.note || "Moved to production",
        force: true,
      });
    }
    if (["shipped", "delivered"].includes(status)) {
      await transitionStage(orderId, "completed", client, {
        actorId,
        note: payload.note || `Order ${status}`,
        force: true,
      });
    }
    if (["cancelled", "refunded"].includes(status)) {
      await client.query("UPDATE production_jobs SET status = 'cancelled', updated_at = NOW() WHERE order_id = $1", [
        orderId,
      ]);
    }

    await createNotification(order.user_id, {
      title: `Order ${order.order_number} updated`,
      body: `Your order status is now ${status.replaceAll("_", " ")}.`,
      type: "order",
      data: { orderId, status },
    });
  });

  const order = await getOrder(orderId, null, "admin");
  const userResult = await query("SELECT email, name FROM users WHERE id = $1", [order.userId]);
  if (userResult.rows[0]) sendOrderStatusEmail(userResult.rows[0], order, status);
  return order;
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
  ORDER_STATUS_TRANSITIONS,
  canAccessOrder,
  loadOrder,
  resolveProductId,
  itemConfiguration,
};
