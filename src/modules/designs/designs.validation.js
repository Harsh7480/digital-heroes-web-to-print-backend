const { z } = require("zod");

const createDesignSchema = z.object({
  name: z.string().trim().min(1).max(160),
  productId: z.string().uuid().optional(),
  canvasJson: z.record(z.any()),
  canvasWidth: z.coerce.number().positive().optional(),
  canvasHeight: z.coerce.number().positive().optional(),
  printableArea: z.record(z.any()).optional(),
  assets: z.array(z.any()).optional(),
  thumbnailUrl: z.string().trim().max(2000).nullable().optional(),
});

const updateDesignSchema = z
  .object({
    name: z.string().trim().min(1).max(160).optional(),
    productId: z.string().uuid().nullable().optional(),
    canvasJson: z.record(z.any()).optional(),
    canvasWidth: z.coerce.number().positive().nullable().optional(),
    canvasHeight: z.coerce.number().positive().nullable().optional(),
    printableArea: z.record(z.any()).optional(),
    assets: z.array(z.any()).optional(),
    thumbnailUrl: z.string().trim().max(2000).nullable().optional(),
  })
  .refine((value) => Object.keys(value).length > 0, { message: "Provide at least one field to update" });

const designIdParamsSchema = z.object({
  id: z.string().uuid(),
});

const listDesignsQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
  status: z.enum(["draft", "in_review", "approved", "rejected"]).optional(),
  search: z.string().trim().max(160).optional(),
});

module.exports = {
  createDesignSchema,
  updateDesignSchema,
  designIdParamsSchema,
  listDesignsQuerySchema,
};
