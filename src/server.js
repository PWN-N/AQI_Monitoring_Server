
require("dotenv").config();

const express = require("express");
const path = require("path");
const fs = require("fs");

const cookieParser = require("cookie-parser");
const helmet = require("helmet");
const rateLimit = require("express-rate-limit");

// ======================================
// AUTHENTICATION & AUTHORIZATION
// ======================================

const authRoutes = require("./auth/authRoutes");
const userRoutes = require("./auth/userRoutes");
const siteRoutes = require("./sites/siteRoutes");
const deviceRoutes = require("./devices/deviceRoutes");
const calibrationRoutes = require("./calibration/calibrationRoutes");
const otaRoutes = require("./ota/otaRoutes");

const {
    authenticateUser,
    authorizeRoles
} = require("./auth/authMiddleware");

// ======================================
// EXISTING PROJECT MODULES
// ======================================

const { startMqttClient } = require("./mqttClient");

const {
    addClient
} = require("./liveUpdates");

const {
    getQueueStats,
    initializeQueue
} = require("./submissionQueue");

const { startCidcoScheduler } = require("./cidcoScheduler");

const {
    initializeSubmissionStatus,
    submitDailyCsv,
    getDailySubmissionStats,
    readSubmissionStatus,
    recoverInterruptedSubmissions
} = require("./csvSubmissionService");

const {
    getDailyReadings,
    getAvailableReportDates,
    getDailyCsvPath,
    initializeCsvStorage,
    saveReading
} = require("./csvStorage");

const {
    initializeDeduplication
} = require("./deduplication");

const { validateSensorData } = require("./validation");
const { requireScopedAccess } = require("./auth/accessControl");

// ======================================
// EXPRESS CONFIGURATION
// ======================================

const app = express();

app.set("trust proxy", 1);

app.use(helmet());

app.use(express.json({
    limit: "100kb"
}));

app.use(cookieParser());

// ======================================
// AUTHENTICATION CONFIGURATION
// ======================================

// Validate origin for state-changing API requests.

function validateRequestOrigin(req, res, next) {

    const origin = req.get("origin");

    if (!origin) {
        return res.status(403).json({
            success: false,
            message: "Request origin is required."
        });
    }

    const isProduction = process.env.NODE_ENV === "production";

    // Explicit development origins.
    const developmentOrigins = [
        "http://localhost:5173",
        "http://127.0.0.1:5173"
    ];

    // Additional origins can be configured through environment variables.
    const configuredOrigins = (
        process.env.ALLOWED_ORIGINS || ""
    )
        .split(",")
        .map(value => value.trim())
        .filter(Boolean);

    const forwardedProto = req.get("x-forwarded-proto");

    const protocol = forwardedProto
        ? forwardedProto.split(",")[0].trim()
        : req.protocol;

    const expectedOrigin = `${protocol}://${req.get("host")}`;

    const allowedOrigins = [
        expectedOrigin,
        ...configuredOrigins
    ];

    // Allow Vite frontend only outside production.
    if (!isProduction) {
        allowedOrigins.push(...developmentOrigins);
    }

    if (!allowedOrigins.includes(origin)) {
        return res.status(403).json({
            success: false,
            message: "Invalid request origin."
        });
    }

    next();
}

// ======================================
// LOGIN RATE LIMITER
// ======================================

const loginLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 10,
    standardHeaders: "draft-8",
    legacyHeaders: false,

    message: {
        success: false,
        message: "Too many login attempts. Try again later."
    }
});

// ======================================
// API REQUEST PROTECTION
// ======================================

// Validate origin for POST, PUT, PATCH and DELETE requests.

app.use("/api", (req, res, next) => {

    const safeMethods = ["GET", "HEAD", "OPTIONS"];

    if (safeMethods.includes(req.method)) {
        return next();
    }

    return validateRequestOrigin(req, res, next);
});

// ======================================
// AUTHENTICATION ROUTES
// ======================================

// Login rate limiter.

app.use("/api/auth/login", loginLimiter);
app.use("/api/auth/viewer", loginLimiter);

// Login, logout and current user.

app.use("/api/auth", authRoutes);
app.use("/api/sites", siteRoutes);
app.use("/api/devices", deviceRoutes);
app.use("/api/calibration", calibrationRoutes);
app.use("/api/ota", otaRoutes);

// ======================================
// USER MANAGEMENT ROUTES
// ======================================

// All user-management routes have their own:
// 1. authenticateUser
// 2. authorizeRoles("admin")

app.use("/api/users", userRoutes);

// ======================================
// GLOBAL AUTHENTICATION
// ======================================

// Every remaining API endpoint requires authentication.

app.use("/api", authenticateUser);

// ======================================
// LIVE SENSOR READING STREAM (SSE)
// ======================================

// Admin, operator and viewer.
// Uses the existing authenticated HTTP-only cookie.

app.get("/api/readings/stream", (req, res) => {

    addClient(req, res);

});

// ======================================
// HEALTH CHECK
// ======================================

// Public endpoint for Docker health checks.

app.get("/health", (req, res) => {

    res.json({
        status: "ok",
        service: "air-quality-server",
        timestamp: new Date().toISOString()
    });

});

// ======================================
// SENSOR READING TEST
// ======================================

// Admin only.

app.post(
    "/api/readings/test",
    authorizeRoles("admin"),
    (req, res) => {

        const result = validateSensorData(req.body);

        if (!result.valid) {
            return res.status(400).json({
                success: false,
                message: "Sensor data validation failed",
                errors: result.errors
            });
        }

        try {

            const storageResult = saveReading(req.body);

            console.log("Sensor reading saved to CSV:", { site_id: req.body.site_id, device_id: req.body.device_id });

            return res.status(201).json({
                success: true,
                message: "Sensor reading validated and saved successfully",
                storage: "CSV",
                file: storageResult.file,
                data: req.body
            });

        } catch (error) {

            console.error("CSV storage error:", error.message);

            return res.status(500).json({
                success: false,
                message: "Failed to save sensor reading"
            });

        }

    }
);

// ======================================
// QUEUE STATISTICS
// ======================================

// Admin, operator and viewer.

app.get("/api/queue/stats", authorizeRoles("admin"), (req, res) => {

    try {

        const stats = getQueueStats();

        res.status(200).json({
            success: true,
            queue: stats
        });

    } catch (error) {

        console.error("Queue statistics error:", error.message);

        res.status(500).json({
            success: false,
            message: "Unable to retrieve queue statistics."
        });

    }

});

// ======================================
// AVAILABLE REPORT DATES
// ======================================

// Admin, operator and viewer.

app.get("/api/reports/dates", requireScopedAccess(), (req, res) => {

    try {

        const dates = req.user.role === "admin"
            ? getAvailableReportDates(req.access.requestedSiteId)
            : (req.access.requestedSiteId
                ? getAvailableReportDates(req.access.requestedSiteId)
                : req.access.siteIds.flatMap(siteId => getAvailableReportDates(siteId)).filter((date, index, all) => all.indexOf(date) === index).sort());

        res.json({
            success: true,
            dates
        });

    } catch (error) {

        console.error("Report dates error:", error.message);

        res.status(500).json({
            success: false,
            message: "Unable to retrieve report dates."
        });

    }

});

// ======================================
// DAILY READINGS
// ======================================

// Admin, operator and viewer.

app.get("/api/readings/daily", requireScopedAccess(), (req, res) => {

    try {

        const { date } = req.query;

        if (!date || !/^\d{4}-\d{2}-\d{2}$/.test(date)) {
            return res.status(400).json({
                success: false,
                message: "Provide a valid date in YYYY-MM-DD format."
            });
        }

        const siteId = req.access.requestedSiteId;
        if (req.user.role === "viewer" && req.access.siteIds.length > 1 && !req.query.site_id) {
            return res.status(400).json({ success: false, message: "Select an authorized site_id." });
        }
        const readings = siteId ? getDailyReadings(date, siteId) : getDailyReadings(date);
        const scopedReadings = req.user.role === "operator"
            ? readings.filter(reading => req.access.deviceIds.includes(reading.device_id))
            : readings;

        res.json({
            success: true,
            date,
            totalReadings: scopedReadings.length,
            readings: scopedReadings
        });

    } catch (error) {

        console.error("Daily readings error:", error.message);

        res.status(500).json({
            success: false,
            message: "Unable to retrieve daily readings."
        });

    }

});

// ======================================
// CSV EXPORT
// ======================================

// Admin and operator only.

app.get(
    "/api/readings/export",
    requireScopedAccess({ allowViewer: false }),
    (req, res) => {
        try {
            const { date } = req.query;
            const site_id = req.access.requestedSiteId;

            if (!date || !/^\d{4}-\d{2}-\d{2}$/.test(date)) {
                return res.status(400).json({
                    success: false,
                    message: "Provide a valid date in YYYY-MM-DD format."
                });
            }

            const filePath = getDailyCsvPath(date, site_id || null);

            if (!fs.existsSync(filePath)) {
                return res.status(404).json({
                    success: false,
                    message: "No CSV report found for this date."
                });
            }

            const filename = site_id
                ? `${date}-${site_id}.csv`
                : `${date}-all-sites.csv`;

            res.download(filePath, filename);

        } catch (error) {
            console.error("CSV export error:", error.message);

            res.status(500).json({
                success: false,
                message: "Unable to export CSV report."
            });
        }
    }
);

// ======================================
// MANUAL CIDCO SUBMISSION
// ======================================

// Admin and operator only.

app.post(
    "/api/cidco/submit",
    requireScopedAccess({ allowViewer: false }),
    async (req, res) => {

        try {

            const { date } = req.body;
            const siteId = req.access.requestedSiteId;

            if (!date) {
                return res.status(400).json({
                    success: false,
                    message: "Report date is required."
                });
            }

            const result = await submitDailyCsv(date, siteId);

            res.status(result.success ? 200 : 400).json(result);

        } catch (error) {

            console.error("CIDCO submission error:", error.message);

            res.status(500).json({
                success: false,
                message: "Unable to submit report to CIDCO."
            });

        }

    }
);

// ======================================
// CIDCO STATISTICS
// ======================================

// Admin, operator and viewer.

app.get("/api/cidco/stats", requireScopedAccess(), (req, res) => {

    try {

        const { date } = req.query;

        if (!date) {
            return res.status(400).json({
                success: false,
                message: "Report date is required."
            });
        }

        const scope = req.access;
        const siteFilter = req.user.role === "admin" ? scope.requestedSiteId : (req.query.site_id ? scope.requestedSiteId : scope.siteIds);
        const stats = getDailySubmissionStats(date, siteFilter);

        res.json({
            success: true,
            date,
            stats
        });

    } catch (error) {

        console.error("CIDCO statistics error:", error.message);

        res.status(500).json({
            success: false,
            message: "Unable to retrieve CIDCO statistics."
        });

    }

});

// ======================================
// CIDCO SUBMISSION STATUS
// ======================================

// Admin, operator and viewer.

app.get("/api/cidco/status", requireScopedAccess(), (req, res) => {

    try {

        const { date } = req.query;

        let records = readSubmissionStatus();

        if (date) {
            records = records.filter(
                record => record.date === date
            );
        }

        if (req.user.role !== "admin") {
            records = records.filter(record => (req.query.site_id ? [req.access.requestedSiteId] : req.access.siteIds).includes(record.siteId));
        } else if (req.access.requestedSiteId) {
            records = records.filter(record => record.siteId === req.access.requestedSiteId);
        }

        records = records.map(record => ({
            date: record.date,
            siteId: record.siteId,
            deviceId: record.deviceId,
            timestamp: record.timestamp,
            status: record.status,
            attempts: record.attempts,
            submittedAt: record.submittedAt,
            updatedAt: record.updatedAt,
            lastErrorStatus: record.lastErrorStatus
        }));

        res.json({
            success: true,
            total: records.length,
            records
        });

    } catch (error) {

        console.error("CIDCO status error:", error.message);

        res.status(500).json({
            success: false,
            message: "Unable to retrieve CIDCO submission status."
        });

    }

});

// ======================================
// SERVER STARTUP
// ======================================

const PORT = process.env.PORT || 3000;

if (require.main === module) {
    const DATA_DIR = process.env.AQI_DATA_DIR || path.join(__dirname, "..", "data");
    const READINGS_DIR = process.env.AQI_READINGS_DIR || path.join(DATA_DIR, "readings");
    const LOGS_DIR = path.join(DATA_DIR, "logs");

    initializeCsvStorage();
    initializeDeduplication();
    initializeQueue();
    initializeSubmissionStatus();
    recoverInterruptedSubmissions();

    const otaRefreshTimer = setInterval(() => {
        require("./ota/otaService").refreshPublishedOtaCommands()
            .catch(error => console.error("[OTA] Expiring command refresh failed:", error.message));
    }, 60 * 1000);
    otaRefreshTimer.unref();

    fs.mkdirSync(READINGS_DIR, { recursive: true });
    fs.mkdirSync(LOGS_DIR, { recursive: true });

    app.listen(PORT, () => {

        console.log(`Server running at http://localhost:${PORT}`);

        console.log("Authentication enabled.");
        console.log("User management routes enabled.");
        console.log("Role-based access control enabled.");
        console.log("Live sensor reading stream enabled.");

        startMqttClient();

        startCidcoScheduler();

    });
}

module.exports = app;
