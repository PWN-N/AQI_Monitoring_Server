const db = require("../auth/database");
const { normalizeDeviceStatus } = require("./deviceStatusAdapter");

db.exec(`
    CREATE TABLE IF NOT EXISTS device_status (
        device_id TEXT PRIMARY KEY,
        site_id TEXT NOT NULL,
        firmware_version TEXT NOT NULL,
        calibration_version INTEGER,
        calibration_requested_version INTEGER,
        calibration_result TEXT,
        ota_result TEXT,
        sensor_health TEXT,
        sd_card_health TEXT,
        status_timestamp TEXT NOT NULL,
        received_at TEXT NOT NULL
    );
`);
db.exec("CREATE INDEX IF NOT EXISTS idx_device_status_site ON device_status(site_id)");

const OFFLINE_AFTER_MS = 30 * 60 * 1000;

function jsonField(value) {
    return value === null ? null : JSON.stringify(value);
}

function ingestDeviceStatus(payload) {
    const status = normalizeDeviceStatus(payload);
    const device = db.prepare(`
        SELECT d.device_id, s.site_id
        FROM devices d JOIN sites s ON s.id = d.site_id
        WHERE d.device_id = ? AND s.site_id = ? AND d.is_active = 1
          AND s.is_active = 1 AND s.is_deleted = 0
    `).get(status.device_id, status.site_id);
    if (!device) throw new Error("Status device is unregistered, inactive or assigned to another site.");

    const persisted = db.prepare(`
        INSERT INTO device_status (
            device_id, site_id, firmware_version, calibration_version,
            calibration_requested_version, calibration_result, ota_result,
            sensor_health, sd_card_health, status_timestamp, received_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(device_id) DO UPDATE SET
            site_id = excluded.site_id,
            firmware_version = excluded.firmware_version,
            calibration_version = excluded.calibration_version,
            calibration_requested_version = excluded.calibration_requested_version,
            calibration_result = excluded.calibration_result,
            ota_result = excluded.ota_result,
            sensor_health = excluded.sensor_health,
            sd_card_health = excluded.sd_card_health,
            status_timestamp = excluded.status_timestamp,
            received_at = excluded.received_at
        WHERE excluded.status_timestamp >= device_status.status_timestamp
    `).run(
        status.device_id, status.site_id, status.firmware_version,
        status.calibration_version, status.calibration_requested_version,
        jsonField(status.calibration_result), jsonField(status.ota_result),
        jsonField(status.sensor_health), jsonField(status.sd_card_health),
        status.timestamp, new Date().toISOString()
    );

    if (persisted.changes > 0) {
        require("../calibration/calibrationPublisher").handleCalibrationAcknowledgement(status);
        require("../ota/otaService").handleOtaAcknowledgement(status);
    }
    return getDeviceStatus(status.device_id);
}

function decode(value) {
    if (value === null) return null;
    try { return JSON.parse(value); } catch { return value; }
}

function present(row) {
    if (!row) return null;
    const online = Date.now() - Date.parse(row.received_at) < OFFLINE_AFTER_MS;
    return {
        ...row,
        online,
        calibration_result: decode(row.calibration_result),
        ota_result: decode(row.ota_result),
        sensor_health: decode(row.sensor_health),
        sd_card_health: decode(row.sd_card_health)
    };
}

function getDeviceStatus(deviceId) {
    const row = db.prepare(`SELECT d.device_id,s.site_id,st.firmware_version,st.calibration_version,
        st.calibration_requested_version,st.calibration_result,st.ota_result,st.sensor_health,
        st.sd_card_health,st.status_timestamp,st.received_at
        FROM devices d JOIN sites s ON s.id=d.site_id LEFT JOIN device_status st ON st.device_id=d.device_id
        WHERE d.device_id=? AND d.is_active=1 AND s.is_active=1 AND s.is_deleted=0`).get(deviceId);
    return present(row);
}

function listDeviceStatuses(siteId = null) {
    const rows = siteId
        ? db.prepare(`SELECT d.device_id, s.site_id, st.firmware_version, st.calibration_version,
            st.calibration_requested_version, st.calibration_result, st.ota_result,
            st.sensor_health, st.sd_card_health, st.status_timestamp, st.received_at
            FROM devices d JOIN sites s ON s.id=d.site_id LEFT JOIN device_status st ON st.device_id=d.device_id
            WHERE s.site_id=? AND d.is_active=1 AND s.is_active=1 AND s.is_deleted=0 ORDER BY d.device_id`).all(siteId)
        : db.prepare(`SELECT d.device_id, s.site_id, st.firmware_version, st.calibration_version,
            st.calibration_requested_version, st.calibration_result, st.ota_result,
            st.sensor_health, st.sd_card_health, st.status_timestamp, st.received_at
            FROM devices d JOIN sites s ON s.id=d.site_id LEFT JOIN device_status st ON st.device_id=d.device_id
            WHERE d.is_active=1 AND s.is_active=1 AND s.is_deleted=0 ORDER BY s.site_id,d.device_id`).all();
    return rows.map(present);
}

module.exports = { ingestDeviceStatus, getDeviceStatus, listDeviceStatuses, OFFLINE_AFTER_MS };
