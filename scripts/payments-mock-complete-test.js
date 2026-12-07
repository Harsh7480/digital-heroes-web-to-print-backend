process.env.NODE_ENV = process.env.NODE_ENV || "test";

const assert = require("node:assert/strict");

async function main() {
  const env = require("../src/config/env");
  const database = require("../src/config/database");
  const ordersService = require("../src/modules/orders/orders.service");

  const origEnv = {
    isProduction: env.isProduction,
    nodeEnv: env.nodeEnv,
    stripeSecretKey: env.stripeSecretKey,
    onlinePaymentsEnabled: env.onlinePaymentsEnabled,
  };
  const origQuery = database.query;
  const origLoadOrder = ordersService.loadOrder;
  const origCanAccess = ordersService.canAccessOrder;

  const paymentsServicePath = require.resolve("../src/modules/payments/payments.service");

  try {
    function loadSvc() {
      delete require.cache[paymentsServicePath];
      return require("../src/modules/payments/payments.service");
    }

    env.isProduction = true;
    env.nodeEnv = "production";
    env.stripeSecretKey = "";
    {
      const svc = loadSvc();
      try {
        await svc.completeMockPayment("mock_sess_1", "user-1", "customer");
        assert.fail("expected 404");
      } catch (e) {
        assert.equal(e.statusCode, 404);
      }
    }

    env.isProduction = false;
    env.nodeEnv = "test";
    env.stripeSecretKey = "sk_test_fake";
    {
      const svc = loadSvc();
      try {
        await svc.completeMockPayment("mock_sess_1", "user-1", "customer");
        assert.fail("expected 404");
      } catch (e) {
        assert.equal(e.statusCode, 404);
      }
    }

    env.stripeSecretKey = "";
    env.onlinePaymentsEnabled = false;

    const paymentRow = {
      id: "p1",
      order_id: "o1",
      provider: "mock",
      provider_session_id: "mock_sess_ok",
      status: "pending",
      amount: 100,
      currency: "INR",
    };

    // Wrong owner -> 403
    database.query = async (sql) => {
      const s = String(sql);
      if (s.includes("provider_session_id")) return { rows: [{ ...paymentRow }] };
      return { rows: [] };
    };
    ordersService.loadOrder = async () => ({
      id: "o1",
      user_id: "user-2",
      status: "pending_payment",
      order_number: "DH-TEST-000001",
      total: 100,
      currency: "INR",
    });
    ordersService.canAccessOrder = (order, uid, role) => role === "admin" || order.user_id === uid;
    {
      const svc = loadSvc();
      try {
        await svc.completeMockPayment("mock_sess_ok", "user-1", "customer");
        assert.fail("expected 403");
      } catch (e) {
        assert.equal(e.statusCode, 403, e.message || String(e));
      }
    }

    // Order not pending_payment -> 409
    database.query = async (sql) => {
      const s = String(sql);
      if (s.includes("provider_session_id")) return { rows: [{ ...paymentRow }] };
      return { rows: [] };
    };
    ordersService.loadOrder = async () => ({
      id: "o1",
      user_id: "user-1",
      status: "paid",
      order_number: "DH-TEST-000001",
      total: 100,
      currency: "INR",
    });
    {
      const svc = loadSvc();
      try {
        await svc.completeMockPayment("mock_sess_ok", "user-1", "customer");
        assert.fail("expected 409");
      } catch (e) {
        assert.equal(e.statusCode, 409, e.message || String(e));
      }
    }

    // Payment not pending -> 409
    database.query = async (sql) => {
      const s = String(sql);
      if (s.includes("provider_session_id")) return { rows: [{ ...paymentRow, status: "paid" }] };
      return { rows: [] };
    };
    ordersService.loadOrder = async () => ({
      id: "o1",
      user_id: "user-1",
      status: "pending_payment",
      order_number: "DH-TEST-000001",
      total: 100,
      currency: "INR",
    });
    {
      const svc = loadSvc();
      try {
        await svc.completeMockPayment("mock_sess_ok", "user-1", "customer");
        assert.fail("expected 409");
      } catch (e) {
        assert.equal(e.statusCode, 409, e.message || String(e));
      }
    }

    // Non-mock provider -> 409
    database.query = async (sql) => {
      const s = String(sql);
      if (s.includes("provider_session_id")) return { rows: [{ ...paymentRow, provider: "stripe" }] };
      return { rows: [] };
    };
    {
      const svc = loadSvc();
      try {
        await svc.completeMockPayment("mock_sess_ok", "user-1", "customer");
        assert.fail("expected 409");
      } catch (e) {
        assert.equal(e.statusCode, 409, e.message || String(e));
      }
    }

    // Missing session -> 404
    database.query = async (sql) => {
      const s = String(sql);
      if (s.includes("provider_session_id")) return { rows: [] };
      return { rows: [] };
    };
    {
      const svc = loadSvc();
      try {
        await svc.completeMockPayment("missing_sess", "user-1", "customer");
        assert.fail("expected 404");
      } catch (e) {
        assert.equal(e.statusCode, 404, e.message || String(e));
      }
    }

    console.log("payments-mock-complete-test passed (service-level): env guards (prod/stripe), missing session 404, wrong owner 403, bad order/payment state 409, non-mock provider 409.");
  } finally {
    env.isProduction = origEnv.isProduction;
    env.nodeEnv = origEnv.nodeEnv;
    env.stripeSecretKey = origEnv.stripeSecretKey;
    env.onlinePaymentsEnabled = origEnv.onlinePaymentsEnabled;
    database.query = origQuery;
    ordersService.loadOrder = origLoadOrder;
    ordersService.canAccessOrder = origCanAccess;
    delete require.cache[paymentsServicePath];
  }
}

main().catch((err) => {
  console.error("payments-mock-complete-test failed:", err);
  process.exitCode = 1;
});
