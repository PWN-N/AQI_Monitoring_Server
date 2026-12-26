const db = require("../../src/auth/database");

try {
    const tableSql = db.prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'devices'").get()?.sql || "";
    const hasSiteUniqueConstraint = /site_id\s+INTEGER\s+NOT\s+NULL\s+UNIQUE/i.test(tableSql);

    if (hasSiteUniqueConstraint) {
        db.pragma("foreign_keys = OFF");
        const migrate = db.transaction(() => {
            db.exec(`
                CREATE TABLE devices_new (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    device_id TEXT NOT NULL UNIQUE,
                    site_id INTEGER NOT NULL,
                    api_key_hash TEXT NOT NULL,
                    is_active INTEGER NOT NULL DEFAULT 1 CHECK(is_active IN (0, 1)),
                    last_seen_at TEXT,
                    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
                    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
                    FOREIGN KEY (site_id) REFERENCES sites(id) ON DELETE RESTRICT
                );

                INSERT INTO devices_new (id, device_id, site_id, api_key_hash, is_active, last_seen_at, created_at, updated_at)
                SELECT id, device_id, site_id, api_key_hash, is_active, last_seen_at, created_at, updated_at
                FROM devices;

                DROP TABLE devices;
                ALTER TABLE devices_new RENAME TO devices;
                CREATE INDEX IF NOT EXISTS idx_devices_site ON devices(site_id);
                CREATE INDEX IF NOT EXISTS idx_devices_active ON devices(is_active);
            `);
        });
        migrate();
        db.pragma("foreign_keys = ON");
    }

    const foreignKeyErrors = db.pragma("foreign_key_check");
    if (foreignKeyErrors.length > 0) {
        throw new Error("Foreign key validation failed after device migration.");
    }
    console.log("Multiple devices per site migration completed.");
} catch (error) {
    console.error("Multiple devices per site migration failed:", error.message);
    process.exitCode = 1;
} finally {
    db.close();
}
