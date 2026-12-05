const { z } = require("zod");

const templateIdParamsSchema = z.object({
  id: z.string().uuid(),
});

const adminListTemplatesQuerySchema = z.object({
  search: z.string().trim().max(160).optional(),
  status: z.enum(["draft", "published"]).optional(),
  productId: z.string().uuid().optional(),
});

const availableTemplatesQuerySchema = z.object({
  productId: z.string().uuid(),
});

const createTemplateSchema = z.object({
  name: z.string().trim().min(1).max(160),
  productId: z.string().uuid(),
  canvasJson: z.record(z.any()),
  canvasWidth: z.coerce.number().positive().optional(),
  canvasHeight: z.coerce.number().positive().optional(),
  printableArea: z.record(z.any()).optional(),
  status: z.enum(["draft", "published"]).optional(),
});

const updateTemplateSchema = z
  .object({
    name: z.string().trim().min(1).max(160).optional(),
    status: z.enum(["draft", "published"]).optional(),
    canvasJson: z.record(z.any()).optional(),
    canvasWidth: z.coerce.number().positive().nullable().optional(),
    canvasHeight: z.coerce.number().positive().nullable().optional(),
    printableArea: z.record(z.any()).optional(),
  })
  .refine((value) => Object.keys(value).length > 0, {
    message: "Provide at least one field to update",
  });

const createDesignFromTemplateSchema = z.object({
  name: z.string().trim().min(1).max(160).optional(),
});

module.exports = {
  templateIdParamsSchema,
  adminListTemplatesQuerySchema,
  availableTemplatesQuerySchema,
  createTemplateSchema,
  updateTemplateSchema,
  createDesignFromTemplateSchema,
};
