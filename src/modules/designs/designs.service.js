const { query } = require("../../config/database");
const ApiError = require("../../utils/ApiError");
const { camelizeRow } = require("../../utils/serializers");
const { getPagination, buildMeta } = require("../../utils/pagination");

const DESIGN_SELECT = `d.*, p.name AS product_name, p.slug AS product_slug`;

function canAccess(design, userId, role) {
  return design.user_id === userId || role === "admin";
}

async function assertProduct(productId) {
  if (!productId) return;
  const result = await query(
    `SELECT p.id
     FROM products p
     JOIN categories c ON c.id = p.category_id
     WHERE p.id = $1
       AND p.active = TRUE
       AND p.archived_at IS NULL
       AND c.active = TRUE`,
    [productId]
  );
  if (!result.rows[0]) throw ApiError.unprocessable("Active product not found");
}

async function listDesigns(userId, params = {}) {
  const { page, limit, offset } = getPagination(params);
  const conditions = ["d.user_id = $1", "d.deleted_at IS NULL"];
  const values = [userId];

  if (params.status) {
    values.push(params.status);
    conditions.push(`d.status = $${values.length}`);
  }

  if (params.search) {
    values.push(`%${params.search}%`);
    conditions.push(`d.name ILIKE $${values.length}`);
  }

  const where = `WHERE ${conditions.join(" AND ")}`;
  const countResult = await query(`SELECT COUNT(*)::int AS total FROM designs d ${where}`, values);
  const result = await query(
    `SELECT ${DESIGN_SELECT}
     FROM designs d
     LEFT JOIN products p ON p.id = d.product_id
     ${where}
     ORDER BY d.updated_at DESC
     LIMIT $${values.length + 1} OFFSET $${values.length + 2}`,
    [...values, limit, offset]
  );

  return {
    designs: result.rows.map(camelizeRow),
    meta: buildMeta({ page, limit, total: countResult.rows[0].total }),
  };
}

async function getDesign(id, userId, role) {
  const result = await query(
    `SELECT ${DESIGN_SELECT}
     FROM designs d
     LEFT JOIN products p ON p.id = d.product_id
     WHERE d.id = $1 AND d.deleted_at IS NULL`,
    [id]
  );

  const design = result.rows[0];
  if (!design) throw ApiError.notFound("Design not found");
  if (!canAccess(design, userId, role)) throw ApiError.forbidden("You cannot access this design");

  return camelizeRow(design);
}

async function createDesign(userId, payload) {
  await assertProduct(payload.productId);

  const result = await query(
    `INSERT INTO designs (
       user_id, product_id, name, canvas_json, canvas_width, canvas_height,
       printable_area, assets, version, status, thumbnail_url
     ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,1,'draft',$9)
     RETURNING *`,
    [
      userId,
      payload.productId || null,
      payload.name,
      JSON.stringify(payload.canvasJson),
      payload.canvasWidth ?? null,
      payload.canvasHeight ?? null,
      JSON.stringify(payload.printableArea || {}),
      JSON.stringify(payload.assets || []),
      payload.thumbnailUrl || null,
    ]
  );

  return camelizeRow(result.rows[0]);
}

async function updateDesign(id, userId, role, payload) {
  const existing = await getDesign(id, userId, role);
  if (payload.productId !== undefined && payload.productId !== existing.productId) {
    await assertProduct(payload.productId);
  }

  const map = {
    name: "name",
    productId: "product_id",
    canvasJson: "canvas_json",
    canvasWidth: "canvas_width",
    canvasHeight: "canvas_height",
    printableArea: "printable_area",
    assets: "assets",
    thumbnailUrl: "thumbnail_url",
  };

  const fields = [];
  const values = [];
  for (const [key, column] of Object.entries(map)) {
    if (payload[key] !== undefined) {
      values.push(
        ["canvasJson", "printableArea", "assets"].includes(key)
          ? JSON.stringify(payload[key])
          : payload[key]
      );
      fields.push(`${column} = $${values.length}`);
    }
  }

  if (payload.productId !== undefined && payload.productId !== existing.productId) {
    fields.push("template_id = NULL");
  }

  if (!fields.length) throw ApiError.badRequest("No fields to update");

  values.push(id);
  const result = await query(
    `UPDATE designs
     SET ${fields.join(", ")}, version = version + 1, updated_at = NOW()
     WHERE id = $${values.length}
     RETURNING *`,
    values
  );

  return camelizeRow(result.rows[0]);
}

async function deleteDesign(id, userId, role) {
  const existing = await getDesign(id, userId, role);
  await query("UPDATE designs SET deleted_at = NOW() WHERE id = $1", [existing.id]);
  return { id: existing.id, deleted: true };
}

async function duplicateDesign(id, userId, role) {
  const existing = await getDesign(id, userId, role);
  if (existing.productId) await assertProduct(existing.productId);
  const result = await query(
    `INSERT INTO designs (
       user_id, product_id, name, canvas_json, canvas_width, canvas_height,
       printable_area, assets, version, status, thumbnail_url
     ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,1,'draft',$9)
     RETURNING *`,
    [
      userId,
      existing.productId || null,
      `Copy of ${existing.name}`,
      JSON.stringify(existing.canvasJson || {}),
      existing.canvasWidth ?? null,
      existing.canvasHeight ?? null,
      JSON.stringify(existing.printableArea || {}),
      JSON.stringify(existing.assets || []),
      existing.thumbnailUrl || null,
    ]
  );

  return camelizeRow(result.rows[0]);
}

module.exports = {
  listDesigns,
  getDesign,
  createDesign,
  updateDesign,
  deleteDesign,
  duplicateDesign,
};
