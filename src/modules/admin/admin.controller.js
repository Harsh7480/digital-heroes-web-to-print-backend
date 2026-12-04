const asyncHandler = require("../../utils/asyncHandler");
const { sendSuccess } = require("../../utils/response");
const { logAudit } = require("../../services/audit.service");
const service = require("./admin.service");

const dashboard = asyncHandler(async (req, res) => {
  const result = await service.getDashboard();
  return sendSuccess(res, result);
});

const customers = asyncHandler(async (req, res) => {
  const result = await service.listCustomers(req.validatedQuery);
  return sendSuccess(res, result.customers, 200, result.meta);
});

const getCustomer = asyncHandler(async (req, res) => {
  const result = await service.getCustomer(req.validatedParams.id);
  return sendSuccess(res, result);
});

const updateCustomerStatus = asyncHandler(async (req, res) => {
  const customer = await service.updateCustomerStatus(req.validatedParams.id, req.body);
  await logAudit({
    actorId: req.user.id,
    action: "admin.customer_status_updated",
    entityType: "user",
    entityId: customer.id,
    metadata: { status: customer.status, note: req.body.note || null },
    req,
  });
  return sendSuccess(res, customer, 200, { message: "Customer status updated" });
});

module.exports = {
  dashboard,
  customers,
  getCustomer,
  updateCustomerStatus,
};
