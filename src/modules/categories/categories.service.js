const { query } = require("../../config/database");
const ApiError = require("../../utils/ApiError");
const { camelizeRows, camelizeRow } = require("../../utils/serializers");

async function listCategories({ includeInactive = false } = {}) {
  const result = await query(
    `SELECT c.*, COUNT(p.id)::int AS product_count
     FROM categories c
     LEFT JOIN products p ON p.category_id = c.id AND p.active = TRUE AND p.archived_at IS NULL
     ${includeInactive ? "" : "WHERE c.active = TRUE"}
     GROUP BY c.id
     ORDER BY c.sort_order ASC, c.name ASC`
  );
  return camelizeRows(result.rows);
}

async function getCategoryBySlug(slug) {
  const result = await query(
    `SELECT c.*, COUNT(p.id)::int AS product_count
     FROM categories c
     LEFT JOIN products p ON p.category_id = c.id AND p.active = TRUE AND p.archived_at IS NULL
     WHERE c.slug = $1 AND c.active = TRUE
     GROUP BY c.id`,
    [slug]
  );
  if (!result.rows[0]) throw ApiError.notFound("Category not found");
  return camelizeRow(result.rows[0]);
}

module.exports = {
  listCategories,
  getCategoryBySlug,
};
