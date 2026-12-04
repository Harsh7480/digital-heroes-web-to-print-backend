const express = require("express");
const controller = require("./reports.controller");
const validate = require("../../middlewares/validate.middleware");
const { authenticate } = require("../../middlewares/auth.middleware");
const { adminOnly } = require("../../middlewares/role.middleware");
const {
  reportQuerySchema,
  revenueQuerySchema,
  ordersQuerySchema,
  productsQuerySchema,
} = require("./reports.validation");

const router = express.Router();

router.use(authenticate, adminOnly);

router.get("/overview", validate(reportQuerySchema, "query"), controller.overview);
router.get("/revenue", validate(revenueQuerySchema, "query"), controller.revenue);
router.get("/orders", validate(ordersQuerySchema, "query"), controller.orders);
router.get("/products", validate(productsQuerySchema, "query"), controller.products);

module.exports = router;
