const express = require("express");
const controller = require("./payments.controller");
const validate = require("../../middlewares/validate.middleware");
const { authenticate } = require("../../middlewares/auth.middleware");
const { createCheckoutSchema, orderIdParamsSchema, mockCompleteQuerySchema } = require("./payments.validation");

const router = express.Router();

router.get("/config", authenticate, controller.config);
router.get(
  "/mock-complete",
  authenticate,
  validate(mockCompleteQuerySchema, "query"),
  controller.mockComplete
);

router.post("/create-checkout", authenticate, validate(createCheckoutSchema), controller.createCheckout);
router.get("/:orderId/receipt", authenticate, validate(orderIdParamsSchema, "params"), controller.getReceipt);
router.get("/:orderId", authenticate, validate(orderIdParamsSchema, "params"), controller.getPayment);

module.exports = router;
