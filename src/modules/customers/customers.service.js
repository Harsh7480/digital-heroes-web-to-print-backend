const { query } = require("../../config/database");
const ApiError = require("../../utils/ApiError");
const { camelizeRow, camelizeRows } = require("../../utils/serializers");
const { getPagination, buildMeta } = require("../../utils/pagination");
const notificationService = require("../../services/notification.service");
const ordersService = require("../orders/orders.service");
const designsService = require("../designs/designs.service");
const { ensureInvoice } = require("../../services/invoice.service");

const PAID_STATUSES = ["paid", "in_production", "shipped", "delivered"];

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

async function getDashboard(userId) {
  const [orderStats, designCount, proofCount, productionCount, recentOrders, unread] = await Promise.all([
    query(
      `SELECT
         COUNT(*)::int AS total_orders,
         COUNT(*) FILTER (WHERE status = 'pending_payment')::int AS pending_payment,
         COUNT(*) FILTER (WHERE status = 'in_production')::int AS in_production,
         COUNT(*) FILTER (WHERE status = 'delivered')::int AS delivered,
         COALESCE(SUM(total) FILTER (WHERE status = ANY($2::text[])), 0)::numeric AS total_spent
       FROM orders WHERE user_id = $1`,
      [userId, PAID_STATUSES]
    ),
    query("SELECT COUNT(*)::int AS count FROM designs WHERE user_id = $1 AND deleted_at IS NULL", [userId]),
    query(
      `SELECT COUNT(*)::int AS count
       FROM proofs pr
       JOIN orders o ON o.id = pr.order_id
       WHERE o.user_id = $1 AND pr.status IN ('awaiting_approval', 'changes_requested')`,
      [userId]
    ),
    query(
      `SELECT COUNT(*)::int AS count
       FROM production_jobs j
       JOIN orders o ON o.id = j.order_id
       WHERE o.user_id = $1 AND j.status = 'active' AND j.stage <> 'completed'`,
      [userId]
    ),
    query(
      `SELECT o.id, o.order_number, o.status, o.production_stage, o.total, o.currency, o.created_at,
              COALESCE((
                SELECT oi.product_name
                FROM order_items oi
                WHERE oi.order_id = o.id
                ORDER BY oi.created_at ASC
                LIMIT 1
              ), 'Print order') AS first_product_name,
              (SELECT COUNT(*)::int FROM order_items oi WHERE oi.order_id = o.id) AS item_count
       FROM orders o
       WHERE o.user_id = $1
       ORDER BY o.created_at DESC
       LIMIT 5`,
      [userId]
    ),
    notificationService.unreadCount(userId),
  ]);

  const stats = orderStats.rows[0];
  return {
    summary: {
      totalOrders: stats.total_orders,
      pendingPayment: stats.pending_payment,
      inProduction: stats.in_production,
      delivered: stats.delivered,
      totalSpent: Number(stats.total_spent),
      savedDesigns: designCount.rows[0].count,
      activeProofs: proofCount.rows[0].count,
      activeProductionJobs: productionCount.rows[0].count,
      unreadNotifications: unread,
    },
    recentOrders: camelizeRows(recentOrders.rows),
  };
}

async function listOrders(userId, params) {
  return ordersService.listUserOrders(userId, params);
}

async function listDesigns(userId, params) {
  return designsService.listDesigns(userId, params);
}

async function listProofs(userId, params = {}) {
  const { page, limit, offset } = getPagination(params);
  const countResult = await query(
    `SELECT COUNT(*)::int AS total
     FROM proofs pr
     JOIN orders o ON o.id = pr.order_id
     WHERE o.user_id = $1 AND pr.status IN ('awaiting_approval', 'changes_requested')`,
    [userId]
  );

  const result = await query(
    `SELECT pr.*, o.order_number,
            u.original_name AS file_name, u.url AS file_url,
            u.mime_type AS file_mime_type, u.size_bytes AS file_size_bytes
     FROM proofs pr
     JOIN orders o ON o.id = pr.order_id
     JOIN uploads u ON u.id = pr.file_upload_id
     WHERE o.user_id = $1 AND pr.status IN ('awaiting_approval', 'changes_requested')
     ORDER BY pr.created_at DESC
     LIMIT $2 OFFSET $3`,
    [userId, limit, offset]
  );

  return {
    proofs: result.rows.map(serializeProof),
    meta: buildMeta({ page, limit, total: countResult.rows[0].total }),
  };
}

async function listInvoices(userId, params = {}) {
  const { page, limit, offset } = getPagination(params);

  const missing = await query(
    `SELECT o.id
     FROM orders o
     LEFT JOIN invoices i ON i.order_id = o.id
     WHERE o.user_id = $1 AND i.id IS NULL`,
    [userId]
  );
  for (const row of missing.rows) {
    await ensureInvoice(row.id);
  }

  const [summaryResult, result] = await Promise.all([
    query(
      `SELECT
         COUNT(*)::int AS total,
         COALESCE(SUM(i.amount) FILTER (WHERE i.status = 'paid'), 0)::numeric AS paid,
         COALESCE(SUM(i.amount) FILTER (WHERE i.status = 'due'), 0)::numeric AS outstanding
       FROM invoices i
       JOIN orders o ON o.id = i.order_id
       WHERE o.user_id = $1`,
      [userId]
    ),
    query(
      `SELECT i.*, o.order_number, o.status AS order_status, o.created_at AS order_created_at
       FROM invoices i
       JOIN orders o ON o.id = i.order_id
       WHERE o.user_id = $1
       ORDER BY i.issued_at DESC, i.created_at DESC
       LIMIT $2 OFFSET $3`,
      [userId, limit, offset]
    ),
  ]);

  const summary = summaryResult.rows[0];
  const invoices = camelizeRows(result.rows).map((invoice) => ({
    ...invoice,
    amount: Number(invoice.amount),
    gstAmount: Number(invoice.gstAmount),
    gstRate: Number(invoice.gstRate),
  }));

  return {
    invoices,
    meta: {
      ...buildMeta({ page, limit, total: summary.total }),
      summary: {
        total: summary.total,
        paid: Number(summary.paid),
        outstanding: Number(summary.outstanding),
      },
    },
  };
}

async function listNotifications(userId, params = {}) {
  const notifications = await notificationService.listNotifications(userId, {
    unreadOnly: Boolean(params.unreadOnly),
    limit: params.limit || 50,
  });
  const unread = await notificationService.unreadCount(userId);
  return { notifications: camelizeRows(notifications), unread };
}

async function markNotificationRead(userId, notificationId) {
  const updated = await notificationService.markNotificationRead(userId, notificationId);
  if (!updated) throw ApiError.notFound("Notification not found");
  return camelizeRow(updated);
}

async function markAllNotificationsRead(userId) {
  const count = await notificationService.markAllNotificationsRead(userId);
  return { updated: count };
}

module.exports = {
  getDashboard,
  listOrders,
  listDesigns,
  listProofs,
  listInvoices,
  listNotifications,
  markNotificationRead,
  markAllNotificationsRead,
};
