const ApiError = require("../utils/ApiError");

const STAGES = ["quote", "order", "artwork", "proof", "production", "completed"];

const ALLOWED_TRANSITIONS = {
  quote: ["order"],
  order: ["artwork", "proof"],
  artwork: ["proof"],
  proof: ["production", "artwork"],
  production: ["completed"],
  completed: [],
};

function stageProgress(stage) {
  const index = STAGES.indexOf(stage);
  if (index < 0) return 0;
  return Math.round((index / (STAGES.length - 1)) * 100);
}

async function ensureJob(orderId, client, { stage = "quote", priority = "normal", dueAt = null } = {}) {
  const existing = await client.query("SELECT * FROM production_jobs WHERE order_id = $1", [orderId]);
  if (existing.rows[0]) return existing.rows[0];

  const result = await client.query(
    `INSERT INTO production_jobs (order_id, stage, status, progress, priority, due_at)
     VALUES ($1, $2, 'active', $3, $4, $5)
     RETURNING *`,
    [orderId, stage, stageProgress(stage), priority, dueAt]
  );

  const job = result.rows[0];
  await client.query(
    `INSERT INTO production_job_history (job_id, from_stage, to_stage, status, note)
     VALUES ($1, NULL, $2, 'active', 'Job created')`,
    [job.id, stage]
  );

  return job;
}

async function transitionStage(orderId, nextStage, client, { actorId = null, note = null, force = false } = {}) {
  if (!STAGES.includes(nextStage)) throw ApiError.badRequest(`Invalid production stage: ${nextStage}`);

  const jobResult = await client.query(
    "SELECT * FROM production_jobs WHERE order_id = $1 FOR UPDATE",
    [orderId]
  );
  let job = jobResult.rows[0];
  if (!job) job = await ensureJob(orderId, client);

  if (job.stage === nextStage) {
    await client.query("UPDATE orders SET production_stage = $2, updated_at = NOW() WHERE id = $1", [
      orderId,
      nextStage,
    ]);
    return job;
  }

  const allowed = ALLOWED_TRANSITIONS[job.stage] || [];
  if (!force && !allowed.includes(nextStage)) {
    throw ApiError.conflict(`Cannot move a job from ${job.stage} to ${nextStage}`, {
      currentStage: job.stage,
      allowedStages: allowed,
    });
  }

  const status = nextStage === "completed" ? "completed" : "active";
  const progress = nextStage === "completed" ? 100 : stageProgress(nextStage);

  const updated = await client.query(
    `UPDATE production_jobs
     SET stage = $2,
         status = $3,
         progress = $4,
         started_at = CASE WHEN $2 = 'production' THEN COALESCE(started_at, NOW()) ELSE started_at END,
         completed_at = CASE WHEN $2 = 'completed' THEN NOW() ELSE completed_at END,
         updated_at = NOW()
     WHERE order_id = $1
     RETURNING *`,
    [orderId, nextStage, status, progress]
  );

  await client.query(
    `UPDATE orders SET production_stage = $2, updated_at = NOW() WHERE id = $1`,
    [orderId, nextStage]
  );

  await client.query(
    `INSERT INTO production_job_history (job_id, from_stage, to_stage, status, note, changed_by)
     VALUES ($1, $2, $3, $4, $5, $6)`,
    [job.id, job.stage, nextStage, status, note, actorId]
  );

  return updated.rows[0];
}

async function getJobByOrderId(orderId, client) {
  const result = await client.query("SELECT * FROM production_jobs WHERE order_id = $1", [orderId]);
  return result.rows[0] || null;
}

module.exports = {
  STAGES,
  ALLOWED_TRANSITIONS,
  stageProgress,
  ensureJob,
  transitionStage,
  getJobByOrderId,
};
