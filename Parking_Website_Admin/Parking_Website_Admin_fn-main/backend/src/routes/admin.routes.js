const express = require("express");
const router = express.Router();
const AdminController = require("../controllers/adminController");
const { authenticateAdmin } = require("../middlewares/auth");

// Public routes
router.post("/login", AdminController.login);
router.post("/register", AdminController.register);
router.post("/logout", AdminController.logout);

// Protected routes (require admin authentication)
router.get("/mobile-users", authenticateAdmin, AdminController.listMobileUsers);
router.get(
  "/mobile-users/:id",
  authenticateAdmin,
  AdminController.getMobileUserDetail,
);
router.get("/accounts", authenticateAdmin, AdminController.listAccounts);
router.get("/profile", authenticateAdmin, AdminController.getProfile);
router.get(
  "/vehicle-lookup/:plate",
  authenticateAdmin,
  AdminController.vehicleLookupByPlate,
);
router.post(
  "/change-password",
  authenticateAdmin,
  AdminController.changePassword,
);

module.exports = router;
