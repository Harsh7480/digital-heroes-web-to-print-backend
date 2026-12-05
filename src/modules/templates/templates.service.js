const { query } = require("../../config/database");
const ApiError = require("../../utils/ApiError");
const { camelizeRow, camelizeRows } = require("../../utils/serializers");

async function assertActiveProduct(productId) {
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

function containsImageReference(value) {
  if (Array.isArray(value)) return value.some(containsImageReference);
  if (!value || typeof value !== "object") return false;
  if (value.type === "image") return true;
  return Object.entries(value).some(
    ([key, child]) =>
      key === "backgroundImage" ||
      key === "overlayImage" ||
      (key === "src" &&
        typeof child === "string" &&
        /^(?:dh-upload:|https?:|data:image)/i.test(child)) ||
      containsImageReference(child)
  );
}

function assertReusableCanvas(canvasJson) {
  if (!canvasJson || typeof canvasJson !== "object" || Array.isArray(canvasJson)) {
    throw ApiError.unprocessable("Template artwork must be a canvas object");
  }
  if (!Array.isArray(canvasJson.objects)) {
    throw ApiError.unprocessable("Template artwork must contain a canvas objects list");
  }
  if (
    canvasJson.objects.some((object) => !object || typeof object !== "object") ||
    containsImageReference(canvasJson)
  ) {
    throw ApiError.unprocessable(
      "Reusable templates cannot reference private image uploads. Customers can add their own images."
    );
  }
}

const ADMIN_TEMPLATE_SELECT = `
  SELECT t.*, p.name AS product_name, p.slug AS product_slug,
         COUNT(d.id)::int AS uses
  FROM design_templates t
  JOIN products p ON p.id = t.product_id
  LEFT JOIN designs d ON d.template_id = t.id
`;

async function listAdminTemplates(params = {}) {
  const conditions = [];
  const values = [];
  if (params.search) {
    values.push(`%${params.search}%`);
    conditions.push(`(t.name ILIKE $${values.length} OR p.name ILIKE $${values.length})`);
  }
  if (params.status) {
    values.push(params.status);
    conditions.push(`t.status = $${values.length}`);
  }
  if (params.productId) {
    values.push(params.productId);
    conditions.push(`t.product_id = $${values.length}`);
  }
  const where = conditions.length ? `WHERE ${conditions.join(" AND ")}` : "";
  const result = await query(
    `${ADMIN_TEMPLATE_SELECT}
     ${where}
     GROUP BY t.id, p.name, p.slug
     ORDER BY t.updated_at DESC, t.name`,
    values
  );
  return camelizeRows(result.rows);
}

async function getAdminTemplate(id) {
  const result = await query(
    `${ADMIN_TEMPLATE_SELECT}
     WHERE t.id = $1
     GROUP BY t.id, p.name, p.slug`,
    [id]
  );
  if (!result.rows[0]) throw ApiError.notFound("Template not found");
  return camelizeRow(result.rows[0]);
}

async function createTemplate(userId, payload) {
  await assertActiveProduct(payload.productId);
  assertReusableCanvas(payload.canvasJson);
  const result = await query(
    `INSERT INTO design_templates (
       name, product_id, status, canvas_json, canvas_width, canvas_height,
       printable_area, created_by
     ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
     RETURNING id`,
    [
      payload.name,
      payload.productId,
      payload.status || "draft",
      JSON.stringify(payload.canvasJson),
      payload.canvasWidth ?? null,
      payload.canvasHeight ?? null,
      JSON.stringify(payload.printableArea || {}),
      userId,
    ]
  );
  return getAdminTemplate(result.rows[0].id);
}

async function updateTemplate(id, payload) {
  if (payload.canvasJson !== undefined) assertReusableCanvas(payload.canvasJson);
  if (payload.status === "published") {
    const existing = await query(
      "SELECT product_id FROM design_templates WHERE id = $1",
      [id]
    );
    if (!existing.rows[0]) throw ApiError.notFound("Template not found");
    await assertActiveProduct(existing.rows[0].product_id);
  }
  const columns = {
    name: "name",
    status: "status",
    canvasJson: "canvas_json",
    canvasWidth: "canvas_width",
    canvasHeight: "canvas_height",
    printableArea: "printable_area",
  };
  const jsonFields = new Set(["canvasJson", "printableArea"]);
  const values = [];
  const fields = [];
  for (const [key, column] of Object.entries(columns)) {
    if (payload[key] === undefined) continue;
    values.push(jsonFields.has(key) ? JSON.stringify(payload[key]) : payload[key]);
    fields.push(`${column} = $${values.length}`);
  }
  if (!fields.length) throw ApiError.badRequest("No fields to update");
  values.push(id);
  const result = await query(
    `UPDATE design_templates
     SET ${fields.join(", ")}, updated_at = NOW()
     WHERE id = $${values.length}
     RETURNING id`,
    values
  );
  if (!result.rows[0]) throw ApiError.notFound("Template not found");
  return getAdminTemplate(id);
}

async function deleteTemplate(id) {
  const result = await query(
    "DELETE FROM design_templates WHERE id = $1 RETURNING id",
    [id]
  );
  if (!result.rows[0]) throw ApiError.notFound("Template not found");
  return { id: result.rows[0].id, deleted: true };
}

async function listAvailableTemplates(productId) {
  const result = await query(
    `SELECT t.id, t.name, t.product_id, p.name AS product_name,
            p.slug AS product_slug, t.updated_at
     FROM design_templates t
     JOIN products p ON p.id = t.product_id
     JOIN categories c ON c.id = p.category_id
     WHERE t.status = 'published'
       AND t.product_id = $1
       AND p.active = TRUE
       AND p.archived_at IS NULL
       AND c.active = TRUE
     ORDER BY t.name`,
    [productId]
  );
  return camelizeRows(result.rows);
}

async function createDesignFromTemplate(userId, templateId, name) {
  const result = await query(
    `INSERT INTO designs (
       user_id, product_id, name, canvas_json, canvas_width, canvas_height,
       printable_area, assets, version, status, thumbnail_url, template_id
     )
     SELECT $1, t.product_id, COALESCE($2, t.name), t.canvas_json,
            t.canvas_width, t.canvas_height, t.printable_area,
            '[]'::jsonb, 1, 'draft', NULL, t.id
     FROM design_templates t
     JOIN products p ON p.id = t.product_id
     JOIN categories c ON c.id = p.category_id
     WHERE t.id = $3
       AND t.status = 'published'
       AND p.active = TRUE
       AND p.archived_at IS NULL
       AND c.active = TRUE
     RETURNING *`,
    [userId, name || null, templateId]
  );
  if (!result.rows[0]) throw ApiError.notFound("Available template not found");
  return camelizeRow(result.rows[0]);
}

module.exports = {
  listAdminTemplates,
  getAdminTemplate,
  createTemplate,
  updateTemplate,
  deleteTemplate,
  listAvailableTemplates,
  createDesignFromTemplate,
};
