const asyncHandler = require("../../utils/asyncHandler");
const { sendSuccess, sendCreated } = require("../../utils/response");
const { logAudit } = require("../../services/audit.service");
const service = require("./categories.service");

const list = asyncHandler(async (req, res) => {
  const categories = await service.listAdminCategories();
  return sendSuccess(res, categories);
});

const create = asyncHandler(async (req, res) => {
  const category = await service.createCategory(req.body);
  await logAudit({
    actorId: req.user.id,
    action: "category.created",
    entityType: "category",
    entityId: category.id,
    metadata: { name: category.name, slug: category.slug },
    req,
  });
  return sendCreated(res, category, { message: "Category created" });
});

const update = asyncHandler(async (req, res) => {
  const category = await service.updateCategory(req.validatedParams.id, req.body);
  await logAudit({
    actorId: req.user.id,
    action: "category.updated",
    entityType: "category",
    entityId: category.id,
    metadata: { fields: Object.keys(req.body) },
    req,
  });
  return sendSuccess(res, category, 200, { message: "Category updated" });
});

const remove = asyncHandler(async (req, res) => {
  const category = await service.deleteCategory(req.validatedParams.id);
  await logAudit({
    actorId: req.user.id,
    action: "category.deleted",
    entityType: "category",
    entityId: category.id,
    metadata: { name: category.name, slug: category.slug },
    req,
  });
  return sendSuccess(res, category, 200, { message: "Category deleted" });
});

module.exports = {
  list,
  create,
  update,
  remove,
};
