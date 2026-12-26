const db = require("../../src/auth/database");

try {
    const columns = db.prepare("PRAGMA table_info(sites)").all();
    if (!columns.some(column => column.name === "is_deleted")) {
        db.exec(`
            ALTER TABLE sites
            ADD COLUMN is_deleted INTEGER NOT NULL DEFAULT 0
                CHECK(is_deleted IN (0, 1));
        `);
    }

    db.exec("CREATE INDEX IF NOT EXISTS idx_sites_deleted ON sites(is_deleted)");
    console.log("Site archive migration completed.");
} catch (error) {
    console.error("Site archive migration failed:", error.message);
    process.exitCode = 1;
} finally {
    db.close();
}
