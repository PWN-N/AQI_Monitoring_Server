const express = require("express");
const router = express.Router();

const {
    authenticateUser,
    authorizeRoles
} = require("../auth/authMiddleware");

const {
    updateDeviceStatus
} = require("./deviceController");
const { requireScopedAccess } = require("../auth/accessControl");
const { getDeviceStatus, listDeviceStatuses } = require("./deviceStatusService");

router.use(authenticateUser);

router.get("/status", requireScopedAccess(), (req, res) => {
    const statuses = listDeviceStatuses(req.access.requestedSiteId);
    const scoped = req.user.role === "admin"
        ? statuses
        : statuses.filter(status => req.access.siteIds.includes(status.site_id) &&
            (req.user.role !== "operator" || req.access.deviceIds.includes(status.device_id)));
    return res.json({ success: true, statuses: scoped });
});

router.get("/:deviceId/status", requireScopedAccess(), (req, res) => {
    const status = getDeviceStatus(req.params.deviceId);
    if (!status) return res.status(404).json({ success: false, message: "Device status not found." });
    if (req.access.requestedSiteId && status.site_id !== req.access.requestedSiteId) {
        return res.status(404).json({ success: false, message: "Device status not found." });
    }
    if (req.user.role === "operator" && !req.access.deviceIds.includes(status.device_id)) {
        return res.status(403).json({ success: false, message: "Access is not available for this account." });
    }
    return res.json({ success: true, status });
});

router.patch("/:id/status", authorizeRoles("admin"), updateDeviceStatus);

module.exports = router;
