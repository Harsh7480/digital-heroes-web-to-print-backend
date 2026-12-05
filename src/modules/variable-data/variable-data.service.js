const { query, withTransaction } = require("../../config/database");
const env = require("../../config/env");
const ApiError = require("../../utils/ApiError");
const { camelizeRow, camelizeRows } = require("../../utils/serializers");
const { createChecksum, randomFileId } = require("../../utils/token");
const { parseCsv, validateRows } = require("../../services/csv.service");
const storage = require("../../services/storage.service");
const uploadsService = require("../uploads/uploads.service");
const productionFiles = require("../production-files/production-files.service");

const INTERNAL_ROLES = ["admin", "staff"];

function canAccess(job, userId, role) {
  return job.user_id === userId || ["admin", "staff"].includes(role);
}

function assertInternalRole(role) {
  if (!INTERNAL_ROLES.includes(role)) {
    throw ApiError.forbidden("Variable-data production files are only available to internal users");
  }
}

async function loadJob(jobId, userId, role) {
  const result = await query("SELECT * FROM variable_data_jobs WHERE id = $1", [jobId]);
  const job = result.rows[0];
  if (!job) throw ApiError.notFound("Variable data job not found");
  if (!canAccess(job, userId, role)) throw ApiError.forbidden("You cannot access this job");
  return job;
}

async function insertRows(client, jobId, rows, rowNumbers) {
  const chunkSize = 500;
  for (let start = 0; start < rows.length; start += chunkSize) {
    const chunk = rows.slice(start, start + chunkSize);
    const values = [];
    const placeholders = [];
    let index = 1;

    for (let offset = 0; offset < chunk.length; offset += 1) {
      placeholders.push(`($${index}, $${index + 1}, $${index + 2})`);
      values.push(jobId, rowNumbers[start + offset], chunk[offset]);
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
    ...validateRows(parsed.rows, payload.requiredColumns || [], payload.uniqueColumns || [], parsed.rowNumbers),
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
          errors.some((error) => !error.rowNumber) ? "failed" : "uploaded",
          parsed.rows.length,
          JSON.stringify(parsed.columns),
          JSON.stringify(errors),
          new Set(errors.filter((error) => error.rowNumber).map((error) => error.rowNumber)).size,
        ]
      );

      const job = jobResult.rows[0];
      await insertRows(client, job.id, parsed.rows, parsed.rowNumbers);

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
    const minFontSize = Number(field.minFontSize ?? 6);
    const maxFontSize = Number(field.maxFontSize ?? size);
    const tracking = Number(field.tracking ?? 0);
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
    if (
      !Number.isFinite(minFontSize) ||
      !Number.isFinite(maxFontSize) ||
      minFontSize < 6 ||
      maxFontSize > 72 ||
      minFontSize > size ||
      size > maxFontSize
    ) {
      throw ApiError.unprocessable(`Font sizes for "${label}" must satisfy minimum <= starting <= maximum`);
    }
    if (!Number.isFinite(tracking) || tracking < -20 || tracking > 100) {
      throw ApiError.unprocessable(`Character spacing for "${label}" must be between -20 and 100`);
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
      minFontSize,
      maxFontSize,
      tracking,
      required: field.required === true,
      unique: field.unique === true,
    };
  });
}

async function listJobs(userId, role) {
  const isInternal = ["admin", "staff"].includes(role);
  const result = await query(
    `SELECT id, user_id, order_id, name, original_file_name, status, total_rows,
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
  const rowsResult = await query(
    "SELECT * FROM variable_data_rows WHERE job_id = $1 ORDER BY row_number ASC",
    [jobId]
  );
  const rows = rowsResult.rows.map((row) => row.data);
  const rowNumbers = rowsResult.rows.map((row) => row.row_number);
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
    ...validateRows(rows, requiredColumns, uniqueColumns, rowNumbers),
  ];

  let orderId = job.order_id || null;
  const orderItemId = payload.orderItemId || payload.mapping?.orderItemId || job.mapping?.orderItemId;
  if (orderItemId) {
    if (!INTERNAL_ROLES.includes(role)) {
      throw ApiError.forbidden("Only internal users can associate CSV data with production orders");
    }
    const itemResult = await query("SELECT order_id FROM order_items WHERE id = $1", [orderItemId]);
    if (!itemResult.rows[0]) throw ApiError.notFound("Order item not found");
    if (orderId && orderId !== itemResult.rows[0].order_id) {
      throw ApiError.conflict("A CSV job cannot be reassigned to a different order");
    }
    orderId = itemResult.rows[0].order_id;
    await productionFiles.getVariableDataTarget(orderId, orderItemId, userId, role, fields);
  }

  const mapping = {
    ...(job.mapping || {}),
    ...(payload.mapping || {}),
    ...(payload.mapping?.fields ? { fields } : {}),
    ...(orderItemId ? { orderItemId } : {}),
  };
  const blockingErrors = errors.some((error) => !Number.isInteger(error.rowNumber) || error.rowNumber === 0);
  const errorRows = new Set(errors.filter((error) => Number.isInteger(error.rowNumber) && error.rowNumber > 0)
    .map((error) => error.rowNumber));
  const updated = await query(
    `UPDATE variable_data_jobs
     SET status = $2, errors = $3::jsonb, mapping = $4, error_rows = $5,
         order_id = $6, updated_at = NOW()
     WHERE id = $1
     RETURNING *`,
    [
      jobId,
      blockingErrors ? "failed" : "validated",
      JSON.stringify(errors),
      mapping,
      errorRows.size,
      orderId,
    ]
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
  assertInternalRole(role);
  const job = await loadJob(jobId, userId, role);
  if (!["validated", "failed"].includes(job.status)) {
    throw ApiError.conflict("Validate this CSV job before generating production files");
  }

  const fields = validateFieldMappings(job.columns || [], job.mapping?.fields);
  const orderItemId = job.mapping?.orderItemId;
  if (!job.order_id || !orderItemId) {
    throw ApiError.conflict("Associate this CSV job with an order item before production generation");
  }

  const blockingErrors = (job.errors || []).filter(
    (error) => !Number.isInteger(error.rowNumber) || error.rowNumber === 0
  );
  if (blockingErrors.length) {
    throw ApiError.unprocessable("Fix CSV structure and mapping errors before production generation", {
      errors: blockingErrors,
    });
  }

  const context = await productionFiles.prepareVariableDataProduction(
    job.order_id,
    orderItemId,
    userId,
    role,
    fields
  );
  const rowsResult = await query(
    "SELECT * FROM variable_data_rows WHERE job_id = $1 ORDER BY row_number ASC",
    [jobId]
  );
  const rows = rowsResult.rows;
  const rowNumbers = rows.map((row) => row.row_number);
  const requiredColumns = fields.filter((field) => field.required).map((field) => field.column);
  const uniqueColumns = fields.filter((field) => field.unique).map((field) => field.column);
  const validationErrors = validateRows(
    rows.map((row) => row.data),
    requiredColumns,
    uniqueColumns,
    rowNumbers
  );
  const errorsByRow = new Map();
  for (const error of [...(job.errors || []), ...validationErrors]) {
    if (!Number.isInteger(error.rowNumber) || error.rowNumber === 0) continue;
    const messages = errorsByRow.get(error.rowNumber) || [];
    if (!messages.includes(error.message)) messages.push(error.message);
    errorsByRow.set(error.rowNumber, messages);
  }

  const started = await query(
    `UPDATE variable_data_jobs
     SET status = 'processing', updated_at = NOW()
     WHERE id = $1 AND status IN ('validated', 'failed')
     RETURNING id`,
    [jobId]
  );
  if (!started.rows[0]) throw ApiError.conflict("This CSV job is already being processed");

  const generatedFiles = [];
  const generationErrors = [];
  for (const row of rows) {
    if (row.status === "generated") continue;
    const rowErrors = errorsByRow.get(row.row_number) || [];
    if (rowErrors.length) {
      const message = rowErrors.join("; ");
      await query(
        "UPDATE variable_data_rows SET status = 'failed', error = $3 WHERE id = $1 AND job_id = $2",
        [row.id, jobId, message]
      );
      generationErrors.push({
        rowNumber: row.row_number,
        column: null,
        stage: "row_validation",
        message,
      });
      continue;
    }

    try {
      const rendered = await productionFiles.renderVariableDataRow(context, {
        data: row.data,
        rowNumber: row.row_number,
        variableDataJobId: jobId,
        variableDataRowId: row.id,
      });
      const files = await storeVariableDataRowOutputs(job, row, rendered);
      generatedFiles.push(...files);
    } catch (error) {
      const message = error instanceof Error ? error.message : "The row could not be generated";
      await query(
        "UPDATE variable_data_rows SET status = 'failed', error = $3 WHERE id = $1 AND job_id = $2",
        [row.id, jobId, message]
      );
      generationErrors.push({
        rowNumber: row.row_number,
        column: null,
        stage: "production",
        message,
      });
    }
  }

  const finalRows = await query(
    "SELECT status, COUNT(*)::int AS count FROM variable_data_rows WHERE job_id = $1 GROUP BY status",
    [jobId]
  );
  const statusCounts = finalRows.rows.reduce((counts, row) => {
    counts[row.status] = row.count;
    return counts;
  }, {});
  const failedRows = statusCounts.failed || 0;
  const processedRows = (statusCounts.generated || 0) + failedRows;
  const generatedRowNumbers = new Set(
    rows.filter((row) => row.status === "generated" || generatedFiles.some((file) => file.rowId === row.id))
      .map((row) => row.row_number)
  );
  const jobErrors = [
    ...(job.errors || []).filter(
      (error) => !(error.stage === "production" && generatedRowNumbers.has(error.rowNumber))
    ),
    ...generationErrors,
  ];
  const finalStatus = failedRows ? "failed" : "complete";
  const updated = await query(
    `UPDATE variable_data_jobs
     SET status = $2, processed_rows = $3, error_rows = $4, errors = $5::jsonb, updated_at = NOW()
     WHERE id = $1
     RETURNING *`,
    [jobId, finalStatus, processedRows, failedRows, JSON.stringify(jobErrors)]
  );

  return {
    job: camelizeRow(updated.rows[0]),
    completedRows: statusCounts.generated || 0,
    failedRows,
    generatedFiles: generatedFiles.length,
    files: generatedFiles,
    errors: jobErrors,
  };
}

async function storeVariableDataRowOutputs(job, row, rendered) {
  const storedOutputs = [];
  try {
    for (const output of rendered.outputs) {
      const stored = await storage.saveBuffer({
        category: "production",
        folder: rendered.folder,
        fileName: output.fileName,
        buffer: output.buffer,
        mimeType: output.mimeType,
      });
      storedOutputs.push({ ...output, stored });
    }

    const createdFiles = await withTransaction(async (client) => {
      const created = [];
      for (const output of storedOutputs) {
        const result = await client.query(
          `INSERT INTO production_files (
             order_id, job_id, order_item_id, design_id, proof_id, generation_id,
             file_type, file_name, storage_provider, storage_path, size_bytes, status, metadata
           ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)
           RETURNING *`,
          [
            rendered.orderId,
            rendered.jobId,
            rendered.orderItemId,
            rendered.designId,
            rendered.proofId,
            rendered.generationId,
            output.type,
            output.fileName,
            output.stored.provider,
            output.stored.storagePath,
            output.stored.sizeBytes,
            rendered.status,
            JSON.stringify(output.metadata),
          ]
        );
        created.push(result.rows[0]);
      }

      const updatedRow = await client.query(
        "UPDATE variable_data_rows SET status = 'generated', error = NULL WHERE id = $1 AND job_id = $2 RETURNING id",
        [row.id, job.id]
      );
      if (!updatedRow.rows[0]) throw ApiError.notFound("CSV row was not found while saving its outputs");
      return created;
    });

    return createdFiles.map((file) => ({
      id: file.id,
      rowId: row.id,
      rowNumber: row.row_number,
      fileType: file.file_type,
      fileName: file.file_name,
      status: file.status,
      downloadUrl: `${env.apiPrefix}/production-files/${file.id}/download`,
    }));
  } catch (error) {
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
      console.error("Could not remove incomplete CSV production outputs.", cleanupErrors);
      throw new Error(`${error.message}; incomplete production outputs could not all be removed`);
    }
    throw error;
  }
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
  assertInternalRole(role);
  const job = await loadJob(jobId, userId, role);
  const result = await query(
    `SELECT pf.id, pf.order_id, pf.order_item_id, pf.design_id, pf.proof_id,
            pf.file_type, pf.file_name, pf.size_bytes, pf.status, pf.metadata, pf.created_at,
            r.id AS row_id, r.row_number
     FROM variable_data_rows r
     JOIN production_files pf
       ON pf.metadata->>'variableDataJobId' = $1
      AND pf.metadata->>'variableDataRowId' = r.id::text
     WHERE r.job_id = $1
     ORDER BY r.row_number ASC, pf.file_type ASC`,
    [jobId]
  );

  return {
    job: camelizeRow(job),
    files: result.rows.map((row) => {
      const mapped = camelizeRow(row);
      mapped.downloadUrl = `${env.apiPrefix}/production-files/${mapped.id}/download`;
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
