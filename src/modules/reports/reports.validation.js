const { z } = require("zod");

const reportQuerySchema = z.object({
  dateFrom: z.string().datetime().optional(),
  dateTo: z.string().datetime().optional(),
});

const revenueQuerySchema = reportQuerySchema.extend({
  groupBy: z.enum(["day", "week", "month"]).default("month"),
});

const ordersQuerySchema = reportQuerySchema.extend({
  groupBy: z.enum(["day", "week", "month"]).default("month"),
});

const productsQuerySchema = reportQuerySchema.extend({
  limit: z.coerce.number().int().min(1).max(100).default(20),
});

module.exports = {
  reportQuerySchema,
  revenueQuerySchema,
  ordersQuerySchema,
  productsQuerySchema,
};
