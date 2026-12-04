const { query, withTransaction } = require("../../config/database");
const ApiError = require("../../utils/ApiError");
const { camelizeRow, camelizeRows } = require("../../utils/serializers");

const ADDRESS_COLUMNS =
  "id, user_id, label, name, line1, line2, city, state, postal_code, country, phone, is_default, created_at, updated_at";

async function listAddresses(userId) {
  const result = await query(
    `SELECT ${ADDRESS_COLUMNS} FROM user_addresses
     WHERE user_id = $1 ORDER BY is_default DESC, updated_at DESC`,
    [userId]
  );
  return camelizeRows(result.rows);
}

async function createAddress(userId, payload) {
  return withTransaction(async (client) => {
    const countResult = await client.query(
      "SELECT COUNT(*)::int AS count FROM user_addresses WHERE user_id = $1",
      [userId]
    );
    const isDefault = payload.isDefault === true || countResult.rows[0].count === 0;
    if (isDefault) {
      await client.query("UPDATE user_addresses SET is_default = FALSE WHERE user_id = $1", [userId]);
    }

    const result = await client.query(
      `INSERT INTO user_addresses
        (user_id, label, name, line1, line2, city, state, postal_code, country, phone, is_default)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
       RETURNING ${ADDRESS_COLUMNS}`,
      [
        userId,
        payload.label || "Delivery",
        payload.name,
        payload.line1,
        payload.line2 || null,
        payload.city,
        payload.state,
        payload.postalCode,
        payload.country,
        payload.phone,
        isDefault,
      ]
    );
    return camelizeRow(result.rows[0]);
  });
}

async function updateAddress(userId, addressId, payload) {
  return withTransaction(async (client) => {
    const currentResult = await client.query(
      `SELECT ${ADDRESS_COLUMNS} FROM user_addresses WHERE id = $1 AND user_id = $2`,
      [addressId, userId]
    );
    const current = currentResult.rows[0];
    if (!current) throw ApiError.notFound("Address not found");

    const fields = {
      label: "label",
      name: "name",
      line1: "line1",
      line2: "line2",
      city: "city",
      state: "state",
      postalCode: "postal_code",
      country: "country",
      phone: "phone",
      isDefault: "is_default",
    };
    const entries = Object.entries(fields).filter(([key]) => payload[key] !== undefined);
    if (payload.isDefault === true) {
      await client.query("UPDATE user_addresses SET is_default = FALSE WHERE user_id = $1", [userId]);
    }

    const values = entries.map(([key]) => payload[key] === "" && key === "line2" ? null : payload[key]);
    const assignments = entries.map(([, column], index) => `${column} = $${index + 1}`);
    assignments.push("updated_at = NOW()");
    values.push(addressId, userId);

    const result = await client.query(
      `UPDATE user_addresses SET ${assignments.join(", ")}
       WHERE id = $${values.length - 1} AND user_id = $${values.length}
       RETURNING ${ADDRESS_COLUMNS}`,
      values
    );
    return camelizeRow(result.rows[0]);
  });
}

async function deleteAddress(userId, addressId) {
  return withTransaction(async (client) => {
    const deleted = await client.query(
      `DELETE FROM user_addresses WHERE id = $1 AND user_id = $2
       RETURNING id, is_default`,
      [addressId, userId]
    );
    if (!deleted.rows[0]) throw ApiError.notFound("Address not found");

    if (deleted.rows[0].is_default) {
      await client.query(
        `UPDATE user_addresses SET is_default = TRUE, updated_at = NOW()
         WHERE id = (
           SELECT id FROM user_addresses WHERE user_id = $1
           ORDER BY updated_at DESC LIMIT 1
         )`,
        [userId]
      );
    }
    return { deleted: true };
  });
}

module.exports = {
  listAddresses,
  createAddress,
  updateAddress,
  deleteAddress,
};
