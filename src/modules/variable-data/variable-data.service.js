const { query, withTransaction } = require("../../config/database");
const ApiError = require("../../utils/ApiError");
const { camelizeRow, camelizeRows } = require("../../utils/serializers");
const { createChecksum, randomFileId } = require("../../utils/token");
const { parseCsv, validateRows } = require("../../services/csv.service");
const storage = require("../../services/storage.service");
const uploadsService = require("../uploads/uploads.service");

function canAccess(job, userId, role) {
  return job.user_id === userId || ["admin", "staff"].includes(role);
}

async function loadJob(jobId, userId, role) {
  const result = await query("SELECT * FROM variable_data_jobs WHERE id = $1", [jobId]);
  const job = result.rows[0];
  if (!job) throw ApiError.notFound("Variable data job not found");
  if (!canAccess(job, userId, role)) throw ApiError.forbidden("You cannot access this job");
  return job;
}

async function insertRows(client, jobId, rows) {
  const chunkSize = 500;
  for (let start = 0; start < rows.length; start += chunkSize) {
    const chunk = rows.slice(start, start + chunkSize);
    const values = [];
    const placeholders = [];
    let index = 1;

    for (let offset = 0; offset < chunk.length; offset += 1) {
      placeholders.push(`($${index}, $${index + 1}, $${index + 2})`);
      values.push(jobId, start + offset + 1, chunk[offset]);
      index += 3;
    }

    await client.query(
      `INSERT INTO variable_data_rows (job_id, row_number, data) VALUES ${placeholders.join(", ")}`,
      values
    );
  }
}

async function uploadCsv(userId, file, payload) {
  if (!file || !file.buffer) throw ApiError.badRequest("CSV file is required");
  const parsed = parseCsv(file.buffer);
  const errors = [
    ...parsed.errors,
    ...validateRows(parsed.rows, payload.requiredColumns || [], payload.uniqueColumns || []),
  ];

  const stored = await storage.saveBuffer({
    category: "uploads",
    folder: `${userId}/variable-data`,
    fileName: `${Date.now()}-${randomFileId()}.csv`,
    buffer: file.buffer,
    mimeType: "text/csv",
  });

  try {
    return await withTransaction(async (client) => {
      const uploadResult = await client.query(
        `INSERT INTO uploads (
           user_id, kind, original_name, file_name, mime_type, size_bytes,
           storage_provider, storage_path, checksum, metadata
         ) VALUES ($1, 'variable_data', $2, $3, 'text/csv', $4, $5, $6, $7, $8)
         RETURNING *`,
        [
          userId,
          file.originalname,
          `${Date.now()}-${randomFileId()}.csv`,
          stored.sizeBytes,
          stored.provider,
          stored.storagePath,
          createChecksum(file.buffer),
          { role: "csv_source" },
        ]
      );

      const upload = uploadResult.rows[0];
      await client.query("UPDATE uploads SET url = $1 WHERE id = $2", [
        uploadsService.downloadPath(upload.id),
        upload.id,
      ]);

      const jobResult = await client.query(
        `INSERT INTO variable_data_jobs (
          user_id, name, original_file_name, original_upload_id, status, total_rows,
          columns, errors, error_rows
        ) VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, $8::jsonb, $9)
         RETURNING *`,
        [
          userId,
          payload.name || file.originalname,
          file.originalname,
          upload.id,
          errors.length ? "failed" : "uploaded",
          parsed.rows.length,
          JSON.stringify(parsed.columns),
          JSON.stringify(errors),
          errors.length,
        ]
      );

      const job = jobResult.rows[0];
      await insertRows(client, job.id, parsed.rows);

      return {
        job: camelizeRow(job),
        preview: parsed.rows.slice(0, 20),
        columns: parsed.columns,
        errors,
      };
    });
  } catch (error) {
    try {
      await storage.deleteStoredFile({
        provider: stored.provider,
        category: "uploads",
        storagePath: stored.storagePath,
      });
    } catch (cleanupError) {
      console.error("Could not remove the CSV after its database transaction failed.", cleanupError);
    }
    throw error;
  }
}

function validateFieldMappings(columns, fields) {
  if (!Array.isArray(fields) || fields.length === 0) {
    throw ApiError.badRequest("Map at least one CSV column to a design text field");
  }

  const availableColumns = new Set(columns);
  const usedLabels = new Set();
  return fields.map((field) => {
    if (!field || typeof field !== "object") {
      throw ApiError.badRequest("Each field mapping must be an object");
    }
    const column = typeof field.column === "string" ? field.column.trim() : "";
    const label = typeof field.label === "string" ? field.label.trim() : "";
    const size = Number(field.size ?? 11);
    if (!availableColumns.has(column)) {
      throw ApiError.unprocessable(`CSV column "${column}" does not exist`);
    }
    if (!label || label.length > 120) {
      throw ApiError.unprocessable("Mapped design field names must contain 1 to 120 characters");
    }
    const normalizedLabel = label.toLowerCase();
    if (usedLabels.has(normalizedLabel)) {
      throw ApiError.unprocessable(`Design field "${label}" is mapped more than once`);
    }
    if (!Number.isFinite(size) || size < 6 || size > 72) {
      throw ApiError.unprocessable(`Font size for "${label}" must be between 6 and 72`);
    }
    if (field.required !== undefined && typeof field.required !== "boolean") {
      throw ApiError.badRequest(`Required setting for "${label}" must be true or false`);
    }
    if (field.unique !== undefined && typeof field.unique !== "boolean") {
      throw ApiError.badRequest(`Unique setting for "${label}" must be true or false`);
    }
    usedLabels.add(normalizedLabel);
    return {
      column,
      label,
      size,
      required: field.required === true,
      unique: field.unique === true,
    };
  });
}

async function listJobs(userId, role) {
  const isInternal = ["admin", "staff"].includes(role);
  const result = await query(
    `SELECT id, user_id, name, original_file_name, status, total_rows,
            processed_rows, error_rows, columns, mapping, errors, created_at, updated_at
     FROM variable_data_jobs
     ${isInternal ? "" : "WHERE user_id = $1"}
     ORDER BY updated_at DESC
     LIMIT 100`,
    isInternal ? [] : [userId]
  );
  return camelizeRows(result.rows);
}

async function validateJob(jobId, userId, role, payload) {
  const job = await loadJob(jobId, userId, role);
  if (job.status === "processing" || job.status === "complete") {
    throw ApiError.conflict("This CSV job can no longer be changed");
  }
  const rowsResult = await query("SELECT * FROM variable_data_rows WHERE job_id = $1 ORDER BY row_number ASC", [
    jobId,
  ]);
  const rows = rowsResult.rows.map((row) => row.data);
  const fields = validateFieldMappings(
    job.columns || [],
    payload.mapping?.fields ?? job.mapping?.fields
  );
  const requiredColumns = [
    ...new Set([
      ...(payload.requiredColumns || []),
      ...fields.filter((field) => field.required).map((field) => field.column),
    ]),
  ];
  const uniqueColumns = [
    ...new Set([
      ...(payload.uniqueColumns || []),
      ...fields.filter((field) => field.unique).map((field) => field.column),
    ]),
  ];
  for (const column of [...requiredColumns, ...uniqueColumns]) {
    if (!(job.columns || []).includes(column)) {
      throw ApiError.unprocessable(`CSV column "${column}" does not exist`);
    }
  }
  const parseErrors = Array.isArray(job.errors)
    ? job.errors.filter((error) => error.stage === "csv_parse")
    : [];
  const errors = [
    ...parseErrors,
    ...validateRows(rows, requiredColumns, uniqueColumns),
  ];

  const mapping = {
    ...(job.mapping || {}),
    ...(payload.mapping || {}),
    ...(payload.mapping?.fields ? { fields } : {}),
  };
  const updated = await query(
    `UPDATE variable_data_jobs
     SET status = $2, errors = $3::jsonb, mapping = $4, error_rows = $5, updated_at = NOW()
     WHERE id = $1
     RETURNING *`,
    [jobId, errors.length ? "failed" : "validated", JSON.stringify(errors), mapping, errors.length]
  );

  return {
    job: camelizeRow(updated.rows[0]),
    valid: errors.length === 0,
    errors,
    columns: job.columns,
    rowCount: rows.length,
  };
}

async function generateJob(jobId, userId, role) {
  await loadJob(jobId, userId, role);
  throw ApiError.conflict(
    "Bulk production generation is paused until a confirmed print specification, eligible order, and approved proof are associated with this job",
    { productionGenerationEnabled: false }
  );
}

async function getPreview(jobId, userId, role, limit = 50) {
  const job = await loadJob(jobId, userId, role);
  const rowsResult = await query(
    "SELECT row_number, data, status FROM variable_data_rows WHERE job_id = $1 ORDER BY row_number ASC LIMIT $2",
    [jobId, limit]
  );

  return {
    job: camelizeRow(job),
    columns: job.columns,
    rows: camelizeRows(rowsResult.rows),
    totalRows: job.total_rows,
  };
}

async function getStatus(jobId, userId, role) {
  const job = await loadJob(jobId, userId, role);
  const progress =
    job.total_rows > 0 ? Math.round((job.processed_rows / job.total_rows) * 100) : 0;

  return {
    jobId: job.id,
    name: job.name,
    status: job.status,
    totalRows: job.total_rows,
    processedRows: job.processed_rows,
    errorRows: job.error_rows,
    progress,
    errors: job.errors || [],
    updatedAt: job.updated_at,
  };
}

async function getFiles(jobId, userId, role) {
  const job = await loadJob(jobId, userId, role);
  const result = await query(
    `SELECT r.id AS row_id, r.row_number, r.data, r.status, r.error,
            u.id AS upload_id, u.original_name, u.url, u.size_bytes, u.mime_type, u.created_at
     FROM variable_data_rows r
     JOIN uploads u ON u.id = r.output_upload_id
     WHERE r.job_id = $1 AND u.deleted_at IS NULL
     ORDER BY r.row_number ASC`,
    [jobId]
  );

  return {
    job: camelizeRow(job),
    files: result.rows.map((row) => {
      const mapped = camelizeRow(row);
      mapped.downloadUrl = mapped.url;
      return mapped;
    }),
  };
}

module.exports = {
  uploadCsv,
  listJobs,
  validateJob,
  getPreview,
  generateJob,
  getStatus,
  getFiles,
  validateFieldMappings,
};
