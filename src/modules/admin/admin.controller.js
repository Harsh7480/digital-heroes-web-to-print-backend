const asyncHandler = require("../../utils/asyncHandler");
const { sendSuccess, sendCreated } = require("../../utils/response");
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

const staff = asyncHandler(async (req, res) => {
  const result = await service.listStaff(req.validatedQuery);
  return sendSuccess(res, result.staff, 200, result.meta);
});

const createStaff = asyncHandler(async (req, res) => {
  const member = await service.createStaff(req.body);
  await logAudit({
    actorId: req.user.id,
    action: "admin.staff_created",
    entityType: "user",
    entityId: member.id,
    metadata: { role: member.role, status: member.status },
    req,
  });
  return sendCreated(res, member, { message: "Staff account created" });
});

const updateStaff = asyncHandler(async (req, res) => {
  const member = await service.updateStaff(req.validatedParams.id, req.body);
  await logAudit({
    actorId: req.user.id,
    action: "admin.staff_updated",
    entityType: "user",
    entityId: member.id,
    metadata: {
      fields: Object.keys(req.body),
      role: member.role,
      status: member.status,
    },
    req,
  });
  return sendSuccess(res, member, 200, { message: "Staff account updated" });
});

module.exports = {
  dashboard,
  customers,
  getCustomer,
  updateCustomerStatus,
  staff,
  createStaff,
  updateStaff,
};
