const { z } = require("zod");

const stringList = z.preprocess((value) => {
  if (typeof value === "string") {
    return value.split(",").map((item) => item.trim()).filter(Boolean);
  }
  return value;
}, z.array(z.string().trim().min(1)).optional());

const uploadCsvSchema = z.object({
  name: z.string().trim().max(160).optional(),
  requiredColumns: stringList,
  uniqueColumns: stringList,
});

const fieldSchema = z.object({
  column: z.string().trim().min(1),
  label: z.string().trim().min(1).max(120),
  size: z.coerce.number().min(6).max(72).optional(),
  minFontSize: z.coerce.number().min(6).max(72).optional(),
  maxFontSize: z.coerce.number().min(6).max(72).optional(),
  tracking: z.coerce.number().min(-20).max(100).optional(),
  required: z.boolean().optional(),
  unique: z.boolean().optional(),
});

const mappingSchema = z.object({
  fields: z.array(fieldSchema).min(1).optional(),
  orderItemId: z.string().uuid().optional(),
}).strict();

const validateJobSchemaShape = z.object({
  requiredColumns: stringList,
  uniqueColumns: stringList,
  orderItemId: z.string().uuid().optional(),
  mapping: mappingSchema.optional(),
});

const generateJobSchema = z.object({}).strict();

const jobIdParamsSchema = z.object({
  id: z.string().uuid(),
});

const previewQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(200).default(50),
});

module.exports = {
  uploadCsvSchema,
  validateJobSchema: validateJobSchemaShape,
  generateJobSchema,
  jobIdParamsSchema,
  previewQuerySchema,
};
