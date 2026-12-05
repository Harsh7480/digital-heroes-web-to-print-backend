const express = require("express");
const controller = require("./templates.controller");
const validate = require("../../middlewares/validate.middleware");
const { authenticate } = require("../../middlewares/auth.middleware");
const { customerOnly } = require("../../middlewares/role.middleware");
const {
  templateIdParamsSchema,
  availableTemplatesQuerySchema,
  createDesignFromTemplateSchema,
} = require("./templates.validation");

const router = express.Router();

router.use(authenticate, customerOnly);

router.get("/", validate(availableTemplatesQuerySchema, "query"), controller.availableList);
router.post(
  "/:id/designs",
  validate(templateIdParamsSchema, "params"),
  validate(createDesignFromTemplateSchema),
  controller.createDesignFromTemplate
);

module.exports = router;
