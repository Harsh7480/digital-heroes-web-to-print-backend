const { query } = require("../../config/database");
const env = require("../../config/env");
const { camelizeRows } = require("../../utils/serializers");

const PAID_STATUSES = ["paid", "in_production", "shipped", "delivered"];
const GROUP_UNITS = { day: "day", week: "week", month: "month" };

function buildDateFilter(params = {}, values = [], column = "created_at") {
  const clauses = [];
  if (params.dateFrom) {
    values.push(params.dateFrom);
    clauses.push(`${column} >= $${values.length}`);
  }
  if (params.dateTo) {
    values.push(params.dateTo);
    clauses.push(`${column} <= $${values.length}`);
  }
  return clauses;
}

function whereClause(clauses) {
  return clauses.length ? `WHERE ${clauses.join(" AND ")}` : "";
}

function numeric(value) {
  return Number(value) || 0;
}

async function getOverview(params = {}) {
  const orderValues = [PAID_STATUSES];
  const orderFilters = buildDateFilter(params, orderValues);
  const orderWhere = whereClause(orderFilters);

  const categoryValues = [PAID_STATUSES];
  const categoryFilters = buildDateFilter(params, categoryValues, "o.created_at");
  const categoryWhere = whereClause(["o.status = ANY($1::text[])", ...categoryFilters]);

  const customerValues = [];
  const customerFilters = buildDateFilter(params, customerValues);
  const newCustomerWindow = customerFilters.length
    ? customerFilters.join(" AND ")
    : "created_at >= NOW() - INTERVAL '30 days'";

  const proofValues = [];
  const proofWhere = whereClause(buildDateFilter(params, proofValues));

  const productionValues = [];
  const productionWhere = whereClause(
    buildDateFilter(params, productionValues, "o.created_at")
  );

  const [
    orderStats,
    customerStats,
    proofStats,
    categoryStats,
    productionStats,
    productionStages,
  ] = await Promise.all([
    query(
      `SELECT
         COUNT(*)::int AS total_orders,
         COUNT(*) FILTER (WHERE status = ANY($1::text[]))::int AS paid_orders,
         COALESCE(SUM(total) FILTER (WHERE status = ANY($1::text[])), 0)::numeric AS revenue,
         COALESCE(AVG(total) FILTER (WHERE status = ANY($1::text[])), 0)::numeric AS average_order_value
       FROM orders ${orderWhere}`,
      orderValues
    ),
    query(
      `SELECT
         COUNT(*) FILTER (WHERE role = 'customer')::int AS total_customers,
         COUNT(*) FILTER (
           WHERE role = 'customer' AND (${newCustomerWindow})
         )::int AS new_customers
       FROM users`,
      customerValues
    ),
    query(
      `SELECT
         COUNT(*) FILTER (WHERE status = 'awaiting_approval')::int AS awaiting_approval,
         COUNT(*) FILTER (WHERE status = 'approved')::int AS approved,
         COUNT(*) FILTER (WHERE status = 'changes_requested')::int AS changes_requested
       FROM proofs ${proofWhere}`,
      proofValues
    ),
    query(
      `SELECT c.name AS category_name,
              COALESCE(SUM(oi.total), 0)::numeric AS revenue,
              COALESCE(SUM(oi.quantity), 0)::int AS quantity
       FROM order_items oi
       JOIN orders o ON o.id = oi.order_id
       JOIN products p ON p.id = oi.product_id
       JOIN categories c ON c.id = p.category_id
       ${categoryWhere}
       GROUP BY c.name
       ORDER BY revenue DESC
       LIMIT 10`,
      categoryValues
    ),
    query(
      `SELECT
         COUNT(*)::int AS total_jobs,
         COUNT(*) FILTER (WHERE j.status = 'active')::int AS active_jobs,
         COUNT(*) FILTER (WHERE j.status = 'on_hold')::int AS on_hold_jobs,
         COUNT(*) FILTER (WHERE j.status = 'completed')::int AS completed_jobs,
         COUNT(*) FILTER (WHERE j.status = 'cancelled')::int AS cancelled_jobs,
         COALESCE(
           AVG(EXTRACT(EPOCH FROM (j.completed_at - COALESCE(j.started_at, j.created_at))) / 86400)
             FILTER (WHERE j.completed_at IS NOT NULL),
           0
         )::numeric AS average_turnaround_days
       FROM production_jobs j
       JOIN orders o ON o.id = j.order_id
       ${productionWhere}`,
      productionValues
    ),
    query(
      `SELECT j.stage, j.status, COUNT(*)::int AS count
       FROM production_jobs j
       JOIN orders o ON o.id = j.order_id
       ${productionWhere}
       GROUP BY j.stage, j.status
       ORDER BY count DESC, j.stage`,
      productionValues
    ),
  ]);

  const stats = orderStats.rows[0];
  return {
    currency: env.currency,
    orders: {
      totalOrders: stats.total_orders,
      paidOrders: stats.paid_orders,
      revenue: numeric(stats.revenue),
      averageOrderValue: numeric(stats.average_order_value),
    },
    customers: {
      totalCustomers: customerStats.rows[0].total_customers,
      newCustomers: customerStats.rows[0].new_customers,
    },
    proofs: camelizeRows(proofStats.rows)[0],
    revenueByCategory: camelizeRows(categoryStats.rows).map((row) => ({
      ...row,
      revenue: numeric(row.revenue),
    })),
    production: {
      ...camelizeRows(productionStats.rows)[0],
      averageTurnaroundDays: numeric(productionStats.rows[0].average_turnaround_days),
      stageBreakdown: camelizeRows(productionStages.rows),
    },
  };
}

async function getRevenue(params = {}) {
  const groupUnit = GROUP_UNITS[params.groupBy] || "month";
  const values = [PAID_STATUSES];
  const filters = buildDateFilter(params, values);
  const where = whereClause(["status = ANY($1::text[])", ...filters]);

  const series = await query(
    `SELECT TO_CHAR(DATE_TRUNC('${groupUnit}', created_at), 'YYYY-MM-DD') AS period,
            COALESCE(SUM(total), 0)::numeric AS revenue,
            COUNT(*)::int AS orders
     FROM orders
     ${where}
     GROUP BY 1
     ORDER BY 1 ASC`,
    values
  );

  const totals = await query(
    `SELECT
       COALESCE(SUM(total), 0)::numeric AS revenue,
       COUNT(*)::int AS orders,
       COALESCE(AVG(total), 0)::numeric AS average_order_value
     FROM orders
     ${where}`,
    values
  );

  return {
    currency: env.currency,
    groupBy: groupUnit,
    series: camelizeRows(series.rows).map((row) => ({ ...row, revenue: numeric(row.revenue) })),
    totals: {
      revenue: numeric(totals.rows[0].revenue),
      orders: totals.rows[0].orders,
      averageOrderValue: numeric(totals.rows[0].average_order_value),
    },
  };
}

async function getOrders(params = {}) {
  const groupUnit = GROUP_UNITS[params.groupBy] || "month";
  const values = [];
  const filters = buildDateFilter(params, values);
  const where = whereClause(filters);

  const [statusBreakdown, stageBreakdown, series] = await Promise.all([
    query(
      `SELECT status, COUNT(*)::int AS count, COALESCE(SUM(total), 0)::numeric AS total
       FROM orders ${where}
       GROUP BY status
       ORDER BY count DESC`,
      values
    ),
    query(
      `SELECT production_stage, COUNT(*)::int AS count
       FROM orders ${where}
       GROUP BY production_stage
       ORDER BY count DESC`,
      values
    ),
    query(
      `SELECT TO_CHAR(DATE_TRUNC('${groupUnit}', created_at), 'YYYY-MM-DD') AS period,
              COUNT(*)::int AS orders
       FROM orders ${where}
       GROUP BY 1
       ORDER BY 1 ASC`,
      values
    ),
  ]);

  return {
    groupBy: groupUnit,
    statusBreakdown: camelizeRows(statusBreakdown.rows).map((row) => ({
      ...row,
      total: numeric(row.total),
    })),
    stageBreakdown: camelizeRows(stageBreakdown.rows),
    series: camelizeRows(series.rows),
  };
}

async function getProducts(params = {}) {
  const values = [PAID_STATUSES];
  const filters = buildDateFilter(params, values, "o.created_at");
  const where = whereClause(["o.status = ANY($1::text[])", ...filters]);
  values.push(params.limit || 20);

  const products = await query(
    `SELECT p.id AS product_id,
            COALESCE(p.name, 'Archived product') AS product_name,
            COALESCE(c.name, 'Uncategorised') AS category_name,
            COALESCE(SUM(oi.quantity), 0)::int AS quantity,
            COALESCE(SUM(oi.total), 0)::numeric AS revenue,
            COUNT(DISTINCT o.id)::int AS orders
     FROM order_items oi
     JOIN orders o ON o.id = oi.order_id
     LEFT JOIN products p ON p.id = oi.product_id
     LEFT JOIN categories c ON c.id = p.category_id
     ${where}
     GROUP BY p.id, p.name, c.name
     ORDER BY revenue DESC
     LIMIT $${values.length}`,
    values
  );

  const categories = await query(
    `SELECT COALESCE(c.name, 'Uncategorised') AS category_name,
            COALESCE(SUM(oi.quantity), 0)::int AS quantity,
            COALESCE(SUM(oi.total), 0)::numeric AS revenue,
            COUNT(DISTINCT o.id)::int AS orders
     FROM order_items oi
     JOIN orders o ON o.id = oi.order_id
     LEFT JOIN products p ON p.id = oi.product_id
     LEFT JOIN categories c ON c.id = p.category_id
     ${where}
     GROUP BY c.name
     ORDER BY revenue DESC`,
    values.slice(0, values.length - 1)
  );

  return {
    currency: env.currency,
    products: camelizeRows(products.rows).map((row) => ({ ...row, revenue: numeric(row.revenue) })),
    categories: camelizeRows(categories.rows).map((row) => ({ ...row, revenue: numeric(row.revenue) })),
  };
}

module.exports = {
  getOverview,
  getRevenue,
  getOrders,
  getProducts,
  PAID_STATUSES,
};
