const { z } = require("zod");

const submitProofSchema = z.object({
  orderId: z.string().uuid(),
  fileUploadId: z.string().uuid(),
  orderItemId: z.string().uuid().optional(),
  designId: z.string().uuid().optional(),
});

const approveProofSchema = z.object({
  feedback: z.string().trim().max(2000).optional(),
});

const requestChangesSchema = z.object({
  feedback: z.string().trim().min(1, "Describe the changes required").max(2000),
});

const proofIdParamsSchema = z.object({
  id: z.string().uuid(),
});

const orderIdParamsSchema = z.object({
  orderId: z.string().uuid(),
});

module.exports = {
  submitProofSchema,
  approveProofSchema,
  requestChangesSchema,
  proofIdParamsSchema,
  orderIdParamsSchema,
};
