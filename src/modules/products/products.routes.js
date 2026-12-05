const express = require("express");
const controller = require("./products.controller");
const validate = require("../../middlewares/validate.middleware");
const {
  listProductsQuerySchema,
  productIdParamsSchema,
  productSlugParamsSchema,
} = require("./products.validation");

const router = express.Router();

router.get("/", validate(listProductsQuerySchema, "query"), controller.list);
router.get("/categories", controller.categories);
router.get("/slug/:slug/image", validate(productSlugParamsSchema, "params"), controller.productImage);
router.get("/slug/:slug", validate(productSlugParamsSchema, "params"), controller.getBySlug);
router.get("/:id/options", validate(productIdParamsSchema, "params"), controller.getOptions);
router.get("/:id", validate(productIdParamsSchema, "params"), controller.getById);

module.exports = router;
