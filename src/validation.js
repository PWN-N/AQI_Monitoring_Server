
const db = require("./auth/database");

const REQUIRED_FIELDS = [
    "site_id",
    "device_id",
    "timestamp",
    "aqi",
    "pm25",
    "pm10",
    "temperature",
    "humidity"
];

function isValidISO8601(value) {
    if (typeof value !== "string") return false;

    const isoRegex =
        /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/;

    if (!isoRegex.test(value)) return false;

    const timestamp = Date.parse(value);

    if (!Number.isFinite(timestamp)) return false;

    const datePart = value.split("T")[0];
    const [year, month, day] = datePart.split("-").map(Number);

    const calendarDate = new Date(Date.UTC(year, month - 1, day));

    return (
        calendarDate.getUTCFullYear() === year &&
        calendarDate.getUTCMonth() === month - 1 &&
        calendarDate.getUTCDate() === day
    );
}

function validateSensorData(data) {
    const errors = [];

    if (
        data === null ||
        typeof data !== "object" ||
        Array.isArray(data)
    ) {
        return {
            valid: false,
            errors: ["Request body must be a JSON object"]
        };
    }

    for (const field of REQUIRED_FIELDS) {
        if (
            data[field] === undefined ||
            data[field] === null ||
            data[field] === ""
        ) {
            errors.push(`${field} is required`);
        }
    }

    if (errors.length > 0) {
        return { valid: false, errors };
    }

    if (
        typeof data.site_id !== "string" ||
        !data.site_id.trim()
    ) {
        errors.push("site_id must be a non-empty string");
    }

    if (
        typeof data.device_id !== "string" ||
        !data.device_id.trim()
    ) {
        errors.push("device_id must be a non-empty string");
    }

    if (!isValidISO8601(data.timestamp)) {
        errors.push(
            "timestamp must be a valid ISO 8601 datetime with timezone"
        );
    }

    const numericFields = [
        "aqi",
        "pm25",
        "pm10",
        "temperature",
        "humidity"
    ];

    for (const field of numericFields) {
        if (
            typeof data[field] !== "number" ||
            !Number.isFinite(data[field])
        ) {
            errors.push(`${field} must be a valid number`);
        }
    }

    if (errors.length > 0) {
        return { valid: false, errors };
    }

    if (
        !Number.isInteger(data.aqi) ||
        data.aqi < 0 ||
        data.aqi > 500
    ) {
        errors.push("aqi must be an integer between 0 and 500");
    }

    if (data.pm25 < 0) {
        errors.push("pm25 cannot be negative");
    }

    if (data.pm10 < 0) {
        errors.push("pm10 cannot be negative");
    }

    if (data.pm25 > data.pm10) {
        errors.push("pm25 should not exceed pm10");
    }

    if (
        data.temperature < -40 ||
        data.temperature > 85
    ) {
        errors.push("temperature is outside the accepted range");
    }

    if (
        data.humidity < 0 ||
        data.humidity > 100
    ) {
        errors.push("humidity must be between 0 and 100");
    }

    return {
        valid: errors.length === 0,
        errors
    };
}

// Verify that the site and device exist, are active,
// and belong to each other. This is not device authentication.
function validateRegisteredDevice(siteId, deviceId) {
    const device = db.prepare(`
        SELECT
            d.id AS device_db_id,
            d.device_id,
            s.site_id
        FROM devices d
        INNER JOIN sites s ON s.id = d.site_id
        WHERE
            s.site_id = ?
            AND d.device_id = ?
            AND s.is_active = 1
            AND s.is_deleted = 0
            AND d.is_active = 1
        LIMIT 1
    `).get(siteId, deviceId);

    if (!device) {
        return {
            valid: false,
            message: "Site or device is not registered or is inactive."
        };
    }

    db.prepare(`
        UPDATE devices
        SET
            last_seen_at = ?,
            updated_at = CURRENT_TIMESTAMP
        WHERE id = ?
    `).run(new Date().toISOString(), device.device_db_id);

    return {
        valid: true,
        device
    };
}

module.exports = {
    validateSensorData,
    isValidISO8601,
    validateRegisteredDevice
};
