const asyncHandler = require("../../utils/asyncHandler");
const { sendSuccess, sendCreated } = require("../../utils/response");
const { logAudit } = require("../../services/audit.service");
const categoriesService = require("../categories/categories.service");
const service = require("./products.service");

const list = asyncHandler(async (req, res) => {
  const result = await service.listProducts({ ...req.validatedQuery, includeInactive: false });
  return sendSuccess(res, result.products, 200, result.meta);
});

const categories = asyncHandler(async (req, res) => {
  const result = await categoriesService.listCategories();
  return sendSuccess(res, result);
});

const getById = asyncHandler(async (req, res) => {
  const product = await service.getProductById(req.validatedParams.id, false);
  return sendSuccess(res, product);
});

const getOptions = asyncHandler(async (req, res) => {
  const product = await service.getProductById(req.validatedParams.id, false);
  return sendSuccess(res, {
    productId: product.id,
    options: product.options,
    sizes: product.sizes,
    stocks: product.stocks,
    finishes: product.finishes,
    turnaround: product.turnaround,
    orientations: product.orientations,
  });
});

const getBySlug = asyncHandler(async (req, res) => {
  const product = await service.getProductBySlug(req.validatedParams.slug);
  return sendSuccess(res, product);
});

const adminList = asyncHandler(async (req, res) => {
  const result = await service.listProducts({ ...req.validatedQuery, includeInactive: true });
  return sendSuccess(res, result.products, 200, result.meta);
});

const adminGetById = asyncHandler(async (req, res) => {
  const product = await service.getProductById(req.validatedParams.id, true);
  return sendSuccess(res, product);
});

const create = asyncHandler(async (req, res) => {
  const product = await service.createProduct(req.body, req.user.id);
  await logAudit({
    actorId: req.user.id,
    action: "product.created",
    entityType: "product",
    entityId: product.id,
    metadata: { name: product.name, slug: product.slug },
    req,
  });
  return sendCreated(res, product, { message: "Product created" });
});

const update = asyncHandler(async (req, res) => {
  const product = await service.updateProduct(req.validatedParams.id, req.body, req.user.id);
  await logAudit({
    actorId: req.user.id,
    action: "product.updated",
    entityType: "product",
    entityId: product.id,
    metadata: { fields: Object.keys(req.body) },
    req,
  });
  return sendSuccess(res, product, 200, { message: "Product updated" });
});

const archive = asyncHandler(async (req, res) => {
  const product = await service.archiveProduct(req.validatedParams.id);
  await logAudit({
    actorId: req.user.id,
    action: "product.archived",
    entityType: "product",
    entityId: product.id,
    req,
  });
  return sendSuccess(res, product, 200, { message: "Product archived" });
});

const addOptions = asyncHandler(async (req, res) => {
  const options = await service.addProductOptions(req.validatedParams.id, req.body);
  await logAudit({
    actorId: req.user.id,
    action: "product.options_added",
    entityType: "product",
    entityId: req.validatedParams.id,
    metadata: { groupType: req.body.groupType },
    req,
  });
  return sendCreated(res, options, { message: "Product options saved" });
});

module.exports = {
  list,
  categories,
  getById,
  getOptions,
  getBySlug,
  adminList,
  adminGetById,
  create,
  update,
  archive,
  addOptions,
};
