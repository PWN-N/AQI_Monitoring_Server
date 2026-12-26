const express = require("express");
const router = express.Router();

const {
    authenticateUser,
    authorizeRoles
} = require("../auth/authMiddleware");

const {
    updateDeviceStatus
} = require("./deviceController");

router.use(authenticateUser);
router.use(authorizeRoles("admin"));

router.patch("/:id/status", updateDeviceStatus);

module.exports = router;
