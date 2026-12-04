const asyncHandler = require("../../utils/asyncHandler");
const { sendSuccess } = require("../../utils/response");
const service = require("./reports.service");

const overview = asyncHandler(async (req, res) => {
  const result = await service.getOverview(req.validatedQuery);
  return sendSuccess(res, result);
});

const revenue = asyncHandler(async (req, res) => {
  const result = await service.getRevenue(req.validatedQuery);
  return sendSuccess(res, result);
});

const orders = asyncHandler(async (req, res) => {
  const result = await service.getOrders(req.validatedQuery);
  return sendSuccess(res, result);
});

const products = asyncHandler(async (req, res) => {
  const result = await service.getProducts(req.validatedQuery);
  return sendSuccess(res, result);
});

module.exports = {
  overview,
  revenue,
  orders,
  products,
};
