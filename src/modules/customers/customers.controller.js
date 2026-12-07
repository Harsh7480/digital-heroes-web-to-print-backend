const asyncHandler = require("../../utils/asyncHandler");
const { sendSuccess } = require("../../utils/response");
const service = require("./customers.service");

const dashboard = asyncHandler(async (req, res) => {
  const result = await service.getDashboard(req.user.id);
  return sendSuccess(res, result);
});

const orders = asyncHandler(async (req, res) => {
  const result = await service.listOrders(req.user.id, req.validatedQuery);
  return sendSuccess(res, result.orders, 200, result.meta);
});

const designs = asyncHandler(async (req, res) => {
  const result = await service.listDesigns(req.user.id, req.validatedQuery);
  return sendSuccess(res, result.designs, 200, result.meta);
});

const proofs = asyncHandler(async (req, res) => {
  const result = await service.listProofs(req.user.id, req.validatedQuery);
  return sendSuccess(res, result.proofs, 200, result.meta);
});

const invoices = asyncHandler(async (req, res) => {
  const result = await service.listInvoices(req.user.id, req.validatedQuery);
  return sendSuccess(res, result.invoices, 200, result.meta);
});

const notifications = asyncHandler(async (req, res) => {
  const result = await service.listNotifications(req.user.id, req.validatedQuery);
  return sendSuccess(res, result.notifications, 200, { unread: result.unread });
});

const readNotification = asyncHandler(async (req, res) => {
  const result = await service.markNotificationRead(req.user.id, req.validatedParams.id);
  return sendSuccess(res, result, 200, { message: "Notification marked as read" });
});

const readAllNotifications = asyncHandler(async (req, res) => {
  const result = await service.markAllNotificationsRead(req.user.id);
  return sendSuccess(res, result, 200, { message: "Notifications marked as read" });
});

module.exports = {
  dashboard,
  orders,
  designs,
  proofs,
  invoices,
  notifications,
  readNotification,
  readAllNotifications,
};
