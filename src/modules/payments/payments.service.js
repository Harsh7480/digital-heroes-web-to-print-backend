const { query, withTransaction } = require("../../config/database");
const env = require("../../config/env");
const ApiError = require("../../utils/ApiError");
const { camelizeRow, camelizeRows } = require("../../utils/serializers");
const { getStripe, isConfigured } = require("../../config/stripe");
const ordersService = require("../orders/orders.service");
const { transitionStage, cancelJob } = require("../../services/production-workflow.service");
const { ensureInvoice, updateInvoiceStatusForOrder } = require("../../services/invoice.service");
const { createNotification, notifyRoles } = require("../../services/notification.service");
const { logAudit } = require("../../services/audit.service");

function successUrl() {
  const separator = env.stripeSuccessUrl.includes("?") ? "&" : "?";
  return `${env.stripeSuccessUrl}${separator}session_id={CHECKOUT_SESSION_ID}`;
}

async function loadOrderForUser(orderId, userId, role) {
  const order = await ordersService.loadOrder(orderId);
  if (!ordersService.canAccessOrder(order, userId, role)) {
    throw ApiError.forbidden("You cannot access this order");
  }
  return order;
}

async function upsertPendingPayment(client, order, session) {
  const existing = await client.query(
    "SELECT * FROM payments WHERE order_id = $1 AND status = 'pending' ORDER BY created_at DESC LIMIT 1 FOR UPDATE",
    [order.id]
  );

  if (existing.rows[0]) {
    const updated = await client.query(
      `UPDATE payments
       SET provider = $2, provider_session_id = $3, amount = $4, currency = $5,
           gst_amount = $6, tax_type = $7, gst_rate = $8,
           raw_event = $9, updated_at = NOW()
       WHERE id = $1
       RETURNING *`,
      [
        existing.rows[0].id,
        session.provider,
        session.sessionId,
        order.total,
        order.currency,
        order.gst,
        order.tax_type,
        order.gst_rate,
        session.raw || {},
      ]
    );
    return camelizeRow(updated.rows[0]);
  }

  const inserted = await client.query(
    `INSERT INTO payments (
       order_id, user_id, provider, provider_session_id, amount, gst_amount,
       tax_type, gst_rate, currency, status, raw_event
     ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,'pending',$10)
     RETURNING *`,
    [
      order.id,
      order.user_id,
      session.provider,
      session.sessionId,
      order.total,
      order.gst,
      order.tax_type,
      order.gst_rate,
      order.currency,
      session.raw || {},
    ]
  );
  return camelizeRow(inserted.rows[0]);
}

async function createCheckout(orderId, userId, role) {
  if (!env.onlinePaymentsEnabled) {
    throw ApiError.conflict("Online payments are disabled. Choose Cash on Delivery.");
  }

  const order = await loadOrderForUser(orderId, userId, role);
  if (order.status !== "pending_payment") {
    throw ApiError.conflict(`Checkout is not available when order status is ${order.status}`);
  }

  if (isConfigured()) {
    const stripe = getStripe();
    const userResult = await query("SELECT email, name FROM users WHERE id = $1", [order.user_id]);
    const user = userResult.rows[0];
    const amount = Math.round(Number(order.total) * 100);
    if (amount < 1) throw ApiError.badRequest("Order total must be greater than zero");

    const session = await stripe.checkout.sessions.create({
      mode: "payment",
      client_reference_id: order.id,
      customer_email: user?.email || undefined,
      line_items: [
        {
          quantity: 1,
          price_data: {
            currency: String(order.currency).toLowerCase(),
            unit_amount: amount,
            product_data: {
              name: `Order ${order.order_number}`,
              description: `Digital Heroes print order ${order.order_number}`,
            },
          },
        },
      ],
      metadata: {
        orderId: order.id,
        orderNumber: order.order_number,
        userId: order.user_id,
      },
      payment_intent_data: {
        metadata: {
          orderId: order.id,
          orderNumber: order.order_number,
          userId: order.user_id,
        },
      },
      success_url: successUrl(),
      cancel_url: env.stripeCancelUrl,
    });

    const payment = await withTransaction((client) =>
      upsertPendingPayment(client, order, {
        provider: "stripe",
        sessionId: session.id,
        raw: { sessionId: session.id, url: session.url, status: session.status },
      })
    );

    return {
      mock: false,
      orderId: order.id,
      orderNumber: order.order_number,
      sessionId: session.id,
      checkoutUrl: session.url,
      amount: order.total,
      currency: order.currency,
      payment,
    };
  }

  if (env.isProduction) {
    throw new ApiError(503, "Stripe is not configured");
  }

  const mockSessionId = `mock_${order.id}_${Date.now()}`;
  const payment = await withTransaction((client) =>
    upsertPendingPayment(client, order, {
      provider: "mock",
      sessionId: mockSessionId,
      raw: { mock: true },
    })
  );

  const checkoutUrl = `${env.appUrl}${env.apiPrefix}/payments/mock-complete?session_id=${encodeURIComponent(
    mockSessionId
  )}`;

  return {
    mock: true,
    orderId: order.id,
    orderNumber: order.order_number,
    sessionId: mockSessionId,
    checkoutUrl,
    amount: order.total,
    currency: order.currency,
    payment,
    message: "Stripe is not configured. A development mock checkout link was created.",
  };
}

async function markOrderPaidInTransaction(client, orderId, data) {
  const orderResult = await client.query("SELECT * FROM orders WHERE id = $1 FOR UPDATE", [orderId]);
  const order = orderResult.rows[0];
  if (!order) throw ApiError.notFound("Order not found");

  const paymentResult = await client.query(
    "SELECT * FROM payments WHERE order_id = $1 ORDER BY created_at DESC LIMIT 1 FOR UPDATE",
    [orderId]
  );

  let payment = paymentResult.rows[0];
  const amount = data.amount ?? order.total;
  const currency = data.currency || order.currency;

  if (payment) {
    const updated = await client.query(
      `UPDATE payments
       SET status = 'paid',
           provider_session_id = COALESCE($2, provider_session_id),
           provider_payment_intent_id = COALESCE($3, provider_payment_intent_id),
           amount = $4,
           currency = $5,
           gst_amount = $6,
           tax_type = $7,
           gst_rate = $8,
           receipt_url = COALESCE($9, receipt_url),
           raw_event = $10,
           paid_at = COALESCE(paid_at, NOW()),
           updated_at = NOW()
       WHERE id = $1
       RETURNING *`,
      [
        payment.id,
        data.providerSessionId || null,
        data.paymentIntentId || null,
        amount,
        currency,
        order.gst,
        order.tax_type,
        order.gst_rate,
        data.receiptUrl || null,
        data.rawEvent || {},
      ]
    );
    payment = updated.rows[0];
  } else {
    const inserted = await client.query(
      `INSERT INTO payments (
         order_id, user_id, provider, provider_session_id, provider_payment_intent_id,
         amount, gst_amount, tax_type, gst_rate, currency, status, receipt_url, raw_event, paid_at
       ) VALUES ($1,$2,'stripe',$3,$4,$5,$6,$7,$8,$9,'paid',$10,$11,NOW())
       RETURNING *`,
      [
        order.id,
        order.user_id,
        data.providerSessionId || null,
        data.paymentIntentId || null,
        amount,
        order.gst,
        order.tax_type,
        order.gst_rate,
        currency,
        data.receiptUrl || null,
        data.rawEvent || {},
      ]
    );
    payment = inserted.rows[0];
  }

  if (["pending_payment", "cancellation_requested"].includes(order.status)) {
    await client.query(
      "UPDATE orders SET status = 'paid', paid_at = COALESCE(paid_at, NOW()), updated_at = NOW() WHERE id = $1",
      [order.id]
    );
    await client.query(
      `INSERT INTO order_status_history (order_id, status, production_stage, note)
       VALUES ($1, 'paid', $2, 'Payment confirmed')`,
      [order.id, order.production_stage]
    );
    await transitionStage(order.id, "order", client, {
      note: "Payment confirmed",
      allowOnHold: true,
    });
  }

  await ensureInvoice(order.id, client);
  await createNotification(order.user_id, {
    title: "Payment received",
    body: `We received payment for order ${order.order_number}. Your order is now confirmed.`,
    type: "payment",
    data: { orderId: order.id, paymentId: payment.id },
  }, client);

  return { order, payment };
}

async function markOrderPaid(orderId, data) {
  const result = await withTransaction((client) => markOrderPaidInTransaction(client, orderId, data));
  await notifyRoles(["admin", "staff"], {
    title: `Payment received for ${result.order.order_number}`,
    body: `Order ${result.order.order_number} is paid and ready for artwork.`,
    type: "payment",
    data: { orderId: result.order.id, paymentId: result.payment.id },
  });
  await logAudit({
    actorId: null,
    action: "payment.received",
    entityType: "payment",
    entityId: result.payment.id,
    metadata: { orderId: result.order.id, amount: result.payment.amount, currency: result.payment.currency },
  });
  return result;
}

async function getPaymentByOrder(orderId, userId, role) {
  const order = await loadOrderForUser(orderId, userId, role);
  const result = await query(
    "SELECT * FROM payments WHERE order_id = $1 ORDER BY created_at DESC",
    [orderId]
  );
  const payments = camelizeRows(result.rows);
  return {
    order: {
      id: order.id,
      orderNumber: order.order_number,
      status: order.status,
      total: order.total,
      gst: order.gst,
      taxType: order.tax_type,
      gstRate: order.gst_rate,
      currency: order.currency,
    },
    payments,
    latest: payments[0] || null,
  };
}

async function getReceipt(orderId, userId, role) {
  const result = await getPaymentByOrder(orderId, userId, role);
  if (!result.latest) throw ApiError.notFound("No payment exists for this order");
  return {
    receiptNumber: `RCPT-${result.order.orderNumber}`,
    order: result.order,
    payment: result.latest,
    receiptUrl: result.latest.receiptUrl || null,
  };
}

async function handleWebhook(rawBody, signature) {
  if (!isConfigured()) throw new ApiError(503, "Stripe is not configured");
  if (!env.stripeWebhookSecret) throw new ApiError(500, "STRIPE_WEBHOOK_SECRET is not configured");

  const stripe = getStripe();
  const event = stripe.webhooks.constructEvent(rawBody, signature, env.stripeWebhookSecret);

  switch (event.type) {
    case "checkout.session.completed": {
      const session = event.data.object;
      const orderId = session.metadata?.orderId || session.client_reference_id;
      if (orderId) {
        await markOrderPaid(orderId, {
          providerSessionId: session.id,
          paymentIntentId: session.payment_intent,
          amount: session.amount_total ? session.amount_total / 100 : undefined,
          currency: session.currency ? session.currency.toUpperCase() : undefined,
          rawEvent: event,
        });
      }
      break;
    }
    case "payment_intent.succeeded": {
      const intent = event.data.object;
      const orderId = intent.metadata?.orderId;
      if (orderId) {
        await markOrderPaid(orderId, {
          paymentIntentId: intent.id,
          amount: intent.amount_received ? intent.amount_received / 100 : undefined,
          currency: intent.currency ? intent.currency.toUpperCase() : undefined,
          rawEvent: event,
        });
      }
      break;
    }
    case "payment_intent.payment_failed": {
      const intent = event.data.object;
      await query(
        `UPDATE payments SET status = 'failed', raw_event = $2, updated_at = NOW()
         WHERE provider_payment_intent_id = $1`,
        [intent.id, event]
      );
      break;
    }
    case "checkout.session.expired": {
      const session = event.data.object;
      await query(
        `UPDATE payments SET status = 'cancelled', raw_event = $2, updated_at = NOW()
         WHERE provider_session_id = $1 AND status = 'pending'`,
        [session.id, event]
      );
      break;
    }
    case "charge.refunded": {
      const charge = event.data.object;
      const paymentIntentId = charge.payment_intent;
      if (paymentIntentId) {
        await withTransaction(async (client) => {
          const paymentResult = await client.query(
            "SELECT * FROM payments WHERE provider_payment_intent_id = $1 FOR UPDATE",
            [paymentIntentId]
          );
          const payment = paymentResult.rows[0];
          if (!payment) return;

          await client.query(
            "UPDATE payments SET status = 'refunded', raw_event = $2, updated_at = NOW() WHERE id = $1",
            [payment.id, event]
          );
          await client.query(
            "UPDATE orders SET status = 'refunded', updated_at = NOW() WHERE id = $1",
            [payment.order_id]
          );
          await updateInvoiceStatusForOrder(payment.order_id, "refunded", client);
          await cancelJob(payment.order_id, client, {
            note: "Order refunded by Stripe",
          });
          await client.query(
            `INSERT INTO order_status_history (order_id, status, note)
             VALUES ($1, 'refunded', 'Refund processed by Stripe')`,
            [payment.order_id]
          );
        });
      }
      break;
    }
    default:
      break;
  }

  return { received: true, type: event.type };
}

async function completeMockPayment(sessionId, userId, role) {
  if (env.isProduction || isConfigured()) {
    throw ApiError.notFound("Mock checkout is not available");
  }

  const result = await query("SELECT * FROM payments WHERE provider_session_id = $1", [sessionId]);
  const payment = result.rows[0];
  if (!payment) throw ApiError.notFound("Mock payment session not found");
  if (payment.provider !== "mock") {
    throw ApiError.conflict("This checkout session is not a mock session");
  }

  const order = await ordersService.loadOrder(payment.order_id);
  if (!ordersService.canAccessOrder(order, userId, role)) {
    throw ApiError.forbidden("You cannot complete this payment");
  }
  if (order.status !== "pending_payment") {
    throw ApiError.conflict(`Mock checkout is not available when order status is ${order.status}`);
  }
  if (payment.status !== "pending") {
    throw ApiError.conflict("This mock payment is not pending");
  }

  const paid = await markOrderPaid(order.id, {
    providerSessionId: sessionId,
    amount: payment.amount,
    currency: payment.currency,
    rawEvent: { mock: true, sessionId },
  });

  return paid;
}

module.exports = {
  createCheckout,
  getPaymentByOrder,
  getReceipt,
  handleWebhook,
  completeMockPayment,
  markOrderPaid,
};
