const { query } = require("../../config/database");
const env = require("../../config/env");
const ApiError = require("../../utils/ApiError");
const { toMillimeters, roundMoney, round } = require("../../utils/measure");
const { camelizeRow, camelizeRows } = require("../../utils/serializers");

function executor(client) {
  return client || { query };
}

async function loadProduct(productId, client) {
  const db = executor(client);
  const result = await db.query(
    "SELECT * FROM products WHERE id = $1 AND active = TRUE AND archived_at IS NULL",
    [productId]
  );
  const product = result.rows[0];
  if (!product) throw ApiError.notFound("Product not found or is not available");
  return product;
}

async function loadOptions(productId, client) {
  const db = executor(client);
  const result = await db.query(
    `SELECT * FROM product_options
     WHERE product_id = $1 AND active = TRUE
     ORDER BY group_type, sort_order, label`,
    [productId]
  );
  return result.rows;
}

function resolveOption(options, groupType, label) {
  const group = options.filter((option) => option.group_type === groupType);
  if (!label) return { multiplier: 1, priceAdd: 0, label: null };

  if (!group.length) return { multiplier: 1, priceAdd: 0, label: null };

  const found = group.find((option) => option.label.toLowerCase() === String(label).toLowerCase());
  if (!found) {
    throw ApiError.unprocessable(`Invalid ${groupType}: ${label}`, {
      groupType,
      allowed: group.map((option) => option.label),
    });
  }

  return {
    multiplier: Number(found.multiplier) || 1,
    priceAdd: Number(found.price_add) || 0,
    label: found.label,
  };
}

function computeDimensionMultiplier(product, config) {
  const hasWidth = config.width !== undefined && config.width !== null;
  const hasHeight = config.height !== undefined && config.height !== null;
  if (hasWidth !== hasHeight) {
    throw ApiError.unprocessable("Provide both width and height for a custom size");
  }

  if (!hasWidth || !hasHeight) return null;

  const unit = config.unit || "mm";
  const widthMm = toMillimeters(config.width, unit);
  const heightMm = toMillimeters(config.height, unit);
  if (widthMm <= 0 || heightMm <= 0) throw ApiError.unprocessable("Width and height must be positive");

  const metadata = product.metadata || {};
  const baseWidthMm = Number(metadata.base_width_mm) || 100;
  const baseHeightMm = Number(metadata.base_height_mm) || 100;
  const area = widthMm * heightMm;
  const baseArea = baseWidthMm * baseHeightMm;
  const multiplier = Math.max(area / baseArea, 0.1);

  return {
    multiplier,
    widthMm: round(widthMm, 2),
    heightMm: round(heightMm, 2),
    areaMm2: round(area, 2),
    unit,
  };
}

async function getVolumeDiscount(productId, quantity, client) {
  const db = executor(client);
  const result = await db.query(
    `SELECT * FROM pricing_rules
     WHERE product_id = $1
       AND type = 'volume'
       AND active = TRUE
       AND min_qty <= $2
       AND (max_qty IS NULL OR max_qty >= $2)
     ORDER BY priority DESC, min_qty DESC
     LIMIT 1`,
    [productId, quantity]
  );
  return result.rows[0] || null;
}

async function calculatePrice(params, client = null) {
  const config = { ...(params.configuration || {}), ...params };
  delete config.productId;
  delete config.configuration;

  const quantity = Number(config.quantity);
  if (!Number.isInteger(quantity) || quantity <= 0) {
    throw ApiError.unprocessable("Quantity must be a positive whole number");
  }

  const product = await loadProduct(params.productId, client);
  if (quantity < product.min_qty) {
    throw ApiError.unprocessable(`Minimum quantity for ${product.name} is ${product.min_qty}`, {
      minQty: product.min_qty,
    });
  }

  const options = await loadOptions(product.id, client);
  const dimension = computeDimensionMultiplier(product, config);

  const size = dimension
    ? { multiplier: dimension.multiplier, priceAdd: 0, label: "Custom size" }
    : resolveOption(options, "size", config.size);
  const material = resolveOption(options, "material", config.material || config.stock);
  const finish = resolveOption(options, "finish", config.finish);
  const turnaround = resolveOption(options, "turnaround", config.turnaround);
  const orientation = resolveOption(options, "orientation", config.orientation);

  let rawUnit =
    Number(product.base_price) *
    size.multiplier *
    material.multiplier *
    orientation.multiplier;
  rawUnit += material.priceAdd + finish.priceAdd + orientation.priceAdd;
  rawUnit *= turnaround.multiplier;

  const unitPrice = roundMoney(rawUnit);
  const subtotal = roundMoney(rawUnit * quantity);
  const discountRule = await getVolumeDiscount(product.id, quantity, client);
  const discountRate = discountRule ? Number(discountRule.rate) : 0;
  const discount = roundMoney(subtotal * discountRate);
  const taxable = roundMoney(subtotal - discount);
  const vat = roundMoney(taxable * env.vatRate);
  const total = roundMoney(taxable + vat);

  return {
    productId: product.id,
    productName: product.name,
    quantity,
    unit: product.unit,
    currency: env.currency,
    unitPrice,
    subtotal,
    discountRate,
    discount,
    vatRate: env.vatRate,
    vat,
    total,
    tierLabel: discountRule ? discountRule.name : "Standard rate",
    configuration: {
      width: config.width ?? null,
      height: config.height ?? null,
      unit: config.unit || "mm",
      dimensions: dimension,
      size: size.label,
      material: material.label,
      finish: finish.label,
      turnaround: turnaround.label,
      orientation: orientation.label,
    },
  };
}

async function getPricingRules(productId, client = null) {
  const db = executor(client);
  await loadProduct(productId, client);
  const result = await db.query(
    `SELECT * FROM pricing_rules
     WHERE product_id = $1
     ORDER BY type, priority DESC, min_qty ASC`,
    [productId]
  );
  return camelizeRows(result.rows);
}

async function getDiscounts(productId, client = null) {
  const db = executor(client);
  await loadProduct(productId, client);
  const result = await db.query(
    `SELECT * FROM pricing_rules
     WHERE product_id = $1 AND type = 'volume' AND active = TRUE
     ORDER BY min_qty ASC`,
    [productId]
  );
  return camelizeRows(result.rows);
}

async function listAllRules(filters = {}) {
  const conditions = [];
  const values = [];

  if (filters.productId) {
    values.push(filters.productId);
    conditions.push(`r.product_id = $${values.length}`);
  }
  if (filters.type) {
    values.push(filters.type);
    conditions.push(`r.type = $${values.length}`);
  }

  const where = conditions.length ? `WHERE ${conditions.join(" AND ")}` : "";
  const result = await query(
    `SELECT r.*, p.name AS product_name
     FROM pricing_rules r
     JOIN products p ON p.id = r.product_id
     ${where}
     ORDER BY p.name ASC, r.type ASC, r.priority DESC, r.min_qty ASC
     LIMIT 500`,
    values
  );
  return camelizeRows(result.rows);
}

async function createRule(payload) {
  const product = await loadProduct(payload.productId);
  const result = await query(
    `INSERT INTO pricing_rules (product_id, name, type, min_qty, max_qty, rate, value, description, priority, active)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)
     RETURNING *`,
    [
      product.id,
      payload.name,
      payload.type || "volume",
      payload.minQty || 1,
      payload.maxQty ?? null,
      payload.rate || 0,
      payload.value || 0,
      payload.description || null,
      payload.priority || 0,
      payload.active ?? true,
    ]
  );
  return camelizeRow(result.rows[0]);
}

async function updateRule(ruleId, payload) {
  const existing = await query("SELECT * FROM pricing_rules WHERE id = $1", [ruleId]);
  if (!existing.rows[0]) throw ApiError.notFound("Pricing rule not found");

  if (payload.productId) await loadProduct(payload.productId);

  const map = {
    productId: "product_id",
    name: "name",
    type: "type",
    minQty: "min_qty",
    maxQty: "max_qty",
    rate: "rate",
    value: "value",
    description: "description",
    priority: "priority",
    active: "active",
  };

  const fields = [];
  const values = [];
  for (const [key, column] of Object.entries(map)) {
    if (payload[key] !== undefined) {
      values.push(payload[key]);
      fields.push(`${column} = $${values.length}`);
    }
  }

  if (!fields.length) throw ApiError.badRequest("No fields to update");

  values.push(ruleId);
  const result = await query(
    `UPDATE pricing_rules SET ${fields.join(", ")}, updated_at = NOW()
     WHERE id = $${values.length}
     RETURNING *`,
    values
  );
  return camelizeRow(result.rows[0]);
}

async function deleteRule(ruleId) {
  const result = await query("DELETE FROM pricing_rules WHERE id = $1 RETURNING id", [ruleId]);
  if (!result.rows[0]) throw ApiError.notFound("Pricing rule not found");
  return { id: ruleId };
}

module.exports = {
  calculatePrice,
  getPricingRules,
  getDiscounts,
  listAllRules,
  createRule,
  updateRule,
  deleteRule,
  loadProduct,
  loadOptions,
};
