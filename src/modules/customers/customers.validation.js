const { z } = require("zod");

const paginationQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
});

const listProofsQuerySchema = paginationQuerySchema;

const listNotificationsQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(50),
  unreadOnly: z.preprocess((value) => {
    if (value === undefined || value === null || value === "") return undefined;
    if (value === true || value === "true") return true;
    if (value === false || value === "false") return false;
    return value;
  }, z.boolean().optional()),
});

const notificationIdParamsSchema = z.object({
  id: z.string().uuid("Notification id must be a valid UUID"),
});

module.exports = {
  paginationQuerySchema,
  listProofsQuerySchema,
  listNotificationsQuerySchema,
  notificationIdParamsSchema,
};
