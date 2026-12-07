const { z } = require("zod");

const orderItemSchema = z
  .object({
    productId: z.string().uuid().optional(),
    productSlug: z.string().trim().min(1).optional(),
    quantity: z.coerce.number().int().positive(),
    size: z.string().trim().optional(),
    material: z.string().trim().optional(),
    stock: z.string().trim().optional(),
    finish: z.string().trim().optional(),
    turnaround: z.string().trim().optional(),
    orientation: z.string().trim().optional(),
    width: z.coerce.number().positive().optional(),
    height: z.coerce.number().positive().optional(),
    unit: z.enum(["mm", "cm", "m", "in", "pt", "px"]).optional(),
    configuration: z.record(z.any()).optional(),
    designId: z.string().uuid().nullable().optional(),
    uploadId: z.string().uuid().nullable().optional(),
  })
  .refine((value) => value.productId || value.productSlug, {
    message: "Each item needs a productId or productSlug",
    path: ["productId"],
  });

const createOrderSchema = z.object({
  items: z.array(orderItemSchema).min(1, "At least one order item is required").max(100),
  shippingAddress: z.record(z.any()).optional(),
  billingAddress: z.record(z.any()).optional(),
  notes: z.string().trim().max(2000).nullable().optional(),
  paymentMethod: z.enum(["cod", "online"]).default("cod"),
  expectedTotal: z.coerce.number().min(0).optional(),
});

const orderIdParamsSchema = z.object({
  id: z.string().uuid(),
});

const orderItemParamsSchema = orderIdParamsSchema.extend({
  itemId: z.string().uuid(),
});

const orderItemArtworkSchema = z.object({
  uploadId: z.string().uuid().nullable(),
});

const listOrdersQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
  status: z
    .enum([
      "pending_payment",
      "paid",
      "in_production",
      "shipped",
      "delivered",
      "cancellation_requested",
      "cancelled",
      "refunded",
    ])
    .optional(),
  search: z.string().trim().max(160).optional(),
});

const adminListOrdersQuerySchema = listOrdersQuerySchema.extend({
  stage: z.enum(["quote", "order", "artwork", "proof", "production", "completed"]).optional(),
  paymentStatus: z.enum(["pending", "paid", "failed", "refunded", "cancelled"]).optional(),
  customer: z.string().trim().max(160).optional(),
  dateFrom: z.string().datetime().optional(),
  dateTo: z.string().datetime().optional(),
});

const cancelOrderSchema = z.object({
  reason: z.string().trim().max(1000).optional(),
});

const updateOrderStatusSchema = z.object({
  status: z.enum([
    "pending_payment",
    "paid",
    "in_production",
    "shipped",
    "delivered",
    "cancellation_requested",
    "cancelled",
    "refunded",
  ]),
  note: z.string().trim().max(1000).optional(),
});

const updateDeliveryStatusSchema = z.object({
  status: z.enum([
    "order_placed",
    "processing",
    "shipped_in_transit",
    "out_for_delivery",
    "delivered",
    "delivery_failed",
    "returned",
  ]),
  note: z.string().trim().max(1000).optional(),
});

module.exports = {
  createOrderSchema,
  orderIdParamsSchema,
  orderItemParamsSchema,
  orderItemArtworkSchema,
  listOrdersQuerySchema,
  adminListOrdersQuerySchema,
  cancelOrderSchema,
  updateOrderStatusSchema,
  updateDeliveryStatusSchema,
  orderItemSchema,
};
