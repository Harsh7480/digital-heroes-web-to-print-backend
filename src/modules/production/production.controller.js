const asyncHandler = require("../../utils/asyncHandler");
const { sendSuccess } = require("../../utils/response");
const { logAudit } = require("../../services/audit.service");
const service = require("./production.service");

const listJobs = asyncHandler(async (req, res) => {
  const result = await service.listJobs(req.validatedQuery);
  return sendSuccess(res, result.jobs, 200, result.meta);
});

const getJob = asyncHandler(async (req, res) => {
  const job = await service.getJob(req.validatedParams.id);
  return sendSuccess(res, job);
});

const updateJobStatus = asyncHandler(async (req, res) => {
  const job = await service.updateJobStatus(req.validatedParams.id, req.body, req.user.id);
  await logAudit({
    actorId: req.user.id,
    action: "production.job_updated",
    entityType: "production_job",
    entityId: job.id,
    metadata: { stage: job.stage, status: job.status, fields: Object.keys(req.body) },
    req,
  });
  return sendSuccess(res, job, 200, { message: "Production job updated" });
});

const getJobFiles = asyncHandler(async (req, res) => {
  const files = await service.getJobFiles(req.validatedParams.id);
  return sendSuccess(res, files);
});

const getJobHistory = asyncHandler(async (req, res) => {
  const history = await service.getJobHistory(req.validatedParams.id);
  return sendSuccess(res, history);
});

const getArchive = asyncHandler(async (req, res) => {
  const result = await service.getArchive(req.validatedQuery);
  return sendSuccess(res, result.jobs, 200, result.meta);
});

module.exports = {
  listJobs,
  getJob,
  updateJobStatus,
  getJobFiles,
  getJobHistory,
  getArchive,
};
