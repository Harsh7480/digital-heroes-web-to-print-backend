const { query, withTransaction } = require("../../config/database");
const env = require("../../config/env");
const ApiError = require("../../utils/ApiError");
const { camelizeRow, camelizeRows } = require("../../utils/serializers");
const { getPagination, buildMeta } = require("../../utils/pagination");
const { transitionStage } = require("../../services/production-workflow.service");
const { createNotification, notifyRoles } = require("../../services/notification.service");
const productionFiles = require("../production-files/production-files.service");

const STAGE_LABELS = {
  quote: "Awaiting Review",
  order: "Awaiting Review",
  artwork: "Awaiting Review",
  proof: "Awaiting Proof Approval",
  production: "Ready for Production",
  awaiting_review: "Awaiting Review",
  awaiting_proof_approval: "Awaiting Proof Approval",
  ready_for_production: "Ready for Production",
  in_production: "In Production",
  quality_check: "Quality Check",
  ready_for_dispatch: "Ready for Dispatch",
  dispatched: "Dispatched",
  completed: "Completed",
};

const JOB_SELECT = `j.*, o.order_number, o.status AS order_status, o.total, o.currency,
  u.name AS customer_name, u.email AS customer_email,
  payment.latest_status AS payment_status, payment.provider AS payment_provider,
  COALESCE(order_summary.items, '[]'::jsonb) AS order_items,
  COALESCE(order_summary.total_quantity, 0)::int AS total_quantity`;

const JOB_FROM = `FROM production_jobs j
  JOIN orders o ON o.id = j.order_id
  JOIN users u ON u.id = o.user_id
  LEFT JOIN LATERAL (
    SELECT pay.status AS latest_status, pay.provider
    FROM payments pay
    WHERE pay.order_id = o.id
    ORDER BY pay.created_at DESC
    LIMIT 1
  ) payment ON TRUE
  LEFT JOIN LATERAL (
    SELECT
      COALESCE(
        JSONB_AGG(
          JSONB_BUILD_OBJECT(
            'orderItemId', oi.id,
            'productName', oi.product_name,
            'quantity', oi.quantity,
            'designId', oi.design_id,
            'designName', d.name,
            'designAvailable', (d.id IS NOT NULL AND d.deleted_at IS NULL AND d.user_id = o.user_id),
            'artworkUploadId', up.id,
            'artworkFileName', up.original_name,
            'artworkMimeType', up.mime_type,
            'artworkStatus', CASE
              WHEN oi.upload_id IS NOT NULL AND up.id IS NULL THEN 'missing'
              WHEN up.review_status IS NOT NULL THEN up.review_status
              WHEN d.id IS NOT NULL AND d.deleted_at IS NULL AND d.user_id = o.user_id THEN 'design_saved'
              ELSE 'missing'
            END,
            'proofId', latest_proof.id,
            'proofUploadId', proof_upload.id,
            'proofFileName', proof_upload.original_name,
            'proofMimeType', proof_upload.mime_type,
            'proofVersion', latest_proof.version,
            'proofStatus', latest_proof.status,
            'proofCreatedAt', latest_proof.created_at,
            'proofRequired', (COALESCE(p.metadata->>'proof_required', 'true') <> 'false'),
            'printSpecificationConfirmed', CASE
              WHEN oi.configuration ? 'width' OR oi.configuration ? 'height' THEN FALSE
              ELSE COALESCE(
                (
                  p.metadata->'printSpecifications'->
                    LOWER(COALESCE(oi.configuration->'resolved'->>'size', oi.configuration->>'size', 'default'))
                    ->>'adminConfirmed'
                ) = 'true',
                FALSE
              )
            END
          ) ORDER BY oi.created_at
        ),
        '[]'::jsonb
      ) AS items,
      COALESCE(SUM(oi.quantity), 0)::int AS total_quantity
    FROM order_items oi
    LEFT JOIN products p ON p.id = oi.product_id
    LEFT JOIN designs d ON d.id = oi.design_id
    LEFT JOIN uploads up ON up.id = oi.upload_id AND up.deleted_at IS NULL
    LEFT JOIN LATERAL (
      SELECT pr.id, pr.file_upload_id, pr.version, pr.status, pr.created_at
      FROM proofs pr
      WHERE pr.order_id = oi.order_id
        AND pr.design_id = oi.design_id
        AND pr.design_id IS NOT NULL
        AND (pr.order_item_id = oi.id OR pr.order_item_id IS NULL)
      ORDER BY CASE WHEN pr.order_item_id = oi.id THEN 0 ELSE 1 END, pr.version DESC
      LIMIT 1
    ) latest_proof ON TRUE
    LEFT JOIN uploads proof_upload ON proof_upload.id = latest_proof.file_upload_id
      AND proof_upload.deleted_at IS NULL
    WHERE oi.order_id = o.id
  ) order_summary ON TRUE`;

function stageLabel(stage) {
  return STAGE_LABELS[stage] || stage.replaceAll("_", " ");
}

function serializeProductionFile(row) {
  const file = camelizeRow(row);
  return {
    id: file.id,
    orderId: file.orderId,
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
    downloadUrl: `${env.apiPrefix}/production-files/${file.id}/download`,
  };
}

function listJobFiles(orderId, client = null) {
  const db = client || { query };
  return db.query(
    `SELECT pf.id, pf.order_id, pf.order_item_id, pf.design_id, pf.proof_id,
            pf.generation_id, pf.file_type, pf.file_name, pf.size_bytes,
            pf.status, pf.metadata, pf.created_at, pr.version AS proof_version
     FROM production_files pf
     LEFT JOIN proofs pr ON pr.id = pf.proof_id
     WHERE pf.order_id = $1
     ORDER BY pf.created_at DESC`,
    [orderId]
  );
}

async function listJobs(params = {}) {
  const { page, limit, offset } = getPagination(params);
  const conditions = [];
  const values = [];

  if (params.archived) {
    conditions.push("j.stage = 'completed'");
  } else if (params.stage) {
    const aliases = {
      awaiting_review: ["quote", "order", "artwork", "awaiting_review"],
      awaiting_proof_approval: ["proof", "awaiting_proof_approval"],
      ready_for_production: ["production", "ready_for_production"],
    };
    values.push(aliases[params.stage] || [params.stage]);
    conditions.push(`j.stage = ANY($${values.length}::text[])`);
  } else if (params.status !== "completed") {
    conditions.push("j.stage <> 'completed'");
  }

  if (params.status) {
    values.push(params.status);
    conditions.push(`j.status = $${values.length}`);
  }

  if (params.priority) {
    values.push(params.priority);
    conditions.push(`j.priority = $${values.length}`);
  }

  if (params.search) {
    values.push(`%${params.search}%`);
    conditions.push(
      `(o.order_number ILIKE $${values.length} OR u.name ILIKE $${values.length} OR u.email ILIKE $${values.length} OR j.assignee ILIKE $${values.length} OR EXISTS (SELECT 1 FROM order_items search_item WHERE search_item.order_id = o.id AND search_item.product_name ILIKE $${values.length}))`
    );
  }

  const where = conditions.length ? `WHERE ${conditions.join(" AND ")}` : "";
  const countResult = await query(
    `SELECT COUNT(*)::int AS total ${JOB_FROM} ${where}`,
    values
  );
  const result = await query(
    `SELECT ${JOB_SELECT}
     ${JOB_FROM} ${where}
     ORDER BY
       CASE j.priority WHEN 'urgent' THEN 4 WHEN 'high' THEN 3 WHEN 'normal' THEN 2 ELSE 1 END DESC,
       j.due_at ASC NULLS LAST,
       j.created_at DESC
     LIMIT $${values.length + 1} OFFSET $${values.length + 2}`,
    [...values, limit, offset]
  );

  return {
    jobs: result.rows.map(camelizeRow),
    meta: buildMeta({ page, limit, total: countResult.rows[0].total }),
  };
}

async function getJob(jobId) {
  const result = await query(
    `SELECT ${JOB_SELECT}
     ${JOB_FROM}
     WHERE j.id = $1`,
    [jobId]
  );

  const row = result.rows[0];
  if (!row) throw ApiError.notFound("Production job not found");
  const job = camelizeRow(row);
  const [filesResult, historyResult, readiness] = await Promise.all([
    listJobFiles(job.orderId),
    query(
      `SELECT h.*, u.name AS changed_by_name
       FROM production_job_history h
       LEFT JOIN users u ON u.id = h.changed_by
       WHERE h.job_id = $1
       ORDER BY h.created_at ASC`,
      [jobId]
    ),
    productionFiles.getProductionReadiness(job.orderId),
  ]);

  job.files = filesResult.rows.map(serializeProductionFile);
  job.history = camelizeRows(historyResult.rows);
  job.readiness = readiness;
  return job;
}

async function updateJobStatus(jobId, payload, actorId) {
  const requestedStage = payload.stage || (payload.status === "completed" ? "completed" : null);
  if (requestedStage) {
    const currentJobResult = await query("SELECT order_id, stage FROM production_jobs WHERE id = $1", [jobId]);
    const currentJob = currentJobResult.rows[0];
    if (!currentJob) throw ApiError.notFound("Production job not found");
    const needsReadinessCheck =
      requestedStage === "in_production" ||
      (requestedStage === "ready_for_production" &&
        !["awaiting_proof_approval", "proof"].includes(currentJob.stage));
    if (needsReadinessCheck && requestedStage !== currentJob.stage) {
      const readiness = await productionFiles.getProductionReadiness(currentJob.order_id);
      if (!readiness.eligible) {
        throw ApiError.conflict("Order is not ready to advance in the production pipeline", {
          reasons: readiness.reasons,
        });
      }
    }
  }

  await withTransaction(async (client) => {
    const result = await client.query("SELECT * FROM production_jobs WHERE id = $1 FOR UPDATE", [jobId]);
    const job = result.rows[0];
    if (!job) throw ApiError.notFound("Production job not found");

    if (payload.stage && payload.status && payload.status !== "completed") {
      throw ApiError.badRequest("Update the production stage or job status separately");
    }

    const note = payload.note || null;
    const targetStage = payload.stage || (payload.status === "completed" ? "completed" : null);
    let stageChanged = false;
    let statusChanged = false;

    if (targetStage && targetStage !== job.stage) {
      if (
        targetStage === "in_production" ||
        (targetStage === "ready_for_production" &&
          !["awaiting_proof_approval", "proof"].includes(job.stage))
      ) {
        const readiness = await productionFiles.getProductionReadiness(job.order_id, client, {
          verifyStoredAssets: false,
        });
        if (!readiness.eligible) {
          throw ApiError.conflict("Order is not ready to advance in the production pipeline", {
            reasons: readiness.reasons,
          });
        }
      }

      await transitionStage(job.order_id, targetStage, client, {
        actorId,
        note: note || `Stage changed to ${stageLabel(targetStage)}`,
      });
      stageChanged = true;
    }

    if (payload.status && payload.status !== "completed" && payload.status !== job.status) {
      if (payload.status === "on_hold" && job.status !== "active") {
        throw ApiError.conflict("Only active production jobs can be put on hold");
      }
      if (payload.status === "active" && job.status !== "on_hold") {
        throw ApiError.conflict("Only on-hold production jobs can be resumed");
      }
      if (payload.status === "cancelled") {
        const orderResult = await client.query("SELECT status FROM orders WHERE id = $1", [job.order_id]);
        if (!["cancelled", "refunded"].includes(orderResult.rows[0]?.status)) {
          throw ApiError.conflict("Cancel the order before cancelling its production job");
        }
      }

      await client.query(
        "UPDATE production_jobs SET status = $2, updated_at = NOW() WHERE id = $1",
        [jobId, payload.status]
      );
      statusChanged = true;
    }

    const fields = [];
    const values = [];
    if (payload.priority) {
      values.push(payload.priority);
      fields.push(`priority = $${values.length}`);
    }
    if (payload.assignee !== undefined) {
      values.push(payload.assignee);
      fields.push(`assignee = $${values.length}`);
    }
    if (payload.dueAt !== undefined) {
      values.push(payload.dueAt);
      fields.push(`due_at = $${values.length}`);
    }
    if (fields.length) {
      values.push(jobId);
      await client.query(
        `UPDATE production_jobs SET ${fields.join(", ")}, updated_at = NOW() WHERE id = $${values.length}`,
        values
      );
    }

    if (statusChanged) {
      const eventNote =
        note ||
        (payload.status === "on_hold"
          ? "Production put on hold"
          : payload.status === "cancelled"
            ? "Production job cancelled with the order"
            : "Production resumed");
      await client.query(
        `INSERT INTO production_job_history (job_id, from_stage, to_stage, status, note, changed_by)
         VALUES ($1, $2, $2, $3, $4, $5)`,
        [jobId, job.stage, payload.status, eventNote, actorId]
      );
    } else if (!stageChanged && note) {
      await client.query(
        `INSERT INTO production_job_history (job_id, from_stage, to_stage, status, note, changed_by)
         VALUES ($1, $2, $2, $3, $4, $5)`,
        [jobId, job.stage, job.status, note, actorId]
      );
    }

    if (stageChanged || statusChanged || note) {
      const orderResult = await client.query(
        "SELECT id, user_id, order_number FROM orders WHERE id = $1",
        [job.order_id]
      );
      const order = orderResult.rows[0];
      const stage = targetStage || job.stage;
      const status = payload.status || (targetStage === "completed" ? "completed" : job.status);
      const eventNote =
        note ||
        (stageChanged
          ? `Production moved to ${stageLabel(stage)}.`
          : status === "on_hold"
            ? "Production has been put on hold."
            : status === "cancelled"
              ? "The production job was cancelled with the order."
              : "Production has resumed.");
      const notificationData = { orderId: order.id, jobId, stage, status };

      await createNotification(order.user_id, {
        title: `Production update for ${order.order_number}`,
        body: eventNote,
        type: "production",
        data: notificationData,
      }, client);
      await notifyRoles(["admin", "staff"], {
        title: `Production updated for ${order.order_number}`,
        body: `${eventNote} (Stage: ${stageLabel(stage)}.)`,
        type: "production",
        data: notificationData,
      }, client);
    }
  });

  return getJob(jobId);
}

async function getJobFiles(jobId) {
  const jobResult = await query("SELECT order_id FROM production_jobs WHERE id = $1", [jobId]);
  if (!jobResult.rows[0]) throw ApiError.notFound("Production job not found");
  const result = await listJobFiles(jobResult.rows[0].order_id);
  return result.rows.map(serializeProductionFile);
}

async function getJobHistory(jobId) {
  const jobResult = await query("SELECT id FROM production_jobs WHERE id = $1", [jobId]);
  if (!jobResult.rows[0]) throw ApiError.notFound("Production job not found");

  const result = await query(
    `SELECT h.*, u.name AS changed_by_name
     FROM production_job_history h
     LEFT JOIN users u ON u.id = h.changed_by
     WHERE h.job_id = $1
     ORDER BY h.created_at ASC`,
    [jobId]
  );
  return camelizeRows(result.rows);
}

async function getArchive(params = {}) {
  return listJobs({ ...params, archived: true });
}

module.exports = {
  listJobs,
  getJob,
  updateJobStatus,
  getJobFiles,
  getJobHistory,
  getArchive,
  stageLabel,
  STAGE_LABELS,
};
