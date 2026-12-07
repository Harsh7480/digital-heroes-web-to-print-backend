const asyncHandler = require("../../utils/asyncHandler");
const { sendSuccess, sendCreated } = require("../../utils/response");
const { logAudit } = require("../../services/audit.service");
const service = require("./pricing.service");

const calculate = asyncHandler(async (req, res) => {
  const result = await service.calculatePrice(req.body);
  return sendSuccess(res, result);
});

const cart = asyncHandler(async (req, res) => {
  const result = await service.calculateCartQuote(req.body.items);
  return sendSuccess(res, result);
});

const rules = asyncHandler(async (req, res) => {
  const result = await service.getPricingRules(req.validatedParams.productId);
  return sendSuccess(res, result);
});

const discounts = asyncHandler(async (req, res) => {
  const result = await service.getDiscounts(req.validatedParams.productId);
  return sendSuccess(res, result);
});

const adminListRules = asyncHandler(async (req, res) => {
  const result = await service.listAllRules(req.validatedQuery);
  return sendSuccess(res, result);
});

const adminCreateRule = asyncHandler(async (req, res) => {
  const rule = await service.createRule(req.body);
  await logAudit({
    actorId: req.user.id,
    action: "pricing.rule_created",
    entityType: "pricing_rule",
    entityId: rule.id,
    metadata: { name: rule.name, productId: rule.productId },
    req,
  });
  return sendCreated(res, rule, { message: "Pricing rule created" });
});

const adminUpdateRule = asyncHandler(async (req, res) => {
  const rule = await service.updateRule(req.validatedParams.ruleId, req.body);
  await logAudit({
    actorId: req.user.id,
    action: "pricing.rule_updated",
    entityType: "pricing_rule",
    entityId: rule.id,
    metadata: { fields: Object.keys(req.body) },
    req,
  });
  return sendSuccess(res, rule, 200, { message: "Pricing rule updated" });
});

const adminDeleteRule = asyncHandler(async (req, res) => {
  const result = await service.deleteRule(req.validatedParams.ruleId);
  await logAudit({
    actorId: req.user.id,
    action: "pricing.rule_deleted",
    entityType: "pricing_rule",
    entityId: result.id,
    req,
  });
  return sendSuccess(res, result, 200, { message: "Pricing rule deleted" });
});

module.exports = {
  calculate,
  cart,
  rules,
  discounts,
  adminListRules,
  adminCreateRule,
  adminUpdateRule,
  adminDeleteRule,
};
