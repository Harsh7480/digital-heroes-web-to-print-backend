const express = require("express");
const controller = require("./auth.controller");
const validate = require("../../middlewares/validate.middleware");
const { authenticate } = require("../../middlewares/auth.middleware");
const { authLimiter } = require("../../middlewares/rate-limit.middleware");
const {
  registerSchema,
  loginSchema,
  refreshTokenSchema,
  forgotPasswordSchema,
  resetPasswordSchema,
  updateProfileSchema,
  changePasswordSchema,
} = require("./auth.validation");

const router = express.Router();

router.post("/register", authLimiter, validate(registerSchema), controller.register);
router.post("/login", authLimiter, validate(loginSchema), controller.login);
router.post("/admin/login", authLimiter, validate(loginSchema), controller.adminLogin);
router.post("/logout", authLimiter, validate(refreshTokenSchema), controller.logout);
router.post("/refresh-token", authLimiter, validate(refreshTokenSchema), controller.refreshToken);
router.post("/forgot-password", authLimiter, validate(forgotPasswordSchema), controller.forgotPassword);
router.post("/reset-password", authLimiter, validate(resetPasswordSchema), controller.resetPassword);
router.get("/me", authenticate, controller.me);
router.patch("/profile", authenticate, validate(updateProfileSchema), controller.updateProfile);
router.post(
  "/change-password",
  authLimiter,
  authenticate,
  validate(changePasswordSchema),
  controller.changePassword
);

module.exports = router;
