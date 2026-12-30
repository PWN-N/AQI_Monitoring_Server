const db = require("../../src/auth/database");

try {
    db.exec(`
        CREATE TABLE IF NOT EXISTS sensor_readings (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            site_id TEXT,
            device_id TEXT NOT NULL,
            timestamp TEXT NOT NULL,
            aqi INTEGER,
            pm25 REAL,
            pm10 REAL,
            pm25_raw INTEGER,
            pm10_raw INTEGER,
            calibration_version INTEGER,
            temperature REAL,
            humidity REAL,
            SITE TEXT,
            LONGITUDE REAL,
            LATITUDE REAL,
            received_at TEXT NOT NULL,
            UNIQUE(device_id, timestamp)
        );
        CREATE INDEX IF NOT EXISTS idx_sensor_readings_site_timestamp
            ON sensor_readings(site_id, timestamp);
        CREATE INDEX IF NOT EXISTS idx_sensor_readings_device_timestamp
            ON sensor_readings(device_id, timestamp);
    `);
    console.log("Sensor reading history migration completed.");
} catch (error) {
    console.error("Sensor reading history migration failed:", error.message);
    process.exitCode = 1;
} finally {
    db.close();
}
