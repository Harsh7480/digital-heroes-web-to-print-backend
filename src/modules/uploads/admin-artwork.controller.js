const asyncHandler = require("../../utils/asyncHandler");
const { sendSuccess } = require("../../utils/response");
const { logAudit } = require("../../services/audit.service");
const service = require("./uploads.service");

const list = asyncHandler(async (req, res) => {
  const result = await service.listUploads(req.user.id, req.user.role, {
    ...req.validatedQuery,
    kind: "artwork",
  });
  return sendSuccess(res, result.uploads, 200, result.meta);
});

const review = asyncHandler(async (req, res) => {
  const upload = await service.reviewArtwork(req.validatedParams.id, req.body, req.user.id);
  await logAudit({
    actorId: req.user.id,
    action: "artwork.review_updated",
    entityType: "upload",
    entityId: upload.id,
    metadata: {
      reviewStatus: req.body.reviewStatus,
      reviewNotes: req.body.reviewNotes || null,
    },
    req,
  });
  return sendSuccess(res, upload, 200, { message: "Artwork review updated" });
});

module.exports = {
  list,
  review,
};
