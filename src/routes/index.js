const express = require("express");

const authRoutes = require("../modules/auth/auth.routes");
const categoriesRoutes = require("../modules/categories/categories.routes");
const adminCategoriesRoutes = require("../modules/categories/admin.categories.routes");
const productsRoutes = require("../modules/products/products.routes");
const adminProductsRoutes = require("../modules/products/admin.products.routes");
const pricingRoutes = require("../modules/pricing/pricing.routes");
const adminPricingRoutes = require("../modules/pricing/admin.pricing.routes");
const designsRoutes = require("../modules/designs/designs.routes");
const templatesRoutes = require("../modules/templates/templates.routes");
const adminTemplatesRoutes = require("../modules/templates/admin.templates.routes");
const uploadsRoutes = require("../modules/uploads/uploads.routes");
const adminArtworkRoutes = require("../modules/uploads/admin-artwork.routes");
const proofsRoutes = require("../modules/proofs/proofs.routes");
const ordersRoutes = require("../modules/orders/orders.routes");
const adminOrdersRoutes = require("../modules/orders/admin.orders.routes");
const paymentsRoutes = require("../modules/payments/payments.routes");
const productionRoutes = require("../modules/production/production.routes");
const productionFilesRoutes = require("../modules/production-files/production-files.routes");
const variableDataRoutes = require("../modules/variable-data/variable-data.routes");
const customersRoutes = require("../modules/customers/customers.routes");
const adminRoutes = require("../modules/admin/admin.routes");
const reportsRoutes = require("../modules/reports/reports.routes");

const router = express.Router();

router.get("/health", (req, res) => {
  res.json({
    success: true,
    data: {
      status: "ok",
      service: "digital-heroes-web-to-print-backend",
      uptime: process.uptime(),
      timestamp: new Date().toISOString(),
    },
  });
});

router.use("/auth", authRoutes);
router.use("/categories", categoriesRoutes);
router.use("/admin/categories", adminCategoriesRoutes);
router.use("/products", productsRoutes);
router.use("/pricing", pricingRoutes);
router.use("/designs", designsRoutes);
router.use("/templates", templatesRoutes);
router.use("/uploads", uploadsRoutes);
router.use("/admin/artwork", adminArtworkRoutes);
router.use("/proofs", proofsRoutes);
router.use("/orders", ordersRoutes);
router.use("/payments", paymentsRoutes);
router.use("/production-files", productionFilesRoutes);
router.use("/variable-data", variableDataRoutes);
router.use("/customer", customersRoutes);

router.use("/admin/products", adminProductsRoutes);
router.use("/admin/templates", adminTemplatesRoutes);
router.use("/admin/pricing", adminPricingRoutes);
router.use("/admin/orders", adminOrdersRoutes);
router.use("/admin/production", productionRoutes);
router.use("/admin/reports", reportsRoutes);
router.use("/admin", adminRoutes);

module.exports = router;
