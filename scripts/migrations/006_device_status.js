const db = require("../../src/auth/database");

try {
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
        CREATE INDEX IF NOT EXISTS idx_device_status_site ON device_status(site_id);
    `);
    console.log("Device status migration completed.");
} catch (error) {
    console.error("Device status migration failed:", error.message);
    process.exitCode = 1;
} finally {
    db.close();
}
