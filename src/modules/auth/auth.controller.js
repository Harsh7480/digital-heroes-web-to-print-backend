const asyncHandler = require("../../utils/asyncHandler");
const { sendSuccess, sendCreated } = require("../../utils/response");
const authService = require("./auth.service");

const register = asyncHandler(async (req, res) => {
  const result = await authService.register(req.body, req);
  return sendCreated(res, result, { message: "Account created" });
});

const login = asyncHandler(async (req, res) => {
  const result = await authService.login(req.body, req);
  return sendSuccess(res, result, 200, { message: "Signed in" });
});

const logout = asyncHandler(async (req, res) => {
  const result = await authService.logout(req.body, req);
  return sendSuccess(res, result, 200, { message: "Signed out" });
});

const refreshToken = asyncHandler(async (req, res) => {
  const result = await authService.refresh(req.body, req);
  return sendSuccess(res, result, 200, { message: "Session refreshed" });
});

const forgotPassword = asyncHandler(async (req, res) => {
  const result = await authService.forgotPassword(req.body, req);
  return sendSuccess(res, result, 200, { message: result.message });
});

const resetPassword = asyncHandler(async (req, res) => {
  const result = await authService.resetPassword(req.body, req);
  return sendSuccess(res, result, 200, { message: result.message });
});

const me = asyncHandler(async (req, res) => {
  const user = await authService.getMe(req.user.id);
  return sendSuccess(res, user);
});

const updateProfile = asyncHandler(async (req, res) => {
  const user = await authService.updateProfile(req.user.id, req.body, req);
  return sendSuccess(res, user, 200, { message: "Profile updated" });
});

module.exports = {
  register,
  login,
  logout,
  refreshToken,
  forgotPassword,
  resetPassword,
  me,
  updateProfile,
};
