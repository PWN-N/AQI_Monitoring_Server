const express = require("express");
const { authenticateUser, authorizeRoles } = require("../auth/authMiddleware");
const { requireScopedAccess } = require("../auth/accessControl");
const db = require("../auth/database");
const { calculateCalibration, listCalibrations, getCalibration, approveCalibration, rejectCalibration } = require("./calibrationService");
const { publishApprovedCalibration } = require("./calibrationPublisher");

const router = express.Router();
router.use(authenticateUser);

router.post("/calculate", requireScopedAccess({ allowViewer: false }), (req, res) => {
    try {
        if (req.access.requestedSiteId && req.body.target_site_id !== req.access.requestedSiteId) {
            return res.status(403).json({ success: false, message: "Target site is outside your access scope." });
        }
        if (req.user.role === "operator" && !req.access.deviceIds.includes(req.body.target_device_id)) {
            return res.status(403).json({ success: false, message: "Target device is outside your access scope." });
        }
        if (req.user.role !== "admin") {
            const reference = db.prepare(`SELECT s.site_id FROM devices d JOIN sites s ON s.id=d.site_id
                WHERE d.device_id=? AND d.is_active=1 AND s.is_active=1 AND s.is_deleted=0`)
                .get(req.body.reference_device_id);
            if (!reference || !req.access.siteIds.includes(reference.site_id)) {
                return res.status(403).json({ success: false, message: "Reference device is outside your access scope." });
            }
        }
        return res.status(201).json({ success: true, calibration: calculateCalibration(req.body, req.user.id) });
    } catch (error) {
        return res.status(error.status || 400).json({ success: false, message: error.message });
    }
});

router.get("/", requireScopedAccess(), (req, res) => {
    let calibrations = listCalibrations();
    if (req.user.role !== "admin") calibrations = calibrations.filter(item => req.access.siteIds.includes(item.target_site_id));
    if (req.access.requestedSiteId) calibrations = calibrations.filter(item => item.target_site_id === req.access.requestedSiteId);
    return res.json({ success: true, calibrations });
});

router.get("/:id", requireScopedAccess(), (req, res) => {
    const calibration = getCalibration(Number(req.params.id));
    if (!calibration) return res.status(404).json({ success: false, message: "Calibration not found." });
    if (req.user.role !== "admin" && !req.access.siteIds.includes(calibration.target_site_id)) {
        return res.status(404).json({ success: false, message: "Calibration not found." });
    }
    return res.json({ success: true, calibration });
});

router.post("/:id/approve", authorizeRoles("admin"), (req, res) => {
    const calibration = approveCalibration(Number(req.params.id), req.user.id);
    if (!calibration) return res.status(409).json({ success: false, message: "Calibration is not awaiting approval." });
    return res.json({ success: true, calibration });
});

router.post("/:id/reject", authorizeRoles("admin"), (req, res) => {
    const calibration = rejectCalibration(Number(req.params.id), req.user.id, req.body?.reason);
    if (!calibration) return res.status(409).json({ success: false, message: "Calibration cannot be rejected in its current state." });
    return res.json({ success: true, calibration });
});

router.post("/:id/publish", authorizeRoles("admin"), async (req, res) => {
    try {
        const configuration = await publishApprovedCalibration(Number(req.params.id));
        return res.json({ success: true, configuration });
    } catch (error) {
        return res.status(error.status || 400).json({ success: false, message: error.message });
    }
});

router.get("/:id/history", requireScopedAccess(), (req, res) => {
    const calibration = getCalibration(Number(req.params.id));
    if (!calibration) return res.status(404).json({ success: false, message: "Calibration not found." });
    if (req.user.role !== "admin" && !req.access.siteIds.includes(calibration.target_site_id)) {
        return res.status(404).json({ success: false, message: "Calibration not found." });
    }
    const { getCalibrationHistory } = require("./calibrationPublisher");
    return res.json({ success: true, history: getCalibrationHistory(calibration.id) });
});

module.exports = router;
