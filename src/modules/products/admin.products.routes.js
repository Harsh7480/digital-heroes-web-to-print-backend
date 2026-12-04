const express = require("express");
const controller = require("./products.controller");
const validate = require("../../middlewares/validate.middleware");
const { authenticate } = require("../../middlewares/auth.middleware");
const { adminOnly } = require("../../middlewares/role.middleware");
const {
  listProductsQuerySchema,
  productIdParamsSchema,
  createProductSchema,
  updateProductSchema,
  addOptionsSchema,
  productOptionParamsSchema,
  updateProductOptionSchema,
  printSpecificationSchema,
} = require("./products.validation");

const router = express.Router();

router.use(authenticate, adminOnly);

router.get("/", validate(listProductsQuerySchema, "query"), controller.adminList);
router.get("/summary", controller.adminSummary);
router.get("/:id/options", validate(productIdParamsSchema, "params"), controller.adminListOptions);
router.patch(
  "/:id/options/:optionId",
  validate(productOptionParamsSchema, "params"),
  validate(updateProductOptionSchema),
  controller.updateOption
);
router.delete(
  "/:id/options/:optionId",
  validate(productOptionParamsSchema, "params"),
  controller.deleteOption
);
router.get("/:id", validate(productIdParamsSchema, "params"), controller.adminGetById);
router.post("/", validate(createProductSchema), controller.create);
router.patch("/:id", validate(productIdParamsSchema, "params"), validate(updateProductSchema), controller.update);
router.get(
  "/:id/print-specifications",
  validate(productIdParamsSchema, "params"),
  controller.getPrintSpecifications
);
router.put(
  "/:id/print-specifications",
  validate(productIdParamsSchema, "params"),
  validate(printSpecificationSchema),
  controller.setPrintSpecification
);
router.delete("/:id", validate(productIdParamsSchema, "params"), controller.archive);
router.post("/:id/options", validate(productIdParamsSchema, "params"), validate(addOptionsSchema), controller.addOptions);

module.exports = router;
