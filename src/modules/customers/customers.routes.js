const express = require("express");
const controller = require("./customers.controller");
const validate = require("../../middlewares/validate.middleware");
const { authenticate } = require("../../middlewares/auth.middleware");
const { customerOnly } = require("../../middlewares/role.middleware");
const addressesController = require("./addresses.controller");
const {
  createAddressSchema,
  updateAddressSchema,
  addressIdParamsSchema,
} = require("./addresses.validation");
const {
  paginationQuerySchema,
  listProofsQuerySchema,
  listNotificationsQuerySchema,
  notificationIdParamsSchema,
} = require("./customers.validation");
const { listOrdersQuerySchema } = require("../orders/orders.validation");
const { listDesignsQuerySchema } = require("../designs/designs.validation");

const router = express.Router();

router.use(authenticate);

router.get("/addresses", customerOnly, addressesController.list);
router.post("/addresses", customerOnly, validate(createAddressSchema), addressesController.create);
router.patch(
  "/addresses/:id",
  customerOnly,
  validate(addressIdParamsSchema, "params"),
  validate(updateAddressSchema),
  addressesController.update
);
router.delete(
  "/addresses/:id",
  customerOnly,
  validate(addressIdParamsSchema, "params"),
  addressesController.remove
);
router.get("/dashboard", controller.dashboard);
router.get("/orders", validate(listOrdersQuerySchema, "query"), controller.orders);
router.get("/designs", validate(listDesignsQuerySchema, "query"), controller.designs);
router.get("/proofs", validate(listProofsQuerySchema, "query"), controller.proofs);
router.get("/invoices", validate(paginationQuerySchema, "query"), controller.invoices);
router.get("/notifications", validate(listNotificationsQuerySchema, "query"), controller.notifications);
router.post("/notifications/read-all", controller.readAllNotifications);
router.patch("/notifications/:id/read", validate(notificationIdParamsSchema, "params"), controller.readNotification);

module.exports = router;
