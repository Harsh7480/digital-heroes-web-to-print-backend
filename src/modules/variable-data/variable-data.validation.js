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

const validateJobSchema = z.object({
  requiredColumns: stringList,
  uniqueColumns: stringList,
  mapping: z.record(z.any()).optional(),
});

const fieldSchema = z.object({
  column: z.string().trim().min(1),
  label: z.string().trim().max(120).optional(),
  size: z.coerce.number().min(6).max(72).optional(),
});

const templateSchema = z.object({
  widthMm: z.coerce.number().positive().default(100),
  heightMm: z.coerce.number().positive().default(150),
  title: z.string().trim().max(160).optional(),
  fields: z.array(fieldSchema).optional(),
});

const generateJobSchema = z.object({
  template: templateSchema.optional(),
});

const jobIdParamsSchema = z.object({
  id: z.string().uuid(),
});

const previewQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(200).default(50),
});

module.exports = {
  uploadCsvSchema,
  validateJobSchema,
  generateJobSchema,
  jobIdParamsSchema,
  previewQuerySchema,
};
