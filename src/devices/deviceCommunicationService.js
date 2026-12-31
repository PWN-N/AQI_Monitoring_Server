const db = require("../auth/database");

const COMMUNICATION_COLUMNS = [
    ["last_reading_at", "TEXT"],
    ["last_status_at", "TEXT"],
    ["last_communication_at", "TEXT"],
    ["last_seen_at", "TEXT"]
];

function ensureCommunicationColumns() {
    const columns = db.prepare("PRAGMA table_info(devices)").all();
    if (columns.length === 0) return false;

    const existing = new Set(columns.map(column => column.name));
    for (const [name, type] of COMMUNICATION_COLUMNS) {
        if (!existing.has(name)) db.exec(`ALTER TABLE devices ADD COLUMN ${name} ${type}`);
    }
    return true;
}

function markCommunication(deviceId, siteId, receivedAt, kind) {
    if (!ensureCommunicationColumns()) return false;
    if (!new Set(["reading", "status"]).has(kind)) throw new Error("Invalid communication kind.");

    const specificColumn = kind === "reading" ? "last_reading_at" : "last_status_at";
    const hasUpdatedAt = db.prepare("PRAGMA table_info(devices)").all().some(column => column.name === "updated_at");
    const updatedAtAssignment = hasUpdatedAt ? ", updated_at = CURRENT_TIMESTAMP" : "";
    const result = db.prepare(`
        UPDATE devices
        SET ${specificColumn} = CASE
                WHEN ${specificColumn} IS NULL OR ${specificColumn} < ? THEN ?
                ELSE ${specificColumn}
            END,
            last_communication_at = CASE
                WHEN last_communication_at IS NULL OR last_communication_at < ? THEN ?
                ELSE last_communication_at
            END,
            last_seen_at = CASE
                WHEN last_seen_at IS NULL OR last_seen_at < ? THEN ?
                ELSE last_seen_at
            END${updatedAtAssignment}
        WHERE device_id = ? AND is_active = 1
          AND site_id = (SELECT id FROM sites WHERE site_id = ? AND is_active = 1 AND is_deleted = 0)
    `).run(receivedAt, receivedAt, receivedAt, receivedAt, receivedAt, receivedAt, deviceId, siteId);

    return result.changes === 1;
}

function markSensorReadingReceived(deviceId, siteId, receivedAt) {
    return markCommunication(deviceId, siteId, receivedAt, "reading");
}

function markDeviceStatusReceived(deviceId, siteId, receivedAt) {
    return markCommunication(deviceId, siteId, receivedAt, "status");
}

module.exports = {
    ensureCommunicationColumns,
    markSensorReadingReceived,
    markDeviceStatusReceived
};
