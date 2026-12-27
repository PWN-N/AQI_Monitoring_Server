const db = require("../auth/database");

function normalizeDeviceId(deviceId) {
    if (typeof deviceId !== "string") return null;
    const cleanDeviceId = deviceId.trim();
    return /^[A-Za-z0-9_-]{2,64}$/.test(cleanDeviceId)
        ? cleanDeviceId
        : null;
}

function registerDeviceForSite(siteDbId, deviceId) {
    const cleanDeviceId = normalizeDeviceId(deviceId);
    if (!cleanDeviceId) {
        const error = new Error("Device ID must contain 2–64 letters, numbers, underscores or hyphens.");
        error.code = "DEVICE_INVALID";
        throw error;
    }

    const site = db.prepare(`
        SELECT id, site_id, is_active, is_deleted
        FROM sites
        WHERE id = ?
    `).get(siteDbId);

    if (!site) {
        const error = new Error("Site not found.");
        error.code = "SITE_NOT_FOUND";
        throw error;
    }

    if (!site.is_active || site.is_deleted) {
        const error = new Error("Cannot register a device for an inactive site.");
        error.code = "SITE_INACTIVE";
        throw error;
    }

    if (db.prepare("SELECT id FROM devices WHERE device_id = ?").get(cleanDeviceId)) {
        const error = new Error("This device ID is already registered.");
        error.code = "DEVICE_DUPLICATE";
        throw error;
    }

    const result = db.prepare(`
        INSERT INTO devices (device_id, site_id, api_key_hash)
        VALUES (?, ?, '')
    `).run(cleanDeviceId, siteDbId);

    return {
        id: Number(result.lastInsertRowid),
        device_id: cleanDeviceId,
        site_id: site.site_id,
        is_active: true,
        last_seen_at: null
    };
}

module.exports = { normalizeDeviceId, registerDeviceForSite };
