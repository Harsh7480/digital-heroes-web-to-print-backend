const { z } = require("zod");

const reviewStatuses = ["uploaded", "under_review", "approved", "changes_required"];

const uploadIdParamsSchema = z.object({
  id: z.string().uuid(),
});

const listUploadsQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
  kind: z.enum(["artwork", "logo", "image", "proof", "variable_data", "production"]).optional(),
  reviewStatus: z.enum(reviewStatuses).optional(),
  search: z.string().trim().max(160).optional(),
});

module.exports = {
  reviewStatuses,
  uploadIdParamsSchema,
  listUploadsQuerySchema,
};
