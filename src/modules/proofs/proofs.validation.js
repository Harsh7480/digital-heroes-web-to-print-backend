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

const adminProofsQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(100),
  status: z.enum(["awaiting_approval", "approved", "changes_requested", "superseded"]).optional(),
  search: z.string().trim().max(160).optional(),
});

module.exports = {
  submitProofSchema,
  approveProofSchema,
  requestChangesSchema,
  proofIdParamsSchema,
  orderIdParamsSchema,
  adminProofsQuerySchema,
};
