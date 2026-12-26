const db = require("./database");

function validId(value) {
    const id = Number(value);
    return Number.isSafeInteger(id) && id > 0 ? id : null;
}

function getDeviceAssignment(req, res) {
    const userId = validId(req.params.id);
    if (!userId) return res.status(400).json({ success: false, message: "Invalid user ID." });
    const user = db.prepare("SELECT id, role FROM users WHERE id = ?").get(userId);
    if (!user) return res.status(404).json({ success: false, message: "User not found." });
    const assignment = db.prepare(`
        SELECT ud.device_id AS device_db_id, d.device_id, s.site_id, s.name AS site_name,
               d.is_active AS device_active, s.is_active AS site_active
        FROM user_devices ud JOIN devices d ON d.id = ud.device_id
        JOIN sites s ON s.id = d.site_id WHERE ud.user_id = ?
    `).get(userId) || null;
    return res.json({ success: true, assignment });
}

function setDeviceAssignment(req, res) {
    const userId = validId(req.params.id);
    const deviceId = validId(req.body?.device_id);
    if (!userId || !deviceId) return res.status(400).json({ success: false, message: "Valid user ID and device database ID are required." });
    try {
        const assign = db.transaction(() => {
            const user = db.prepare("SELECT id, role, is_active FROM users WHERE id = ?").get(userId);
            if (!user) return { status: 404, message: "User not found." };
            if (user.role !== "operator") return { status: 409, message: "Only operators can be assigned to devices." };
            if (user.is_active !== 1) return { status: 409, message: "Inactive users cannot be assigned." };
            const device = db.prepare(`SELECT d.id, d.device_id, s.site_id, s.name AS site_name
                FROM devices d JOIN sites s ON s.id = d.site_id
                WHERE d.id = ? AND d.is_active = 1 AND s.is_active = 1 AND s.is_deleted = 0`).get(deviceId);
            if (!device) return { status: 400, message: "Active device is unavailable." };
            db.prepare(`INSERT INTO user_devices (user_id, device_id) VALUES (?, ?)
                ON CONFLICT(user_id) DO UPDATE SET device_id = excluded.device_id, created_at = CURRENT_TIMESTAMP`).run(userId, deviceId);
            return { assignment: { device_db_id: device.id, device_id: device.device_id, site_id: device.site_id, site_name: device.site_name } };
        });
        const result = assign();
        if (result.status) return res.status(result.status).json({ success: false, message: result.message });
        return res.json({ success: true, message: "Device assignment saved.", assignment: result.assignment });
    } catch (error) {
        console.error("Device assignment error:", error.message);
        return res.status(500).json({ success: false, message: "Unable to save device assignment." });
    }
}

function removeDeviceAssignment(req, res) {
    const userId = validId(req.params.id);
    if (!userId) return res.status(400).json({ success: false, message: "Invalid user ID." });
    const user = db.prepare("SELECT id, role FROM users WHERE id = ?").get(userId);
    if (!user) return res.status(404).json({ success: false, message: "User not found." });
    if (user.role !== "operator") return res.status(409).json({ success: false, message: "Only operators have device assignments." });
    db.prepare("DELETE FROM user_devices WHERE user_id = ?").run(userId);
    return res.json({ success: true, message: "Device assignment removed." });
}

module.exports = { getDeviceAssignment, setDeviceAssignment, removeDeviceAssignment };
