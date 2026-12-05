const { z } = require("zod");
const { reviewStatuses } = require("./uploads.validation");

const adminArtworkListQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
  reviewStatus: z.enum(reviewStatuses).optional(),
  search: z.string().trim().max(160).optional(),
});

const artworkIdParamsSchema = z.object({
  id: z.string().uuid(),
});

const reviewArtworkSchema = z.object({
  reviewStatus: z.enum(reviewStatuses),
  reviewNotes: z.string().trim().max(1000).nullable().optional(),
});

module.exports = {
  adminArtworkListQuerySchema,
  artworkIdParamsSchema,
  reviewArtworkSchema,
};
