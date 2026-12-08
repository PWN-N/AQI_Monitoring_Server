const express = require("express");
const router = express.Router();

const {
    createUser,
    getAllUsers,
    updateUserRole,
    updateUserStatus,
    deleteUser
} = require("./userController");

const {
    authenticateUser,
    authorizeRoles
} = require("./authMiddleware");

// All routes require an authenticated administrator.
router.use(authenticateUser);
router.use(authorizeRoles("admin"));

router.post("/", createUser);
router.get("/", getAllUsers);
router.patch("/:id/role", updateUserRole);
router.patch("/:id/status", updateUserStatus);
router.delete("/:id", deleteUser);

module.exports = router;