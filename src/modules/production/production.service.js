const { query, withTransaction } = require("../../config/database");
const ApiError = require("../../utils/ApiError");
const { camelizeRow, camelizeRows } = require("../../utils/serializers");
const { getPagination, buildMeta } = require("../../utils/pagination");
const { transitionStage } = require("../../services/production-workflow.service");

const JOB_SELECT = `j.*, o.order_number, o.status AS order_status, o.total, o.currency,
  u.name AS customer_name, u.email AS customer_email`;

async function listJobs(params = {}) {
  const { page, limit, offset } = getPagination(params);
  const conditions = [];
  const values = [];

  if (params.archived) {
    conditions.push("j.stage = 'completed'");
  } else if (params.stage) {
    values.push(params.stage);
    conditions.push(`j.stage = $${values.length}`);
  } else {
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
      `(o.order_number ILIKE $${values.length} OR u.name ILIKE $${values.length} OR u.email ILIKE $${values.length} OR j.assignee ILIKE $${values.length})`
    );
  }

  const where = conditions.length ? `WHERE ${conditions.join(" AND ")}` : "";
  const countResult = await query(
    `SELECT COUNT(*)::int AS total
     FROM production_jobs j
     JOIN orders o ON o.id = j.order_id
     JOIN users u ON u.id = o.user_id
     ${where}`,
    values
  );

  const result = await query(
    `SELECT ${JOB_SELECT}
     FROM production_jobs j
     JOIN orders o ON o.id = j.order_id
     JOIN users u ON u.id = o.user_id
     ${where}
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
     FROM production_jobs j
     JOIN orders o ON o.id = j.order_id
     JOIN users u ON u.id = o.user_id
     WHERE j.id = $1`,
    [jobId]
  );

  const job = result.rows[0];
  if (!job) throw ApiError.notFound("Production job not found");

  const items = await query("SELECT * FROM order_items WHERE order_id = $1 ORDER BY created_at ASC", [job.order_id]);
  const files = await query("SELECT * FROM production_files WHERE order_id = $1 ORDER BY created_at DESC", [
    job.order_id,
  ]);
  const history = await query(
    "SELECT * FROM production_job_history WHERE job_id = $1 ORDER BY created_at ASC",
    [jobId]
  );

  return {
    ...camelizeRow(job),
    items: camelizeRows(items.rows),
    files: camelizeRows(files.rows),
    history: camelizeRows(history.rows),
  };
}

async function updateJobStatus(jobId, payload, actorId) {
  await withTransaction(async (client) => {
    const result = await client.query("SELECT * FROM production_jobs WHERE id = $1 FOR UPDATE", [jobId]);
    const job = result.rows[0];
    if (!job) throw ApiError.notFound("Production job not found");

    const note = payload.note || null;
    let stageChanged = false;

    if (payload.stage && payload.stage !== job.stage) {
      await transitionStage(job.order_id, payload.stage, client, {
        actorId,
        note: note || `Stage changed to ${payload.stage}`,
      });
      stageChanged = true;
    }

    if (payload.status === "completed") {
      await transitionStage(job.order_id, "completed", client, {
        actorId,
        note: note || "Production completed",
      });
      stageChanged = true;
    }

    const fields = [];
    const values = [];

    if (payload.status && payload.status !== "completed") {
      values.push(payload.status);
      fields.push(`status = $${values.length}`);
    }

    if (payload.status === "completed") {
      fields.push("status = 'completed'");
    }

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

    if (!stageChanged && note) {
      await client.query(
        `INSERT INTO production_job_history (job_id, from_stage, to_stage, status, note, changed_by)
         VALUES ($1, $2, $2, $3, $4, $5)`,
        [jobId, job.stage, job.status, note, actorId]
      );
    }
  });

  return getJob(jobId);
}

async function getJobFiles(jobId) {
  const jobResult = await query("SELECT * FROM production_jobs WHERE id = $1", [jobId]);
  if (!jobResult.rows[0]) throw ApiError.notFound("Production job not found");

  const result = await query(
    "SELECT * FROM production_files WHERE order_id = $1 ORDER BY created_at DESC",
    [jobResult.rows[0].order_id]
  );
  return camelizeRows(result.rows);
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
};
