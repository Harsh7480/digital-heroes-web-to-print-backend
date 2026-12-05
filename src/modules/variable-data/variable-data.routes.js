const express = require("express");
const controller = require("./variable-data.controller");
const validate = require("../../middlewares/validate.middleware");
const { authenticate } = require("../../middlewares/auth.middleware");
const { internalOnly } = require("../../middlewares/role.middleware");
const { csvUpload } = require("../../middlewares/upload.middleware");
const {
  uploadCsvSchema,
  validateJobSchema,
  generateJobSchema,
  jobIdParamsSchema,
  previewQuerySchema,
} = require("./variable-data.validation");

const router = express.Router();

router.use(authenticate);

router.get("/", controller.listJobs);
router.post(
  "/upload",
  csvUpload.single("file"),
  validate(uploadCsvSchema),
  controller.uploadCsv
);
router.post(
  "/:id/validate",
  validate(jobIdParamsSchema, "params"),
  validate(validateJobSchema),
  controller.validateJob
);
router.get(
  "/:id/preview",
  validate(jobIdParamsSchema, "params"),
  validate(previewQuerySchema, "query"),
  controller.getPreview
);
router.post(
  "/:id/generate",
  internalOnly,
  validate(jobIdParamsSchema, "params"),
  validate(generateJobSchema),
  controller.generate
);
router.get("/:id/status", validate(jobIdParamsSchema, "params"), controller.getStatus);
router.get("/:id/files", internalOnly, validate(jobIdParamsSchema, "params"), controller.getFiles);

module.exports = router;
