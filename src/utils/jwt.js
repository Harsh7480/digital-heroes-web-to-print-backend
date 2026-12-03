const jwt = require("jsonwebtoken");
const env = require("../config/env");
const ApiError = require("./ApiError");

function signAccessToken(user) {
  return jwt.sign(
    {
      sub: user.id,
      email: user.email,
      role: user.role,
      name: user.name,
    },
    env.jwtAccessSecret,
    { expiresIn: env.jwtAccessExpiresIn }
  );
}

function verifyAccessToken(token) {
  try {
    return jwt.verify(token, env.jwtAccessSecret);
  } catch (error) {
    throw ApiError.unauthorized("Invalid or expired access token");
  }
}

module.exports = {
  signAccessToken,
  verifyAccessToken,
};
