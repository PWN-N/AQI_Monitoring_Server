const db = require("../../src/auth/database");
try {
    require("../../src/calibration/calibrationService");
    require("../../src/calibration/calibrationPublisher");
    require("../../src/ota/otaService");
    console.log("Calibration and OTA migrations completed.");
} catch (error) {
    console.error("Calibration and OTA migration failed:", error.message);
    process.exitCode = 1;
} finally {
    db.close();
}
