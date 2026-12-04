const { z } = require("zod");

const orderIdParamsSchema = z.object({
  orderId: z.string().uuid("Order id must be a valid UUID"),
});

const fileIdParamsSchema = z.object({
  fileId: z.string().uuid("File id must be a valid UUID"),
});

const generateFilesSchema = z.object({
  force: z.preprocess((value) => {
    if (value === undefined || value === null || value === "") return undefined;
    if (value === true || value === "true") return true;
    if (value === false || value === "false") return false;
    return value;
  }, z.boolean().optional().default(false)),
});

const listFilesQuerySchema = z.object({
  fileType: z.enum(["pdf", "png"]).optional(),
});

module.exports = {
  orderIdParamsSchema,
  fileIdParamsSchema,
  generateFilesSchema,
  listFilesQuerySchema,
};
