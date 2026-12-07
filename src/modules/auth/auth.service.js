const { query, withTransaction } = require("../../config/database");
const env = require("../../config/env");
const ApiError = require("../../utils/ApiError");
const { hashPassword, comparePassword } = require("../../utils/password");
const { signAccessToken } = require("../../utils/jwt");
const { createOpaqueToken, hashToken } = require("../../utils/token");
const { serializeUser } = require("../../utils/serializers");
const { logAudit } = require("../../services/audit.service");
const { isEmailConfigured, sendPasswordResetEmail } = require("../../services/email.service");

const USER_COLUMNS =
  "id, email, name, company, phone, role, status, avatar_color, email_verified, last_login_at, created_at, updated_at";

async function issueTokens(user, req) {
  const accessToken = signAccessToken(user);
  const { token, hash } = createOpaqueToken();
  const expiresAt = new Date(Date.now() + env.refreshTokenDays * 24 * 60 * 60 * 1000);

  await query(
    `INSERT INTO refresh_tokens (user_id, token_hash, expires_at, user_agent, ip)
     VALUES ($1, $2, $3, $4, $5)`,
    [user.id, hash, expiresAt, req?.headers?.["user-agent"] || null, req?.ip || null]
  );

  return {
    accessToken,
    refreshToken: token,
    tokenType: "Bearer",
    accessTokenExpiresIn: env.jwtAccessExpiresIn,
    refreshTokenExpiresAt: expiresAt.toISOString(),
  };
}

async function register(payload, req) {
  const existing = await query("SELECT id FROM users WHERE email = $1", [payload.email]);
  if (existing.rows[0]) throw ApiError.conflict("An account with this email already exists");

  const passwordHash = await hashPassword(payload.password);
  let result;
  try {
    result = await withTransaction(async (client) => {
      await client.query("SELECT pg_advisory_xact_lock(hashtext($1))", [
        `customer-phone:${payload.phone}`,
      ]);
      const existingPhone = await client.query("SELECT id FROM users WHERE phone = $1", [
        payload.phone,
      ]);
      if (existingPhone.rows[0]) {
        throw ApiError.conflict("An account with this phone number already exists");
      }

      return client.query(
        `INSERT INTO users (email, password_hash, name, company, phone, role)
         VALUES ($1, $2, $3, $4, $5, 'customer')
         RETURNING ${USER_COLUMNS}`,
        [payload.email, passwordHash, payload.name, payload.company || null, payload.phone || null]
      );
    });
  } catch (error) {
    if (error.code === "23505") {
      throw ApiError.conflict("An account with this email or phone already exists");
    }
    throw error;
  }

  const user = result.rows[0];
  const tokens = await issueTokens(user, req);
  await logAudit({
    actorId: user.id,
    action: "auth.register",
    entityType: "user",
    entityId: user.id,
    metadata: { email: user.email },
    req,
  });
  return { user: serializeUser(user), tokens };
}

async function login(payload, req, requiredRole) {
  const result = await query(`SELECT * FROM users WHERE email = $1`, [payload.email]);
  const user = result.rows[0];
  if (!user) throw ApiError.unauthorized("Invalid email or password");

  const passwordValid = await comparePassword(payload.password, user.password_hash);
  if (!passwordValid) throw ApiError.unauthorized("Invalid email or password");
  if (requiredRole && user.role !== requiredRole) {
    throw ApiError.unauthorized("Invalid email or password");
  }
  if (user.status !== "active") throw ApiError.forbidden("This account is not active");

  const loginResult = await query(
    `UPDATE users SET last_login_at = NOW() WHERE id = $1
     RETURNING ${USER_COLUMNS}`,
    [user.id]
  );
  if (!loginResult.rows[0]) throw ApiError.notFound("User not found");

  const loggedInUser = loginResult.rows[0];
  const tokens = await issueTokens(loggedInUser, req);
  await logAudit({
    actorId: loggedInUser.id,
    action: "auth.login",
    entityType: "user",
    entityId: loggedInUser.id,
    metadata: { email: loggedInUser.email },
    req,
  });

  return { user: serializeUser(loggedInUser), tokens };
}

async function logout(payload, req) {
  if (!payload.refreshToken) return { revoked: false };
  const tokenHash = hashToken(payload.refreshToken);
  const result = await query(
    "UPDATE refresh_tokens SET revoked_at = NOW() WHERE token_hash = $1 AND revoked_at IS NULL RETURNING user_id",
    [tokenHash]
  );
  if (result.rows[0]) {
    await logAudit({
      actorId: result.rows[0].user_id,
      action: "auth.logout",
      entityType: "user",
      entityId: result.rows[0].user_id,
      req,
    });
  }
  return { revoked: result.rowCount > 0 };
}

async function refresh(payload, req) {
  if (!payload.refreshToken) throw ApiError.unauthorized("Refresh token is required");
  const tokenHash = hashToken(payload.refreshToken);
  const result = await query(
    `SELECT rt.*, u.email, u.name, u.role, u.status
     FROM refresh_tokens rt
     JOIN users u ON u.id = rt.user_id
     WHERE rt.token_hash = $1`,
    [tokenHash]
  );

  const row = result.rows[0];
  if (!row) throw ApiError.unauthorized("Invalid refresh token");

  if (row.revoked_at) {
    await query(
      "UPDATE refresh_tokens SET revoked_at = NOW() WHERE user_id = $1 AND revoked_at IS NULL",
      [row.user_id]
    );
    throw ApiError.unauthorized("Refresh token has been revoked");
  }

  if (new Date(row.expires_at).getTime() <= Date.now()) {
    throw ApiError.unauthorized("Refresh token has expired");
  }

  if (row.status !== "active") throw ApiError.forbidden("This account is not active");

  await query("UPDATE refresh_tokens SET revoked_at = NOW() WHERE id = $1", [row.id]);
  const user = { id: row.user_id, email: row.email, name: row.name, role: row.role };
  const tokens = await issueTokens(user, req);
  return { tokens };
}

async function forgotPassword(payload, req) {
  if (!isEmailConfigured()) {
    return {
      message: "Password reset email delivery is not configured. Please contact support.",
      emailDeliveryConfigured: false,
    };
  }

  const result = await query(`SELECT ${USER_COLUMNS} FROM users WHERE email = $1`, [payload.email]);
  const user = result.rows[0];

  if (!user) {
    return {
      message: "If that email exists, a reset link has been sent.",
      emailDeliveryConfigured: true,
    };
  }

  const { token, hash } = createOpaqueToken(32);
  const expiresAt = new Date(Date.now() + env.passwordResetMinutes * 60 * 1000);

  await query("UPDATE password_resets SET used_at = NOW() WHERE user_id = $1 AND used_at IS NULL", [user.id]);
  await query(
    "INSERT INTO password_resets (user_id, token_hash, expires_at) VALUES ($1, $2, $3)",
    [user.id, hash, expiresAt]
  );

  const resetUrl = `${env.frontendUrl}/reset-password?token=${token}`;
  await sendPasswordResetEmail(user, resetUrl);
  await logAudit({
    actorId: user.id,
    action: "auth.forgot_password",
    entityType: "user",
    entityId: user.id,
    req,
  });

  return {
    message: "If that email exists, a reset link has been sent.",
    emailDeliveryConfigured: true,
  };
}

async function resetPassword(payload, req) {
  const tokenHash = hashToken(payload.token);
  const reset = await withTransaction(async (client) => {
    const result = await client.query(
      `SELECT pr.*, u.email FROM password_resets pr
       JOIN users u ON u.id = pr.user_id
       WHERE pr.token_hash = $1 AND pr.used_at IS NULL AND pr.expires_at > NOW()
       FOR UPDATE OF pr`,
      [tokenHash]
    );
    const row = result.rows[0];
    if (!row) throw ApiError.badRequest("Reset link is invalid or has expired");

    const passwordHash = await hashPassword(payload.password);
    await client.query("UPDATE users SET password_hash = $1 WHERE id = $2", [passwordHash, row.user_id]);
    await client.query("UPDATE password_resets SET used_at = NOW() WHERE id = $1", [row.id]);
    await client.query(
      "UPDATE refresh_tokens SET revoked_at = NOW() WHERE user_id = $1 AND revoked_at IS NULL",
      [row.user_id]
    );
    return row;
  });

  await logAudit({
    actorId: reset.user_id,
    action: "auth.reset_password",
    entityType: "user",
    entityId: reset.user_id,
    req,
  });

  return { message: "Password updated. Please sign in with your new password." };
}

async function getMe(userId) {
  const result = await query(`SELECT ${USER_COLUMNS} FROM users WHERE id = $1`, [userId]);
  if (!result.rows[0]) throw ApiError.notFound("User not found");
  return serializeUser(result.rows[0]);
}

async function updateProfile(userId, payload, req) {
  const fields = [];
  const values = [];
  let parameterIndex = 1;

  const allowed = ["name", "email", "company", "phone", "avatar_color"];
  const source = { ...payload };
  if (source.avatarColor) source.avatar_color = source.avatarColor;
  delete source.avatarColor;

  if (source.phone === "") source.phone = null;

  for (const key of allowed) {
    if (source[key] !== undefined) {
      fields.push(`${key} = $${parameterIndex}`);
      values.push(source[key]);
      parameterIndex += 1;
    }
  }

  if (source.email !== undefined) {
    fields.push("email_verified = FALSE");
  }

  if (!fields.length) throw ApiError.badRequest("No valid profile fields were provided");

  values.push(userId);
  const result = await withTransaction(async (client) => {
    if (source.email) {
      const existing = await client.query(
        "SELECT id FROM users WHERE email = $1 AND id <> $2",
        [source.email, userId]
      );
      if (existing.rows[0]) throw ApiError.conflict("That email is already in use");
    }

    if (source.phone) {
      await client.query("SELECT pg_advisory_xact_lock(hashtext($1))", [
        `customer-phone:${source.phone}`,
      ]);
      const existing = await client.query(
        "SELECT id FROM users WHERE phone = $1 AND id <> $2",
        [source.phone, userId]
      );
      if (existing.rows[0]) throw ApiError.conflict("That phone number is already in use");
    }

    return client.query(
      `UPDATE users SET ${fields.join(", ")}, updated_at = NOW()
       WHERE id = $${parameterIndex}
       RETURNING ${USER_COLUMNS}`,
      values
    );
  });

  if (!result.rows[0]) throw ApiError.notFound("User not found");

  await logAudit({
    actorId: userId,
    action: "auth.profile_updated",
    entityType: "user",
    entityId: userId,
    metadata: { fields: Object.keys(source) },
    req,
  });

  return serializeUser(result.rows[0]);
}

async function changePassword(userId, payload, req) {
  const user = await withTransaction(async (client) => {
    const result = await client.query(
      "SELECT password_hash FROM users WHERE id = $1 FOR UPDATE",
      [userId]
    );
    const currentUser = result.rows[0];
    if (!currentUser) throw ApiError.notFound("User not found");

    const currentPasswordValid = await comparePassword(
      payload.currentPassword,
      currentUser.password_hash
    );
    if (!currentPasswordValid) {
      throw ApiError.badRequest("Current password is incorrect");
    }

    const passwordHash = await hashPassword(payload.newPassword);
    const updated = await client.query(
      `UPDATE users SET password_hash = $1, updated_at = NOW()
       WHERE id = $2
       RETURNING ${USER_COLUMNS}`,
      [passwordHash, userId]
    );
    await client.query(
      "UPDATE refresh_tokens SET revoked_at = NOW() WHERE user_id = $1 AND revoked_at IS NULL",
      [userId]
    );
    return updated.rows[0];
  });

  const tokens = await issueTokens(user, req);
  await logAudit({
    actorId: userId,
    action: "auth.change_password",
    entityType: "user",
    entityId: userId,
    req,
  });

  return { user: serializeUser(user), tokens };
}

module.exports = {
  register,
  login,
  logout,
  refresh,
  forgotPassword,
  resetPassword,
  getMe,
  updateProfile,
  changePassword,
  issueTokens,
  USER_COLUMNS,
};
