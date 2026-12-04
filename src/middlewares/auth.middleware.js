const { query } = require("../config/database");
const { verifyAccessToken } = require("../utils/jwt");
const ApiError = require("../utils/ApiError");
const { ACCESS_COOKIE, getCookie } = require("../utils/auth-cookies");

function extractBearerToken(req) {
  const header = req.headers.authorization || "";
  if (header.startsWith("Bearer ")) return header.slice(7).trim();
  return getCookie(req, ACCESS_COOKIE);
}

async function authenticate(req, res, next) {
  try {
    const token = extractBearerToken(req);
    if (!token) throw ApiError.unauthorized("Authentication required");

    const payload = verifyAccessToken(token);
    const result = await query(
      `SELECT id, email, name, company, phone, role, status, avatar_color, email_verified, created_at, updated_at
       FROM users WHERE id = $1`,
      [payload.sub]
    );

    const user = result.rows[0];
    if (!user) throw ApiError.unauthorized("Account no longer exists");
    if (user.status !== "active") throw ApiError.forbidden("This account is not active");

    req.user = user;
    req.auth = payload;
    return next();
  } catch (error) {
    return next(error);
  }
}

function optionalAuthenticate(req, res, next) {
  const token = extractBearerToken(req);
  if (!token) return next();
  return authenticate(req, res, next);
}

module.exports = {
  authenticate,
  optionalAuthenticate,
};
