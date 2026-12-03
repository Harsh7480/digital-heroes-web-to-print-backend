const express = require("express");
const controller = require("./payments.controller");
const validate = require("../../middlewares/validate.middleware");
const { authenticate } = require("../../middlewares/auth.middleware");
const { createCheckoutSchema, orderIdParamsSchema, mockCompleteQuerySchema } = require("./payments.validation");

const router = express.Router();

router.get(
  "/mock-complete",
  validate(mockCompleteQuerySchema, "query"),
  controller.mockComplete
);

router.use(authenticate);

router.post("/create-checkout", validate(createCheckoutSchema), controller.createCheckout);
router.get("/:orderId/receipt", validate(orderIdParamsSchema, "params"), controller.getReceipt);
router.get("/:orderId", validate(orderIdParamsSchema, "params"), controller.getPayment);

module.exports = router;
