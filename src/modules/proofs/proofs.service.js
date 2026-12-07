const { query, withTransaction } = require("../../config/database");
const ApiError = require("../../utils/ApiError");
const { camelizeRow, camelizeRows } = require("../../utils/serializers");
const { getPagination, buildMeta } = require("../../utils/pagination");
const { transitionStage } = require("../../services/production-workflow.service");
const { createNotification, notifyRoles } = require("../../services/notification.service");

const PROOF_SELECT = `pr.*, u.original_name AS file_name, u.url AS file_url, u.mime_type AS file_mime_type,
  u.size_bytes AS file_size_bytes`;

function serializeProof(row) {
  const proof = camelizeRow(row);
  proof.file = {
    id: proof.fileUploadId,
    name: proof.fileName,
    url: proof.fileUrl,
    mimeType: proof.fileMimeType,
    sizeBytes: proof.fileSizeBytes,
  };
  delete proof.fileName;
  delete proof.fileUrl;
  delete proof.fileMimeType;
  delete proof.fileSizeBytes;
  return proof;
}

async function loadOrder(orderId, userId, role, client = null) {
  const db = client || { query };
  const result = await db.query("SELECT * FROM orders WHERE id = $1", [orderId]);
  const order = result.rows[0];
  if (!order) throw ApiError.notFound("Order not found");
  if (order.user_id !== userId && role !== "admin") {
    throw ApiError.forbidden("You cannot access this order");
  }
  return order;
}

async function loadProof(proofId, userId, role) {
  const isAdmin = role === "admin";
  const result = await query(
    isAdmin
      ? `SELECT ${PROOF_SELECT}
         FROM proofs pr
         JOIN uploads u ON u.id = pr.file_upload_id AND u.deleted_at IS NULL
         WHERE pr.id = $1`
      : `SELECT ${PROOF_SELECT}
         FROM proofs pr
         JOIN uploads u ON u.id = pr.file_upload_id AND u.deleted_at IS NULL
         JOIN orders o ON o.id = pr.order_id
         WHERE pr.id = $1
           AND pr.user_id = $2
           AND u.user_id = $2
           AND o.user_id = $2
           AND (pr.design_id IS NULL OR EXISTS (
             SELECT 1 FROM designs d WHERE d.id = pr.design_id AND d.user_id = $2
           ))`,
    isAdmin ? [proofId] : [proofId, userId]
  );
  const proof = result.rows[0];
  if (!proof) throw ApiError.notFound("Proof not found");
  return proof;
}

async function loadProofForUpdate(proofId, userId, role, client) {
  const isAdmin = role === "admin";
  const result = await client.query(
    isAdmin
      ? "SELECT * FROM proofs WHERE id = $1 FOR UPDATE"
      : `SELECT pr.*
         FROM proofs pr
         JOIN orders o ON o.id = pr.order_id
         JOIN uploads u ON u.id = pr.file_upload_id AND u.deleted_at IS NULL
         WHERE pr.id = $1
           AND pr.user_id = $2
           AND o.user_id = $2
           AND u.user_id = $2
           AND (pr.design_id IS NULL OR EXISTS (
             SELECT 1 FROM designs d WHERE d.id = pr.design_id AND d.user_id = $2
           ))
         FOR UPDATE OF pr`,
    isAdmin ? [proofId] : [proofId, userId]
  );
  const proof = result.rows[0];
  if (!proof) throw ApiError.notFound("Proof not found");
  return proof;
}

async function submitProof(userId, role, payload, req) {
  return withTransaction(async (client) => {
    const order = await loadOrder(payload.orderId, userId, role, client);
    if (!["paid", "in_production"].includes(order.status)) {
      throw ApiError.conflict("Proofs can only be submitted for paid orders");
    }

    if (payload.orderItemId) {
      const item = await client.query("SELECT id FROM order_items WHERE id = $1 AND order_id = $2", [
        payload.orderItemId,
        order.id,
      ]);
      if (!item.rows[0]) throw ApiError.unprocessable("Order item does not belong to this order");
    }

    if (payload.designId) {
      const designResult = await client.query(
        role === "admin"
          ? "SELECT id FROM designs WHERE id = $1 AND deleted_at IS NULL"
          : "SELECT id FROM designs WHERE id = $1 AND user_id = $2 AND deleted_at IS NULL",
        role === "admin" ? [payload.designId] : [payload.designId, order.user_id]
      );
      if (!designResult.rows[0]) throw ApiError.unprocessable("Design not found");
    }

    const uploadResult = await client.query(
      role === "admin"
        ? "SELECT * FROM uploads WHERE id = $1 AND deleted_at IS NULL"
        : "SELECT * FROM uploads WHERE id = $1 AND user_id = $2 AND deleted_at IS NULL",
      role === "admin" ? [payload.fileUploadId] : [payload.fileUploadId, order.user_id]
    );
    const upload = uploadResult.rows[0];
    if (!upload) throw ApiError.unprocessable("Proof file upload not found");

    const versionResult = await client.query(
      "SELECT COALESCE(MAX(version), 0) + 1 AS version FROM proofs WHERE order_id = $1",
      [order.id]
    );
    const version = versionResult.rows[0].version;

    await client.query(
      "UPDATE proofs SET status = 'superseded', updated_at = NOW() WHERE order_id = $1 AND status = 'awaiting_approval'",
      [order.id]
    );

    const insert = await client.query(
      `INSERT INTO proofs (order_id, order_item_id, user_id, design_id, file_upload_id, version, status, submitted_by)
       VALUES ($1,$2,$3,$4,$5,$6,'awaiting_approval',$7)
       RETURNING *`,
      [
        order.id,
        payload.orderItemId || null,
        order.user_id,
        payload.designId || null,
        payload.fileUploadId,
        version,
        userId,
      ]
    );

    await transitionStage(order.id, "awaiting_proof_approval", client, {
      actorId: userId,
      note: `Proof v${version} submitted`,
      allowOnHold: true,
    });

    await createNotification(order.user_id, {
      title: `Proof v${version} ready`,
      body: `A new proof is ready for order ${order.order_number}. Please review and approve it.`,
      type: "proof",
      data: { orderId: order.id, proofId: insert.rows[0].id, version },
    }, client);

    await notifyRoles(["admin", "staff"], {
      title: `Proof submitted for ${order.order_number}`,
      body: `Proof v${version} is awaiting customer approval.`,
      type: "proof",
      data: { orderId: order.id, proofId: insert.rows[0].id },
    }, client);

    const proofResult = await client.query(
      `SELECT ${PROOF_SELECT} FROM proofs pr JOIN uploads u ON u.id = pr.file_upload_id WHERE pr.id = $1`,
      [insert.rows[0].id]
    );

    return serializeProof(proofResult.rows[0]);
  });
}

async function listByOrder(orderId, userId, role) {
  await loadOrder(orderId, userId, role);
  const result = await query(
    role === "admin"
      ? `SELECT ${PROOF_SELECT}
         FROM proofs pr
         JOIN uploads u ON u.id = pr.file_upload_id AND u.deleted_at IS NULL
         WHERE pr.order_id = $1
         ORDER BY pr.version DESC`
      : `SELECT ${PROOF_SELECT}
         FROM proofs pr
         JOIN uploads u ON u.id = pr.file_upload_id AND u.deleted_at IS NULL
         WHERE pr.order_id = $1
           AND pr.user_id = $2
           AND u.user_id = $2
           AND (pr.design_id IS NULL OR EXISTS (
             SELECT 1 FROM designs d WHERE d.id = pr.design_id AND d.user_id = $2
           ))
         ORDER BY pr.version DESC`,
    role === "admin" ? [orderId] : [orderId, userId]
  );
  return camelizeRows(result.rows).map((proof) => {
    proof.file = {
      id: proof.fileUploadId,
      name: proof.fileName,
      url: proof.fileUrl,
      mimeType: proof.fileMimeType,
      sizeBytes: proof.fileSizeBytes,
    };
    delete proof.fileName;
    delete proof.fileUrl;
    delete proof.fileMimeType;
    delete proof.fileSizeBytes;
    return proof;
  });
}

async function listAdminProofs(params = {}) {
  const { page, limit, offset } = getPagination(params);
  const conditions = [];
  const values = [];
  if (params.status) {
    values.push(params.status);
    conditions.push(`pr.status = $${values.length}`);
  }
  if (params.search) {
    values.push(`%${params.search}%`);
    const index = values.length;
    conditions.push(
      `(o.order_number ILIKE $${index} OR c.name ILIKE $${index} OR c.email ILIKE $${index}
        OR COALESCE(d.name, '') ILIKE $${index} OR COALESCE(oi.product_name, p.name, '') ILIKE $${index}
        OR u.original_name ILIKE $${index} OR pr.id::text ILIKE $${index})`
    );
  }
  const where = conditions.length ? `WHERE ${conditions.join(" AND ")}` : "";
  const from = `FROM proofs pr
    JOIN orders o ON o.id = pr.order_id
    JOIN users c ON c.id = pr.user_id
    JOIN uploads u ON u.id = pr.file_upload_id
    LEFT JOIN order_items oi ON oi.id = pr.order_item_id
    LEFT JOIN designs d ON d.id = pr.design_id
    LEFT JOIN products p ON p.id = COALESCE(oi.product_id, d.product_id)`;

  const countResult = await query(
    `SELECT COUNT(*)::int AS total ${from} ${where}`,
    values
  );
  const result = await query(
    `SELECT ${PROOF_SELECT}, o.order_number, c.name AS customer_name,
            COALESCE(oi.product_name, p.name) AS product_name, d.name AS design_name
     ${from} ${where}
     ORDER BY pr.created_at DESC, pr.version DESC
     LIMIT $${values.length + 1} OFFSET $${values.length + 2}`,
    [...values, limit, offset]
  );

  return {
    proofs: result.rows.map(serializeProof),
    meta: buildMeta({ page, limit, total: countResult.rows[0].total }),
  };
}

async function getProof(proofId, userId, role) {
  const proof = await loadProof(proofId, userId, role);
  return serializeProof(proof);
}

async function approveProof(proofId, userId, role, payload, req) {
  return withTransaction(async (client) => {
    const proof = await loadProofForUpdate(proofId, userId, role, client);
    if (proof.status !== "awaiting_approval") {
      throw ApiError.conflict(`Proof cannot be approved from status ${proof.status}`);
    }

    const updated = await client.query(
      `UPDATE proofs
       SET status = 'approved', approved_by = $2, approved_at = NOW(), feedback = COALESCE($3, feedback), updated_at = NOW()
       WHERE id = $1
       RETURNING *`,
      [proofId, userId, payload.feedback || null]
    );

    await client.query(
      "UPDATE proofs SET status = 'superseded', updated_at = NOW() WHERE order_id = $1 AND id <> $2 AND status = 'awaiting_approval'",
      [proof.order_id, proofId]
    );

    const orderResult = await client.query("SELECT * FROM orders WHERE id = $1", [proof.order_id]);
    const order = orderResult.rows[0];

    await transitionStage(order.id, "ready_for_production", client, {
      actorId: userId,
      note: `Proof v${proof.version} approved`,
      allowOnHold: true,
    });

    await createNotification(order.user_id, {
      title: `Proof v${proof.version} approved`,
      body: `Your proof has been approved. Order ${order.order_number} is moving to production.`,
      type: "proof",
      data: { orderId: order.id, proofId },
    }, client);

    await notifyRoles(["admin", "staff"], {
      title: `Proof approved for ${order.order_number}`,
      body: `Proof v${proof.version} was approved. Production is unlocked.`,
      type: "proof",
      data: { orderId: order.id, proofId },
    }, client);

    return camelizeRow(updated.rows[0]);
  });
}

async function requestChanges(proofId, userId, role, payload, req) {
  return withTransaction(async (client) => {
    const proof = await loadProofForUpdate(proofId, userId, role, client);
    if (!["awaiting_approval", "approved"].includes(proof.status)) {
      throw ApiError.conflict(`Changes cannot be requested from status ${proof.status}`);
    }

    const updated = await client.query(
      `UPDATE proofs
       SET status = 'changes_requested', feedback = $2, approved_by = NULL,
           approved_at = NULL, updated_at = NOW()
       WHERE id = $1
       RETURNING *`,
      [proofId, payload.feedback]
    );

    const orderResult = await client.query("SELECT * FROM orders WHERE id = $1", [proof.order_id]);
    const order = orderResult.rows[0];

    await transitionStage(order.id, "artwork", client, {
      actorId: userId,
      note: `Changes requested on proof v${proof.version}`,
      allowOnHold: true,
    });

    await notifyRoles(["admin", "staff"], {
      title: `Changes requested for ${order.order_number}`,
      body: payload.feedback,
      type: "proof",
      data: { orderId: order.id, proofId },
    }, client);

    await createNotification(order.user_id, {
      title: `Changes requested on proof v${proof.version}`,
      body:
        role === "admin"
          ? `The production team requested these changes: ${payload.feedback}`
          : "Your proof is being updated. We will notify you when a new version is ready.",
      type: "proof",
      data: { orderId: order.id, proofId },
    }, client);

    return camelizeRow(updated.rows[0]);
  });
}

async function getVersions(proofId, userId, role) {
  const proof = await loadProof(proofId, userId, role);
  const result = await query(
    role === "admin"
      ? `SELECT ${PROOF_SELECT}
         FROM proofs pr
         JOIN uploads u ON u.id = pr.file_upload_id AND u.deleted_at IS NULL
         WHERE pr.order_id = $1
           AND pr.design_id IS NOT DISTINCT FROM $2
           AND pr.order_item_id IS NOT DISTINCT FROM $3
         ORDER BY pr.version DESC`
      : `SELECT ${PROOF_SELECT}
         FROM proofs pr
         JOIN uploads u ON u.id = pr.file_upload_id AND u.deleted_at IS NULL
         WHERE pr.order_id = $1
           AND pr.design_id IS NOT DISTINCT FROM $2
           AND pr.order_item_id IS NOT DISTINCT FROM $3
           AND pr.user_id = $4
           AND u.user_id = $4
           AND (pr.design_id IS NULL OR EXISTS (
             SELECT 1 FROM designs d WHERE d.id = pr.design_id AND d.user_id = $4
           ))
         ORDER BY pr.version DESC`,
    role === "admin"
      ? [proof.order_id, proof.design_id, proof.order_item_id]
      : [proof.order_id, proof.design_id, proof.order_item_id, userId]
  );
  return result.rows.map(serializeProof);
}

async function hasApprovedProof(orderId, client = null) {
  const db = client || { query };
  const result = await db.query(
    "SELECT id, version FROM proofs WHERE order_id = $1 AND status = 'approved' ORDER BY version DESC LIMIT 1",
    [orderId]
  );
  return result.rows[0] || null;
}

async function requiresProof(orderId, client = null) {
  const db = client || { query };
  const result = await db.query(
    `SELECT p.metadata
     FROM order_items oi
     JOIN products p ON p.id = oi.product_id
     WHERE oi.order_id = $1`,
    [orderId]
  );
  return result.rows.some((row) => row.metadata?.proof_required !== false);
}

module.exports = {
  submitProof,
  listAdminProofs,
  listByOrder,
  getProof,
  approveProof,
  requestChanges,
  getVersions,
  hasApprovedProof,
  requiresProof,
  PROOF_SELECT,
  serializeProof,
};
