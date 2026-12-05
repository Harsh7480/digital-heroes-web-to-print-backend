const asyncHandler = require("../../utils/asyncHandler");
const { sendSuccess, sendCreated } = require("../../utils/response");
const { logAudit } = require("../../services/audit.service");
const service = require("./uploads.service");

function firstFile(req) {
  return req.files?.[0] || req.file || null;
}

function uploadHandler(kind) {
  return asyncHandler(async (req, res) => {
    const file = firstFile(req);
    const designId = req.body?.designId || null;
    const upload = await service.saveUpload({ userId: req.user.id, kind, file, designId, req });
    await logAudit({
      actorId: req.user.id,
      action: `upload.${kind}_created`,
      entityType: "upload",
      entityId: upload.id,
      metadata: { originalName: upload.originalName, sizeBytes: upload.sizeBytes },
      req,
    });
    return sendCreated(res, upload, { message: "File uploaded" });
  });
}

const uploadArtwork = uploadHandler("artwork");
const uploadLogo = uploadHandler("logo");
const uploadImages = uploadHandler("image");

const list = asyncHandler(async (req, res) => {
  const result = await service.listUploads(req.user.id, req.user.role, req.validatedQuery);
  return sendSuccess(res, result.uploads, 200, result.meta);
});

const getInfo = asyncHandler(async (req, res) => {
  const upload = await service.getUpload(req.validatedParams.id, req.user.id, req.user.role);
  return sendSuccess(res, upload);
});

const reviewHistory = asyncHandler(async (req, res) => {
  const result = await service.getReviewHistory(req.validatedParams.id, req.user.id, req.user.role);
  return sendSuccess(res, result);
});

const download = asyncHandler(async (req, res) => {
  const result = await service.getDownload(req.validatedParams.id, req.user.id, req.user.role);
  if (result.signedUrl) return res.redirect(result.signedUrl);
  return res.download(result.absolutePath, result.fileName);
});

const remove = asyncHandler(async (req, res) => {
  const result = await service.removeUpload(req.validatedParams.id, req.user.id, req.user.role);
  await logAudit({
    actorId: req.user.id,
    action: "upload.deleted",
    entityType: "upload",
    entityId: result.id,
    req,
  });
  return sendSuccess(res, result, 200, { message: "Upload deleted" });
});

module.exports = {
  uploadArtwork,
  uploadLogo,
  uploadImages,
  list,
  getInfo,
  reviewHistory,
  download,
  remove,
};
