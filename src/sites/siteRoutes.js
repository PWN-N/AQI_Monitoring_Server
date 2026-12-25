
const express = require("express");
const router = express.Router();

const {
    authenticateUser,
    authorizeRoles
} = require("../auth/authMiddleware");

const {
    createSite,
    getAllSites,
    getSiteById,
    updateSite,
    updateSiteStatus
} = require("./siteController");

// All site-management routes require an administrator.
router.use(authenticateUser);
router.use(authorizeRoles("admin"));

router.post("/", createSite);
router.get("/", getAllSites);
router.get("/:id", getSiteById);
router.patch("/:id", updateSite);
router.patch("/:id/status", updateSiteStatus);

module.exports = router;
