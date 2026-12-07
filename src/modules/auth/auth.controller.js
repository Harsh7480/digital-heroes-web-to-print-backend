const asyncHandler = require("../../utils/asyncHandler");
const { sendSuccess, sendCreated } = require("../../utils/response");
const authService = require("./auth.service");
const { REFRESH_COOKIE, getCookie, setAuthCookies, clearAuthCookies } = require("../../utils/auth-cookies");

function removeTokens(result) {
  const { tokens, ...publicResult } = result;
  if (tokens) return { tokens, publicResult };
  return { tokens: null, publicResult };
}

const register = asyncHandler(async (req, res) => {
  const result = await authService.register(req.body, req);
  const { tokens, publicResult } = removeTokens(result);
  setAuthCookies(res, tokens);
  return sendCreated(res, publicResult, { message: "Account created" });
});

const login = asyncHandler(async (req, res) => {
  const result = await authService.login(req.body, req);
  const { tokens, publicResult } = removeTokens(result);
  setAuthCookies(res, tokens);
  return sendSuccess(res, publicResult, 200, { message: "Signed in" });
});

const adminLogin = asyncHandler(async (req, res) => {
  const result = await authService.login(req.body, req, "admin");
  const { tokens, publicResult } = removeTokens(result);
  setAuthCookies(res, tokens);
  return sendSuccess(res, publicResult, 200, { message: "Signed in" });
});

const logout = asyncHandler(async (req, res) => {
  let result;
  try {
    result = await authService.logout(
      { refreshToken: req.body?.refreshToken || getCookie(req, REFRESH_COOKIE) },
      req
    );
  } finally {
    clearAuthCookies(res);
  }
  return sendSuccess(res, result, 200, { message: "Signed out" });
});

const refreshToken = asyncHandler(async (req, res) => {
  const result = await authService.refresh(
    { refreshToken: req.body?.refreshToken || getCookie(req, REFRESH_COOKIE) },
    req
  );
  setAuthCookies(res, result.tokens);
  return sendSuccess(res, { refreshed: true }, 200, { message: "Session refreshed" });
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

const changePassword = asyncHandler(async (req, res) => {
  const result = await authService.changePassword(req.user.id, req.body, req);
  const { tokens, publicResult } = removeTokens(result);
  setAuthCookies(res, tokens);
  return sendSuccess(res, publicResult, 200, { message: "Password updated" });
});

module.exports = {
  register,
  login,
  adminLogin,
  logout,
  refreshToken,
  forgotPassword,
  resetPassword,
  me,
  updateProfile,
  changePassword,
};
