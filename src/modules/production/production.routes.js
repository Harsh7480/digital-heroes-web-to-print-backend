const express = require("express");
const controller = require("./production.controller");
const validate = require("../../middlewares/validate.middleware");
const { authenticate } = require("../../middlewares/auth.middleware");
const { adminOnly, internalOnly } = require("../../middlewares/role.middleware");
const {
  jobIdParamsSchema,
  listJobsQuerySchema,
  updateJobStatusSchema,
} = require("./production.validation");

const router = express.Router();

router.use(authenticate, internalOnly);

router.get("/jobs", validate(listJobsQuerySchema, "query"), controller.listJobs);
router.get("/jobs/:id/files", validate(jobIdParamsSchema, "params"), controller.getJobFiles);
router.get("/jobs/:id/history", validate(jobIdParamsSchema, "params"), controller.getJobHistory);
router.patch(
  "/jobs/:id/status",
  adminOnly,
  validate(jobIdParamsSchema, "params"),
  validate(updateJobStatusSchema),
  controller.updateJobStatus
);
router.get("/jobs/:id", validate(jobIdParamsSchema, "params"), controller.getJob);
router.get("/archive", validate(listJobsQuerySchema, "query"), controller.getArchive);

module.exports = router;
