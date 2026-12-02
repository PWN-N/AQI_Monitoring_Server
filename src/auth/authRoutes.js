const express = require("express");

const router = express.Router();

const {
    login,
    logout,
    getCurrentUser
} = require("./authController");

const {
    authenticateUser
} = require("./authMiddleware");


// POST /api/auth/login
// Login user
router.post("/login", login);


// POST /api/auth/logout
// Logout user
router.post("/logout", authenticateUser, logout);


// GET /api/auth/me
// Get currently authenticated user
router.get("/me", authenticateUser, getCurrentUser);


module.exports = router;