const { z } = require("zod");

const categoryIdParamsSchema = z.object({
  id: z.string().uuid("Category id must be a valid UUID"),
});

const categoryInputSchema = z.object({
  name: z.string().trim().min(2).max(120),
  slug: z.string().trim().max(140).optional(),
  description: z.string().trim().max(1000).nullable().optional(),
  icon: z.string().trim().max(80).nullable().optional(),
  sortOrder: z.coerce.number().int().min(0).optional(),
  active: z.boolean().optional(),
});

const updateCategorySchema = z
  .object({
    name: z.string().trim().min(2).max(120).optional(),
    slug: z.string().trim().max(140).optional(),
    description: z.string().trim().max(1000).nullable().optional(),
    icon: z.string().trim().max(80).nullable().optional(),
    sortOrder: z.coerce.number().int().min(0).optional(),
    active: z.boolean().optional(),
  })
  .refine((value) => Object.keys(value).length > 0, {
    message: "Provide at least one category field to update",
  });

module.exports = {
  categoryIdParamsSchema,
  categoryInputSchema,
  updateCategorySchema,
};
