const asyncHandler = require("../../utils/asyncHandler");
const { sendSuccess, sendCreated } = require("../../utils/response");
const { logAudit } = require("../../services/audit.service");
const { sanitizeFileName } = require("../../utils/file");
const service = require("./production-files.service");

const generate = asyncHandler(async (req, res) => {
  const result = await service.generateFiles(
    req.validatedParams.orderId,
    req.body,
    req.user.id,
    req.user.role
  );
  await logAudit({
    actorId: req.user.id,
    action: "production_files.generated",
    entityType: "production_file",
    entityId: result.orderId,
    metadata: { orderNumber: result.orderNumber, generated: result.generated, force: req.body.force },
    req,
  });
  return sendCreated(res, result, { message: "Production files generated" });
});

const listByOrder = asyncHandler(async (req, res) => {
  const files = await service.listFiles(
    req.validatedParams.orderId,
    req.validatedQuery,
    req.user.id,
    req.user.role
  );
  return sendSuccess(res, files);
});

const getStatus = asyncHandler(async (req, res) => {
  const status = await service.getGenerationStatus(
    req.validatedParams.orderId,
    req.user.id,
    req.user.role
  );
  return sendSuccess(res, status);
});

const download = asyncHandler(async (req, res) => {
  const { file, buffer } = await service.getDownload(
    req.validatedParams.fileId,
    req.user.id,
    req.user.role
  );
  const fileName = sanitizeFileName(file.file_name || "production-file");
  res.setHeader("Content-Type", file.file_type === "pdf" ? "application/pdf" : "image/png");
  res.setHeader("Content-Length", buffer.length);
  res.setHeader("Content-Disposition", `attachment; filename="${fileName}"`);
  res.setHeader("Cache-Control", "private, no-store");
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Content-Security-Policy", "default-src 'none'; sandbox");
  return res.send(buffer);
});

module.exports = {
  generate,
  listByOrder,
  getStatus,
  download,
};
