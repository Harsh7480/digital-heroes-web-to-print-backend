const asyncHandler = require("../../utils/asyncHandler");
const { sendSuccess } = require("../../utils/response");
const service = require("./categories.service");

const list = asyncHandler(async (req, res) => {
  const categories = await service.listCategories();
  return sendSuccess(res, categories);
});

const getBySlug = asyncHandler(async (req, res) => {
  const category = await service.getCategoryBySlug(req.params.slug);
  return sendSuccess(res, category);
});

module.exports = {
  list,
  getBySlug,
};
