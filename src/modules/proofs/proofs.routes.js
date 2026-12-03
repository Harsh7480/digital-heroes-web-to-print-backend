const express = require("express");
const controller = require("./proofs.controller");
const validate = require("../../middlewares/validate.middleware");
const { authenticate } = require("../../middlewares/auth.middleware");
const {
  submitProofSchema,
  approveProofSchema,
  requestChangesSchema,
  proofIdParamsSchema,
  orderIdParamsSchema,
} = require("./proofs.validation");

const router = express.Router();

router.use(authenticate);

router.post("/", validate(submitProofSchema), controller.submit);
router.get("/order/:orderId", validate(orderIdParamsSchema, "params"), controller.listByOrder);
router.get("/:id/versions", validate(proofIdParamsSchema, "params"), controller.versions);
router.get("/:id", validate(proofIdParamsSchema, "params"), controller.getById);
router.post("/:id/approve", validate(proofIdParamsSchema, "params"), validate(approveProofSchema), controller.approve);
router.post(
  "/:id/request-changes",
  validate(proofIdParamsSchema, "params"),
  validate(requestChangesSchema),
  controller.requestChanges
);

module.exports = router;
