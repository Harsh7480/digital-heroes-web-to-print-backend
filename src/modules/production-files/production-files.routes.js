const express = require("express");
const controller = require("./production-files.controller");
const validate = require("../../middlewares/validate.middleware");
const { authenticate } = require("../../middlewares/auth.middleware");
const { internalOnly } = require("../../middlewares/role.middleware");
const {
  orderIdParamsSchema,
  fileIdParamsSchema,
  generateFilesSchema,
  listFilesQuerySchema,
} = require("./production-files.validation");

const router = express.Router();

router.use(authenticate);

router.post(
  "/generate/:orderId",
  internalOnly,
  validate(orderIdParamsSchema, "params"),
  validate(generateFilesSchema),
  controller.generate
);
router.get("/order/:orderId/status", internalOnly, validate(orderIdParamsSchema, "params"), controller.getStatus);
router.get(
  "/order/:orderId",
  internalOnly,
  validate(orderIdParamsSchema, "params"),
  validate(listFilesQuerySchema, "query"),
  controller.listByOrder
);
router.get("/:fileId/download", internalOnly, validate(fileIdParamsSchema, "params"), controller.download);

module.exports = router;
