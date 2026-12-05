const asyncHandler = require("../../utils/asyncHandler");
const { sendSuccess, sendCreated } = require("../../utils/response");
const { logAudit } = require("../../services/audit.service");
const categoriesService = require("../categories/categories.service");
const service = require("./products.service");

const list = asyncHandler(async (req, res) => {
  const result = await service.listProducts({ ...req.validatedQuery, includeInactive: false });
  res.set("Cache-Control", "no-store");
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
  res.set("Cache-Control", "no-store");
  return sendSuccess(res, product);
});

const productImage = asyncHandler(async (req, res) => {
  const image = await service.getProductImage(req.validatedParams.slug);
  res.set("Cache-Control", "public, max-age=60");
  if (image.signedUrl) return res.redirect(image.signedUrl);
  res.type(image.mimeType || "application/octet-stream");
  res.set("Content-Disposition", "inline");
  return res.sendFile(image.absolutePath);
});

const adminList = asyncHandler(async (req, res) => {
  const result = await service.listProducts({ ...req.validatedQuery, includeInactive: true });
  return sendSuccess(res, result.products, 200, result.meta);
});

const adminSummary = asyncHandler(async (req, res) => {
  const summary = await service.getAdminProductSummary();
  return sendSuccess(res, summary);
});

const adminGetById = asyncHandler(async (req, res) => {
  const product = await service.getProductById(req.validatedParams.id, true);
  return sendSuccess(res, product);
});

const adminListOptions = asyncHandler(async (req, res) => {
  const options = await service.listAdminProductOptions(req.validatedParams.id);
  return sendSuccess(res, options);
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

const updateOption = asyncHandler(async (req, res) => {
  const option = await service.updateProductOption(
    req.validatedParams.id,
    req.validatedParams.optionId,
    req.body
  );
  await logAudit({
    actorId: req.user.id,
    action: "product.option_updated",
    entityType: "product_option",
    entityId: option.id,
    metadata: { productId: req.validatedParams.id, fields: Object.keys(req.body) },
    req,
  });
  return sendSuccess(res, option, 200, { message: "Product option updated" });
});

const deleteOption = asyncHandler(async (req, res) => {
  const option = await service.deleteProductOption(
    req.validatedParams.id,
    req.validatedParams.optionId
  );
  await logAudit({
    actorId: req.user.id,
    action: "product.option_deleted",
    entityType: "product_option",
    entityId: option.id,
    metadata: { productId: req.validatedParams.id },
    req,
  });
  return sendSuccess(res, option, 200, { message: "Product option deleted" });
});

const getPrintSpecifications = asyncHandler(async (req, res) => {
  const specifications = await service.getPrintSpecifications(req.validatedParams.id);
  return sendSuccess(res, specifications);
});

const setPrintSpecification = asyncHandler(async (req, res) => {
  const specifications = await service.setPrintSpecification(
    req.validatedParams.id,
    req.body,
    req.user.id
  );
  await logAudit({
    actorId: req.user.id,
    action: "product.print_specification_confirmed",
    entityType: "product",
    entityId: req.validatedParams.id,
    metadata: {
      sizeLabel: req.body.sizeLabel,
      widthMm: req.body.widthMm,
      heightMm: req.body.heightMm,
    },
    req,
  });
  return sendSuccess(res, specifications, 200, { message: "Print specification confirmed" });
});

module.exports = {
  list,
  categories,
  getById,
  getOptions,
  getBySlug,
  productImage,
  adminList,
  adminSummary,
  adminGetById,
  adminListOptions,
  create,
  update,
  archive,
  addOptions,
  updateOption,
  deleteOption,
  getPrintSpecifications,
  setPrintSpecification,
};
