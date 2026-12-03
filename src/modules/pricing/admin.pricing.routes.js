const express = require("express");
const controller = require("./pricing.controller");
const validate = require("../../middlewares/validate.middleware");
const { authenticate } = require("../../middlewares/auth.middleware");
const { adminOnly } = require("../../middlewares/role.middleware");
const {
  listRulesQuerySchema,
  ruleInputSchema,
  updateRuleSchema,
  ruleParamsSchema,
} = require("./pricing.validation");

const router = express.Router();

router.use(authenticate, adminOnly);

router.get("/rules", validate(listRulesQuerySchema, "query"), controller.adminListRules);
router.post("/rules", validate(ruleInputSchema), controller.adminCreateRule);
router.patch("/rules/:ruleId", validate(ruleParamsSchema, "params"), validate(updateRuleSchema), controller.adminUpdateRule);
router.delete("/rules/:ruleId", validate(ruleParamsSchema, "params"), controller.adminDeleteRule);

module.exports = router;
