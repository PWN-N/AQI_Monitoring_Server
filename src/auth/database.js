const Database = require("better-sqlite3");
const path = require("path");
const fs = require("fs");

const DATA_DIR = path.join(__dirname, "../../data");

// Ensure data directory exists
fs.mkdirSync(DATA_DIR, { recursive: true });

// Create database
const db = new Database(
    path.join(DATA_DIR, "auth.sqlite")
);

// Enable foreign keys
db.pragma("foreign_keys = ON");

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