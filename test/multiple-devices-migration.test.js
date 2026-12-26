const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const Database = require("better-sqlite3");

test("multiple-device migration preserves devices and assignments and allows another device per site", () => {
    const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "aqi-device-migration-"));
    const databasePath = path.join(tempDir, "fixture.sqlite");
    try {
        const db = new Database(databasePath);
        db.pragma("foreign_keys = ON");
        db.exec(`
            CREATE TABLE sites (id INTEGER PRIMARY KEY, site_id TEXT NOT NULL UNIQUE, name TEXT NOT NULL, location TEXT, description TEXT, is_active INTEGER NOT NULL DEFAULT 1, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP);
            CREATE TABLE devices (id INTEGER PRIMARY KEY AUTOINCREMENT, device_id TEXT NOT NULL UNIQUE, site_id INTEGER NOT NULL UNIQUE, api_key_hash TEXT NOT NULL, is_active INTEGER NOT NULL DEFAULT 1, last_seen_at TEXT, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, FOREIGN KEY(site_id) REFERENCES sites(id) ON DELETE RESTRICT);
            CREATE TABLE users (id INTEGER PRIMARY KEY, role TEXT NOT NULL);
            CREATE TABLE user_devices (id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL UNIQUE, device_id INTEGER NOT NULL, FOREIGN KEY(user_id) REFERENCES users(id), FOREIGN KEY(device_id) REFERENCES devices(id));
            CREATE INDEX idx_devices_site ON devices(site_id);
            CREATE INDEX idx_devices_active ON devices(is_active);
            INSERT INTO sites (id,site_id,name) VALUES (1,'MIGRATION_SITE','Migration site');
            INSERT INTO users (id,role) VALUES (7,'operator');
            INSERT INTO devices (id,device_id,site_id,api_key_hash,last_seen_at) VALUES (11,'MIGRATION_DEVICE_1',1,'hash-preserved','2026-12-01T00:00:00.000Z');
            INSERT INTO user_devices (id,user_id,device_id) VALUES (21,7,11);
        `);
        db.close();

        const migration = spawnSync(process.execPath, ["scripts/migrations/003_multiple_devices_per_site.js"], {
            cwd: path.join(__dirname, ".."),
            env: { ...process.env, AQI_DATABASE_PATH: databasePath },
            encoding: "utf8"
        });
        assert.equal(migration.status, 0, migration.stderr || migration.stdout);

        const verify = new Database(databasePath);
        verify.pragma("foreign_keys = ON");
        const originalDevice = verify.prepare("SELECT * FROM devices WHERE id = 11").get();
        assert.equal(originalDevice.device_id, "MIGRATION_DEVICE_1");
        assert.equal(originalDevice.api_key_hash, "hash-preserved");
        assert.equal(verify.prepare("SELECT device_id FROM user_devices WHERE user_id = 7").get().device_id, 11);
        verify.prepare("INSERT INTO devices (device_id,site_id,api_key_hash) VALUES (?,?,?)").run("MIGRATION_DEVICE_2", 1, "second-hash");
        assert.equal(verify.prepare("SELECT COUNT(*) AS count FROM devices WHERE site_id = 1").get().count, 2);
        assert.deepEqual(verify.pragma("foreign_key_check"), []);
        verify.close();
    } finally {
        fs.rmSync(tempDir, { recursive: true, force: true });
    }
});
