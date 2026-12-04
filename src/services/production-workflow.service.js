const ApiError = require("../utils/ApiError");

const STAGES = [
  "quote",
  "order",
  "artwork",
  "proof",
  "production",
  "awaiting_review",
  "awaiting_proof_approval",
  "ready_for_production",
  "in_production",
  "quality_check",
  "ready_for_dispatch",
  "dispatched",
  "completed",
];

const ALLOWED_TRANSITIONS = {
  quote: ["order"],
  order: ["artwork", "proof", "awaiting_proof_approval", "ready_for_production"],
  artwork: ["proof", "awaiting_proof_approval", "ready_for_production"],
  proof: ["production", "ready_for_production", "artwork"],
  production: ["ready_for_production", "in_production", "artwork"],
  awaiting_review: ["awaiting_proof_approval", "ready_for_production"],
  awaiting_proof_approval: ["ready_for_production", "artwork"],
  ready_for_production: ["in_production", "artwork"],
  in_production: ["quality_check"],
  quality_check: ["in_production", "ready_for_dispatch"],
  ready_for_dispatch: ["quality_check", "dispatched"],
  dispatched: ["completed"],
  completed: [],
};

const STAGE_PROGRESS = {
  quote: 0,
  order: 5,
  artwork: 12,
  proof: 25,
  production: 35,
  awaiting_review: 5,
  awaiting_proof_approval: 25,
  ready_for_production: 35,
  in_production: 55,
  quality_check: 75,
  ready_for_dispatch: 88,
  dispatched: 95,
  completed: 100,
};

function stageProgress(stage) {
  return STAGE_PROGRESS[stage] ?? 0;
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

async function transitionStage(
  orderId,
  nextStage,
  client,
  { actorId = null, note = null, allowOnHold = false } = {}
) {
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

  if (job.status === "on_hold" && !allowOnHold) {
    throw ApiError.conflict("Resume this production job before changing its stage");
  }

  const allowed = ALLOWED_TRANSITIONS[job.stage] || [];
  if (!allowed.includes(nextStage)) {
    throw ApiError.conflict(`Cannot move a job from ${job.stage} to ${nextStage}`, {
      currentStage: job.stage,
      allowedStages: allowed,
    });
  }

  const orderResult = await client.query("SELECT status FROM orders WHERE id = $1", [orderId]);
  const previousOrderStatus = orderResult.rows[0]?.status;
  if (
    (nextStage === "in_production" && !["paid", "in_production"].includes(previousOrderStatus)) ||
    (nextStage === "dispatched" && !["in_production", "shipped"].includes(previousOrderStatus)) ||
    (nextStage === "completed" && !["shipped", "delivered"].includes(previousOrderStatus))
  ) {
    throw ApiError.conflict(`Order status ${previousOrderStatus} does not allow this production stage`);
  }

  const status =
    nextStage === "completed" ? "completed" : job.status === "on_hold" ? "on_hold" : "active";
  const progress = stageProgress(nextStage);
  const updated = await client.query(
    `UPDATE production_jobs
     SET stage = $2,
         status = $3,
         progress = $4,
         started_at = CASE WHEN $2 = 'in_production' THEN COALESCE(started_at, NOW()) ELSE started_at END,
         completed_at = CASE WHEN $2 = 'completed' THEN NOW() ELSE completed_at END,
         updated_at = NOW()
     WHERE order_id = $1
     RETURNING *`,
    [orderId, nextStage, status, progress]
  );

  const nextOrderStatus =
    nextStage === "in_production" && previousOrderStatus === "paid"
      ? "in_production"
      : nextStage === "dispatched" && previousOrderStatus === "in_production"
        ? "shipped"
        : nextStage === "completed" && previousOrderStatus === "shipped"
          ? "delivered"
          : previousOrderStatus;
  await client.query(
    `UPDATE orders SET production_stage = $2, status = $3, updated_at = NOW() WHERE id = $1`,
    [orderId, nextStage, nextOrderStatus]
  );

  await client.query(
    `INSERT INTO production_job_history (job_id, from_stage, to_stage, status, note, changed_by)
     VALUES ($1, $2, $3, $4, $5, $6)`,
    [job.id, job.stage, nextStage, status, note, actorId]
  );

  if (previousOrderStatus !== nextOrderStatus) {
    await client.query(
      `INSERT INTO order_status_history (order_id, status, production_stage, note, changed_by)
       VALUES ($1, $2, $3, $4, $5)`,
      [orderId, nextOrderStatus, nextStage, note, actorId]
    );
  }

  return updated.rows[0];
}

async function getJobByOrderId(orderId, client) {
  const result = await client.query("SELECT * FROM production_jobs WHERE order_id = $1", [orderId]);
  return result.rows[0] || null;
}

async function cancelJob(orderId, client, { actorId = null, note = "Order cancelled" } = {}) {
  const result = await client.query(
    `UPDATE production_jobs
     SET status = 'cancelled', updated_at = NOW()
     WHERE order_id = $1 AND status <> 'cancelled'
     RETURNING id, stage`,
    [orderId]
  );
  const job = result.rows[0];
  if (!job) return null;

  await client.query(
    `INSERT INTO production_job_history (job_id, from_stage, to_stage, status, note, changed_by)
     VALUES ($1, $2, $2, 'cancelled', $3, $4)`,
    [job.id, job.stage, note, actorId]
  );
  return job;
}

module.exports = {
  STAGES,
  ALLOWED_TRANSITIONS,
  STAGE_PROGRESS,
  stageProgress,
  ensureJob,
  transitionStage,
  getJobByOrderId,
  cancelJob,
};
