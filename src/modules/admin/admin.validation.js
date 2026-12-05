const { z } = require("zod");

const customerIdParamsSchema = z.object({
  id: z.string().uuid("Customer id must be a valid UUID"),
});

const listCustomersQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
  search: z.string().trim().max(160).optional(),
  status: z.enum(["active", "inactive", "suspended"]).optional(),
});

const updateCustomerStatusSchema = z.object({
  status: z.enum(["active", "inactive", "suspended"]),
  note: z.string().trim().max(500).optional(),
});

const listStaffQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
  search: z.string().trim().max(160).optional(),
  status: z.enum(["active", "inactive", "suspended"]).optional(),
});

const staffIdParamsSchema = z.object({
  id: z.string().uuid("Staff id must be a valid UUID"),
});

const createStaffSchema = z.object({
  name: z.string().trim().min(2, "Name is required").max(120),
  email: z.string().trim().toLowerCase().email("Enter a valid email address"),
  password: z.string().min(8, "Password must be at least 8 characters").max(72),
  company: z.string().trim().max(160).nullable().optional(),
  phone: z.string().trim().max(40).nullable().optional(),
  status: z.enum(["active", "inactive", "suspended"]).optional(),
}).strict();

const updateStaffSchema = z
  .object({
    name: z.string().trim().min(2).max(120).optional(),
    email: z.string().trim().toLowerCase().email("Enter a valid email address").optional(),
    company: z.string().trim().max(160).nullable().optional(),
    phone: z.string().trim().max(40).nullable().optional(),
    status: z.enum(["active", "inactive", "suspended"]).optional(),
    role: z.enum(["staff", "admin"]).optional(),
  })
  .strict()
  .refine(
    (value) => value.role !== "admin" || value.status === undefined || value.status === "active",
    { message: "An administrator account must be active" }
  )
  .refine((value) => Object.keys(value).length > 0, {
    message: "Provide at least one field to update",
  });

module.exports = {
  customerIdParamsSchema,
  listCustomersQuerySchema,
  updateCustomerStatusSchema,
  listStaffQuerySchema,
  staffIdParamsSchema,
  createStaffSchema,
  updateStaffSchema,
};
