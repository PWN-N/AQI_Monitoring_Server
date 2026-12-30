const Database = require("better-sqlite3");
const path = require("path");
const fs = require("fs");

const DATA_DIR = process.env.AQI_DATA_DIR || path.join(__dirname, "../../data");
const DATABASE_PATH = process.env.AQI_DATABASE_PATH || path.join(DATA_DIR, "auth.sqlite");

// Ensure data directory exists
fs.mkdirSync(path.dirname(DATABASE_PATH), { recursive: true });

// Create database
const db = new Database(
    DATABASE_PATH
);

// Enable foreign keys
db.pragma("foreign_keys = ON");

// Durable sensor history and device workflow tables live beside the existing
// identity/site database. CREATE IF NOT EXISTS keeps upgrades safe for the
// persistent Docker volume and is also mirrored by migration 005.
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

// Create users table
db.exec(`
    CREATE TABLE IF NOT EXISTS users (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        name TEXT NOT NULL,
        email TEXT NOT NULL UNIQUE,
        password_hash TEXT NOT NULL,

        role TEXT NOT NULL DEFAULT 'viewer'
            CHECK(role IN ('admin', 'operator', 'viewer')),

        is_active INTEGER NOT NULL DEFAULT 1
            CHECK(is_active IN (0, 1)),

        created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );
`);

module.exports = db;
