const { query } = require("../../config/database");
const env = require("../../config/env");
const ApiError = require("../../utils/ApiError");
const { toMillimeters, roundMoney, round } = require("../../utils/measure");
const { camelizeRow, camelizeRows } = require("../../utils/serializers");
const { calculateGST } = require("../../services/tax.service");

const OPTION_GROUPS = [
  { groupType: "size", configKeys: ["size"], outputKey: "size" },
  { groupType: "material", configKeys: ["material", "stock"], outputKey: "material" },
  { groupType: "finish", configKeys: ["finish"], outputKey: "finish" },
  { groupType: "turnaround", configKeys: ["turnaround"], outputKey: "turnaround" },
  { groupType: "orientation", configKeys: ["orientation"], outputKey: "orientation" },
  { groupType: "shape", configKeys: ["shape"], outputKey: "shape" },
  { groupType: "adhesive", configKeys: ["adhesive"], outputKey: "adhesive" },
  { groupType: "ink_color", configKeys: ["inkColor", "ink_color"], outputKey: "inkColor" },
  { groupType: "numbering", configKeys: ["numbering"], outputKey: "numbering" },
  { groupType: "mounting", configKeys: ["mounting"], outputKey: "mounting" },
  { groupType: "handle_type", configKeys: ["handleType", "handle_type"], outputKey: "handleType" },
  { groupType: "engraving", configKeys: ["engraving"], outputKey: "engraving" },
  { groupType: "ribbon", configKeys: ["ribbon"], outputKey: "ribbon" },
  { groupType: "thickness", configKeys: ["thickness"], outputKey: "thickness" },
  { groupType: "wood_type", configKeys: ["woodType", "wood_type"], outputKey: "woodType" },
  { groupType: "design", configKeys: ["design"], outputKey: "design" },
];

function executor(client) {
  return client || { query };
}

function calculateRawUnitPrice(basePrice, selectedOptions) {
  const optionCharges = selectedOptions.reduce(
    (sum, option) => sum + option.priceAdd,
    0
  );
  const optionMultiplier = selectedOptions.reduce(
    (product, option) => product * option.multiplier,
    1
  );
  return (Number(basePrice) + optionCharges) * optionMultiplier;
}

function calculateOptionUnitPrice(basePrice, selectedOptions) {
  return roundMoney(calculateRawUnitPrice(basePrice, selectedOptions));
}

async function loadProduct(productId, client) {
  const db = executor(client);
  const result = await db.query(
    `SELECT p.*
     FROM products p
     JOIN categories c ON c.id = p.category_id
     WHERE p.id = $1 AND p.active = TRUE AND p.archived_at IS NULL AND c.active = TRUE`,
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

  const selected = {};
  for (const group of OPTION_GROUPS) {
    const label = group.configKeys
      .map((key) => config[key])
      .find((value) => value !== undefined && value !== null && value !== "");
    selected[group.outputKey] =
      group.groupType === "size" && dimension
        ? { multiplier: dimension.multiplier, priceAdd: 0, label: "Custom size" }
        : resolveOption(options, group.groupType, label);
  }

  const requiredGroups = Array.isArray(product.metadata?.configuration_fields)
    ? product.metadata.configuration_fields
    : [];
  for (const requiredGroup of requiredGroups) {
    const group = OPTION_GROUPS.find((optionGroup) => optionGroup.groupType === requiredGroup);
    if (group && !selected[group.outputKey].label) {
      throw ApiError.unprocessable(`Select ${requiredGroup} for ${product.name}`, {
        groupType: requiredGroup,
      });
    }
  }

  const rawUnit = calculateRawUnitPrice(product.base_price, Object.values(selected));

  const unitPrice = roundMoney(rawUnit);
  const subtotal = roundMoney(rawUnit * quantity);
  const discountRule = await getVolumeDiscount(product.id, quantity, client);
  const discountRate = discountRule ? Number(discountRule.rate) : 0;
  const discount = roundMoney(subtotal * discountRate);
  const taxable = roundMoney(subtotal - discount);
  const gst = calculateGST(taxable, env.gstRate);
  const total = gst.totalAmount;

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
    taxType: env.taxType,
    gstRate: gst.gstRate,
    gst: gst.gstAmount,
    total,
    tierLabel: discountRule ? discountRule.name : "Standard rate",
    configuration: {
      width: config.width ?? null,
      height: config.height ?? null,
      unit: config.unit || "mm",
      dimensions: dimension,
      ...Object.fromEntries(
        Object.entries(selected).map(([key, option]) => [key, option.label])
      ),
      stock: selected.material.label,
    },
  };
}

async function resolveQuoteProduct(item, client) {
  if (item.productId) return loadProduct(item.productId, client);

  const db = executor(client);
  const result = await db.query(
    `SELECT p.*
     FROM products p
     JOIN categories c ON c.id = p.category_id
     WHERE p.slug = $1 AND p.active = TRUE AND p.archived_at IS NULL AND c.active = TRUE`,
    [item.productSlug]
  );
  const product = result.rows[0];
  if (!product) throw ApiError.notFound(`Product not found: ${item.productSlug}`);
  return product;
}

function quoteItemConfiguration(item) {
  const config = { ...(item.configuration || {}) };
  const keys = ["size", "material", "stock", "finish", "turnaround", "orientation", "width", "height", "unit"];
  for (const key of keys) {
    if (item[key] !== undefined) config[key] = item[key];
  }
  return config;
}

async function calculateCartQuote(items, client = null) {
  const quotes = [];
  let subtotal = 0;
  let discount = 0;
  let gst = 0;
  let total = 0;
  let currency = env.currency;
  let taxType = env.taxType;
  let gstRate = env.gstRate;

  for (let index = 0; index < items.length; index += 1) {
    const item = items[index];
    try {
      const product = await resolveQuoteProduct(item, client);
      const quote = await calculatePrice(
        {
          productId: product.id,
          quantity: item.quantity,
          configuration: quoteItemConfiguration(item),
        },
        client
      );

      if (!quotes.length) {
        currency = quote.currency;
        taxType = quote.taxType;
        gstRate = quote.gstRate;
      } else if (quote.currency !== currency) {
        throw ApiError.unprocessable("All cart items must use the same currency");
      }

      quotes.push({
        key: item.key || null,
        index,
        valid: true,
        ...quote,
        productSlug: product.slug,
      });
      subtotal += quote.subtotal;
      discount += quote.discount;
      gst += quote.gst;
      total += quote.total;
    } catch (error) {
      if (!(error instanceof ApiError) || error.statusCode >= 500) throw error;
      quotes.push({
        key: item.key || null,
        index,
        valid: false,
        productId: item.productId || null,
        productSlug: item.productSlug || null,
        quantity: item.quantity,
        error: error.message,
      });
    }
  }

  return {
    valid: quotes.every((quote) => quote.valid),
    items: quotes,
    summary: {
      itemCount: quotes.reduce((sum, quote) => sum + Number(quote.quantity || 0), 0),
      lineCount: quotes.length,
      pricedLineCount: quotes.filter((quote) => quote.valid).length,
      subtotal: roundMoney(subtotal),
      discount: roundMoney(discount),
      gst: roundMoney(gst),
      taxType,
      gstRate,
      total: roundMoney(total),
      currency,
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
  calculateCartQuote,
  getPricingRules,
  getDiscounts,
  listAllRules,
  createRule,
  updateRule,
  deleteRule,
  loadProduct,
  loadOptions,
  calculateOptionUnitPrice,
};
