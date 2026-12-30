// Firmware contract adapter. The fields below are provisional names taken
// from the requested server behavior; the firmware team must confirm their
// casing, value types and timestamp semantics before deployment.
function normalizeDeviceStatus(payload) {
    if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
        throw new Error("Status payload must be an object.");
    }

    const requiredStrings = ["site_id", "device_id", "firmware_version"];
    for (const field of requiredStrings) {
        if (typeof payload[field] !== "string" || !payload[field].trim()) {
            throw new Error(`${field} must be a non-empty string.`);
        }
    }
    if (typeof payload.timestamp !== "string" || !Number.isFinite(Date.parse(payload.timestamp))) {
        throw new Error("timestamp must be a valid date string.");
    }
    if (payload.calibration_version !== undefined && !Number.isSafeInteger(payload.calibration_version)) {
        throw new Error("calibration_version must be a whole number.");
    }
    if (payload.calibration_requested_version !== undefined && !Number.isSafeInteger(payload.calibration_requested_version)) {
        throw new Error("calibration_requested_version must be a whole number.");
    }
    for (const field of ["calibration_result", "ota_result", "sensor_health", "sd_card_health"]) {
        const value = payload[field];
        if (value !== undefined && value !== null &&
            !(typeof value === "string" || (typeof value === "object" && !Array.isArray(value)))) {
            throw new Error(`${field} must be a string, object or null.`);
        }
    }

    return {
        site_id: payload.site_id,
        device_id: payload.device_id,
        timestamp: new Date(payload.timestamp).toISOString(),
        firmware_version: payload.firmware_version,
        calibration_version: payload.calibration_version ?? null,
        calibration_requested_version: payload.calibration_requested_version ?? null,
        calibration_result: payload.calibration_result ?? null,
        ota_result: payload.ota_result ?? null,
        sensor_health: payload.sensor_health ?? null,
        sd_card_health: payload.sd_card_health ?? null
    };
}

module.exports = { normalizeDeviceStatus };
