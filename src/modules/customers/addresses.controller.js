const asyncHandler = require("../../utils/asyncHandler");
const { sendSuccess, sendCreated } = require("../../utils/response");
const service = require("./addresses.service");

const list = asyncHandler(async (req, res) => {
  return sendSuccess(res, await service.listAddresses(req.user.id));
});

const create = asyncHandler(async (req, res) => {
  return sendCreated(res, await service.createAddress(req.user.id, req.body), {
    message: "Address saved",
  });
});

const update = asyncHandler(async (req, res) => {
  return sendSuccess(
    res,
    await service.updateAddress(req.user.id, req.validatedParams.id, req.body),
    200,
    { message: "Address updated" }
  );
});

const remove = asyncHandler(async (req, res) => {
  return sendSuccess(
    res,
    await service.deleteAddress(req.user.id, req.validatedParams.id),
    200,
    { message: "Address removed" }
  );
});

module.exports = { list, create, update, remove };
