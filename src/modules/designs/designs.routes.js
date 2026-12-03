const express = require("express");
const controller = require("./designs.controller");
const validate = require("../../middlewares/validate.middleware");
const { authenticate } = require("../../middlewares/auth.middleware");
const {
  createDesignSchema,
  updateDesignSchema,
  designIdParamsSchema,
  listDesignsQuerySchema,
} = require("./designs.validation");

const router = express.Router();

router.use(authenticate);

router.get("/", validate(listDesignsQuerySchema, "query"), controller.list);
router.post("/", validate(createDesignSchema), controller.create);
router.get("/:id", validate(designIdParamsSchema, "params"), controller.getById);
router.patch("/:id", validate(designIdParamsSchema, "params"), validate(updateDesignSchema), controller.update);
router.delete("/:id", validate(designIdParamsSchema, "params"), controller.remove);
router.post("/:id/duplicate", validate(designIdParamsSchema, "params"), controller.duplicate);

module.exports = router;
