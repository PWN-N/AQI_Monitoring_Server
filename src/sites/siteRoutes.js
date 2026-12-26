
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
    updateSiteStatus,
    deleteSite
} = require("./siteController");

const {
    registerDevice,
    getDevicesBySite
} = require("../devices/deviceController");

const {
    updateSiteCredentials,
    getSiteCredentialsStatus
} = require("./siteCredentialController");

// All site-management routes require an administrator.
router.use(authenticateUser);
router.use(authorizeRoles("admin"));

router.post("/", createSite);
router.get("/", getAllSites);
router.get("/:id", getSiteById);
router.patch("/:id", updateSite);
router.patch("/:id/status", updateSiteStatus);
router.delete("/:id", deleteSite);
router.post("/:id/devices", registerDevice);
router.get("/:id/devices", getDevicesBySite);
router.put("/:id/cidco-credentials", updateSiteCredentials);
router.get("/:id/cidco-credentials", getSiteCredentialsStatus);

module.exports = router;
