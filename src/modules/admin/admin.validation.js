const { z } = require("zod");

const customerIdParamsSchema = z.object({
  id: z.string().uuid("Customer id must be a valid UUID"),
});

const listCustomersQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
  search: z.string().trim().max(160).optional(),
  status: z.enum(["active", "inactive", "suspended"]).optional(),
});

const updateCustomerStatusSchema = z.object({
  status: z.enum(["active", "inactive", "suspended"]),
  note: z.string().trim().max(500).optional(),
});

module.exports = {
  customerIdParamsSchema,
  listCustomersQuerySchema,
  updateCustomerStatusSchema,
};
