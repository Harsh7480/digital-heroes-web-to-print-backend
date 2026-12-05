const { query, withTransaction } = require("../../config/database");
const ApiError = require("../../utils/ApiError");
const slugify = require("../../utils/slugify");
const { camelizeRow, camelizeRows, serializeProduct } = require("../../utils/serializers");
const { getPagination, buildMeta } = require("../../utils/pagination");
const env = require("../../config/env");
const storage = require("../../services/storage.service");

const GROUP_TO_KEY = {
  size: "sizes",
  material: "stocks",
  finish: "finishes",
  turnaround: "turnaround",
  orientation: "orientations",
  shape: "shapes",
  adhesive: "adhesives",
  ink_color: "inkColors",
  numbering: "numberings",
  mounting: "mountings",
  handle_type: "handleTypes",
  engraving: "engravings",
  ribbon: "ribbons",
  thickness: "thicknesses",
  wood_type: "woodTypes",
  design: "designs",
};

const OPTION_FIELDS = {
  sizes: "size",
  materials: "material",
  stocks: "material",
  finishes: "finish",
  turnaround: "turnaround",
  orientations: "orientation",
  shapes: "shape",
  adhesives: "adhesive",
  inkColors: "ink_color",
  numberings: "numbering",
  mountings: "mounting",
  handleTypes: "handle_type",
  engravings: "engraving",
  ribbons: "ribbon",
  thicknesses: "thickness",
  woodTypes: "wood_type",
  designs: "design",
};

function mapProduct(row) {
  const product = serializeProduct(row);
  const metadata =
    product.metadata && typeof product.metadata === "object" && !Array.isArray(product.metadata)
      ? product.metadata
      : {};
  product.imageUploadId = metadata.imageUploadId || null;
  product.image = product.imageUploadId
    ? `${env.apiPrefix}/products/slug/${encodeURIComponent(product.slug)}/image`
    : null;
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
    shapes: [],
    adhesives: [],
    inkColors: [],
    numberings: [],
    mountings: [],
    handleTypes: [],
    engravings: [],
    ribbons: [],
    thicknesses: [],
    woodTypes: [],
    designs: [],
  };

  for (const row of rows) {
    const option = camelizeRow(row);
    const key = GROUP_TO_KEY[option.groupType];
    if (key) groups[key].push(option);
  }

  groups.materials = groups.stocks;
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
    conditions.push("p.active = TRUE", "p.archived_at IS NULL", "c.active = TRUE");
  } else if (params.active !== undefined) {
    values.push(params.active);
    conditions.push(`p.active = $${values.length}`);
  }

  if (params.archived !== undefined) {
    conditions.push(params.archived ? "p.archived_at IS NOT NULL" : "p.archived_at IS NULL");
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
    `SELECT p.*, c.name AS category_name, c.slug AS category_slug, c.active AS category_active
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

async function getAdminProductSummary() {
  const result = await query(
    `SELECT
       COUNT(*) FILTER (WHERE archived_at IS NULL)::int AS total_products,
       COUNT(*) FILTER (WHERE active = TRUE AND archived_at IS NULL)::int AS active_products,
       COALESCE(AVG(base_price) FILTER (WHERE archived_at IS NULL), 0)::numeric AS average_base_price,
       (SELECT COUNT(*)::int FROM categories WHERE active = TRUE) AS active_categories
     FROM products`
  );
  const summary = camelizeRow(result.rows[0]);
  return {
    ...summary,
    averageBasePrice: Number(summary.averageBasePrice),
  };
}

async function getProductById(id, includeInactive = false) {
  const result = await query(
    `SELECT p.*, c.name AS category_name, c.slug AS category_slug, c.active AS category_active
     FROM products p
     JOIN categories c ON c.id = p.category_id
     WHERE p.id = $1 ${
       includeInactive ? "" : "AND p.active = TRUE AND p.archived_at IS NULL AND c.active = TRUE"
     }`,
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
    `SELECT p.*, c.name AS category_name, c.slug AS category_slug, c.active AS category_active
     FROM products p
     JOIN categories c ON c.id = p.category_id
     WHERE p.slug = $1 AND p.active = TRUE AND p.archived_at IS NULL AND c.active = TRUE`,
    [slug]
  );

  const row = result.rows[0];
  if (!row) throw ApiError.notFound("Product not found");

  const product = mapProduct(row);
  const options = await getProductOptions(product.id);
  return { ...product, ...options };
}

async function getProductImage(slug) {
  const result = await query(
    `SELECT u.storage_provider, u.storage_path, u.original_name, u.file_name, u.mime_type
     FROM products p
     JOIN categories c ON c.id = p.category_id
     JOIN uploads u ON u.id::text = p.metadata->>'imageUploadId'
     WHERE p.slug = $1
       AND p.active = TRUE
       AND p.archived_at IS NULL
       AND c.active = TRUE
       AND u.kind = 'image'
       AND u.deleted_at IS NULL`,
    [slug]
  );
  const upload = result.rows[0];
  if (!upload) throw ApiError.notFound("Product image not found");

  const signedUrl =
    upload.storage_provider === "supabase"
      ? await storage.createDownloadUrl({
          provider: upload.storage_provider,
          storagePath: upload.storage_path,
        })
      : null;
  if (upload.storage_provider === "supabase" && !signedUrl) {
    throw new ApiError(503, "Product image is temporarily unavailable");
  }
  return {
    signedUrl,
    absolutePath:
      upload.storage_provider === "local"
        ? storage.getAbsolutePath({ category: "uploads", storagePath: upload.storage_path })
        : null,
    fileName: upload.original_name || upload.file_name,
    mimeType: upload.mime_type,
  };
}

async function resolveCategoryId(client, payload) {
  let result;

  if (payload.categoryId) {
    result = await client.query(
      "SELECT id FROM categories WHERE id = $1 AND active = TRUE",
      [payload.categoryId]
    );
  } else if (payload.categorySlug) {
    result = await client.query(
      "SELECT id FROM categories WHERE slug = $1 AND active = TRUE",
      [payload.categorySlug]
    );
  } else if (payload.categoryName) {
    result = await client.query(
      "SELECT id FROM categories WHERE LOWER(name) = LOWER($1) AND active = TRUE",
      [payload.categoryName]
    );
  }

  if (!result?.rows[0]) throw ApiError.unprocessable("Category not found");
  return result.rows[0].id;
}

async function replaceOptions(client, productId, options) {
  const replacedGroups = new Set();
  for (const [key, groupType] of Object.entries(OPTION_FIELDS)) {
    if (replacedGroups.has(groupType)) continue;
    const items = options[key];
    if (!Array.isArray(items)) continue;

    replacedGroups.add(groupType);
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
    if (payload.imageUploadId) {
      await assertProductImageUpload(client, payload.imageUploadId, actorId);
    }
    const metadata = { ...(payload.metadata || {}) };
    delete metadata.imageUploadId;
    metadata.imageUploadId = payload.imageUploadId || null;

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
        metadata,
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
    const existing = await client.query("SELECT id, metadata FROM products WHERE id = $1", [id]);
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

    if (payload.metadata !== undefined || payload.imageUploadId !== undefined) {
      const existingMetadata =
        existing.rows[0].metadata &&
        typeof existing.rows[0].metadata === "object" &&
        !Array.isArray(existing.rows[0].metadata)
          ? existing.rows[0].metadata
          : {};
      const metadata =
        payload.metadata !== undefined ? { ...payload.metadata } : { ...existingMetadata };
      delete metadata.imageUploadId;
      const imageUploadId =
        payload.imageUploadId !== undefined
          ? payload.imageUploadId
          : existingMetadata.imageUploadId || null;
      if (imageUploadId && imageUploadId !== existingMetadata.imageUploadId) {
        await assertProductImageUpload(client, imageUploadId, actorId);
      }
      metadata.imageUploadId = imageUploadId;
      values.push(JSON.stringify(metadata));
      fields.push(`metadata = $${values.length}::jsonb`);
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

async function assertProductImageUpload(client, uploadId, actorId) {
  const result = await client.query(
    `SELECT id
     FROM uploads
     WHERE id = $1
       AND user_id = $2
       AND kind = 'image'
       AND deleted_at IS NULL`,
    [uploadId, actorId]
  );
  if (!result.rows[0]) {
    throw ApiError.unprocessable("Product image must be an active image upload owned by the administrator");
  }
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

async function listAdminProductOptions(productId) {
  const productResult = await query("SELECT id FROM products WHERE id = $1", [productId]);
  if (!productResult.rows[0]) throw ApiError.notFound("Product not found");

  const result = await query(
    `SELECT id, product_id, group_type, label, multiplier, price_add, sort_order, active,
            created_at, updated_at
     FROM product_options
     WHERE product_id = $1
     ORDER BY group_type, sort_order, label`,
    [productId]
  );
  return camelizeRows(result.rows);
}

async function updateProductOption(productId, optionId, payload) {
  const columns = {
    groupType: "group_type",
    label: "label",
    multiplier: "multiplier",
    priceAdd: "price_add",
    sortOrder: "sort_order",
    active: "active",
  };
  const assignments = [];
  const values = [];

  for (const [key, column] of Object.entries(columns)) {
    if (payload[key] !== undefined) {
      values.push(payload[key]);
      assignments.push(`${column} = $${values.length}`);
    }
  }

  values.push(optionId, productId);
  try {
    const result = await query(
      `UPDATE product_options SET ${assignments.join(", ")}, updated_at = NOW()
       WHERE id = $${values.length - 1} AND product_id = $${values.length}
       RETURNING id, product_id, group_type, label, multiplier, price_add, sort_order, active,
                 created_at, updated_at`,
      values
    );
    if (result.rows[0]) return camelizeRow(result.rows[0]);
  } catch (error) {
    if (error.code === "23505") {
      throw ApiError.conflict("An option with this label already exists in the selected group");
    }
    throw error;
  }

  const productResult = await query("SELECT id FROM products WHERE id = $1", [productId]);
  if (!productResult.rows[0]) throw ApiError.notFound("Product not found");
  throw ApiError.notFound("Product option not found");
}

async function deleteProductOption(productId, optionId) {
  const result = await query(
    "DELETE FROM product_options WHERE id = $1 AND product_id = $2 RETURNING id",
    [optionId, productId]
  );
  if (result.rows[0]) return { id: result.rows[0].id };

  const productResult = await query("SELECT id FROM products WHERE id = $1", [productId]);
  if (!productResult.rows[0]) throw ApiError.notFound("Product not found");
  throw ApiError.notFound("Product option not found");
}

async function getPrintSpecifications(productId) {
  const productResult = await query("SELECT metadata FROM products WHERE id = $1", [productId]);
  if (!productResult.rows[0]) throw ApiError.notFound("Product not found");

  const options = await query(
    "SELECT label FROM product_options WHERE product_id = $1 AND group_type = 'size' AND active = TRUE ORDER BY sort_order, label",
    [productId]
  );
  const requiredSizeLabels = options.rows.length
    ? options.rows.map((row) => row.label)
    : ["default"];
  const specifications = productResult.rows[0].metadata?.printSpecifications || {};
  const missingSizeLabels = requiredSizeLabels.filter(
    (label) => specifications[String(label).trim().toLowerCase()]?.adminConfirmed !== true
  );

  return {
    productId,
    requiredSizeLabels,
    missingSizeLabels,
    needsAdminConfirmation: missingSizeLabels.length > 0,
    specifications,
  };
}

async function setPrintSpecification(productId, payload, actorId) {
  const key = payload.sizeLabel.trim().toLowerCase();
  const confirmedAt = new Date().toISOString();
  await withTransaction(async (client) => {
    const productResult = await client.query(
      "SELECT metadata FROM products WHERE id = $1 FOR UPDATE",
      [productId]
    );
    if (!productResult.rows[0]) throw ApiError.notFound("Product not found");

    const sizeOptions = await client.query(
      "SELECT label FROM product_options WHERE product_id = $1 AND group_type = 'size' AND active = TRUE ORDER BY sort_order, label",
      [productId]
    );
    if (sizeOptions.rows.length) {
      const allowedLabels = sizeOptions.rows.map((row) => row.label);
      if (!allowedLabels.some((label) => label.toLowerCase() === key)) {
        throw ApiError.unprocessable("Print specification size must match an active product size option", {
          allowedLabels,
        });
      }
    } else if (key !== "default") {
      throw ApiError.unprocessable("Products without size options use the 'default' print specification");
    }

    const metadata = productResult.rows[0].metadata || {};
    const specifications =
      metadata.printSpecifications && typeof metadata.printSpecifications === "object"
        && !Array.isArray(metadata.printSpecifications)
        ? metadata.printSpecifications
        : {};
    const printSpecification = {
      ...payload,
      sizeLabel: sizeOptions.rows.find((row) => row.label.toLowerCase() === key)?.label || "default",
      adminConfirmed: true,
      confirmedBy: actorId,
      confirmedAt,
    };
    const updatedMetadata = {
      ...metadata,
      printSpecifications: {
        ...specifications,
        [key]: printSpecification,
      },
    };

    await client.query("UPDATE products SET metadata = $2::jsonb, updated_at = NOW() WHERE id = $1", [
      productId,
      JSON.stringify(updatedMetadata),
    ]);
  });

  return getPrintSpecifications(productId);
}

module.exports = {
  listProducts,
  getAdminProductSummary,
  getProductById,
  getProductBySlug,
  getProductImage,
  getProductOptions,
  createProduct,
  updateProduct,
  archiveProduct,
  addProductOptions,
  listAdminProductOptions,
  updateProductOption,
  deleteProductOption,
  getPrintSpecifications,
  setPrintSpecification,
  mapProduct,
  groupOptions,
  GROUP_TO_KEY,
  OPTION_FIELDS,
};
