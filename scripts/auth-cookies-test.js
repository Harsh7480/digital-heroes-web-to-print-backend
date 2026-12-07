process.env.NODE_ENV = "test";
require("dotenv").config = () => ({});

const assert = require("node:assert/strict");
const env = require("../src/config/env");
const {
  ACCESS_COOKIE,
  REFRESH_COOKIE,
  setAuthCookies,
  clearAuthCookies,
} = require("../src/utils/auth-cookies");

function verifyCookieOptions(
  isProduction,
  expectedSameSite,
  expectedSecure,
  overrides = {}
) {
  env.isProduction = isProduction;
  env.cookieSecure = overrides.secure;
  env.cookieSameSite = overrides.sameSite;
  env.cookieDomain = overrides.domain;
  const setCookies = [];
  const clearedCookies = [];
  const response = {
    cookie: (...args) => setCookies.push(args),
    clearCookie: (...args) => clearedCookies.push(args),
  };

  setAuthCookies(response, {
    accessToken: "test-access-token",
    refreshToken: "test-refresh-token",
  });
  clearAuthCookies(response);

  assert.deepEqual(setCookies.map(([name]) => name), [ACCESS_COOKIE, REFRESH_COOKIE]);
  assert.deepEqual(clearedCookies.map(([name]) => name), [ACCESS_COOKIE, REFRESH_COOKIE]);

  for (const [, , options] of setCookies) {
    assert.equal(options.httpOnly, true);
    assert.equal(options.secure, expectedSecure);
    assert.equal(options.sameSite, expectedSameSite);
    assert.equal(options.path, env.apiPrefix);
    assert.equal(options.domain, overrides.domain);
  }
  for (const [, options] of clearedCookies) {
    assert.equal(options.httpOnly, true);
    assert.equal(options.secure, expectedSecure);
    assert.equal(options.sameSite, expectedSameSite);
    assert.equal(options.path, env.apiPrefix);
    assert.equal(options.domain, overrides.domain);
  }
}

verifyCookieOptions(false, "lax", false);
verifyCookieOptions(true, "none", true);
verifyCookieOptions(true, "strict", false, {
  secure: false,
  sameSite: "strict",
  domain: ".digitalheroes.test",
});

console.log(
  "Auth cookie tests passed: local, cross-site production, and explicit override cookie attributes."
);
