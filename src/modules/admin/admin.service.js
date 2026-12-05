const { query } = require("../../config/database");
const env = require("../../config/env");
const ApiError = require("../../utils/ApiError");
const { hashPassword } = require("../../utils/password");
const { camelizeRow, camelizeRows } = require("../../utils/serializers");
const { getPagination, buildMeta } = require("../../utils/pagination");

const PAID_STATUSES = ["paid", "in_production", "shipped", "delivered"];
const STAFF_COLUMNS =
  "id, email, name, company, phone, role, status, avatar_color, email_verified, last_login_at, created_at, updated_at";

async function getDashboard() {
  const [
    customerStats,
    orderStats,
    designStats,
    proofStats,
    proofQueue,
    stageStats,
    jobStatusStats,
    activeJobs,
    recentOrders,
    revenueSeries,
    categorySales,
  ] = await Promise.all([
    query(
      `SELECT
         COUNT(*)::int AS total,
         COUNT(*) FILTER (WHERE status = 'active')::int AS active,
         COUNT(*) FILTER (WHERE created_at >= NOW() - INTERVAL '30 days')::int AS new_last_30_days
       FROM users WHERE role = 'customer'`
    ),
    query(
      `SELECT
         COUNT(*)::int AS total_orders,
         COUNT(*) FILTER (WHERE status = 'pending_payment')::int AS pending_payment,
         COUNT(*) FILTER (WHERE status = ANY($1::text[]))::int AS active_orders,
         COUNT(*) FILTER (WHERE status = 'delivered')::int AS delivered,
         COUNT(*) FILTER (WHERE status IN ('cancelled', 'refunded'))::int AS cancelled,
         COALESCE(SUM(total) FILTER (WHERE status = ANY($1::text[])), 0)::numeric AS revenue,
         COALESCE(AVG(total) FILTER (WHERE status = ANY($1::text[])), 0)::numeric AS average_order_value,
         COALESCE(SUM(total) FILTER (
           WHERE status = ANY($1::text[]) AND created_at >= DATE_TRUNC('month', NOW())
         ), 0)::numeric AS revenue_mtd,
         COALESCE(SUM(total) FILTER (
           WHERE status = ANY($1::text[])
             AND created_at >= DATE_TRUNC('month', NOW()) - INTERVAL '1 month'
             AND created_at < DATE_TRUNC('month', NOW())
         ), 0)::numeric AS revenue_previous_month,
         COUNT(*) FILTER (WHERE created_at >= DATE_TRUNC('month', NOW()))::int AS orders_this_month,
         COUNT(*) FILTER (
           WHERE created_at >= DATE_TRUNC('month', NOW()) - INTERVAL '1 month'
             AND created_at < DATE_TRUNC('month', NOW())
         )::int AS orders_previous_month
       FROM orders`,
      [PAID_STATUSES]
    ),
    query(
      "SELECT COUNT(*)::int AS total FROM designs WHERE deleted_at IS NULL"
    ),
    query(
      `SELECT
         COUNT(*) FILTER (WHERE status = 'awaiting_approval')::int AS awaiting_approval,
         COUNT(*) FILTER (WHERE status = 'changes_requested')::int AS changes_requested,
         COUNT(*) FILTER (WHERE status = 'approved')::int AS approved
       FROM proofs`
    ),
    query(
      `SELECT pr.id, pr.order_id, pr.version, pr.status, pr.created_at,
              o.order_number, u.name AS customer_name,
              COALESCE(d.name, oi.product_name, p.name, 'Print proof') AS item_name
       FROM proofs pr
       JOIN orders o ON o.id = pr.order_id
       JOIN users u ON u.id = pr.user_id
       LEFT JOIN order_items oi ON oi.id = pr.order_item_id
       LEFT JOIN designs d ON d.id = pr.design_id
       LEFT JOIN products p ON p.id = COALESCE(oi.product_id, d.product_id)
       WHERE pr.status = 'awaiting_approval'
       ORDER BY pr.created_at ASC
       LIMIT 5`
    ),
    query(
      `SELECT stage, COUNT(*)::int AS count
       FROM production_jobs
       WHERE status <> 'cancelled'
       GROUP BY stage
       ORDER BY stage`
    ),
    query(
      `SELECT status, COUNT(*)::int AS count
       FROM production_jobs
       GROUP BY status
       ORDER BY status`
    ),
    query(
      `SELECT j.id, j.stage, j.progress, o.order_number,
              COALESCE((
                SELECT oi.product_name
                FROM order_items oi
                WHERE oi.order_id = o.id
                ORDER BY oi.created_at ASC
                LIMIT 1
              ), 'Print order') AS product_name
       FROM production_jobs j
       JOIN orders o ON o.id = j.order_id
       WHERE j.status = 'active'
       ORDER BY j.updated_at DESC
       LIMIT 3`
    ),
    query(
      `SELECT o.id, o.order_number, o.status, o.production_stage, o.total, o.currency, o.created_at,
              u.name AS customer_name,
              COALESCE((
                SELECT oi.product_name
                FROM order_items oi
                WHERE oi.order_id = o.id
                ORDER BY oi.created_at ASC
                LIMIT 1
              ), 'Print order') AS first_product_name,
              (SELECT COUNT(*)::int FROM order_items oi WHERE oi.order_id = o.id) AS item_count
       FROM orders o
       JOIN users u ON u.id = o.user_id
       ORDER BY o.created_at DESC
       LIMIT 10`
    ),
    query(
      `SELECT TO_CHAR(months.month, 'YYYY-MM') AS period,
              COALESCE(SUM(o.total) FILTER (WHERE o.status = ANY($1::text[])), 0)::numeric AS revenue,
              COUNT(o.id)::int AS orders
       FROM generate_series(
         DATE_TRUNC('month', NOW()) - INTERVAL '5 months',
         DATE_TRUNC('month', NOW()),
         INTERVAL '1 month'
       ) AS months(month)
       LEFT JOIN orders o ON DATE_TRUNC('month', o.created_at) = months.month
       GROUP BY months.month
       ORDER BY months.month ASC`,
      [PAID_STATUSES]
    ),
    query(
      `SELECT c.name AS category_name,
              COALESCE(SUM(oi.total), 0)::numeric AS revenue,
              COALESCE(SUM(oi.quantity), 0)::int AS quantity
       FROM order_items oi
       JOIN orders o ON o.id = oi.order_id
       JOIN products p ON p.id = oi.product_id
       JOIN categories c ON c.id = p.category_id
       WHERE o.status = ANY($1::text[])
         AND o.created_at >= DATE_TRUNC('quarter', NOW())
       GROUP BY c.name
       ORDER BY revenue DESC`,
      [PAID_STATUSES]
    ),
  ]);

  const stages = stageStats.rows.reduce((acc, row) => {
    acc[row.stage] = row.count;
    return acc;
  }, {});
  const jobStatuses = jobStatusStats.rows.reduce((acc, row) => {
    acc[row.status] = row.count;
    return acc;
  }, {});
  const customer = camelizeRow(customerStats.rows[0]);
  const order = camelizeRow(orderStats.rows[0]);

  return {
    customers: customer,
    orders: {
      ...order,
      revenue: Number(order.revenue),
      revenueMtd: Number(order.revenueMtd),
      revenuePreviousMonth: Number(order.revenuePreviousMonth),
      averageOrderValue: Number(order.averageOrderValue),
    },
    designs: { total: designStats.rows[0].total },
    proofs: camelizeRow(proofStats.rows[0]),
    production: {
      stageCounts: stages,
      jobStatusCounts: jobStatuses,
      activeJobs: camelizeRows(activeJobs.rows),
      totalJobs: Object.values(jobStatuses).reduce((sum, count) => sum + count, 0),
      activeJobsCount: jobStatuses.active || 0,
      onHoldJobs: jobStatuses.on_hold || 0,
      completedJobs: jobStatuses.completed || 0,
      cancelledJobs: jobStatuses.cancelled || 0,
    },
    proofQueue: camelizeRows(proofQueue.rows),
    recentOrders: camelizeRows(recentOrders.rows),
    revenueTrend: camelizeRows(revenueSeries.rows).map((row) => ({
      ...row,
      revenue: Number(row.revenue),
    })),
    categorySales: camelizeRows(categorySales.rows).map((row) => ({
      ...row,
      revenue: Number(row.revenue),
    })),
    currency: env.currency,
  };
}

async function listCustomers(params = {}) {
  const { page, limit, offset } = getPagination(params);
  const conditions = ["u.role = 'customer'"];
  const values = [];

  if (params.status) {
    values.push(params.status);
    conditions.push(`u.status = $${values.length}`);
  }

  if (params.search) {
    values.push(`%${params.search}%`);
    conditions.push(
      `(u.name ILIKE $${values.length} OR u.email ILIKE $${values.length} OR u.phone ILIKE $${values.length} OR u.company ILIKE $${values.length})`
    );
  }

  const where = `WHERE ${conditions.join(" AND ")}`;
  const countResult = await query(`SELECT COUNT(*)::int AS total FROM users u ${where}`, values);

  const result = await query(
    `SELECT u.id, u.email, u.name, u.company, u.phone, u.status, u.avatar_color,
            u.email_verified, u.last_login_at, u.created_at,
            COUNT(DISTINCT o.id)::int AS order_count,
            COALESCE(SUM(o.total) FILTER (WHERE o.status = ANY($${values.length + 1}::text[])), 0)::numeric AS total_spent
     FROM users u
     LEFT JOIN orders o ON o.user_id = u.id
     ${where}
     GROUP BY u.id
     ORDER BY u.created_at DESC
     LIMIT $${values.length + 2} OFFSET $${values.length + 3}`,
    [...values, PAID_STATUSES, limit, offset]
  );

  return {
    customers: result.rows.map((row) => {
      const customer = camelizeRow(row);
      customer.totalSpent = Number(customer.totalSpent);
      return customer;
    }),
    meta: buildMeta({ page, limit, total: countResult.rows[0].total }),
  };
}

async function getCustomer(customerId) {
  const result = await query(
    `SELECT id, email, name, company, phone, role, status, avatar_color, email_verified,
            last_login_at, created_at, updated_at
     FROM users WHERE id = $1 AND role = 'customer'`,
    [customerId]
  );
  const customer = result.rows[0];
  if (!customer) throw ApiError.notFound("Customer not found");

  const [orderSummary, recentOrders, designCount, proofSummary] = await Promise.all([
    query(
      `SELECT COUNT(*)::int AS total_orders,
              COALESCE(SUM(total) FILTER (WHERE status = ANY($2::text[])), 0)::numeric AS total_spent
       FROM orders WHERE user_id = $1`,
      [customerId, PAID_STATUSES]
    ),
    query(
      `SELECT id, order_number, status, production_stage, total, currency, created_at
       FROM orders WHERE user_id = $1 ORDER BY created_at DESC LIMIT 10`,
      [customerId]
    ),
    query("SELECT COUNT(*)::int AS count FROM designs WHERE user_id = $1 AND deleted_at IS NULL", [customerId]),
    query(
      `SELECT COUNT(*)::int AS total,
              COUNT(*) FILTER (WHERE status = 'awaiting_approval')::int AS awaiting_approval
       FROM proofs WHERE user_id = $1`,
      [customerId]
    ),
  ]);

  return {
    ...camelizeRow(customer),
    orderSummary: {
      totalOrders: orderSummary.rows[0].total_orders,
      totalSpent: Number(orderSummary.rows[0].total_spent),
    },
    recentOrders: camelizeRows(recentOrders.rows),
    savedDesigns: designCount.rows[0].count,
    proofs: proofSummary.rows[0],
  };
}

async function updateCustomerStatus(customerId, payload) {
  const result = await query(
    `UPDATE users SET status = $2, updated_at = NOW()
     WHERE id = $1 AND role = 'customer'
     RETURNING id, email, name, company, phone, status, created_at, updated_at`,
    [customerId, payload.status]
  );
  if (!result.rows[0]) throw ApiError.notFound("Customer not found");

  if (payload.status !== "active") {
    await query(
      "UPDATE refresh_tokens SET revoked_at = NOW() WHERE user_id = $1 AND revoked_at IS NULL",
      [customerId]
    );
  }

  return camelizeRow(result.rows[0]);
}

async function listStaff(params = {}) {
  const { page, limit, offset } = getPagination(params);
  const conditions = ["u.role = 'staff'"];
  const values = [];

  if (params.status) {
    values.push(params.status);
    conditions.push(`u.status = $${values.length}`);
  }

  if (params.search) {
    values.push(`%${params.search}%`);
    conditions.push(
      `(u.name ILIKE $${values.length} OR u.email ILIKE $${values.length} OR u.phone ILIKE $${values.length} OR u.company ILIKE $${values.length})`
    );
  }

  const where = `WHERE ${conditions.join(" AND ")}`;
  const countResult = await query(
    `SELECT COUNT(*)::int AS total FROM users u ${where}`,
    values
  );
  const result = await query(
    `SELECT u.${STAFF_COLUMNS.replace(/, /g, ", u.")}
     FROM users u
     ${where}
     ORDER BY u.created_at DESC
     LIMIT $${values.length + 1} OFFSET $${values.length + 2}`,
    [...values, limit, offset]
  );

  return {
    staff: camelizeRows(result.rows),
    meta: buildMeta({ page, limit, total: countResult.rows[0].total }),
  };
}

async function createStaff(payload) {
  const passwordHash = await hashPassword(payload.password);
  const result = await query(
    `INSERT INTO users (email, password_hash, name, company, phone, role, status)
     VALUES ($1, $2, $3, $4, $5, 'staff', $6)
     ON CONFLICT (email) DO NOTHING
     RETURNING ${STAFF_COLUMNS}`,
    [
      payload.email,
      passwordHash,
      payload.name,
      payload.company || null,
      payload.phone || null,
      payload.status || "active",
    ]
  );

  if (!result.rows[0]) {
    throw ApiError.conflict("An account with this email already exists");
  }

  return camelizeRow(result.rows[0]);
}

async function updateStaff(staffId, payload) {
  const fields = [];
  const values = [];
  const allowed = ["name", "email", "company", "phone", "status", "role"];

  for (const key of allowed) {
    if (payload[key] !== undefined) {
      fields.push(`${key} = $${values.length + 1}`);
      values.push(payload[key]);
    }
  }

  values.push(staffId);
  let result;
  try {
    result = await query(
      `UPDATE users
       SET ${fields.join(", ")}, updated_at = NOW()
       WHERE id = $${values.length} AND role = 'staff'
       ${payload.role === "admin" ? "AND status = 'active'" : ""}
       RETURNING ${STAFF_COLUMNS}`,
      values
    );
  } catch (error) {
    if (error?.code === "23505") {
      throw ApiError.conflict("That email is already in use");
    }
    throw error;
  }

  if (!result.rows[0]) throw ApiError.notFound("Staff account not found");

  if (payload.status && payload.status !== "active") {
    await query(
      "UPDATE refresh_tokens SET revoked_at = NOW() WHERE user_id = $1 AND revoked_at IS NULL",
      [staffId]
    );
  }

  return camelizeRow(result.rows[0]);
}

module.exports = {
  getDashboard,
  listCustomers,
  getCustomer,
  updateCustomerStatus,
  listStaff,
  createStaff,
  updateStaff,
  PAID_STATUSES,
};
