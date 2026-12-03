const { z } = require("zod");

const createCheckoutSchema = z.object({
  orderId: z.string().uuid(),
});

const orderIdParamsSchema = z.object({
  orderId: z.string().uuid(),
});

const mockCompleteQuerySchema = z.object({
  session_id: z.string().min(10),
});

module.exports = {
  createCheckoutSchema,
  orderIdParamsSchema,
  mockCompleteQuerySchema,
};
