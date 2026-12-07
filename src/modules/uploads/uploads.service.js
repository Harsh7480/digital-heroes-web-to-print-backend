const path = require("path");
const { query } = require("../../config/database");
const env = require("../../config/env");
const ApiError = require("../../utils/ApiError");
const { validateUploadFile } = require("../../utils/file-signature");
const { createChecksum, randomFileId } = require("../../utils/token");
const { camelizeRow } = require("../../utils/serializers");
const { getPagination, buildMeta } = require("../../utils/pagination");
const { sanitizeFileName } = require("../../utils/file");
const { createNotification } = require("../../services/notification.service");
const storage = require("../../services/storage.service");

const ALLOWED_BY_KIND = {
  artwork: ["pdf", "svg", "ai", "png", "jpg"],
  logo: ["svg", "png", "jpg", "pdf"],
  image: ["png", "jpg", "svg"],
};

function downloadPath(id) {
  return `${env.apiPrefix}/uploads/${id}/download`;
}

function serializeUpload(row) {
  if (!row) return null;
  const upload = camelizeRow(row);
  upload.downloadUrl = downloadPath(upload.id);
  if (!Array.isArray(upload.orderNumbers)) upload.orderNumbers = [];
  return upload;
}

function validateStoragePath(upload) {
  const provider = upload.storageProvider;
  const storagePath = upload.storagePath;
  const kindFolder = upload.kind === "variable_data" ? "variable-data" : upload.kind;
  const filename = path.posix.basename(String(storagePath || ""));
  const relativePath = provider === "supabase" && String(storagePath || "").startsWith("uploads/")
    ? String(storagePath).slice("uploads/".length)
    : storagePath;
  const parts = typeof relativePath === "string" ? relativePath.split("/") : [];
  const safeSegment = (value) =>
    typeof value === "string" &&
    value.length > 0 &&
    ![".", ".."].includes(value) &&
    sanitizeFileName(value, "") === value;

  if (
    !["local", "supabase"].includes(provider) ||
    typeof storagePath !== "string" ||
    storagePath.includes("\\") ||
    (provider === "supabase" && !storagePath.startsWith("uploads/")) ||
    parts.length !== 3 ||
    parts[0] !== upload.userId ||
    parts[1] !== kindFolder ||
    !safeSegment(parts[0]) ||
    !safeSegment(parts[1]) ||
    !safeSegment(filename) ||
    filename !== parts[2] ||
    !safeSegment(upload.fileName)
  ) {
    throw ApiError.notFound("Upload not found");
  }
}

const ARTWORK_SELECT = `SELECT u.*, c.name AS customer_name, c.email AS customer_email,
    COALESCE((
      SELECT ARRAY_AGG(DISTINCT o.order_number ORDER BY o.order_number)
      FROM order_items oi
      JOIN orders o ON o.id = oi.order_id
      WHERE oi.upload_id = u.id
    ), '{}') AS order_numbers
  FROM uploads u
  JOIN users c ON c.id = u.user_id`;

async function saveUpload({ userId, kind, file, designId = null, req }) {
  if (!file || !file.buffer || file.size === 0) throw ApiError.badRequest("No file was uploaded");

  if (designId) {
    const design = await query("SELECT id FROM designs WHERE id = $1 AND user_id = $2 AND deleted_at IS NULL", [
      designId,
      userId,
    ]);
    if (!design.rows[0]) throw ApiError.notFound("Design not found");
  }

  const { extension, kind: detectedKind } = validateUploadFile(file, ALLOWED_BY_KIND[kind] || ALLOWED_BY_KIND.artwork);
  const fileName = `${Date.now()}-${randomFileId()}${extension}`;
  const folder = `${userId}/${kind}`;
  const stored = await storage.saveBuffer({
    category: "uploads",
    folder,
    fileName,
    buffer: file.buffer,
    mimeType: file.mimetype,
  });

  const checksum = createChecksum(file.buffer);

  const insert = await query(
    `INSERT INTO uploads (
       user_id, design_id, kind, original_name, file_name, mime_type, size_bytes,
       storage_provider, storage_path, checksum, metadata
     ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)
     RETURNING *`,
    [
      userId,
      designId,
      kind,
      file.originalname,
      fileName,
      file.mimetype || null,
      stored.sizeBytes,
      stored.provider,
      stored.storagePath,
      checksum,
      { detectedKind, field: file.fieldname },
    ]
  );

  const upload = insert.rows[0];
  const url = downloadPath(upload.id);
  await query("UPDATE uploads SET url = $1 WHERE id = $2", [url, upload.id]);
  upload.url = url;

  return serializeUpload(upload);
}

async function getUpload(id, userId, role) {
  const canAccessAllUploads = ["admin", "staff"].includes(role);
  const result = await query(
    canAccessAllUploads
      ? "SELECT * FROM uploads WHERE id = $1 AND deleted_at IS NULL"
      : "SELECT * FROM uploads WHERE id = $1 AND user_id = $2 AND deleted_at IS NULL",
    canAccessAllUploads ? [id] : [id, userId]
  );
  const upload = result.rows[0];
  if (!upload) throw ApiError.notFound("Upload not found");
  if (upload.design_id && !canAccessAllUploads) {
    const design = await query("SELECT id FROM designs WHERE id = $1 AND user_id = $2", [
      upload.design_id,
      userId,
    ]);
    if (!design.rows[0]) throw ApiError.notFound("Upload not found");
  }
  return serializeUpload(upload);
}

async function removeUpload(id, userId, role) {
  const upload = await getUpload(id, userId, role);
  validateStoragePath(upload);

  const references = await query(
    `SELECT
       (SELECT COUNT(*)::int FROM proofs WHERE file_upload_id = $1) AS proofs,
       (SELECT COUNT(*)::int FROM order_items WHERE upload_id = $1) AS order_items,
       (SELECT COUNT(*)::int FROM variable_data_jobs WHERE original_upload_id = $1) AS variable_jobs,
       (SELECT COUNT(*)::int FROM products WHERE metadata->>'imageUploadId' = $2) AS product_images`,
    [id, String(id)]
  );

  const refs = references.rows[0];
  if (refs.proofs > 0 || refs.order_items > 0 || refs.variable_jobs > 0 || refs.product_images > 0) {
    throw ApiError.conflict("This upload is linked to a product, proof, order or data job and cannot be deleted");
  }

  await query("UPDATE uploads SET deleted_at = NOW() WHERE id = $1", [id]);
  await storage.deleteStoredFile({
    provider: upload.storageProvider,
    category: "uploads",
    storagePath: upload.storagePath,
  });

  return { id: upload.id, deleted: true };
}

async function getDownload(id, userId, role) {
  const upload = await getUpload(id, userId, role);
  validateStoragePath(upload);
  const absolutePath =
    upload.storageProvider === "local"
      ? storage.getAbsolutePath({ category: "uploads", storagePath: upload.storagePath })
      : null;
  const signedUrl =
    upload.storageProvider === "supabase"
      ? await storage.createDownloadUrl({ provider: upload.storageProvider, storagePath: upload.storagePath })
      : null;

  return {
    upload,
    absolutePath,
    signedUrl,
    fileName: path.basename(upload.originalName || upload.fileName),
    mimeType: upload.mimeType,
  };
}

async function getStoredBuffer(upload) {
  validateStoragePath(upload);
  return storage.readStoredFile({
    provider: upload.storageProvider,
    category: "uploads",
    storagePath: upload.storagePath,
  });
}

async function listUploads(userId, role, params = {}) {
  const { page, limit, offset } = getPagination(params);
  const conditions = ["u.deleted_at IS NULL"];
  const values = [];

  if (!["admin", "staff"].includes(role)) {
    values.push(userId);
    conditions.push(`u.user_id = $${values.length}`);
  }

  if (params.kind) {
    values.push(params.kind);
    conditions.push(`u.kind = $${values.length}`);
  }

  if (params.reviewStatus) {
    values.push(params.reviewStatus);
    conditions.push(`u.review_status = $${values.length}`);
  }

  if (params.search) {
    values.push(`%${params.search}%`);
    conditions.push(
      `(u.original_name ILIKE $${values.length} OR u.file_name ILIKE $${values.length} OR c.name ILIKE $${values.length} OR c.email ILIKE $${values.length})`
    );
  }

  const where = `WHERE ${conditions.join(" AND ")}`;
  const countResult = await query(
    `SELECT COUNT(*)::int AS total FROM uploads u JOIN users c ON c.id = u.user_id ${where}`,
    values
  );
  const result = await query(
    `${ARTWORK_SELECT}
     ${where}
     ORDER BY u.created_at DESC
     LIMIT $${values.length + 1} OFFSET $${values.length + 2}`,
    [...values, limit, offset]
  );

  return {
    uploads: result.rows.map(serializeUpload),
    meta: buildMeta({ page, limit, total: countResult.rows[0].total }),
  };
}

async function getAdminArtwork(id) {
  const result = await query(`${ARTWORK_SELECT} WHERE u.id = $1 AND u.deleted_at IS NULL`, [id]);
  const upload = result.rows[0];
  if (!upload) throw ApiError.notFound("Artwork upload not found");
  return serializeUpload(upload);
}

async function reviewArtwork(id, { reviewStatus, reviewNotes = null }, actorId) {
  const result = await query(
    `UPDATE uploads
     SET review_status = $2,
         review_notes = $3,
         reviewed_by = $4,
         reviewed_at = NOW()
     WHERE id = $1 AND kind = 'artwork' AND deleted_at IS NULL
     RETURNING *`,
    [id, reviewStatus, reviewNotes, actorId]
  );

  const upload = result.rows[0];
  if (!upload) throw ApiError.notFound("Artwork upload not found");

  await createNotification(upload.user_id, {
    title: "Artwork review updated",
    body: `Your artwork "${upload.original_name}" is now ${reviewStatus.replace(/_/g, " ")}.`,
    type: "artwork",
    data: { uploadId: upload.id, reviewStatus },
  });

  return getAdminArtwork(id);
}

async function getReviewHistory(id, userId, role) {
  const upload = await getUpload(id, userId, role);

  const historyResult = await query(
    `SELECT a.id, a.metadata, a.created_at, COALESCE(r.name, 'Review team') AS reviewer_name
     FROM audit_logs a
     LEFT JOIN users r ON r.id = a.actor_id
     WHERE a.entity_type = 'upload'
       AND a.entity_id = $1
       AND a.action = 'artwork.review_updated'
     ORDER BY a.created_at ASC`,
    [id]
  );

  return {
    artwork: {
      id: upload.id,
      originalName: upload.originalName,
      mimeType: upload.mimeType,
      sizeBytes: upload.sizeBytes,
      createdAt: upload.createdAt,
      reviewStatus: upload.reviewStatus,
      reviewNotes: upload.reviewNotes,
      reviewedAt: upload.reviewedAt,
    },
    history: historyResult.rows.map((entry) => ({
      id: entry.id,
      reviewStatus: entry.metadata?.reviewStatus || null,
      reviewNotes: entry.metadata?.reviewNotes || null,
      reviewedAt: entry.created_at,
      reviewerName: entry.reviewer_name,
    })),
  };
}

module.exports = {
  saveUpload,
  getUpload,
  removeUpload,
  getDownload,
  getStoredBuffer,
  listUploads,
  reviewArtwork,
  getReviewHistory,
  getAdminArtwork,
  downloadPath,
};
