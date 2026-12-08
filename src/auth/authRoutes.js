const express = require("express");

const router = express.Router();

const {
    login,
    logout,
    getCurrentUser,
    createViewerSession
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

// POST /api/auth/viewer
// Create public read-only viewer session
router.post("/viewer", createViewerSession);


// GET /api/auth/me
// Get currently authenticated user
router.get("/me", authenticateUser, getCurrentUser);


module.exports = router;