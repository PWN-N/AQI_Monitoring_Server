const db = require("../auth/database");
const { normalizeDeviceStatus } = require("./deviceStatusAdapter");
const { ensureCommunicationColumns, markDeviceStatusReceived } = require("./deviceCommunicationService");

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

    const previous = db.prepare("SELECT status_timestamp FROM device_status WHERE device_id=?").get(status.device_id);
    const statusIsCurrent = !previous || Date.parse(status.timestamp) >= Date.parse(previous.status_timestamp);

    const receivedAt = new Date().toISOString();
    const persisted = db.prepare(`
        INSERT INTO device_status (
            device_id, site_id, firmware_version, calibration_version,
            calibration_requested_version, calibration_result, ota_result,
            sensor_health, sd_card_health, status_timestamp, received_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(device_id) DO UPDATE SET
            site_id = CASE WHEN excluded.status_timestamp >= device_status.status_timestamp THEN excluded.site_id ELSE device_status.site_id END,
            firmware_version = CASE WHEN excluded.status_timestamp >= device_status.status_timestamp THEN excluded.firmware_version ELSE device_status.firmware_version END,
            calibration_version = CASE WHEN excluded.status_timestamp >= device_status.status_timestamp THEN excluded.calibration_version ELSE device_status.calibration_version END,
            calibration_requested_version = CASE WHEN excluded.status_timestamp >= device_status.status_timestamp THEN excluded.calibration_requested_version ELSE device_status.calibration_requested_version END,
            calibration_result = CASE WHEN excluded.status_timestamp >= device_status.status_timestamp THEN excluded.calibration_result ELSE device_status.calibration_result END,
            ota_result = CASE WHEN excluded.status_timestamp >= device_status.status_timestamp THEN excluded.ota_result ELSE device_status.ota_result END,
            sensor_health = CASE WHEN excluded.status_timestamp >= device_status.status_timestamp THEN excluded.sensor_health ELSE device_status.sensor_health END,
            sd_card_health = CASE WHEN excluded.status_timestamp >= device_status.status_timestamp THEN excluded.sd_card_health ELSE device_status.sd_card_health END,
            status_timestamp = CASE WHEN excluded.status_timestamp >= device_status.status_timestamp THEN excluded.status_timestamp ELSE device_status.status_timestamp END,
            received_at = excluded.received_at
    `).run(
        status.device_id, status.site_id, status.firmware_version,
        status.calibration_version, status.calibration_requested_version,
        jsonField(status.calibration_result), jsonField(status.ota_result),
        jsonField(status.sensor_health), jsonField(status.sd_card_health),
        status.timestamp, receivedAt
    );

    markDeviceStatusReceived(status.device_id, status.site_id, receivedAt);

    if (persisted.changes > 0 && statusIsCurrent) {
        require("../calibration/calibrationPublisher").handleCalibrationAcknowledgement(status);
        require("../ota/otaService").handleOtaAcknowledgement(status);
    }
    return getDeviceStatus(status.device_id);
}

function decode(value) {
    if (value === null) return null;
    try { return JSON.parse(value); } catch { return value; }
}

function latestTimestamp(values) {
    return values
        .filter(value => typeof value === "string" && Number.isFinite(Date.parse(value)))
        .sort((left, right) => Date.parse(right) - Date.parse(left))[0] || null;
}

function present(row) {
    if (!row) return null;
    const statusReceivedAt = row.status_received_at ?? row.received_at ?? null;
    const lastStatusAt = row.last_status_at || statusReceivedAt;
    const lastCommunicationAt = latestTimestamp([
        row.last_communication_at,
        row.last_seen_at,
        row.last_reading_at,
        lastStatusAt
    ]);
    const lastCommunicationMs = lastCommunicationAt ? Date.parse(lastCommunicationAt) : NaN;
    const online = Number.isFinite(lastCommunicationMs) && Date.now() - lastCommunicationMs < OFFLINE_AFTER_MS;
    return {
        ...row,
        last_status_at: lastStatusAt,
        last_communication_at: lastCommunicationAt,
        received_at: lastCommunicationAt,
        online,
        calibration_result: decode(row.calibration_result),
        ota_result: decode(row.ota_result),
        sensor_health: decode(row.sensor_health),
        sd_card_health: decode(row.sd_card_health)
    };
}

function getDeviceStatus(deviceId) {
    ensureCommunicationColumns();
    const row = db.prepare(`SELECT d.device_id,s.site_id,d.last_reading_at,d.last_status_at,
        d.last_communication_at,d.last_seen_at,st.firmware_version,st.calibration_version,
        st.calibration_requested_version,st.calibration_result,st.ota_result,st.sensor_health,
        st.sd_card_health,st.status_timestamp,st.received_at AS status_received_at
        FROM devices d JOIN sites s ON s.id=d.site_id LEFT JOIN device_status st ON st.device_id=d.device_id
        WHERE d.device_id=? AND d.is_active=1 AND s.is_active=1 AND s.is_deleted=0`).get(deviceId);
    return present(row);
}

function listDeviceStatuses(siteId = null) {
    ensureCommunicationColumns();
    const rows = siteId
        ? db.prepare(`SELECT d.device_id,s.site_id,d.last_reading_at,d.last_status_at,
            d.last_communication_at,d.last_seen_at,st.firmware_version,st.calibration_version,
            st.calibration_requested_version, st.calibration_result, st.ota_result,
            st.sensor_health,st.sd_card_health,st.status_timestamp,st.received_at AS status_received_at
            FROM devices d JOIN sites s ON s.id=d.site_id LEFT JOIN device_status st ON st.device_id=d.device_id
            WHERE s.site_id=? AND d.is_active=1 AND s.is_active=1 AND s.is_deleted=0 ORDER BY d.device_id`).all(siteId)
        : db.prepare(`SELECT d.device_id,s.site_id,d.last_reading_at,d.last_status_at,
            d.last_communication_at,d.last_seen_at,st.firmware_version,st.calibration_version,
            st.calibration_requested_version, st.calibration_result, st.ota_result,
            st.sensor_health,st.sd_card_health,st.status_timestamp,st.received_at AS status_received_at
            FROM devices d JOIN sites s ON s.id=d.site_id LEFT JOIN device_status st ON st.device_id=d.device_id
            WHERE d.is_active=1 AND s.is_active=1 AND s.is_deleted=0 ORDER BY s.site_id,d.device_id`).all();
    return rows.map(present);
}

module.exports = { ingestDeviceStatus, getDeviceStatus, listDeviceStatuses, OFFLINE_AFTER_MS };
