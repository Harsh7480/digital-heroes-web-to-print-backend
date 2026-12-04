const { query } = require("../config/database");

async function createNotification(userId, { title, body, type = "info", data = {} }, client = null) {
  const db = client || { query };
  const result = await db.query(
    `INSERT INTO notifications (user_id, title, body, type, data)
     VALUES ($1, $2, $3, $4, $5)
     RETURNING *`,
    [userId, title, body, type, data]
  );
  return result.rows[0];
}

async function notifyRoles(roles, { title, body, type = "info", data = {} }, client = null) {
  const db = client || { query };
  const result = await db.query(
    `INSERT INTO notifications (user_id, title, body, type, data)
     SELECT id, $1, $2, $3, $4 FROM users WHERE role = ANY($5::text[]) AND status = 'active'
     RETURNING id`,
    [title, body, type, data, roles]
  );
  return result.rowCount;
}

async function listNotifications(userId, { unreadOnly = false, limit = 50 } = {}) {
  const result = await query(
    `SELECT * FROM notifications
     WHERE user_id = $1 ${unreadOnly ? "AND read = FALSE" : ""}
     ORDER BY created_at DESC
     LIMIT $2`,
    [userId, limit]
  );
  return result.rows;
}

async function markNotificationRead(userId, notificationId) {
  const result = await query(
    `UPDATE notifications SET read = TRUE
     WHERE id = $1 AND user_id = $2
     RETURNING *`,
    [notificationId, userId]
  );
  return result.rows[0] || null;
}

async function markAllNotificationsRead(userId) {
  const result = await query(
    "UPDATE notifications SET read = TRUE WHERE user_id = $1 AND read = FALSE RETURNING id",
    [userId]
  );
  return result.rowCount;
}

async function unreadCount(userId) {
  const result = await query(
    "SELECT COUNT(*)::int AS count FROM notifications WHERE user_id = $1 AND read = FALSE",
    [userId]
  );
  return result.rows[0].count;
}

module.exports = {
  createNotification,
  notifyRoles,
  listNotifications,
  markNotificationRead,
  markAllNotificationsRead,
  unreadCount,
};
