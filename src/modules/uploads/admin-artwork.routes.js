const express = require("express");
const controller = require("./admin-artwork.controller");
const validate = require("../../middlewares/validate.middleware");
const { authenticate } = require("../../middlewares/auth.middleware");
const { adminOnly } = require("../../middlewares/role.middleware");
const {
  adminArtworkListQuerySchema,
  artworkIdParamsSchema,
  reviewArtworkSchema,
} = require("./admin-artwork.validation");

const router = express.Router();

router.use(authenticate, adminOnly);

router.get("/", validate(adminArtworkListQuerySchema, "query"), controller.list);
router.patch(
  "/:id/review",
  validate(artworkIdParamsSchema, "params"),
  validate(reviewArtworkSchema),
  controller.review
);

module.exports = router;
