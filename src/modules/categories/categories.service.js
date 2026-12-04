const { query } = require("../../config/database");
const ApiError = require("../../utils/ApiError");
const { camelizeRows, camelizeRow } = require("../../utils/serializers");
const slugify = require("../../utils/slugify");

function categorySlug(value) {
  const slug = slugify(value);
  if (!slug) throw ApiError.unprocessable("Category slug must contain letters or numbers");
  return slug;
}

function mapCategoryConflict(error) {
  if (error.code === "23505") {
    throw ApiError.conflict("A category with this name or slug already exists");
  }
  throw error;
}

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

async function listAdminCategories() {
  const result = await query(
    `SELECT c.*, COUNT(p.id)::int AS product_count
     FROM categories c
     LEFT JOIN products p ON p.category_id = c.id
     GROUP BY c.id
     ORDER BY c.sort_order ASC, c.name ASC`
  );
  return camelizeRows(result.rows);
}

async function getAdminCategoryById(id) {
  const result = await query(
    `SELECT c.*, COUNT(p.id)::int AS product_count
     FROM categories c
     LEFT JOIN products p ON p.category_id = c.id
     WHERE c.id = $1
     GROUP BY c.id`,
    [id]
  );
  if (!result.rows[0]) throw ApiError.notFound("Category not found");
  return camelizeRow(result.rows[0]);
}

async function createCategory(payload) {
  const slug = categorySlug(payload.slug || payload.name);
  try {
    const result = await query(
      `INSERT INTO categories (name, slug, description, icon, sort_order, active)
       VALUES ($1, $2, $3, $4, $5, $6)
       RETURNING id`,
      [
        payload.name,
        slug,
        payload.description ?? null,
        payload.icon ?? null,
        payload.sortOrder ?? 0,
        payload.active ?? true,
      ]
    );
    return getAdminCategoryById(result.rows[0].id);
  } catch (error) {
    mapCategoryConflict(error);
  }
}

async function updateCategory(id, payload) {
  const columns = {
    name: "name",
    slug: "slug",
    description: "description",
    icon: "icon",
    sortOrder: "sort_order",
    active: "active",
  };
  const assignments = [];
  const values = [];
  for (const [key, column] of Object.entries(columns)) {
    if (payload[key] !== undefined) {
      values.push(key === "slug" ? categorySlug(payload[key]) : payload[key]);
      assignments.push(`${column} = $${values.length}`);
    }
  }

  values.push(id);
  try {
    const result = await query(
      `UPDATE categories SET ${assignments.join(", ")}, updated_at = NOW()
       WHERE id = $${values.length}
       RETURNING id`,
      values
    );
    if (!result.rows[0]) throw ApiError.notFound("Category not found");
    return getAdminCategoryById(id);
  } catch (error) {
    if (error instanceof ApiError) throw error;
    mapCategoryConflict(error);
  }
}

async function deleteCategory(id) {
  let result;
  try {
    result = await query(
      `DELETE FROM categories c
       WHERE c.id = $1
         AND NOT EXISTS (SELECT 1 FROM products p WHERE p.category_id = c.id)
       RETURNING c.id, c.name, c.slug`,
      [id]
    );
  } catch (error) {
    if (error.code === "23503") {
      throw ApiError.conflict("Category is assigned to products and cannot be deleted");
    }
    throw error;
  }

  if (result.rows[0]) return camelizeRow(result.rows[0]);

  const existing = await query("SELECT id FROM categories WHERE id = $1", [id]);
  if (!existing.rows[0]) throw ApiError.notFound("Category not found");
  throw ApiError.conflict("Category is assigned to products and cannot be deleted");
}

module.exports = {
  listCategories,
  getCategoryBySlug,
  listAdminCategories,
  getAdminCategoryById,
  createCategory,
  updateCategory,
  deleteCategory,
};
