const express = require("express");
const { authenticateUser, authorizeRoles } = require("../auth/authMiddleware");
const { requireScopedAccess } = require("../auth/accessControl");
const { uploadFirmware, listFirmware, getFirmware, activeDevices, createDeployment, publishNext, listDeployments, getDeployment } = require("./otaService");

const router = express.Router();
router.use(authenticateUser);

router.post("/firmware", authorizeRoles("admin"), express.raw({ type: "application/octet-stream", limit: "100mb" }), async (req, res) => {
    try {
        const firmware = await uploadFirmware(req.get("x-firmware-version"), req.body, req.user.id);
        return res.status(201).json({ success: true, firmware });
    } catch (error) {
        return res.status(error.status || 400).json({ success: false, message: error.message });
    }
});
router.get("/firmware", requireScopedAccess(), (req, res) => res.json({ success: true, firmware: listFirmware() }));

router.post("/deploy", requireScopedAccess({ allowViewer: false }), async (req, res) => {
    try {
        const firmware = getFirmware(Number(req.body.firmware_id));
        if (!firmware) return res.status(404).json({ success: false, message: "Firmware version not found." });
        let scope = "device";
        let targets;
        if (req.body.scope === "global") {
            if (req.user.role !== "admin" || req.body.confirm_broader_scope !== true) return res.status(403).json({ success: false, message: "Global rollout requires administrator authorization and explicit confirmation." });
            scope = "global";
            targets = activeDevices({ global: true });
        } else if (req.body.site_id) {
            if (req.user.role !== "admin" || req.body.confirm_broader_scope !== true) return res.status(403).json({ success: false, message: "Site rollout requires administrator authorization and explicit confirmation." });
            scope = "site";
            targets = activeDevices({ siteId: req.body.site_id });
        } else {
            const deviceId = req.body.device_id || req.access.deviceIds?.[0];
            if (!deviceId) return res.status(400).json({ success: false, message: "Select one device for the default rollout." });
            if (req.user.role === "operator" && !req.access.deviceIds.includes(deviceId)) return res.status(403).json({ success: false, message: "Device is outside your access scope." });
            targets = activeDevices({ deviceId });
        }
        if (!targets.length) return res.status(404).json({ success: false, message: "No active devices match this rollout." });
        const deploymentId = createDeployment({ firmwareId: firmware.id, scope, targets, userId: req.user.id });
        const deployment = await publishNext(deploymentId);
        return res.status(201).json({ success: true, deployment, staged: scope !== "device" });
    } catch (error) {
        return res.status(error.status || 400).json({ success: false, message: error.message });
    }
});
router.get("/deployments", requireScopedAccess(), (req, res) => {
    let deployments = listDeployments();
    if (req.user.role !== "admin") deployments = deployments.map(item => ({ ...item, devices: item.devices.filter(device => req.access.siteIds.includes(device.site_id)) })).filter(item => item.devices.length);
    return res.json({ success: true, deployments });
});
router.get("/deployments/:id", requireScopedAccess(), (req, res) => {
    let deployment = getDeployment(Number(req.params.id));
    if (!deployment) return res.status(404).json({ success: false, message: "Deployment not found." });
    if (req.user.role !== "admin") {
        deployment = { ...deployment, devices: deployment.devices.filter(device => req.access.siteIds.includes(device.site_id)) };
        if (deployment.devices.length === 0) return res.status(404).json({ success: false, message: "Deployment not found." });
    }
    return res.json({ success: true, deployment });
});

module.exports = router;
