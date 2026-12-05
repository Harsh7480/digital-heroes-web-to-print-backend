const express = require("express");
const controller = require("./uploads.controller");
const validate = require("../../middlewares/validate.middleware");
const { authenticate } = require("../../middlewares/auth.middleware");
const { upload } = require("../../middlewares/upload.middleware");
const { uploadLimiter } = require("../../middlewares/rate-limit.middleware");
const { uploadIdParamsSchema, listUploadsQuerySchema } = require("./uploads.validation");

const router = express.Router();

router.use(authenticate);

router.post("/artwork", uploadLimiter, upload.any(), controller.uploadArtwork);
router.post("/logo", uploadLimiter, upload.any(), controller.uploadLogo);
router.post("/images", uploadLimiter, upload.any(), controller.uploadImages);
router.get("/", validate(listUploadsQuerySchema, "query"), controller.list);
router.get("/:id/download", validate(uploadIdParamsSchema, "params"), controller.download);
router.get("/:id/review-history", validate(uploadIdParamsSchema, "params"), controller.reviewHistory);
router.get("/:id", validate(uploadIdParamsSchema, "params"), controller.getInfo);
router.delete("/:id", validate(uploadIdParamsSchema, "params"), controller.remove);

module.exports = router;
