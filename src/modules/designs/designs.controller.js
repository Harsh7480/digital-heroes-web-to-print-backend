const asyncHandler = require("../../utils/asyncHandler");
const { sendSuccess, sendCreated } = require("../../utils/response");
const { logAudit } = require("../../services/audit.service");
const service = require("./designs.service");

const list = asyncHandler(async (req, res) => {
  const result = await service.listDesigns(req.user.id, req.validatedQuery);
  return sendSuccess(res, result.designs, 200, result.meta);
});

const getById = asyncHandler(async (req, res) => {
  const design = await service.getDesign(req.validatedParams.id, req.user.id, req.user.role);
  return sendSuccess(res, design);
});

const create = asyncHandler(async (req, res) => {
  const design = await service.createDesign(req.user.id, req.body);
  await logAudit({
    actorId: req.user.id,
    action: "design.created",
    entityType: "design",
    entityId: design.id,
    metadata: { name: design.name, productId: design.productId },
    req,
  });
  return sendCreated(res, design, { message: "Design saved" });
});

const update = asyncHandler(async (req, res) => {
  const design = await service.updateDesign(req.validatedParams.id, req.user.id, req.user.role, req.body);
  await logAudit({
    actorId: req.user.id,
    action: "design.updated",
    entityType: "design",
    entityId: design.id,
    metadata: { version: design.version },
    req,
  });
  return sendSuccess(res, design, 200, { message: "Design updated" });
});

const remove = asyncHandler(async (req, res) => {
  const result = await service.deleteDesign(req.validatedParams.id, req.user.id, req.user.role);
  await logAudit({
    actorId: req.user.id,
    action: "design.deleted",
    entityType: "design",
    entityId: result.id,
    req,
  });
  return sendSuccess(res, result, 200, { message: "Design deleted" });
});

const duplicate = asyncHandler(async (req, res) => {
  const design = await service.duplicateDesign(req.validatedParams.id, req.user.id, req.user.role);
  await logAudit({
    actorId: req.user.id,
    action: "design.duplicated",
    entityType: "design",
    entityId: design.id,
    metadata: { sourceId: req.validatedParams.id },
    req,
  });
  return sendCreated(res, design, { message: "Design duplicated" });
});

module.exports = {
  list,
  getById,
  create,
  update,
  remove,
  duplicate,
};
