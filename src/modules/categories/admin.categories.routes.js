const express = require("express");
const controller = require("./admin.categories.controller");
const validate = require("../../middlewares/validate.middleware");
const { authenticate } = require("../../middlewares/auth.middleware");
const { adminOnly } = require("../../middlewares/role.middleware");
const {
  categoryIdParamsSchema,
  categoryInputSchema,
  updateCategorySchema,
} = require("./admin.categories.validation");

const router = express.Router();

router.use(authenticate, adminOnly);

router.get("/", controller.list);
router.post("/", validate(categoryInputSchema), controller.create);
router.patch(
  "/:id",
  validate(categoryIdParamsSchema, "params"),
  validate(updateCategorySchema),
  controller.update
);
router.delete("/:id", validate(categoryIdParamsSchema, "params"), controller.remove);

module.exports = router;
