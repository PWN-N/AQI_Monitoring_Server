const db = require("../../src/auth/database");

try {
    const columns = db.prepare("PRAGMA table_info(sites)").all();
    if (!columns.some(column => column.name === "description")) {
        db.exec("ALTER TABLE sites ADD COLUMN description TEXT");
    }
    console.log("Site description migration completed.");
} catch (error) {
    console.error("Site description migration failed:", error.message);
    process.exitCode = 1;
} finally {
    db.close();
}
