process.env.NODE_ENV = process.env.NODE_ENV || "test";

const assert = require("node:assert/strict");
const http = require("http");

const TEST_USER_ID = "00000000-0000-4000-8000-000000000099";
const OTHER_USER_ID = "00000000-0000-4000-8000-000000000098";
const ORDER_ID = "00000000-0000-4000-8000-000000000097";
const SESSION_ID = "mock_session_test_001";

function request(server, method, pathUrl, { headers = {} } = {}) {
  const { port } = server.address();
  return new Promise((resolve, reject) => {
    const req = http.request(
      {
        host: "127.0.0.1",
        port,
        path: pathUrl,
        method,
        headers,
      },
      (res) => {
        let body = "";
        res.on("data", (chunk) => {
          body += chunk;
        });
        res.on("end", () => {
          resolve({ status: res.statusCode, headers: res.headers, body });
        });
      }
    );
    req.on("error", reject);
    req.setTimeout(8000, () => req.destroy(new Error(`Request timed out: ${method} ${pathUrl}`)));
    req.end();
  });
}

function testUserRow() {
  return {
    id: TEST_USER_ID,
    email: "mocktest@example.test",
    name: "Mock Test User",
    company: null,
    phone: null,
    role: "customer",
    status: "active",
    avatar_color: "#000000",
    email_verified: false,
    created_at: new Date(),
    updated_at: new Date(),
  };
}

function paymentRow(overrides = {}) {
  return {
    id: "payment-test-001",
    order_id: ORDER_ID,
    provider: "mock",
    provider_session_id: SESSION_ID,
    status: "pending",
    amount: 100,
    currency: "INR",
    ...overrides,
  };
}

function orderRow(overrides = {}) {
  return {
    id: ORDER_ID,
    user_id: TEST_USER_ID,
    status: "pending_payment",
    production_stage: "order",
    order_number: "DH-TEST-000001",
    total: 100,
    gst: 18,
    tax_type: "GST",
    gst_rate: 0.18,
    currency: "INR",
    ...overrides,
  };
}

async function main() {
  const env = require("../src/config/env");
  const database = require("../src/config/database");
  const ordersService = require("../src/modules/orders/orders.service");
  const productionWorkflow = require("../src/services/production-workflow.service");
  const invoiceService = require("../src/services/invoice.service");
  const notificationService = require("../src/services/notification.service");
  const auditService = require("../src/services/audit.service");

  const authMwPath = require.resolve("../src/middlewares/auth.middleware");
  const appPath = require.resolve("../src/app");
  const paymentsServicePath = require.resolve("../src/modules/payments/payments.service");
  const origCache = {
    auth: require.cache[authMwPath],
    app: require.cache[appPath],
    paymentsService: require.cache[paymentsServicePath],
  };
  const origEnv = {
    isProduction: env.isProduction,
    nodeEnv: env.nodeEnv,
    stripeSecretKey: env.stripeSecretKey,
    onlinePaymentsEnabled: env.onlinePaymentsEnabled,
    jwtAccessSecret: env.jwtAccessSecret,
  };
  const original = {
    query: database.query,
    withTransaction: database.withTransaction,
    loadOrder: ordersService.loadOrder,
    transitionStage: productionWorkflow.transitionStage,
    ensureInvoice: invoiceService.ensureInvoice,
    createNotification: notificationService.createNotification,
    notifyRoles: notificationService.notifyRoles,
    logAudit: auditService.logAudit,
  };

  let selectedPayment = null;
  let selectedOrder = null;
  const effects = [];
  let transactionCount = 0;
  let server;

  try {
    env.nodeEnv = "test";
    env.isProduction = false;
    env.stripeSecretKey = "";
    env.onlinePaymentsEnabled = false;
    env.jwtAccessSecret = "local-http-test-only-secret";

    database.query = async (sql, params = []) => {
      const normalizedSql = String(sql).toLowerCase();
      if (normalizedSql.includes("from users where id = $1")) {
        return { rows: params[0] === TEST_USER_ID ? [testUserRow()] : [] };
      }
      if (normalizedSql.includes("from payments") && normalizedSql.includes("provider_session_id")) {
        return { rows: selectedPayment ? [{ ...selectedPayment }] : [] };
      }
      throw new Error(`Unexpected database query in HTTP mock test: ${sql}`);
    };

    database.withTransaction = async (callback) => {
      transactionCount += 1;
      const client = {
        async query(sql, params = []) {
          const normalizedSql = String(sql).toLowerCase();
          effects.push(normalizedSql);

          if (normalizedSql.startsWith("select * from orders")) {
            return { rows: selectedOrder ? [{ ...selectedOrder }] : [] };
          }
          if (normalizedSql.startsWith("select * from payments")) {
            return { rows: selectedPayment ? [{ ...selectedPayment }] : [] };
          }
          if (normalizedSql.startsWith("update payments")) {
            selectedPayment = {
              ...selectedPayment,
              status: "paid",
              provider_session_id: params[1] || selectedPayment.provider_session_id,
              amount: params[3],
              currency: params[4],
              paid_at: new Date(),
            };
            return { rows: [{ ...selectedPayment }] };
          }
          if (normalizedSql.startsWith("update orders set status = 'paid'")) {
            selectedOrder = { ...selectedOrder, status: "paid", paid_at: new Date() };
          }
          return { rows: [] };
        },
      };
      return callback(client);
    };

    ordersService.loadOrder = async () => (selectedOrder ? { ...selectedOrder } : null);
    productionWorkflow.transitionStage = async (...args) => {
      effects.push(["transitionStage", ...args.slice(0, 2)]);
    };
    invoiceService.ensureInvoice = async (orderId) => {
      effects.push(["ensureInvoice", orderId]);
    };
    notificationService.createNotification = async (userId) => {
      effects.push(["createNotification", userId]);
    };
    notificationService.notifyRoles = async (roles) => {
      effects.push(["notifyRoles", roles]);
    };
    auditService.logAudit = async (entry) => {
      effects.push(["logAudit", entry.action]);
    };

    delete require.cache[authMwPath];
    delete require.cache[appPath];
    delete require.cache[paymentsServicePath];
    const { signAccessToken } = require("../src/utils/jwt");
    const app = require("../src/app");
    const token = signAccessToken(testUserRow());
    const authHeaders = { Authorization: `Bearer ${token}` };

    server = http.createServer(app);
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));

    try {
      const url = `/api/v1/payments/mock-complete?session_id=${SESSION_ID}`;

      // 1) The actual authentication middleware rejects requests without a token.
      const unauthenticated = await request(server, "GET", url);
      assert.equal(
        unauthenticated.status,
        401,
        `unauthenticated request expected 401, got ${unauthenticated.status}: ${unauthenticated.body}`
      );

      // 2) A valid customer token reaches the payment service; an absent session is not found.
      selectedPayment = null;
      const unknownSession = await request(server, "GET", url, { headers: authHeaders });
      assert.equal(
        unknownSession.status,
        404,
        `unknown session expected 404, got ${unknownSession.status}: ${unknownSession.body}`
      );

      // 3) Keep the real canAccessOrder authorization check and give it another customer's order.
      selectedPayment = paymentRow();
      selectedOrder = orderRow({ user_id: OTHER_USER_ID });
      const forbidden = await request(server, "GET", url, { headers: authHeaders });
      assert.equal(
        forbidden.status,
        403,
        `cross-customer request expected 403, got ${forbidden.status}: ${forbidden.body}`
      );

      // 4a) A paid order cannot be completed again.
      selectedOrder = orderRow({ status: "paid" });
      const invalidOrderState = await request(server, "GET", url, { headers: authHeaders });
      assert.equal(
        invalidOrderState.status,
        409,
        `invalid order state expected 409, got ${invalidOrderState.status}: ${invalidOrderState.body}`
      );

      // 4b) A pending order with an already-paid payment is also rejected.
      selectedOrder = orderRow();
      selectedPayment = paymentRow({ status: "paid" });
      const invalidPaymentState = await request(server, "GET", url, { headers: authHeaders });
      assert.equal(
        invalidPaymentState.status,
        409,
        `invalid payment state expected 409, got ${invalidPaymentState.status}: ${invalidPaymentState.body}`
      );

      // 5) Production mode hides the mock endpoint.
      selectedPayment = paymentRow();
      env.isProduction = true;
      env.nodeEnv = "production";
      const productionBlocked = await request(server, "GET", url, { headers: authHeaders });
      assert.equal(
        productionBlocked.status,
        404,
        `production mode expected 404, got ${productionBlocked.status}: ${productionBlocked.body}`
      );

      // 6) A fake test key exercises the configured-Stripe guard without contacting Stripe.
      env.isProduction = false;
      env.nodeEnv = "test";
      env.stripeSecretKey = "sk_test_http_mock_guard_only";
      const stripeBlocked = await request(server, "GET", url, { headers: authHeaders });
      assert.equal(
        stripeBlocked.status,
        404,
        `configured Stripe expected 404, got ${stripeBlocked.status}: ${stripeBlocked.body}`
      );

      // 7) A real-provider session cannot be completed through the mock endpoint.
      env.stripeSecretKey = "";
      selectedPayment = paymentRow({ provider: "stripe" });
      selectedOrder = orderRow();
      const nonMockProvider = await request(server, "GET", url, { headers: authHeaders });
      assert.equal(
        nonMockProvider.status,
        409,
        `non-mock provider expected 409, got ${nonMockProvider.status}: ${nonMockProvider.body}`
      );

      // 8) Exercise the real route, controller, and payment service with isolated in-memory DB stubs.
      selectedPayment = paymentRow();
      selectedOrder = orderRow();
      const transactionsBeforeSuccess = transactionCount;
      const completed = await request(server, "GET", url, { headers: authHeaders });
      assert.equal(
        completed.status,
        302,
        `valid mock completion expected redirect 302, got ${completed.status}: ${completed.body}`
      );
      assert.equal(completed.headers.location, env.stripeSuccessUrl);
      assert.equal(selectedPayment.status, "paid", "payment should be marked paid");
      assert.equal(selectedOrder.status, "paid", "order should be marked paid");
      assert.equal(transactionCount, transactionsBeforeSuccess + 1, "completion should run one transaction");
      assert.ok(effects.some((effect) => Array.isArray(effect) && effect[0] === "transitionStage"));
      assert.ok(effects.some((effect) => Array.isArray(effect) && effect[0] === "ensureInvoice"));
      assert.ok(effects.some((effect) => Array.isArray(effect) && effect[0] === "createNotification"));
      assert.ok(effects.some((effect) => Array.isArray(effect) && effect[0] === "notifyRoles"));
      assert.ok(effects.some((effect) => Array.isArray(effect) && effect[0] === "logAudit"));

      console.log(
        "payments-mock-complete-http-test passed: 401 unauthenticated; 404 unknown session; 403 cross-customer; 409 invalid order and payment states; 404 production and Stripe-configured guards; 409 non-mock provider; 302 successful mock completion with payment/order updates."
      );
    } finally {
      await new Promise((resolve, reject) => {
        server.close((error) => (error ? reject(error) : resolve()));
      });
    }
  } finally {
    env.isProduction = origEnv.isProduction;
    env.nodeEnv = origEnv.nodeEnv;
    env.stripeSecretKey = origEnv.stripeSecretKey;
    env.onlinePaymentsEnabled = origEnv.onlinePaymentsEnabled;
    env.jwtAccessSecret = origEnv.jwtAccessSecret;

    database.query = original.query;
    database.withTransaction = original.withTransaction;
    ordersService.loadOrder = original.loadOrder;
    productionWorkflow.transitionStage = original.transitionStage;
    invoiceService.ensureInvoice = original.ensureInvoice;
    notificationService.createNotification = original.createNotification;
    notificationService.notifyRoles = original.notifyRoles;
    auditService.logAudit = original.logAudit;

    if (origCache.auth) require.cache[authMwPath] = origCache.auth;
    else delete require.cache[authMwPath];
    if (origCache.app) require.cache[appPath] = origCache.app;
    else delete require.cache[appPath];
    if (origCache.paymentsService) require.cache[paymentsServicePath] = origCache.paymentsService;
    else delete require.cache[paymentsServicePath];
  }
}

main().catch((err) => {
  console.error("payments-mock-complete-http-test failed:", err);
  process.exitCode = 1;
});
