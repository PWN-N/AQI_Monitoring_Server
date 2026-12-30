const db = require("../auth/database");
const { getCalibration } = require("./calibrationService");

function recordForCalibration(calibrationId) {
    const calibration = getCalibration(calibrationId);
    if (!calibration) throw Object.assign(new Error("Calibration not found."), { status: 404 });
    if (calibration.state !== "approved" && calibration.state !== "published") {
        throw Object.assign(new Error("Calibration must be approved before publishing."), { status: 409 });
    }
    if (![calibration.pm25_offset, calibration.pm10_offset].every(value => Number.isFinite(value) && value >= -200 && value <= 200)) {
        throw Object.assign(new Error("Calibration offsets must be between -200 and 200."), { status: 400 });
    }
    return calibration;
}

function allocateConfiguration(calibrationId) {
    const allocate = db.transaction(() => {
        const calibration = recordForCalibration(calibrationId);
        const existing = db.prepare("SELECT * FROM calibration_configurations WHERE calibration_id = ?").get(calibrationId);
        if (existing) return existing;
        const reported = db.prepare("SELECT calibration_version FROM device_status WHERE device_id = ?").get(calibration.target_device_id)?.calibration_version || 0;
        const queued = db.prepare("SELECT MAX(config_version) AS version FROM calibration_configurations WHERE device_id = ?").get(calibration.target_device_id)?.version || 0;
        const config_version = Math.max(reported, queued) + 1;
        if (!Number.isSafeInteger(config_version)) throw new Error("No safe calibration configuration version remains.");
        const inserted = db.prepare(`INSERT INTO calibration_configurations (
            calibration_id,device_id,site_id,config_version,pm25_slope,pm25_offset,pm10_slope,pm10_offset
        ) VALUES (?,?,?,?,1.0,?,1.0,?)`).run(calibration.id, calibration.target_device_id, calibration.target_site_id,
            config_version, calibration.pm25_offset, calibration.pm10_offset);
        return db.prepare("SELECT * FROM calibration_configurations WHERE id = ?").get(inserted.lastInsertRowid);
    });
    return allocate.immediate();
}

async function tryPublish(configuration) {
    const { publishMqtt } = require("../mqttClient");
    const payload = {
        device_id: configuration.device_id,
        site_id: configuration.site_id,
        config_version: configuration.config_version,
        pm25_slope: 1.0,
        pm25_offset: configuration.pm25_offset,
        pm10_slope: 1.0,
        pm10_offset: configuration.pm10_offset
    };
    db.prepare(`UPDATE calibration_configurations SET publish_attempts=publish_attempts+1,
        last_error=NULL, updated_at=CURRENT_TIMESTAMP WHERE id=?`).run(configuration.id);
    try {
        await publishMqtt(`airquality/${configuration.site_id}/devices/${configuration.device_id}/config`, JSON.stringify(payload), { qos: 1, retain: true });
        const lastStatus = db.prepare("SELECT received_at FROM device_status WHERE device_id=?").get(configuration.device_id);
        const online = lastStatus && Date.now() - Date.parse(lastStatus.received_at) < 30 * 60 * 1000;
        if (online) {
            db.prepare(`UPDATE calibration_configurations SET state='published', last_error=NULL, updated_at=CURRENT_TIMESTAMP WHERE id=? AND state='pending'`).run(configuration.id);
            db.prepare("UPDATE calibration_runs SET state='published' WHERE id=? AND state='approved'").run(configuration.calibration_id);
        } else {
            // MQTT PUBACK only confirms broker receipt. Keep the configuration
            // pending while the target has not checked in recently.
            db.prepare("UPDATE calibration_configurations SET last_error=NULL, updated_at=CURRENT_TIMESTAMP WHERE id=? AND state='pending'").run(configuration.id);
        }
    } catch (error) {
        db.prepare("UPDATE calibration_configurations SET last_error=?, updated_at=CURRENT_TIMESTAMP WHERE id=?").run(error.message, configuration.id);
    }
    return db.prepare("SELECT * FROM calibration_configurations WHERE id=?").get(configuration.id);
}

async function publishApprovedCalibration(calibrationId) {
    const configuration = allocateConfiguration(calibrationId);
    if (configuration.state === "pending") return tryPublish(configuration);
    return configuration;
}

async function retryPendingCalibrationPublishes() {
    const pending = db.prepare("SELECT * FROM calibration_configurations WHERE state='pending' ORDER BY id").all();
    for (const configuration of pending) await tryPublish(configuration);
}

function resultStatus(value) {
    if (typeof value === "string") return value.toLowerCase();
    if (value && typeof value === "object") return String(value.status || value.result || "").toLowerCase();
    return "";
}

function handleCalibrationAcknowledgement(status) {
    if (!Number.isSafeInteger(status.calibration_requested_version)) return;
    const state = resultStatus(status.calibration_result);
    if (!["applied", "rejected"].includes(state)) return;
    const config = db.prepare(`SELECT * FROM calibration_configurations
        WHERE device_id=? AND config_version=?`).get(status.device_id, status.calibration_requested_version);
    if (!config) return;
    const reason = state === "rejected" && status.calibration_result && typeof status.calibration_result === "object"
        ? String(status.calibration_result.reason || "Device rejected the calibration configuration.")
        : null;
    db.prepare(`UPDATE calibration_configurations SET state=?, last_error=?, updated_at=CURRENT_TIMESTAMP WHERE id=?`)
        .run(state, reason, config.id);
    db.prepare("UPDATE calibration_runs SET state=?, rejection_reason=? WHERE id=?")
        .run(state, reason, config.calibration_id);
}

function getCalibrationHistory(calibrationId) {
    return db.prepare("SELECT * FROM calibration_configurations WHERE calibration_id=? ORDER BY id").all(calibrationId);
}

module.exports = { publishApprovedCalibration, retryPendingCalibrationPublishes, handleCalibrationAcknowledgement, getCalibrationHistory };
