const { z } = require("zod");

const calculateSchema = z.object({
  productId: z.string().uuid("productId must be a valid UUID"),
  quantity: z.coerce.number().int().positive(),
  width: z.coerce.number().positive().optional(),
  height: z.coerce.number().positive().optional(),
  unit: z.enum(["mm", "cm", "m", "in", "pt", "px"]).optional(),
  size: z.string().trim().optional(),
  material: z.string().trim().optional(),
  stock: z.string().trim().optional(),
  finish: z.string().trim().optional(),
  turnaround: z.string().trim().optional(),
  orientation: z.string().trim().optional(),
  configuration: z.record(z.any()).optional(),
});

const cartQuoteItemSchema = z
  .object({
    key: z.string().trim().min(1).max(200).optional(),
    productId: z.string().uuid().optional(),
    productSlug: z.string().trim().min(1).optional(),
    quantity: z.coerce.number().int().positive(),
    width: z.coerce.number().positive().optional(),
    height: z.coerce.number().positive().optional(),
    unit: z.enum(["mm", "cm", "m", "in", "pt", "px"]).optional(),
    size: z.string().trim().optional(),
    material: z.string().trim().optional(),
    stock: z.string().trim().optional(),
    finish: z.string().trim().optional(),
    turnaround: z.string().trim().optional(),
    orientation: z.string().trim().optional(),
    configuration: z.record(z.any()).optional(),
  })
  .refine((value) => value.productId || value.productSlug, {
    message: "Each cart item needs a productId or productSlug",
    path: ["productId"],
  });

const cartQuoteSchema = z.object({
  items: z.array(cartQuoteItemSchema).min(1, "At least one cart item is required").max(100),
});

const productIdParamsSchema = z.object({
  productId: z.string().uuid(),
});

const ruleParamsSchema = z.object({
  ruleId: z.string().uuid(),
});

const ruleInputSchema = z.object({
  productId: z.string().uuid(),
  name: z.string().trim().min(2).max(160),
  type: z.enum(["volume", "surcharge", "fixed", "promo"]).default("volume"),
  minQty: z.coerce.number().int().min(1).default(1),
  maxQty: z.coerce.number().int().min(1).nullable().optional(),
  rate: z.coerce.number().min(0).max(1).default(0),
  value: z.coerce.number().min(0).default(0),
  description: z.string().trim().max(500).nullable().optional(),
  priority: z.coerce.number().int().default(0),
  active: z.coerce.boolean().default(true),
});

const updateRuleSchema = ruleInputSchema.partial().refine(
  (value) => Object.keys(value).length > 0,
  { message: "Provide at least one field to update" }
);

const listRulesQuerySchema = z.object({
  productId: z.string().uuid().optional(),
  type: z.enum(["volume", "surcharge", "fixed", "promo"]).optional(),
});

module.exports = {
  calculateSchema,
  cartQuoteSchema,
  productIdParamsSchema,
  ruleParamsSchema,
  ruleInputSchema,
  updateRuleSchema,
  listRulesQuerySchema,
};
