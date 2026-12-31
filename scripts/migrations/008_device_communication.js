const db = require("../../src/auth/database");

try {
    require("../../src/devices/deviceCommunicationService").ensureCommunicationColumns();
    console.log("Device communication timestamp migration completed.");
} catch (error) {
    console.error("Device communication timestamp migration failed:", error.message);
    process.exitCode = 1;
} finally {
    db.close();
}
