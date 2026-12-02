require("dotenv").config();

const express = require("express");
const path = require("path");
const fs = require("fs");

const cookieParser = require("cookie-parser");
const helmet = require("helmet");
const rateLimit = require("express-rate-limit");

// Authentication
const authRoutes = require("./auth/authRoutes");

const {
    authenticateUser
} = require("./auth/authMiddleware");

// Existing project modules
const { startMqttClient } = require("./mqttClient");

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
// DATABASE INITIALIZATION
// ======================================

initializeCsvStorage();
initializeDeduplication();
initializeQueue();
initializeSubmissionStatus();
recoverInterruptedSubmissions();

const DATA_DIR = path.join(__dirname, "..", "data");

const READINGS_DIR = path.join(DATA_DIR, "readings");
const LOGS_DIR = path.join(DATA_DIR, "logs");

fs.mkdirSync(READINGS_DIR, { recursive: true });
fs.mkdirSync(LOGS_DIR, { recursive: true });


// ======================================
// AUTHENTICATION CONFIGURATION
// ======================================

// Protect against cross-origin state-changing requests.
function validateRequestOrigin(req, res, next) {

    const origin = req.get("origin");

    if (!origin) {
        return res.status(403).json({
            success: false,
            message: "Request origin is required."
        });
    }

    const forwardedProto = req.get("x-forwarded-proto");

    const protocol = forwardedProto
        ? forwardedProto.split(",")[0].trim()
        : req.protocol;

    const expectedOrigin = `${protocol}://${req.get("host")}`;

    if (origin !== expectedOrigin) {
        return res.status(403).json({
            success: false,
            message: "Invalid request origin."
        });
    }

    next();
}


// Rate limit login attempts.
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


// Validate origin on state-changing API requests.
app.use("/api", (req, res, next) => {

    const safeMethods = ["GET", "HEAD", "OPTIONS"];

    if (safeMethods.includes(req.method)) {
        return next();
    }

    return validateRequestOrigin(req, res, next);
});


// Public authentication endpoints.
app.use("/api/auth/login", loginLimiter);

app.use("/api/auth", authRoutes);


// ======================================
// AUTHENTICATION PROTECTION
// ======================================

// All remaining API endpoints require authentication.
app.use("/api", authenticateUser);


// ======================================
// HEALTH CHECK
// ======================================

// Keep health check public for Docker.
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

app.post("/api/readings/test", (req, res) => {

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

        console.log("Sensor reading saved to CSV:", req.body);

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

});


// ======================================
// QUEUE STATISTICS
// ======================================

app.get("/api/queue/stats", (req, res) => {

    try {

        const stats = getQueueStats();

        res.status(200).json({
            success: true,
            queue: stats
        });

    } catch (error) {

        res.status(500).json({
            success: false,
            message: error.message
        });

    }

});


// ======================================
// AVAILABLE REPORT DATES
// ======================================

app.get("/api/reports/dates", (req, res) => {

    try {

        const dates = getAvailableReportDates();

        res.json({
            success: true,
            dates
        });

    } catch (error) {

        res.status(500).json({
            success: false,
            message: error.message
        });

    }

});


// ======================================
// DAILY READINGS
// ======================================

app.get("/api/readings/daily", (req, res) => {

    try {

        const { date } = req.query;

        if (!date || !/^\d{4}-\d{2}-\d{2}$/.test(date)) {
            return res.status(400).json({
                success: false,
                message: "Provide a valid date in YYYY-MM-DD format."
            });
        }

        const readings = getDailyReadings(date);

        res.json({
            success: true,
            date,
            totalReadings: readings.length,
            readings
        });

    } catch (error) {

        res.status(500).json({
            success: false,
            message: error.message
        });

    }

});


// ======================================
// CSV EXPORT
// ======================================

app.get("/api/readings/export", (req, res) => {

    try {

        const { date } = req.query;

        if (!date || !/^\d{4}-\d{2}-\d{2}$/.test(date)) {
            return res.status(400).json({
                success: false,
                message: "Provide a valid date in YYYY-MM-DD format."
            });
        }

        const filePath = getDailyCsvPath(date);

        if (!fs.existsSync(filePath)) {
            return res.status(404).json({
                success: false,
                message: "No CSV report found for this date."
            });
        }

        res.download(filePath, `${date}.csv`);

    } catch (error) {

        res.status(500).json({
            success: false,
            message: error.message
        });

    }

});


// ======================================
// MANUAL CIDCO SUBMISSION
// ======================================

app.post("/api/cidco/submit", async (req, res) => {

    try {

        const { date } = req.body;

        if (!date) {
            return res.status(400).json({
                success: false,
                message: "Report date is required."
            });
        }

        const result = await submitDailyCsv(date);

        res.status(result.success ? 200 : 400).json(result);

    } catch (error) {

        res.status(500).json({
            success: false,
            message: error.message
        });

    }

});


// ======================================
// CIDCO STATISTICS
// ======================================

app.get("/api/cidco/stats", (req, res) => {

    try {

        const { date } = req.query;

        if (!date) {
            return res.status(400).json({
                success: false,
                message: "Report date is required."
            });
        }

        const stats = getDailySubmissionStats(date);

        res.json({
            success: true,
            date,
            stats
        });

    } catch (error) {

        res.status(500).json({
            success: false,
            message: error.message
        });

    }

});


// ======================================
// CIDCO SUBMISSION STATUS
// ======================================

app.get("/api/cidco/status", (req, res) => {

    try {

        const { date } = req.query;

        let records = readSubmissionStatus();

        if (date) {
            records = records.filter(
                record => record.date === date
            );
        }

        res.json({
            success: true,
            total: records.length,
            records
        });

    } catch (error) {

        res.status(500).json({
            success: false,
            message: error.message
        });

    }

});


// ======================================
// SERVER STARTUP
// ======================================

const PORT = process.env.PORT || 3000;

app.listen(PORT, () => {

    console.log(`Server running at http://localhost:${PORT}`);

    startMqttClient();

    startCidcoScheduler();

});