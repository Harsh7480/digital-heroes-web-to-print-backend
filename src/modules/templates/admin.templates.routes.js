const express = require("express");
const controller = require("./templates.controller");
const validate = require("../../middlewares/validate.middleware");
const { authenticate } = require("../../middlewares/auth.middleware");
const { adminOnly } = require("../../middlewares/role.middleware");
const {
  templateIdParamsSchema,
  adminListTemplatesQuerySchema,
  createTemplateSchema,
  updateTemplateSchema,
} = require("./templates.validation");

const router = express.Router();

router.use(authenticate, adminOnly);

router.get("/", validate(adminListTemplatesQuerySchema, "query"), controller.adminList);
router.get("/:id", validate(templateIdParamsSchema, "params"), controller.adminGetById);
router.post("/", validate(createTemplateSchema), controller.create);
router.patch(
  "/:id",
  validate(templateIdParamsSchema, "params"),
  validate(updateTemplateSchema),
  controller.update
);
router.delete("/:id", validate(templateIdParamsSchema, "params"), controller.remove);

module.exports = router;
