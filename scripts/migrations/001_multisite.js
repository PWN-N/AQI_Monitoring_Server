
const db = require("../../src/auth/database");

const migrate = db.transaction(() => {
    // 1. Construction sites
    db.exec(`
        CREATE TABLE IF NOT EXISTS sites (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            site_id TEXT NOT NULL UNIQUE,
            name TEXT NOT NULL,
            location TEXT,
            description TEXT,
            is_active INTEGER NOT NULL DEFAULT 1
                CHECK(is_active IN (0, 1)),
            is_deleted INTEGER NOT NULL DEFAULT 0
                CHECK(is_deleted IN (0, 1)),
            created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
            updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
        );

        CREATE INDEX IF NOT EXISTS idx_sites_active
        ON sites(is_active);
    `);

    // 2. One ESP device per site
    db.exec(`
        CREATE TABLE IF NOT EXISTS devices (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            device_id TEXT NOT NULL UNIQUE,
            site_id INTEGER NOT NULL,
            api_key_hash TEXT NOT NULL,
            is_active INTEGER NOT NULL DEFAULT 1
                CHECK(is_active IN (0, 1)),
            last_seen_at TEXT,
            created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
            updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,

            FOREIGN KEY (site_id)
                REFERENCES sites(id)
                ON DELETE RESTRICT
        );

        CREATE INDEX IF NOT EXISTS idx_devices_site
        ON devices(site_id);

        CREATE INDEX IF NOT EXISTS idx_devices_active
        ON devices(is_active);
    `);

    // 3. CIDCO credentials for each site
    db.exec(`
        CREATE TABLE IF NOT EXISTS site_credentials (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            site_id INTEGER NOT NULL UNIQUE,

            cidco_api_url TEXT,
            public_site_id TEXT,

            cidco_api_key_encrypted TEXT,
            cidco_api_key_iv TEXT,
            cidco_api_key_auth_tag TEXT,

            created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
            updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,

            FOREIGN KEY (site_id)
                REFERENCES sites(id)
                ON DELETE RESTRICT
        );
    `);

    // 4. Operator-to-device assignments
    // One operator can belong to only one device.
    // Multiple operators can belong to the same device.
    db.exec(`
        CREATE TABLE IF NOT EXISTS user_devices (
            id INTEGER PRIMARY KEY AUTOINCREMENT,

            user_id INTEGER NOT NULL UNIQUE,
            device_id INTEGER NOT NULL,

            created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,

            UNIQUE(user_id, device_id),

            FOREIGN KEY (user_id)
                REFERENCES users(id)
                ON DELETE CASCADE,

            FOREIGN KEY (device_id)
                REFERENCES devices(id)
                ON DELETE RESTRICT
        );

        CREATE INDEX IF NOT EXISTS idx_user_devices_device
        ON user_devices(device_id);
    `);

    // Only users with the operator role can be assigned.
    db.exec(`
        CREATE TRIGGER IF NOT EXISTS validate_operator_assignment
        BEFORE INSERT ON user_devices
        FOR EACH ROW
        WHEN (
            SELECT role FROM users WHERE id = NEW.user_id
        ) IS NOT 'operator'
        BEGIN
            SELECT RAISE(ABORT, 'Only operators can be assigned to devices');
        END;
    `);

    db.exec(`
        CREATE TRIGGER IF NOT EXISTS validate_operator_assignment_update
        BEFORE UPDATE OF user_id ON user_devices
        FOR EACH ROW
        WHEN (
            SELECT role FROM users WHERE id = NEW.user_id
        ) IS NOT 'operator'
        BEGIN
            SELECT RAISE(ABORT, 'Only operators can be assigned to devices');
        END;
    `);

    // 5. Independent settings for each site
    db.exec(`
        CREATE TABLE IF NOT EXISTS site_settings (
            id INTEGER PRIMARY KEY AUTOINCREMENT,

            site_id INTEGER NOT NULL UNIQUE,

            auto_submission INTEGER NOT NULL DEFAULT 0
                CHECK(auto_submission IN (0, 1)),

            submission_time TEXT NOT NULL DEFAULT '00:15',
            timezone TEXT NOT NULL DEFAULT 'Asia/Kolkata',

            created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
            updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,

            FOREIGN KEY (site_id)
                REFERENCES sites(id)
                ON DELETE RESTRICT
        );
    `);
});

try {
    migrate();

    const tables = db.prepare(`
        SELECT name
        FROM sqlite_master
        WHERE type = 'table'
        ORDER BY name
    `).all();

    const userCount = db.prepare(`
        SELECT COUNT(*) AS total FROM users
    `).get();

    console.log("\nMulti-site database migration completed.");
    console.log("\nDatabase tables:");

    tables.forEach(table => console.log(`- ${table.name}`));

    console.log(`\nExisting users preserved: ${userCount.total}`);

} catch (error) {
    console.error("Database migration failed:", error.message);
    process.exitCode = 1;
} finally {
    db.close();
}
