const { query } = require("../config/database");

async function logAudit({ actorId = null, action, entityType, entityId = null, metadata = {}, req = null }) {
  try {
    await query(
      `INSERT INTO audit_logs (actor_id, action, entity_type, entity_id, metadata, ip, user_agent)
       VALUES ($1, $2, $3, $4, $5, $6, $7)`,
      [
        actorId,
        action,
        entityType,
        entityId ? String(entityId) : null,
        metadata,
        req?.ip || null,
        req?.headers?.["user-agent"] || null,
      ]
    );
  } catch (error) {
    console.error("Failed to write audit log", error.message);
  }
}

module.exports = {
  logAudit,
};
