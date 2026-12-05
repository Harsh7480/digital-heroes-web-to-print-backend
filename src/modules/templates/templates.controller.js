const asyncHandler = require("../../utils/asyncHandler");
const { sendSuccess, sendCreated } = require("../../utils/response");
const { logAudit } = require("../../services/audit.service");
const service = require("./templates.service");

const adminList = asyncHandler(async (req, res) => {
  return sendSuccess(res, await service.listAdminTemplates(req.validatedQuery));
});

const adminGetById = asyncHandler(async (req, res) => {
  return sendSuccess(res, await service.getAdminTemplate(req.validatedParams.id));
});

const create = asyncHandler(async (req, res) => {
  const template = await service.createTemplate(req.user.id, req.body);
  await logAudit({
    actorId: req.user.id,
    action: "template.created",
    entityType: "design_template",
    entityId: template.id,
    metadata: { name: template.name, productId: template.productId },
    req,
  });
  return sendCreated(res, template, { message: "Template created" });
});

const update = asyncHandler(async (req, res) => {
  const template = await service.updateTemplate(req.validatedParams.id, req.body);
  await logAudit({
    actorId: req.user.id,
    action: "template.updated",
    entityType: "design_template",
    entityId: template.id,
    metadata: { fields: Object.keys(req.body) },
    req,
  });
  return sendSuccess(res, template, 200, { message: "Template updated" });
});

const remove = asyncHandler(async (req, res) => {
  const result = await service.deleteTemplate(req.validatedParams.id);
  await logAudit({
    actorId: req.user.id,
    action: "template.deleted",
    entityType: "design_template",
    entityId: result.id,
    req,
  });
  return sendSuccess(res, result);
});

const availableList = asyncHandler(async (req, res) => {
  res.set("Cache-Control", "no-store");
  return sendSuccess(
    res,
    await service.listAvailableTemplates(req.validatedQuery.productId)
  );
});

const createDesignFromTemplate = asyncHandler(async (req, res) => {
  const design = await service.createDesignFromTemplate(
    req.user.id,
    req.validatedParams.id,
    req.body.name
  );
  return sendCreated(res, design, { message: "Design created from template" });
});

module.exports = {
  adminList,
  adminGetById,
  create,
  update,
  remove,
  availableList,
  createDesignFromTemplate,
};
