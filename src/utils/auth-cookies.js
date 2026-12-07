const env = require("../config/env");

const ACCESS_COOKIE = "dh_access_token";
const REFRESH_COOKIE = "dh_refresh_token";

function durationToMilliseconds(value) {
  if (typeof value === "number") return value * 1000;
  const match = String(value).match(
    /^(\d+)\s*(s|sec(?:ond)?s?|m|min(?:ute)?s?|h|hours?|d|days?)$/i
  );
  if (!match) throw new Error("JWT_ACCESS_EXPIRES_IN must use seconds, minutes, hours, or days");
  const unit = match[2].toLowerCase()[0];
  const units = { s: 1000, m: 60_000, h: 3_600_000, d: 86_400_000 };
  return Number(match[1]) * units[unit];
}

function getCookie(req, name) {
  const header = req.headers.cookie || "";
  const cookie = header.split(";").map((part) => part.trim()).find((part) => part.startsWith(`${name}=`));
  return cookie ? cookie.slice(name.length + 1) : null;
}

function cookieOptions(maxAge) {
  return {
    httpOnly: true,
    secure: env.cookieSecure ?? env.isProduction,
    sameSite: env.cookieSameSite || (env.isProduction ? "none" : "lax"),
    path: env.apiPrefix,
    ...(env.cookieDomain ? { domain: env.cookieDomain } : {}),
    ...(maxAge === undefined ? {} : { maxAge }),
  };
}

function setAuthCookies(res, tokens) {
  res.cookie(ACCESS_COOKIE, tokens.accessToken, cookieOptions(durationToMilliseconds(env.jwtAccessExpiresIn)));
  res.cookie(
    REFRESH_COOKIE,
    tokens.refreshToken,
    cookieOptions(env.refreshTokenDays * 24 * 60 * 60 * 1000)
  );
}

function clearAuthCookies(res) {
  const options = cookieOptions();
  res.clearCookie(ACCESS_COOKIE, options);
  res.clearCookie(REFRESH_COOKIE, options);
}

module.exports = {
  ACCESS_COOKIE,
  REFRESH_COOKIE,
  getCookie,
  setAuthCookies,
  clearAuthCookies,
};
