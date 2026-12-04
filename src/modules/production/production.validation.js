const { z } = require("zod");

const productionStages = [
  "quote",
  "order",
  "artwork",
  "proof",
  "production",
  "awaiting_review",
  "awaiting_proof_approval",
  "ready_for_production",
  "in_production",
  "quality_check",
  "ready_for_dispatch",
  "dispatched",
  "completed",
];

const jobIdParamsSchema = z.object({
  id: z.string().uuid(),
});

const listJobsQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
  stage: z.enum(productionStages).optional(),
  status: z.enum(["active", "on_hold", "completed", "cancelled"]).optional(),
  priority: z.enum(["low", "normal", "high", "urgent"]).optional(),
  search: z.string().trim().max(160).optional(),
  archived: z.preprocess((value) => value === "true" || value === true, z.boolean().optional()),
});

const updateJobStatusSchema = z
  .object({
    stage: z.enum(productionStages).optional(),
    status: z.enum(["active", "on_hold", "completed", "cancelled"]).optional(),
    priority: z.enum(["low", "normal", "high", "urgent"]).optional(),
    assignee: z.string().trim().max(120).nullable().optional(),
    dueAt: z.string().datetime().nullable().optional(),
    note: z.string().trim().max(1000).optional(),
  })
  .refine((value) => Object.keys(value).length > 0, { message: "Provide at least one field to update" })
  .refine((value) => !(value.stage && value.status), {
    message: "Update the production stage or job status separately",
  });

module.exports = {
  jobIdParamsSchema,
  listJobsQuerySchema,
  updateJobStatusSchema,
};
