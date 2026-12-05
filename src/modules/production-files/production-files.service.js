const crypto = require("node:crypto");
const { query, withTransaction } = require("../../config/database");
const env = require("../../config/env");
const ApiError = require("../../utils/ApiError");
const { camelizeRow } = require("../../utils/serializers");
const { validateUploadFile } = require("../../utils/file-signature");
const storage = require("../../services/storage.service");
const { buildProductionFileNaming } = require("../../services/production-file-naming.service");
const { buildDesignProductionPdf } = require("../../services/file-generation.service");
const {
  buildDesignProductionPng,
  applyVariableDataPlaceholders,
  validateVariableDataMappings,
  getImageUploadId,
  validatePrintSpecification,
} = require("../../services/design-renderer.service");
const { createNotification, notifyRoles } = require("../../services/notification.service");

const GENERATABLE_STATUSES = ["paid", "in_production", "shipped", "delivered"];
const INTERNAL_ROLES = ["admin", "staff"];

function downloadPath(fileId) {
  return `${env.apiPrefix}/production-files/${fileId}/download`;
}

function canAccessOrder(order, userId, role) {
  return INTERNAL_ROLES.includes(role) || order.user_id === userId;
}

function assertInternalRole(role) {
  if (!INTERNAL_ROLES.includes(role)) {
    throw ApiError.forbidden("Production files are only available to internal users");
  }
}

function serializeFile(row) {
  const file = camelizeRow(row);
  return {
    id: file.id,
    orderId: file.orderId,
    jobId: file.jobId,
    orderItemId: file.orderItemId,
    designId: file.designId,
    proofId: file.proofId,
    proofVersion: file.proofVersion ?? null,
    generationId: file.generationId,
    fileType: file.fileType,
    fileName: file.fileName,
    sizeBytes: Number(file.sizeBytes),
    status: file.status,
    metadata: file.metadata,
    createdAt: file.createdAt,
    updatedAt: file.updatedAt,
    downloadUrl: downloadPath(file.id),
  };
}

async function loadOrder(orderId, userId, role, client = null) {
  const db = client || { query };
  const result = await db.query(
    `SELECT o.*, u.name AS customer_name, u.email AS customer_email
     FROM orders o
     JOIN users u ON u.id = o.user_id
     WHERE o.id = $1`,
    [orderId]
  );
  const order = result.rows[0];
  if (!order) throw ApiError.notFound("Order not found");
  if (userId && !canAccessOrder(order, userId, role)) {
    throw ApiError.forbidden("You cannot access production files for this order");
  }
  return order;
}

async function loadOrderItems(orderId, client = null) {
  const db = client || { query };
  const result = await db.query(
    `SELECT
       oi.*,
       p.slug AS product_slug,
       p.name AS product_name,
       p.metadata AS product_metadata,
       d.id AS saved_design_id,
       d.user_id AS design_user_id,
       d.canvas_json AS design_canvas_json,
       d.printable_area AS design_printable_area,
       d.version AS design_version,
       d.deleted_at AS design_deleted_at
     FROM order_items oi
     LEFT JOIN products p ON p.id = oi.product_id
     LEFT JOIN designs d ON d.id = oi.design_id
     WHERE oi.order_id = $1
     ORDER BY oi.created_at ASC`,
    [orderId]
  );
  return result.rows;
}

function resolveDimensions(item) {
  const configuration = item.configuration || {};
  if (configuration.width !== undefined || configuration.height !== undefined) {
    throw ApiError.conflict(
      "Custom order dimensions need an item-specific print specification confirmed by an administrator",
      { orderItemId: item.id, needsAdminConfirmation: true }
    );
  }

  const sizeLabel = String(
    configuration.resolved?.size || configuration.size || "default"
  ).trim();
  const key = sizeLabel.toLowerCase();
  const specification = item.product_metadata?.printSpecifications?.[key];
  if (!specification || specification.adminConfirmed !== true) {
    throw ApiError.conflict(
      `Administrator confirmation is required for the ${sizeLabel} print size`,
      {
        productId: item.product_id,
        sizeLabel,
        needsAdminConfirmation: true,
      }
    );
  }

  return {
    sizeLabel,
    specification: validatePrintSpecification(specification),
  };
}

async function loadApprovedProof(orderId, item, client = null) {
  const required = item.product_metadata?.proof_required !== false;
  if (!required) return null;

  const db = client || { query };
  const result = await db.query(
    `SELECT id, version, status
     FROM proofs
     WHERE order_id = $1
       AND design_id = $2
       AND (order_item_id = $3 OR order_item_id IS NULL)
     ORDER BY CASE WHEN order_item_id = $3 THEN 0 ELSE 1 END, version DESC
     LIMIT 1`,
    [orderId, item.design_id, item.id]
  );
  const proof = result.rows[0];
  if (!proof || proof.status !== "approved") {
    throw ApiError.conflict(
      "Production files are locked until the latest proof for this design is approved",
      { orderId, orderItemId: item.id, designId: item.design_id }
    );
  }
  return proof;
}

async function loadDesignAssets(item, client = null) {
  const objects = item.design_canvas_json?.objects;
  if (!Array.isArray(objects)) throw ApiError.unprocessable("Saved design JSON is invalid");

  const imageIds = [
    ...new Set(
      objects
        .filter((object) => String(object?.type || "").toLowerCase() === "image")
        .map(getImageUploadId)
    ),
  ];
  const assets = new Map();
  if (!imageIds.length) return assets;

  const db = client || { query };
  const result = await db.query(
    `SELECT *
     FROM uploads
     WHERE id = ANY($1::uuid[])
       AND user_id = $2
       AND design_id = $3
       AND kind = 'image'
       AND deleted_at IS NULL`,
    [imageIds, item.design_user_id, item.design_id]
  );
  if (result.rows.length !== imageIds.length) {
    throw ApiError.unprocessable("A linked image asset is missing or is not owned by this customer", {
      missingUploadIds: imageIds.filter((id) => !result.rows.some((row) => row.id === id)),
    });
  }

  for (const upload of result.rows) {
    const buffer = await storage.readStoredFile({
      provider: upload.storage_provider,
      category: "uploads",
      storagePath: upload.storage_path,
    });
    if (buffer.length > env.maxUploadMb * 1024 * 1024) {
      throw ApiError.unprocessable("A linked image asset exceeds the production processing limit", {
        uploadId: upload.id,
      });
    }

    const fileType = validateUploadFile(
      {
        originalname: upload.original_name,
        mimetype: upload.mime_type,
        buffer,
      },
      ["png", "jpg", "svg"]
    );
    assets.set(upload.id, {
      buffer,
      mimeType: fileType.mimeType,
      originalName: upload.original_name,
    });
  }
  return assets;
}

async function validateDesignAssetRecords(item, client = null) {
  const objects = item.design_canvas_json?.objects;
  if (!Array.isArray(objects)) throw ApiError.unprocessable("Saved design JSON is invalid");

  const imageIds = [
    ...new Set(
      objects
        .filter((object) => String(object?.type || "").toLowerCase() === "image")
        .map(getImageUploadId)
    ),
  ];
  if (!imageIds.length) return;

  const db = client || { query };
  const result = await db.query(
    `SELECT id
     FROM uploads
     WHERE id = ANY($1::uuid[])
       AND user_id = $2
       AND design_id = $3
       AND kind = 'image'
       AND deleted_at IS NULL`,
    [imageIds, item.design_user_id, item.design_id]
  );
  if (result.rows.length !== imageIds.length) {
    throw ApiError.unprocessable("A linked image asset is missing or is not owned by this customer", {
      missingUploadIds: imageIds.filter((id) => !result.rows.some((row) => row.id === id)),
    });
  }
}

async function getProductionReadiness(orderId, client = null, { verifyStoredAssets = true } = {}) {
  const order = await loadOrder(orderId, null, null, client);
  const items = await loadOrderItems(orderId, client);
  const reasons = [];
  const itemChecks = [];

  if (!GENERATABLE_STATUSES.includes(order.status)) {
    reasons.push(`Order status "${order.status}" is not eligible for production.`);
  }
  if (!items.length) reasons.push("The order has no production items.");

  for (const item of items) {
    const itemReasons = [];
    if (!item.design_id || !item.saved_design_id || item.design_deleted_at) {
      itemReasons.push("An active saved design is required.");
    } else if (item.design_user_id !== order.user_id) {
      itemReasons.push("The saved design does not belong to this order customer.");
    } else {
      try {
        const { sizeLabel } = resolveDimensions(item);
        const configuredSize = String(
          item.configuration?.resolved?.size || item.configuration?.size || "default"
        ).trim();
        if (configuredSize.toLowerCase() !== sizeLabel.toLowerCase()) {
          itemReasons.push("The order size configuration is inconsistent.");
        }
        const designSize = item.design_printable_area?.sizeLabel;
        if (
          typeof designSize === "string" &&
          designSize.trim().toLowerCase() !== sizeLabel.toLowerCase()
        ) {
          itemReasons.push("The saved design size does not match the order item size.");
        }
      } catch (error) {
        if (!(error instanceof ApiError)) throw error;
        itemReasons.push(error.message);
      }

      try {
        await loadApprovedProof(orderId, item, client);
      } catch (error) {
        if (!(error instanceof ApiError)) throw error;
        itemReasons.push(error.message);
      }

      try {
        if (verifyStoredAssets) {
          await loadDesignAssets(item, client);
        } else {
          await validateDesignAssetRecords(item, client);
        }
      } catch (error) {
        if (!(error instanceof ApiError)) throw error;
        itemReasons.push(error.message);
      }
    }

    if (item.upload_id) {
      const db = client || { query };
      const artworkResult = await db.query(
        `SELECT review_status
         FROM uploads
         WHERE id = $1 AND user_id = $2 AND kind = 'artwork' AND deleted_at IS NULL`,
        [item.upload_id, order.user_id]
      );
      if (!artworkResult.rows[0]) {
        itemReasons.push("The linked artwork upload is missing or does not belong to the customer.");
      } else if (artworkResult.rows[0].review_status !== "approved") {
        itemReasons.push("Linked artwork must be approved before production starts.");
      }
    }

    itemChecks.push({
      orderItemId: item.id,
      productName: item.product_name,
      eligible: itemReasons.length === 0,
      reasons: itemReasons,
    });
    reasons.push(...itemReasons.map((reason) => `${item.product_name}: ${reason}`));
  }

  return {
    eligible: reasons.length === 0,
    reasons: [...new Set(reasons)],
    items: itemChecks,
  };
}

async function getVariableDataTarget(orderId, orderItemId, actorId, role, fields) {
  assertInternalRole(role);
  const order = await loadOrder(orderId, actorId, role);
  const items = await loadOrderItems(orderId);
  const item = items.find((entry) => entry.id === orderItemId);
  if (!item) {
    throw ApiError.unprocessable("The selected order item does not belong to the CSV job order", {
      orderId,
      orderItemId,
    });
  }
  if (!item.design_id || !item.saved_design_id || item.design_deleted_at) {
    throw ApiError.conflict("The selected order item needs an active saved design before CSV production");
  }
  if (item.design_user_id !== order.user_id) {
    throw ApiError.forbidden("The selected design does not belong to the order customer");
  }

  const { sizeLabel, specification } = resolveDimensions(item);
  const configuredSize = String(
    item.configuration?.resolved?.size || item.configuration?.size || "default"
  ).trim();
  if (configuredSize.toLowerCase() !== sizeLabel.toLowerCase()) {
    throw ApiError.conflict("The order size configuration is inconsistent");
  }
  const designSize = item.design_printable_area?.sizeLabel;
  if (typeof designSize === "string" && designSize.trim().toLowerCase() !== sizeLabel.toLowerCase()) {
    throw ApiError.conflict("The saved design size does not match the order item size");
  }
  validateVariableDataMappings(item.design_canvas_json, fields);
  return { order, item, sizeLabel, specification };
}

async function prepareVariableDataProduction(orderId, orderItemId, actorId, role, fields) {
  assertInternalRole(role);
  const order = await loadOrder(orderId, actorId, role);
  if (!GENERATABLE_STATUSES.includes(order.status)) {
    throw ApiError.conflict(`Production files cannot be generated while the order is ${order.status}`);
  }

  const readiness = await getProductionReadiness(orderId);
  if (!readiness.eligible) {
    throw ApiError.conflict("Production files are locked until all readiness requirements pass", {
      reasons: readiness.reasons,
    });
  }

  const target = await getVariableDataTarget(orderId, orderItemId, actorId, role, fields);
  const proof = await loadApprovedProof(orderId, target.item);
  const assets = await loadDesignAssets(target.item);
  return {
    ...target,
    proof,
    assets,
    productionJobId: await loadJobId(orderId),
    generatedAt: new Date(),
    fields,
  };
}

async function renderVariableDataRow(context, { data, rowNumber, variableDataJobId, variableDataRowId }) {
  const canvasJson = applyVariableDataPlaceholders(context.item.design_canvas_json, context.fields, data);
  const png = await buildDesignProductionPng({
    canvasJson,
    printableArea: context.item.design_printable_area || {},
    specification: context.specification,
    assets: context.assets,
  });
  const pdf = await buildDesignProductionPdf({
    pngBuffer: png.buffer,
    specification: png.specification,
    title: `${context.order.order_number} - ${context.item.product_name || "Print artwork"} - Row ${rowNumber}`,
  });
  const generationId = crypto.randomUUID();
  const designHash = crypto
    .createHash("sha256")
    .update(JSON.stringify({ canvasJson, printableArea: context.item.design_printable_area, specification: context.specification }))
    .digest("hex");
  const outputs = [
    { type: "pdf", buffer: pdf, mimeType: "application/pdf" },
    { type: "png", buffer: png.buffer, mimeType: "image/png" },
  ].map((output) => {
    const naming = buildProductionFileNaming({
      order: context.order,
      item: context.item,
      generationId,
      fileType: output.type,
      rowNumber,
      date: context.generatedAt,
    });
    return {
      ...output,
      fileName: naming.fileName,
      folder: naming.folder,
      metadata: {
        ...makeOutputMetadata({
          order: context.order,
          item: context.item,
          sizeLabel: context.sizeLabel,
          specification: png.specification,
          proof: context.proof,
          png,
          generationId,
          fileType: output.type,
          designHash,
        }),
        variableDataJobId,
        variableDataRowId,
        csvRowNumber: rowNumber,
      },
    };
  });

  return {
    orderId: context.order.id,
    jobId: context.productionJobId,
    orderItemId: context.item.id,
    designId: context.item.design_id,
    proofId: context.proof?.id || null,
    generationId,
    folder: outputs[0].folder,
    outputs,
    status: png.warnings.length ? "flagged" : "ready",
  };
}

async function loadJobId(orderId) {
  const result = await query("SELECT id FROM production_jobs WHERE order_id = $1", [orderId]);
  return result.rows[0]?.id || null;
}

function makeOutputMetadata({
  order,
  item,
  sizeLabel,
  specification,
  proof,
  png,
  generationId,
  fileType,
  designHash,
}) {
  return {
    generationId,
    orderNumber: order.order_number,
    productSlug: item.product_slug,
    sizeLabel,
    widthMm: specification.widthMm,
    heightMm: specification.heightMm,
    bleedMm: specification.bleedMm,
    safeMarginMm: specification.safeMarginMm,
    trimShape: specification.trimShape,
    cropMarks: specification.cropMarks,
    dpi: specification.dpi,
    minimumImageDpi: specification.minImageDpi,
    widthPx: fileType === "png" ? png.widthPx : undefined,
    heightPx: fileType === "png" ? png.heightPx : undefined,
    sourceDesignVersion: item.design_version,
    sourceDesignHash: designHash,
    proofId: proof?.id || null,
    proofVersion: proof?.version || null,
    adminConfirmedSpecification: true,
    warnings: png.warnings,
    imageResolutions: png.imageResolutions,
    renderEngine: "@napi-rs/canvas",
  };
}

async function generateFiles(orderId, options = {}, actorId, role) {
  if (!INTERNAL_ROLES.includes(role)) {
    throw ApiError.forbidden("Only administrators and staff can generate production files");
  }
  const order = await loadOrder(orderId, actorId, role);
  if (!GENERATABLE_STATUSES.includes(order.status)) {
    throw ApiError.conflict(`Production files cannot be generated while the order is ${order.status}`);
  }

  const readiness = await getProductionReadiness(orderId);
  if (!readiness.eligible) {
    throw ApiError.conflict("Production files are locked until all readiness requirements pass", {
      reasons: readiness.reasons,
    });
  }

  const existing = await query("SELECT COUNT(*)::int AS total FROM production_files WHERE order_id = $1", [
    orderId,
  ]);
  if (existing.rows[0].total > 0 && !options.force) {
    throw ApiError.conflict("Production files already exist for this order. Pass force=true to create a new generation.", {
      orderId,
      existingFiles: existing.rows[0].total,
    });
  }

  const items = await loadOrderItems(orderId);
  if (!items.length) throw ApiError.conflict("This order has no items to produce");

  const generationId = crypto.randomUUID();
  const generatedAt = new Date();
  const jobId = await loadJobId(orderId);
  const storedOutputs = [];
  let databaseRowsCommitted = false;

  try {
    for (const item of items) {
      if (!item.design_id || !item.saved_design_id || item.design_deleted_at) {
        throw ApiError.conflict("Every production item must have an active saved design", {
          orderItemId: item.id,
        });
      }
      if (item.design_user_id !== order.user_id) {
        throw ApiError.forbidden("The saved design does not belong to the order customer");
      }

      const { sizeLabel, specification } = resolveDimensions(item);
      const sourceLabel = String(
        item.configuration?.resolved?.size || item.configuration?.size || "default"
      ).trim();
      if (sourceLabel.toLowerCase() !== sizeLabel.toLowerCase()) {
        throw ApiError.conflict("Order size configuration changed during production file generation", {
          orderItemId: item.id,
        });
      }

      const printArea = item.design_printable_area || {};
      if (
        typeof printArea.sizeLabel === "string" &&
        printArea.sizeLabel.trim().toLowerCase() !== sizeLabel.toLowerCase()
      ) {
        throw ApiError.conflict("The saved design size does not match the order item size", {
          orderItemId: item.id,
          designSize: printArea.sizeLabel,
          orderSize: sizeLabel,
        });
      }

      const proof = await loadApprovedProof(orderId, item);
      const assets = await loadDesignAssets(item);
      const canvasJson = item.design_canvas_json;
      const png = await buildDesignProductionPng({
        canvasJson,
        printableArea: printArea,
        specification,
        assets,
      });
      const pdf = await buildDesignProductionPdf({
        pngBuffer: png.buffer,
        specification: png.specification,
        title: `${order.order_number} - ${item.product_name || "Print artwork"}`,
      });
      const designHash = crypto
        .createHash("sha256")
        .update(JSON.stringify({ canvasJson, printArea, specification }))
        .digest("hex");
      for (const output of [
        { type: "pdf", buffer: pdf, mimeType: "application/pdf" },
        { type: "png", buffer: png.buffer, mimeType: "image/png" },
      ]) {
        const naming = buildProductionFileNaming({
          order,
          item,
          generationId,
          fileType: output.type,
          date: generatedAt,
        });
        const stored = await storage.saveBuffer({
          category: "production",
          folder: naming.folder,
          fileName: naming.fileName,
          buffer: output.buffer,
          mimeType: output.mimeType,
        });
        storedOutputs.push({
          orderId,
          jobId,
          orderItemId: item.id,
          designId: item.design_id,
          proofId: proof?.id || null,
          generationId,
          fileType: output.type,
          fileName: naming.fileName,
          stored,
          status: png.warnings.length ? "flagged" : "ready",
          metadata: makeOutputMetadata({
            order,
            item,
            sizeLabel,
            specification,
            proof,
            png,
            generationId,
            fileType: output.type,
            designHash,
          }),
        });
      }
    }

    const rows = await withTransaction(async (client) => {
      const created = [];
      for (const output of storedOutputs) {
        const result = await client.query(
          `INSERT INTO production_files (
             order_id, job_id, order_item_id, design_id, proof_id, generation_id,
             file_type, file_name, storage_provider, storage_path, size_bytes, status, metadata
           ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)
           RETURNING *`,
          [
            output.orderId,
            output.jobId,
            output.orderItemId,
            output.designId,
            output.proofId,
            output.generationId,
            output.fileType,
            output.fileName,
            output.stored.provider,
            output.stored.storagePath,
            output.stored.sizeBytes,
            output.status,
            JSON.stringify(output.metadata),
          ]
        );
        created.push(result.rows[0]);
      }
      return created;
    });
    databaseRowsCommitted = true;

    const files = rows.map(serializeFile);
    const flagged = files.some((file) => file.status === "flagged");
    await createNotification(order.user_id, {
      title: flagged ? "Production files need review" : "Production files prepared",
      body: flagged
        ? `Production artwork for order ${order.order_number} was generated with warnings and needs administrator review.`
        : `Production artwork for order ${order.order_number} is ready.`,
      type: "production",
      data: { orderId, fileCount: files.length, generationId, flagged },
    });
    await notifyRoles(["admin", "staff"], {
      title: `Production files ${flagged ? "need review" : "ready"} for ${order.order_number}`,
      body: `${files.length} files were generated${flagged ? " with validation warnings" : ""}.`,
      type: "production",
      data: { orderId, fileCount: files.length, generationId, flagged },
    });

    return {
      orderId,
      orderNumber: order.order_number,
      generationId,
      generated: files.length,
      status: flagged ? "flagged" : "ready",
      files,
    };
  } catch (error) {
    if (databaseRowsCommitted) throw error;

    const cleanupErrors = [];
    for (const output of storedOutputs) {
      try {
        await storage.deleteStoredFile({
          provider: output.stored.provider,
          category: "production",
          storagePath: output.stored.storagePath,
        });
      } catch (cleanupError) {
        cleanupErrors.push(cleanupError.message);
      }
    }
    if (cleanupErrors.length) {
      console.error("Failed to clean up incomplete production output", cleanupErrors);
      throw new Error(`${error.message}; incomplete production files could not all be removed`);
    }
    throw error;
  }
}

async function listFiles(orderId, params = {}, userId, role) {
  assertInternalRole(role);
  await loadOrder(orderId, userId, role);
  const values = [orderId];
  let filter = "";
  if (params.fileType) {
    values.push(params.fileType);
    filter = `AND pf.file_type = $${values.length}`;
  }
  const result = await query(
    `SELECT pf.*, pr.version AS proof_version
     FROM production_files pf
     LEFT JOIN proofs pr ON pr.id = pf.proof_id
     WHERE pf.order_id = $1 ${filter}
     ORDER BY pf.created_at DESC`,
    values
  );
  return result.rows.map(serializeFile);
}

async function getGenerationStatus(orderId, userId, role) {
  assertInternalRole(role);
  await loadOrder(orderId, userId, role);
  const result = await query(
    `SELECT file_type, status, COUNT(*)::int AS count
     FROM production_files
     WHERE order_id = $1
     GROUP BY file_type, status`,
    [orderId]
  );

  const counts = { pdf: 0, png: 0, processing: 0, failed: 0, ready: 0, flagged: 0 };
  let total = 0;
  for (const row of result.rows) {
    counts[row.file_type] = (counts[row.file_type] || 0) + row.count;
    counts[row.status] = (counts[row.status] || 0) + row.count;
    total += row.count;
  }

  return {
    orderId,
    total,
    ...counts,
    status:
      total === 0
        ? "not_generated"
        : counts.processing > 0
          ? "processing"
          : counts.flagged > 0
            ? "flagged"
            : counts.failed > 0
              ? "failed"
              : "ready",
  };
}

async function loadFile(fileId) {
  const result = await query(
    `SELECT pf.*, pr.version AS proof_version, o.user_id AS order_user_id
     FROM production_files pf
     JOIN orders o ON o.id = pf.order_id
     LEFT JOIN proofs pr ON pr.id = pf.proof_id
     WHERE pf.id = $1`,
    [fileId]
  );
  const file = result.rows[0];
  if (!file) throw ApiError.notFound("Production file not found");
  return file;
}

async function getDownload(fileId, userId, role) {
  assertInternalRole(role);
  const file = await loadFile(fileId);
  if (!canAccessOrder({ user_id: file.order_user_id }, userId, role)) {
    throw ApiError.forbidden("You cannot download this production file");
  }
  if (!INTERNAL_ROLES.includes(role) && file.status !== "ready") {
    throw ApiError.conflict("This production file is not available for customer download");
  }

  const buffer = await storage.readStoredFile({
    provider: file.storage_provider,
    category: "production",
    storagePath: file.storage_path,
  });
  return { file, buffer };
}

module.exports = {
  generateFiles,
  listFiles,
  getGenerationStatus,
  getProductionReadiness,
  getVariableDataTarget,
  prepareVariableDataProduction,
  renderVariableDataRow,
  getDownload,
  loadOrder,
  loadFile,
  resolveDimensions,
  GENERATABLE_STATUSES,
};
