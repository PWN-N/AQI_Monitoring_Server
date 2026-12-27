
const db = require("../auth/database");
const { normalizeDeviceId, registerDeviceForSite } = require("./deviceService");

function getNumericId(value) {
    const id = Number(value);
    return Number.isSafeInteger(id) && id > 0 ? id : null;
}

// REGISTER DEVICE FOR A SITE
function registerDevice(req, res) {
    try {
        const siteDbId = getNumericId(req.params.id);
        const { device_id } = req.body;

        if (!siteDbId) {
            return res.status(400).json({
                success: false,
                message: "Invalid site database ID."
            });
        }

        const cleanDeviceId = normalizeDeviceId(device_id);
        if (!cleanDeviceId) {
            return res.status(400).json({
                success: false,
                message: "Device ID must contain 2–64 letters, numbers, underscores or hyphens."
            });
        }

        const device = registerDeviceForSite(siteDbId, cleanDeviceId);

        return res.status(201).json({
            success: true,
            message: "Device registered successfully.",
            device
        });

    } catch (error) {
        if (error.code === "SITE_NOT_FOUND") {
            return res.status(404).json({ success: false, message: error.message });
        }
        if (error.code === "SITE_INACTIVE") {
            return res.status(409).json({ success: false, message: error.message });
        }
        if (error.code === "DEVICE_DUPLICATE") {
            return res.status(409).json({ success: false, message: error.message });
        }
        if (error.code === "SQLITE_CONSTRAINT_UNIQUE") {
            return res.status(409).json({
                success: false,
                message: "This device ID is already registered."
            });
        }

        console.error("Register device error:", error.message);

        return res.status(500).json({
            success: false,
            message: "Unable to register device."
        });
    }
}

// LIST DEVICES FOR A SITE
function getDevicesBySite(req, res) {
    try {
        const siteDbId = getNumericId(req.params.id);

        if (!siteDbId) {
            return res.status(400).json({
                success: false,
                message: "Invalid site database ID."
            });
        }

        const site = db.prepare(`
            SELECT id, site_id
            FROM sites
            WHERE id = ?
        `).get(siteDbId);

        if (!site) {
            return res.status(404).json({
                success: false,
                message: "Site not found."
            });
        }

        const devices = db.prepare(`
            SELECT
                id,
                device_id,
                is_active,
                last_seen_at,
                created_at,
                updated_at
            FROM devices
            WHERE site_id = ?
            ORDER BY created_at DESC
        `).all(siteDbId);

        return res.status(200).json({
            success: true,
            site_id: site.site_id,
            count: devices.length,
            devices: devices.map(device => ({
                ...device,
                is_active: Boolean(device.is_active)
            }))
        });

    } catch (error) {
        console.error("Get devices error:", error.message);

        return res.status(500).json({
            success: false,
            message: "Unable to retrieve devices."
        });
    }
}

// ACTIVATE / DEACTIVATE DEVICE
function updateDeviceStatus(req, res) {
    try {
        const deviceDbId = getNumericId(req.params.id);
        const { is_active } = req.body;

        if (!deviceDbId) {
            return res.status(400).json({
                success: false,
                message: "Invalid device database ID."
            });
        }

        if (typeof is_active !== "boolean") {
            return res.status(400).json({
                success: false,
                message: "is_active must be true or false."
            });
        }

        const device = db.prepare(`
            SELECT id
            FROM devices
            WHERE id = ?
        `).get(deviceDbId);

        if (!device) {
            return res.status(404).json({
                success: false,
                message: "Device not found."
            });
        }

        db.prepare(`
            UPDATE devices
            SET is_active = ?,
                updated_at = CURRENT_TIMESTAMP
            WHERE id = ?
        `).run(is_active ? 1 : 0, deviceDbId);

        return res.status(200).json({
            success: true,
            message: `Device ${is_active ? "activated" : "deactivated"} successfully.`
        });

    } catch (error) {
        console.error("Update device status error:", error.message);

        return res.status(500).json({
            success: false,
            message: "Unable to update device status."
        });
    }
}

module.exports = {
    registerDevice,
    getDevicesBySite,
    updateDeviceStatus
};
