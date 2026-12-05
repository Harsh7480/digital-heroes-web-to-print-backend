const express = require("express");
const controller = require("./admin.controller");
const validate = require("../../middlewares/validate.middleware");
const { authenticate } = require("../../middlewares/auth.middleware");
const { adminOnly } = require("../../middlewares/role.middleware");
const {
  customerIdParamsSchema,
  listCustomersQuerySchema,
  updateCustomerStatusSchema,
  listStaffQuerySchema,
  staffIdParamsSchema,
  createStaffSchema,
  updateStaffSchema,
} = require("./admin.validation");

const router = express.Router();

router.use(authenticate, adminOnly);

router.get("/dashboard", controller.dashboard);
router.get("/customers", validate(listCustomersQuerySchema, "query"), controller.customers);
router.get("/customers/:id", validate(customerIdParamsSchema, "params"), controller.getCustomer);
router.patch(
  "/customers/:id/status",
  validate(customerIdParamsSchema, "params"),
  validate(updateCustomerStatusSchema),
  controller.updateCustomerStatus
);
router.get("/staff", validate(listStaffQuerySchema, "query"), controller.staff);
router.post("/staff", validate(createStaffSchema), controller.createStaff);
router.patch(
  "/staff/:id",
  validate(staffIdParamsSchema, "params"),
  validate(updateStaffSchema),
  controller.updateStaff
);

module.exports = router;
