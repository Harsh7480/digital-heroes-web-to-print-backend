const { z } = require("zod");

const booleanQuery = z.preprocess((value) => {
  if (value === undefined || value === null || value === "") return undefined;
  if (value === true || value === "true") return true;
  if (value === false || value === "false") return false;
  return value;
}, z.boolean().optional());

const stringArray = z.preprocess((value) => {
  if (typeof value === "string") {
    return value.split(",").map((item) => item.trim()).filter(Boolean);
  }
  return value;
}, z.array(z.string().trim().min(1)).optional());

const listProductsQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
  category: z.string().trim().optional(),
  search: z.string().trim().max(160).optional(),
  featured: booleanQuery,
  trending: booleanQuery,
  active: booleanQuery,
  sort: z.enum(["newest", "name", "price_asc", "price_desc", "rating"]).default("newest"),
});

const productIdParamsSchema = z.object({
  id: z.string().uuid("Product id must be a valid UUID"),
});

const productSlugParamsSchema = z.object({
  slug: z.string().trim().min(1),
});

const optionInputSchema = z.object({
  label: z.string().trim().min(1).max(120),
  multiplier: z.coerce.number().positive().default(1),
  priceAdd: z.coerce.number().min(0).default(0),
  sortOrder: z.coerce.number().int().min(0).optional(),
});

const optionsInputSchema = z.object({
  sizes: z.array(optionInputSchema).optional(),
  materials: z.array(optionInputSchema).optional(),
  finishes: z.array(optionInputSchema).optional(),
  turnaround: z.array(optionInputSchema).optional(),
  orientations: z.array(optionInputSchema).optional(),
});

const createProductSchema = z
  .object({
    name: z.string().trim().min(2).max(160),
    slug: z.string().trim().min(2).max(140).optional(),
    categoryId: z.string().uuid().optional(),
    categorySlug: z.string().trim().min(1).optional(),
    categoryName: z.string().trim().min(1).optional(),
    tagline: z.string().trim().max(240).optional(),
    description: z.string().trim().max(5000).optional(),
    basePrice: z.coerce.number().min(0),
    unit: z.string().trim().min(1).max(40).default("unit"),
    minQty: z.coerce.number().int().min(1).default(1),
    rating: z.coerce.number().min(0).max(5).default(0),
    reviews: z.coerce.number().int().min(0).default(0),
    badge: z.string().trim().max(60).nullable().optional(),
    from: z.string().trim().regex(/^#[0-9a-fA-F]{6}$/).optional(),
    to: z.string().trim().regex(/^#[0-9a-fA-F]{6}$/).optional(),
    icon: z.string().trim().max(80).optional(),
    tags: stringArray,
    features: stringArray,
    featured: z.coerce.boolean().optional(),
    trending: z.coerce.boolean().optional(),
    active: z.coerce.boolean().optional(),
    metadata: z.record(z.any()).optional(),
    options: optionsInputSchema.optional(),
  })
  .refine((value) => value.categoryId || value.categorySlug || value.categoryName, {
    message: "categoryId, categorySlug or categoryName is required",
    path: ["categoryId"],
  });

const updateProductSchema = z
  .object({
    name: z.string().trim().min(2).max(160).optional(),
    slug: z.string().trim().min(2).max(140).optional(),
    categoryId: z.string().uuid().optional(),
    categorySlug: z.string().trim().min(1).optional(),
    categoryName: z.string().trim().min(1).optional(),
    tagline: z.string().trim().max(240).nullable().optional(),
    description: z.string().trim().max(5000).nullable().optional(),
    basePrice: z.coerce.number().min(0).optional(),
    unit: z.string().trim().min(1).max(40).optional(),
    minQty: z.coerce.number().int().min(1).optional(),
    rating: z.coerce.number().min(0).max(5).optional(),
    reviews: z.coerce.number().int().min(0).optional(),
    badge: z.string().trim().max(60).nullable().optional(),
    from: z.string().trim().regex(/^#[0-9a-fA-F]{6}$/).optional(),
    to: z.string().trim().regex(/^#[0-9a-fA-F]{6}$/).optional(),
    icon: z.string().trim().max(80).nullable().optional(),
    tags: stringArray,
    features: stringArray,
    featured: z.coerce.boolean().optional(),
    trending: z.coerce.boolean().optional(),
    active: z.coerce.boolean().optional(),
    metadata: z.record(z.any()).optional(),
    options: optionsInputSchema.optional(),
  })
  .refine((value) => Object.keys(value).length > 0, { message: "Provide at least one field to update" });

const addOptionsSchema = z.union([
  z.object({
    groupType: z.enum(["size", "material", "finish", "turnaround", "orientation"]),
    options: z.array(optionInputSchema).min(1),
  }),
  z.object({
    groupType: z.enum(["size", "material", "finish", "turnaround", "orientation"]),
    label: z.string().trim().min(1).max(120),
    multiplier: z.coerce.number().positive().default(1),
    priceAdd: z.coerce.number().min(0).default(0),
    sortOrder: z.coerce.number().int().min(0).optional(),
  }),
]);

module.exports = {
  listProductsQuerySchema,
  productIdParamsSchema,
  productSlugParamsSchema,
  createProductSchema,
  updateProductSchema,
  addOptionsSchema,
  optionInputSchema,
  optionsInputSchema,
};
