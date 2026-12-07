const { z } = require("zod");

const email = z.string().trim().toLowerCase().email("Enter a valid email address");
const password = z.string().min(8, "Password must be at least 8 characters").max(72, "Password is too long");

const registerSchema = z.object({
  name: z.string().trim().min(2, "Name is required").max(120),
  email,
  password,
  company: z.string().trim().max(160).optional(),
  phone: z.string().trim().min(7, "Enter a valid phone number").max(40),
});

const loginSchema = z.object({
  email,
  password: z.string().min(1, "Password is required"),
});

const refreshTokenSchema = z.object({
  refreshToken: z.string().min(20, "Refresh token is invalid").optional(),
}).default({});

const forgotPasswordSchema = z.object({
  email,
});

const resetPasswordSchema = z.object({
  token: z.string().min(20, "Reset token is required"),
  password,
});

const updateProfileSchema = z
  .object({
    name: z.string().trim().min(2).max(120).optional(),
    email: email.optional(),
    company: z.string().trim().max(160).nullable().optional(),
    phone: z
      .string()
      .trim()
      .max(40)
      .refine((value) => value.length === 0 || value.length >= 7, "Enter a valid phone number")
      .transform((value) => value || null)
      .nullable()
      .optional(),
    avatarColor: z.string().trim().regex(/^#[0-9a-fA-F]{6}$/, "Use a hex colour such as #4f46e5").optional(),
  })
  .refine((value) => Object.keys(value).length > 0, { message: "Provide at least one field to update" });

const changePasswordSchema = z
  .object({
    currentPassword: z.string().min(1, "Enter your current password").max(72),
    newPassword: password,
  })
  .refine((value) => value.currentPassword !== value.newPassword, {
    path: ["newPassword"],
    message: "Choose a password different from your current password",
  });

module.exports = {
  registerSchema,
  loginSchema,
  refreshTokenSchema,
  forgotPasswordSchema,
  resetPasswordSchema,
  updateProfileSchema,
  changePasswordSchema,
};
