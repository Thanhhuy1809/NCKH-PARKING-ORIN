const express = require("express");
const router = express.Router();

const AuthController = require("../controllers/authController");
const { authenticate } = require("../middlewares/auth");

// Public
router.post("/register", AuthController.register);
router.post("/login", AuthController.login);

// Profile
router.get("/profile", authenticate, AuthController.getProfile);
router.put("/profile", authenticate, AuthController.updateProfile);
router.post("/change-password", authenticate, AuthController.changePassword);

// Vehicles
router.get("/vehicles", authenticate, AuthController.listVehicles);
router.post("/vehicles", authenticate, AuthController.addVehicle);
router.delete("/vehicles/:id", authenticate, AuthController.deleteVehicle);
router.post(
  "/vehicles/:id/default",
  authenticate,
  AuthController.setDefaultVehicle,
);

// App conveniences
router.get("/reservations", authenticate, AuthController.listMyReservations);
router.get("/sessions", authenticate, AuthController.listMySessions);

module.exports = router;
