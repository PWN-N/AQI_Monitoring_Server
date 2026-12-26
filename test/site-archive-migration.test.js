const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const Database = require("better-sqlite3");

test("site archive migration preserves existing sites and defaults them to active records", () => {
    const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "aqi-site-archive-migration-"));
    const databasePath = path.join(tempDir, "fixture.sqlite");
    try {
        const db = new Database(databasePath);
        db.exec(`
            CREATE TABLE sites (
                id INTEGER PRIMARY KEY,
                site_id TEXT NOT NULL UNIQUE,
                name TEXT NOT NULL,
                is_active INTEGER NOT NULL DEFAULT 1,
                created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
                updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
            );
            INSERT INTO sites (id, site_id, name, is_active)
            VALUES (1, 'ARCHIVE_MIGRATION_SITE', 'Existing site', 1);
        `);
        db.close();

        const migrationArgs = ["scripts/migrations/004_site_archive.js"];
        const firstRun = spawnSync(process.execPath, migrationArgs, {
            cwd: path.join(__dirname, ".."),
            env: { ...process.env, AQI_DATABASE_PATH: databasePath },
            encoding: "utf8"
        });
        assert.equal(firstRun.status, 0, firstRun.stderr || firstRun.stdout);
        const secondRun = spawnSync(process.execPath, migrationArgs, {
            cwd: path.join(__dirname, ".."),
            env: { ...process.env, AQI_DATABASE_PATH: databasePath },
            encoding: "utf8"
        });
        assert.equal(secondRun.status, 0, secondRun.stderr || secondRun.stdout);

        const verify = new Database(databasePath);
        assert.equal(verify.prepare("SELECT is_deleted FROM sites WHERE id = 1").get().is_deleted, 0);
        assert.equal(verify.prepare("SELECT COUNT(*) AS count FROM sites").get().count, 1);
        assert.deepEqual(verify.pragma("foreign_key_check"), []);
        verify.close();
    } finally {
        fs.rmSync(tempDir, { recursive: true, force: true });
    }
});
