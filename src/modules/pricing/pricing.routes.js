const express = require("express");
const controller = require("./pricing.controller");
const validate = require("../../middlewares/validate.middleware");
const { calculateSchema, cartQuoteSchema, productIdParamsSchema } = require("./pricing.validation");

const router = express.Router();

router.post("/calculate", validate(calculateSchema), controller.calculate);
router.post("/cart", validate(cartQuoteSchema), controller.cart);
router.get("/rules/:productId", validate(productIdParamsSchema, "params"), controller.rules);
router.get("/discounts/:productId", validate(productIdParamsSchema, "params"), controller.discounts);

module.exports = router;
