const asyncHandler = require("../../utils/asyncHandler");
const { sendSuccess, sendCreated } = require("../../utils/response");
const { logAudit } = require("../../services/audit.service");
const idempotency = require("../../services/idempotency.service");
const service = require("./orders.service");

const create = asyncHandler(async (req, res) => {
  const key = idempotency.validateKey(req.get("Idempotency-Key"));
  const { value: order, replayed } = await idempotency.run(
    key ? `${req.user.id}:${key}` : null,
    () => service.createOrder(req.user.id, req.body, req.user.role, req)
  );

  if (!replayed) {
    await logAudit({
      actorId: req.user.id,
      action: "order.created",
      entityType: "order",
      entityId: order.id,
      metadata: {
        orderNumber: order.orderNumber,
        total: order.total,
        itemCount: order.items.length,
        paymentMethod: order.payment?.provider || "cod",
      },
      req,
    });
  }

  return sendCreated(res, order, {
    message: replayed ? "Order already created" : "Order created",
    replayed,
  });
});

const list = asyncHandler(async (req, res) => {
  const result = await service.listUserOrders(req.user.id, req.validatedQuery);
  return sendSuccess(res, result.orders, 200, result.meta);
});

const getById = asyncHandler(async (req, res) => {
  const order = await service.getOrder(req.validatedParams.id, req.user.id, req.user.role);
  return sendSuccess(res, order);
});

const status = asyncHandler(async (req, res) => {
  const result = await service.getOrderStatus(req.validatedParams.id, req.user.id, req.user.role);
  return sendSuccess(res, result);
});

const reorder = asyncHandler(async (req, res) => {
  const order = await service.reorder(req.validatedParams.id, req.user.id, req.user.role);
  await logAudit({
    actorId: req.user.id,
    action: "order.reordered",
    entityType: "order",
    entityId: order.id,
    metadata: { sourceOrderId: req.validatedParams.id, orderNumber: order.orderNumber },
    req,
  });
  return sendCreated(res, order, { message: "Reorder created" });
});

const invoice = asyncHandler(async (req, res) => {
  const result = await service.getInvoice(req.validatedParams.id, req.user.id, req.user.role);
  return sendSuccess(res, result);
});

const cancel = asyncHandler(async (req, res) => {
  const order = await service.cancelOrder(req.validatedParams.id, req.user.id, req.user.role, req.body);
  await logAudit({
    actorId: req.user.id,
    action: "order.cancel_requested",
    entityType: "order",
    entityId: order.id,
    metadata: { status: order.status, reason: req.body.reason || null },
    req,
  });
  return sendSuccess(res, order, 200, { message: "Order update recorded" });
});

const updateItemArtwork = asyncHandler(async (req, res) => {
  const item = await service.updateItemArtwork(
    req.validatedParams.id,
    req.validatedParams.itemId,
    req.user.id,
    req.body.uploadId
  );
  await logAudit({
    actorId: req.user.id,
    action: "order_item.artwork_updated",
    entityType: "order_item",
    entityId: req.validatedParams.itemId,
    metadata: { orderId: req.validatedParams.id, uploadId: req.body.uploadId },
    req,
  });
  return sendSuccess(res, item, 200, { message: "Order artwork updated" });
});

const adminList = asyncHandler(async (req, res) => {
  const result = await service.adminListOrders(req.validatedQuery);
  return sendSuccess(res, result.orders, 200, result.meta);
});

const adminGetById = asyncHandler(async (req, res) => {
  const order = await service.getOrder(req.validatedParams.id, null, "admin");
  return sendSuccess(res, order);
});

const adminUpdateStatus = asyncHandler(async (req, res) => {
  const order = await service.updateOrderStatus(
    req.validatedParams.id,
    req.body.status,
    req.body,
    req.user.id
  );
  await logAudit({
    actorId: req.user.id,
    action: "order.status_updated",
    entityType: "order",
    entityId: order.id,
    metadata: { status: req.body.status, note: req.body.note || null },
    req,
  });
  return sendSuccess(res, order, 200, { message: "Order status updated" });
});

const adminUpdateDeliveryStatus = asyncHandler(async (req, res) => {
  const order = await service.updateOrderDeliveryStatus(
    req.validatedParams.id,
    req.body.status,
    req.body,
    req.user.id
  );
  await logAudit({
    actorId: req.user.id,
    action: "order.delivery_status_updated",
    entityType: "order",
    entityId: order.id,
    metadata: { deliveryStatus: req.body.status, note: req.body.note || null },
    req,
  });
  return sendSuccess(res, order, 200, { message: "Delivery status updated" });
});

module.exports = {
  create,
  list,
  getById,
  status,
  reorder,
  invoice,
  cancel,
  updateItemArtwork,
  adminList,
  adminGetById,
  adminUpdateStatus,
  adminUpdateDeliveryStatus,
  adminSearch: adminList,
};
