const asyncHandler = require("../../utils/asyncHandler");
const { sendSuccess, sendCreated } = require("../../utils/response");
const { logAudit } = require("../../services/audit.service");
const service = require("./variable-data.service");

const listJobs = asyncHandler(async (req, res) => {
  const jobs = await service.listJobs(req.user.id, req.user.role);
  return sendSuccess(res, jobs);
});

const uploadCsv = asyncHandler(async (req, res) => {
  const result = await service.uploadCsv(req.user.id, req.file, req.body);
  await logAudit({
    actorId: req.user.id,
    action: "variable_data.uploaded",
    entityType: "variable_data_job",
    entityId: result.job.id,
    metadata: { fileName: req.file.originalname, rowCount: result.job.totalRows },
    req,
  });
  return sendCreated(res, result, { message: "CSV uploaded" });
});

const validateJob = asyncHandler(async (req, res) => {
  const result = await service.validateJob(req.validatedParams.id, req.user.id, req.user.role, req.body);
  return sendSuccess(res, result);
});

const getPreview = asyncHandler(async (req, res) => {
  const result = await service.getPreview(
    req.validatedParams.id,
    req.user.id,
    req.user.role,
    req.validatedQuery.limit
  );
  return sendSuccess(res, result);
});

const generate = asyncHandler(async (req, res) => {
  const job = await service.generateJob(req.validatedParams.id, req.user.id, req.user.role, req.body);
  await logAudit({
    actorId: req.user.id,
    action: "variable_data.generate_started",
    entityType: "variable_data_job",
    entityId: job.id,
    metadata: { totalRows: job.totalRows },
    req,
  });
  return sendSuccess(res, job, 202, { message: "Variable data generation started" });
});

const getStatus = asyncHandler(async (req, res) => {
  const result = await service.getStatus(req.validatedParams.id, req.user.id, req.user.role);
  return sendSuccess(res, result);
});

const getFiles = asyncHandler(async (req, res) => {
  const result = await service.getFiles(req.validatedParams.id, req.user.id, req.user.role);
  return sendSuccess(res, result);
});

module.exports = {
  listJobs,
  uploadCsv,
  validateJob,
  getPreview,
  generate,
  getStatus,
  getFiles,
};
