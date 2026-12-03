const { query, withTransaction } = require("../../config/database");
const ApiError = require("../../utils/ApiError");
const slugify = require("../../utils/slugify");
const { camelizeRow, camelizeRows, serializeProduct } = require("../../utils/serializers");
const { getPagination, buildMeta } = require("../../utils/pagination");

const GROUP_TO_KEY = {
  size: "sizes",
  material: "stocks",
  finish: "finishes",
  turnaround: "turnaround",
  orientation: "orientations",
};

const OPTION_FIELDS = {
  sizes: "size",
  materials: "material",
  finishes: "finish",
  turnaround: "turnaround",
  orientations: "orientation",
};

function mapProduct(row) {
  const product = serializeProduct(row);
  if (product.categoryName) {
    product.category = product.categoryName;
    delete product.categoryName;
  }
  return product;
}

function groupOptions(rows) {
  const groups = {
    sizes: [],
    stocks: [],
    finishes: [],
    turnaround: [],
    orientations: [],
  };

  for (const row of rows) {
    const option = camelizeRow(row);
    const key = GROUP_TO_KEY[option.groupType];
    if (key) groups[key].push(option);
  }

  return groups;
}

async function getProductOptions(productId) {
  const result = await query(
    `SELECT id, product_id, group_type, label, multiplier, price_add, sort_order
     FROM product_options
     WHERE product_id = $1 AND active = TRUE
     ORDER BY group_type, sort_order, label`,
    [productId]
  );
  const options = camelizeRows(result.rows);
  return {
    options,
    ...groupOptions(result.rows),
  };
}

async function listProducts(params = {}) {
  const { page, limit, offset } = getPagination(params);
  const includeInactive = Boolean(params.includeInactive);
  const conditions = [];
  const values = [];

  if (!includeInactive) {
    conditions.push("p.active = TRUE", "p.archived_at IS NULL");
  } else if (params.active !== undefined) {
    values.push(params.active);
    conditions.push(`p.active = $${values.length}`);
  }

  if (params.category) {
    values.push(params.category);
    conditions.push(`(c.slug = $${values.length} OR LOWER(c.name) = LOWER($${values.length}))`);
  }

  if (params.search) {
    values.push(`%${params.search}%`);
    conditions.push(`(p.name ILIKE $${values.length} OR p.tagline ILIKE $${values.length})`);
  }

  if (params.featured !== undefined) {
    values.push(params.featured);
    conditions.push(`p.featured = $${values.length}`);
  }

  if (params.trending !== undefined) {
    values.push(params.trending);
    conditions.push(`p.trending = $${values.length}`);
  }

  const where = conditions.length ? `WHERE ${conditions.join(" AND ")}` : "";

  const sortMap = {
    newest: "p.created_at DESC",
    name: "p.name ASC",
    price_asc: "p.base_price ASC",
    price_desc: "p.base_price DESC",
    rating: "p.rating DESC, p.reviews DESC",
  };
  const orderBy = sortMap[params.sort] || sortMap.newest;

  const countResult = await query(
    `SELECT COUNT(*)::int AS total
     FROM products p
     JOIN categories c ON c.id = p.category_id
     ${where}`,
    values
  );

  const dataValues = [...values, limit, offset];
  const result = await query(
    `SELECT p.*, c.name AS category_name, c.slug AS category_slug
     FROM products p
     JOIN categories c ON c.id = p.category_id
     ${where}
     ORDER BY ${orderBy}
     LIMIT $${dataValues.length - 1} OFFSET $${dataValues.length}`,
    dataValues
  );

  return {
    products: result.rows.map(mapProduct),
    meta: buildMeta({ page, limit, total: countResult.rows[0].total }),
  };
}

async function getProductById(id, includeInactive = false) {
  const result = await query(
    `SELECT p.*, c.name AS category_name, c.slug AS category_slug
     FROM products p
     JOIN categories c ON c.id = p.category_id
     WHERE p.id = $1 ${includeInactive ? "" : "AND p.active = TRUE AND p.archived_at IS NULL"}`,
    [id]
  );

  const row = result.rows[0];
  if (!row) throw ApiError.notFound("Product not found");

  const product = mapProduct(row);
  const options = await getProductOptions(product.id);
  return { ...product, ...options };
}

async function getProductBySlug(slug) {
  const result = await query(
    `SELECT p.*, c.name AS category_name, c.slug AS category_slug
     FROM products p
     JOIN categories c ON c.id = p.category_id
     WHERE p.slug = $1 AND p.active = TRUE AND p.archived_at IS NULL`,
    [slug]
  );

  const row = result.rows[0];
  if (!row) throw ApiError.notFound("Product not found");

  const product = mapProduct(row);
  const options = await getProductOptions(product.id);
  return { ...product, ...options };
}

async function resolveCategoryId(client, payload) {
  let result;

  if (payload.categoryId) {
    result = await client.query("SELECT id FROM categories WHERE id = $1", [payload.categoryId]);
  } else if (payload.categorySlug) {
    result = await client.query("SELECT id FROM categories WHERE slug = $1", [payload.categorySlug]);
  } else if (payload.categoryName) {
    result = await client.query("SELECT id FROM categories WHERE LOWER(name) = LOWER($1)", [
      payload.categoryName,
    ]);
  }

  if (!result?.rows[0]) throw ApiError.unprocessable("Category not found");
  return result.rows[0].id;
}

async function replaceOptions(client, productId, options) {
  for (const [key, groupType] of Object.entries(OPTION_FIELDS)) {
    const items = options[key];
    if (!Array.isArray(items)) continue;

    await client.query("DELETE FROM product_options WHERE product_id = $1 AND group_type = $2", [
      productId,
      groupType,
    ]);

    for (let index = 0; index < items.length; index += 1) {
      const item = items[index];
      await client.query(
        `INSERT INTO product_options (product_id, group_type, label, multiplier, price_add, sort_order)
         VALUES ($1, $2, $3, $4, $5, $6)`,
        [
          productId,
          groupType,
          item.label,
          item.multiplier ?? 1,
          item.priceAdd ?? 0,
          item.sortOrder ?? index,
        ]
      );
    }
  }
}

async function createProduct(payload, actorId, req) {
  const productId = await withTransaction(async (client) => {
    const categoryId = await resolveCategoryId(client, payload);
    const slug = slugify(payload.slug || payload.name);

    const result = await client.query(
      `INSERT INTO products (
         slug, name, category_id, tagline, description, base_price, unit, min_qty,
         rating, reviews, badge, from_color, to_color, icon, tags, features,
         featured, trending, active, metadata
       ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20)
       RETURNING id`,
      [
        slug,
        payload.name,
        categoryId,
        payload.tagline || null,
        payload.description || null,
        payload.basePrice,
        payload.unit || "unit",
        payload.minQty || 1,
        payload.rating || 0,
        payload.reviews || 0,
        payload.badge || null,
        payload.from || "#4f46e5",
        payload.to || "#7c3aed",
        payload.icon || null,
        payload.tags || [],
        payload.features || [],
        payload.featured ?? false,
        payload.trending ?? false,
        payload.active ?? true,
        payload.metadata || {},
      ]
    );

    const id = result.rows[0].id;
    if (payload.options) await replaceOptions(client, id, payload.options);
    return id;
  });

  return getProductById(productId, true);
}

async function updateProduct(id, payload, actorId) {
  await withTransaction(async (client) => {
    const existing = await client.query("SELECT id FROM products WHERE id = $1", [id]);
    if (!existing.rows[0]) throw ApiError.notFound("Product not found");

    const fields = [];
    const values = [];
    const map = {
      name: "name",
      slug: "slug",
      tagline: "tagline",
      description: "description",
      basePrice: "base_price",
      unit: "unit",
      minQty: "min_qty",
      rating: "rating",
      reviews: "reviews",
      badge: "badge",
      from: "from_color",
      to: "to_color",
      icon: "icon",
      tags: "tags",
      features: "features",
      featured: "featured",
      trending: "trending",
      active: "active",
      metadata: "metadata",
    };

    for (const [key, column] of Object.entries(map)) {
      if (payload[key] !== undefined) {
        values.push(key === "slug" ? slugify(payload[key]) : payload[key]);
        fields.push(`${column} = $${values.length}`);
      }
    }

    if (payload.categoryId || payload.categorySlug || payload.categoryName) {
      const categoryId = await resolveCategoryId(client, payload);
      values.push(categoryId);
      fields.push(`category_id = $${values.length}`);
    }

    if (fields.length) {
      values.push(id);
      await client.query(
        `UPDATE products SET ${fields.join(", ")}, updated_at = NOW()
         WHERE id = $${values.length}`,
        values
      );
    }

    if (payload.options) await replaceOptions(client, id, payload.options);
  });

  return getProductById(id, true);
}

async function archiveProduct(id) {
  const result = await query(
    `UPDATE products SET active = FALSE, archived_at = NOW(), updated_at = NOW()
     WHERE id = $1
     RETURNING id`,
    [id]
  );
  if (!result.rows[0]) throw ApiError.notFound("Product not found");
  return getProductById(id, true);
}

async function addProductOptions(productId, payload) {
  return withTransaction(async (client) => {
    const existing = await client.query("SELECT id FROM products WHERE id = $1", [productId]);
    if (!existing.rows[0]) throw ApiError.notFound("Product not found");

    const items = payload.options ? payload.options : [payload];
    for (let index = 0; index < items.length; index += 1) {
      const item = items[index];
      await client.query(
        `INSERT INTO product_options (product_id, group_type, label, multiplier, price_add, sort_order)
         VALUES ($1, $2, $3, $4, $5, $6)
         ON CONFLICT (product_id, group_type, label) DO UPDATE SET
           multiplier = EXCLUDED.multiplier,
           price_add = EXCLUDED.price_add,
           sort_order = EXCLUDED.sort_order,
           active = TRUE,
           updated_at = NOW()`,
        [
          productId,
          payload.groupType,
          item.label,
          item.multiplier ?? 1,
          item.priceAdd ?? 0,
          item.sortOrder ?? index,
        ]
      );
    }

    return getProductOptions(productId);
  });
}

module.exports = {
  listProducts,
  getProductById,
  getProductBySlug,
  getProductOptions,
  createProduct,
  updateProduct,
  archiveProduct,
  addProductOptions,
  mapProduct,
  groupOptions,
  GROUP_TO_KEY,
  OPTION_FIELDS,
};
