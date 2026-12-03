const express = require("express");
const controller = require("./orders.controller");
const validate = require("../../middlewares/validate.middleware");
const { authenticate } = require("../../middlewares/auth.middleware");
const { adminOnly } = require("../../middlewares/role.middleware");
const {
  orderIdParamsSchema,
  adminListOrdersQuerySchema,
  updateOrderStatusSchema,
} = require("./orders.validation");

const router = express.Router();

router.use(authenticate, adminOnly);

router.get("/", validate(adminListOrdersQuerySchema, "query"), controller.adminList);
router.get("/search", validate(adminListOrdersQuerySchema, "query"), controller.adminSearch);
router.get("/:id", validate(orderIdParamsSchema, "params"), controller.adminGetById);
router.patch(
  "/:id/status",
  validate(orderIdParamsSchema, "params"),
  validate(updateOrderStatusSchema),
  controller.adminUpdateStatus
);

module.exports = router;
