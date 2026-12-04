const express = require("express");
const controller = require("./orders.controller");
const validate = require("../../middlewares/validate.middleware");
const { authenticate } = require("../../middlewares/auth.middleware");
const {
  createOrderSchema,
  orderIdParamsSchema,
  orderItemParamsSchema,
  orderItemArtworkSchema,
  listOrdersQuerySchema,
  cancelOrderSchema,
} = require("./orders.validation");

const router = express.Router();

router.use(authenticate);

router.post("/", validate(createOrderSchema), controller.create);
router.get("/", validate(listOrdersQuerySchema, "query"), controller.list);
router.get("/:id/status", validate(orderIdParamsSchema, "params"), controller.status);
router.post("/:id/reorder", validate(orderIdParamsSchema, "params"), controller.reorder);
router.get("/:id/invoice", validate(orderIdParamsSchema, "params"), controller.invoice);
router.post("/:id/cancel", validate(orderIdParamsSchema, "params"), validate(cancelOrderSchema), controller.cancel);
router.patch(
  "/:id/items/:itemId/artwork",
  validate(orderItemParamsSchema, "params"),
  validate(orderItemArtworkSchema),
  controller.updateItemArtwork
);
router.get("/:id", validate(orderIdParamsSchema, "params"), controller.getById);

module.exports = router;
