const { query, withTransaction } = require("../../config/database");
const env = require("../../config/env");
const ApiError = require("../../utils/ApiError");
const { camelizeRow, camelizeRows } = require("../../utils/serializers");
const { sanitizeFileName } = require("../../utils/file");
const { createChecksum, randomFileId } = require("../../utils/token");
const { parseCsv, validateRows } = require("../../services/csv.service");
const storage = require("../../services/storage.service");
const { buildVariableDataPdf } = require("../../services/file-generation.service");
const { createNotification } = require("../../services/notification.service");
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
  const errors = validateRows(parsed.rows, payload.requiredColumns || [], payload.uniqueColumns || []);

  const stored = await storage.saveBuffer({
    category: "uploads",
    folder: `${userId}/variable-data`,
    fileName: `${Date.now()}-${randomFileId()}.csv`,
    buffer: file.buffer,
    mimeType: "text/csv",
  });

  return withTransaction(async (client) => {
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
    await client.query("UPDATE uploads SET url = $1 WHERE id = $2", [uploadsService.downloadPath(upload.id), upload.id]);

    const jobResult = await client.query(
      `INSERT INTO variable_data_jobs (
         user_id, name, original_file_name, original_upload_id, status, total_rows, columns, errors
       ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
       RETURNING *`,
      [
        userId,
        payload.name || file.originalname,
        file.originalname,
        upload.id,
        errors.length ? "failed" : "uploaded",
        parsed.rows.length,
        parsed.columns,
        errors,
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
}

async function validateJob(jobId, userId, role, payload) {
  const job = await loadJob(jobId, userId, role);
  const rowsResult = await query("SELECT * FROM variable_data_rows WHERE job_id = $1 ORDER BY row_number ASC", [
    jobId,
  ]);
  const rows = rowsResult.rows.map((row) => row.data);
  const errors = validateRows(rows, payload.requiredColumns || [], payload.uniqueColumns || []);

  const mapping = payload.mapping ? { ...(job.mapping || {}), ...payload.mapping } : job.mapping || {};
  const updated = await query(
    `UPDATE variable_data_jobs
     SET status = $2, errors = $3, mapping = $4, updated_at = NOW()
     WHERE id = $1
     RETURNING *`,
    [jobId, errors.length ? "failed" : "validated", errors, mapping]
  );

  return {
    job: camelizeRow(updated.rows[0]),
    valid: errors.length === 0,
    errors,
    columns: job.columns,
    rowCount: rows.length,
  };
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

function defaultFields(columns, data) {
  const fields = Array.isArray(columns) ? columns : Object.keys(data || {});
  return fields.map((column) => ({
    column,
    label: column.replaceAll("_", " "),
    size: 11,
  }));
}

function raceNumberFor(row) {
  const data = row.data || {};
  return data.race_number || data.raceNumber || data.number || row.row_number;
}

async function processJob(jobId) {
  try {
    const jobResult = await query("SELECT * FROM variable_data_jobs WHERE id = $1", [jobId]);
    const job = jobResult.rows[0];
    if (!job) return;

    const template = job.mapping?.template || {};
    const widthMm = Number(template.widthMm) || 100;
    const heightMm = Number(template.heightMm) || 150;
    const rowsResult = await query(
      "SELECT * FROM variable_data_rows WHERE job_id = $1 ORDER BY row_number ASC",
      [jobId]
    );

    let processed = 0;
    let errors = 0;
    const usedNames = new Set();

    for (const row of rowsResult.rows) {
      try {
        const fields = template.fields?.length
          ? template.fields.map((field) => ({
              label: field.label || field.column,
              value: row.data?.[field.column] ?? "",
              size: field.size || 11,
            }))
          : defaultFields(job.columns, row.data).map((field) => ({
              label: field.label,
              value: row.data?.[field.column] ?? "",
              size: field.size,
            }));

        const pdf = await buildVariableDataPdf({
          widthMm,
          heightMm,
          title: template.title || job.name,
          fields,
        });

        const raceNumber = String(raceNumberFor(row));
        let baseName = sanitizeFileName(raceNumber, `row-${row.row_number}`);
        if (usedNames.has(baseName)) baseName = `${baseName}-${row.row_number}`;
        usedNames.add(baseName);
        const fileName = `${baseName}.pdf`;

        const stored = await storage.saveBuffer({
          category: "variable-data",
          folder: `${job.user_id}/${job.id}`,
          fileName,
          buffer: pdf,
          mimeType: "application/pdf",
        });

        const uploadResult = await query(
          `INSERT INTO uploads (
             user_id, kind, original_name, file_name, mime_type, size_bytes,
             storage_provider, storage_path, checksum, metadata
           ) VALUES ($1, 'variable_data', $2, $3, 'application/pdf', $4, $5, $6, $7, $8)
           RETURNING *`,
          [
            job.user_id,
            fileName,
            fileName,
            stored.sizeBytes,
            stored.provider,
            stored.storagePath,
            createChecksum(pdf),
            {
              role: "variable_data_output",
              jobId: job.id,
              rowId: row.id,
              rowNumber: row.row_number,
              raceNumber,
            },
          ]
        );

        const upload = uploadResult.rows[0];
        await query("UPDATE uploads SET url = $1 WHERE id = $2", [uploadsService.downloadPath(upload.id), upload.id]);
        await query(
          "UPDATE variable_data_rows SET status = 'generated', output_upload_id = $2, error = NULL WHERE id = $1",
          [row.id, upload.id]
        );
        processed += 1;
      } catch (error) {
        errors += 1;
        await query("UPDATE variable_data_rows SET status = 'failed', error = $2 WHERE id = $1", [
          row.id,
          error.message,
        ]);
      }

      await query(
        "UPDATE variable_data_jobs SET processed_rows = $2, error_rows = $3, updated_at = NOW() WHERE id = $1",
        [jobId, processed, errors]
      );
    }

    const status = errors === rowsResult.rows.length && rowsResult.rows.length > 0 ? "failed" : "complete";
    await query(
      `UPDATE variable_data_jobs
       SET status = $2, processed_rows = $3, error_rows = $4, updated_at = NOW()
       WHERE id = $1`,
      [jobId, status, processed, errors]
    );

    await createNotification(job.user_id, {
      title: "Variable data job complete",
      body: `${processed} artwork files were generated${errors ? ` with ${errors} errors` : ""}.`,
      type: "variable_data",
      data: { jobId: job.id },
    });
  } catch (error) {
    console.error("Variable data processing failed", error);
    await query(
      `UPDATE variable_data_jobs
       SET status = 'failed', errors = errors || $2::jsonb, updated_at = NOW()
       WHERE id = $1`,
      [jobId, JSON.stringify([{ message: error.message }])]
    ).catch(() => undefined);
  }
}

async function generateJob(jobId, userId, role, payload) {
  const job = await loadJob(jobId, userId, role);
  if (job.status === "processing") throw ApiError.conflict("This job is already processing");
  if (job.status === "complete") throw ApiError.conflict("This job has already been generated");

  const template = payload.template || {
    widthMm: 100,
    heightMm: 150,
    title: job.name,
  };
  const mapping = { ...(job.mapping || {}), template };

  const updated = await query(
    `UPDATE variable_data_jobs
     SET status = 'processing', mapping = $2, errors = '[]'::jsonb, processed_rows = 0, error_rows = 0, updated_at = NOW()
     WHERE id = $1
     RETURNING *`,
    [jobId, mapping]
  );

  setImmediate(() => {
    processJob(jobId).catch((error) => console.error("Background variable data error", error));
  });

  return camelizeRow(updated.rows[0]);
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
  validateJob,
  getPreview,
  generateJob,
  getStatus,
  getFiles,
  processJob,
};
