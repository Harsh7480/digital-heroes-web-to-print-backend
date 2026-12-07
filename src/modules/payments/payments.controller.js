const asyncHandler = require("../../utils/asyncHandler");
const { sendSuccess, sendCreated } = require("../../utils/response");
const env = require("../../config/env");
const ApiError = require("../../utils/ApiError");
const service = require("./payments.service");

const config = asyncHandler(async (req, res) => {
  const stripeConfigured = Boolean(env.stripeSecretKey);
  return sendSuccess(res, {
    onlineEnabled: env.onlinePaymentsEnabled,
    stripeConfigured,
    mockAvailable: !env.isProduction && !stripeConfigured,
    provider: !env.onlinePaymentsEnabled
      ? null
      : stripeConfigured
        ? "stripe"
        : env.isProduction
          ? null
          : "mock",
  });
});

const createCheckout = asyncHandler(async (req, res) => {
  const result = await service.createCheckout(req.body.orderId, req.user.id, req.user.role);
  return sendCreated(res, result, { message: result.mock ? "Mock checkout created" : "Checkout session created" });
});

const getPayment = asyncHandler(async (req, res) => {
  const result = await service.getPaymentByOrder(req.validatedParams.orderId, req.user.id, req.user.role);
  return sendSuccess(res, result);
});

const getReceipt = asyncHandler(async (req, res) => {
  const result = await service.getReceipt(req.validatedParams.orderId, req.user.id, req.user.role);
  return sendSuccess(res, result);
});

const webhook = asyncHandler(async (req, res) => {
  const signature = req.headers["stripe-signature"];
  if (!signature) throw ApiError.badRequest("Missing stripe-signature header");
  const result = await service.handleWebhook(req.body, signature);
  return res.status(200).json(result);
});

const mockComplete = asyncHandler(async (req, res) => {
  if (env.isProduction) throw ApiError.notFound("Mock checkout is not available");
  if (env.stripeSecretKey) throw ApiError.notFound("Mock checkout is not available");
  await service.completeMockPayment(req.validatedQuery.session_id, req.user.id, req.user.role);
  return res.redirect(env.stripeSuccessUrl);
});

module.exports = {
  config,
  createCheckout,
  getPayment,
  getReceipt,
  webhook,
  mockComplete,
};
