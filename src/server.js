require("dotenv").config();
const { startMqttClient } = require("./mqttClient");
const { getQueueStats } = require("./submissionQueue");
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
} = require("./csvStorage");
const fs = require("fs");

const {
  initializeCsvStorage,
  saveReading
} = require("./csvStorage");
const {
  initializeDeduplication
} = require("./deduplication");
const {
  initializeQueue,
} = require("./submissionQueue");

const { validateSensorData } = require("./validation");
const express = require("express");
const path = require("path");

const app = express();
app.use(express.json());
initializeCsvStorage();
initializeDeduplication();
initializeQueue();
initializeSubmissionStatus();
recoverInterruptedSubmissions();

const DATA_DIR = path.join(__dirname, "..", "data");
const READINGS_DIR = path.join(DATA_DIR, "readings");
const LOGS_DIR = path.join(DATA_DIR, "logs");

// Create storage directories if they don't exist.
fs.mkdirSync(READINGS_DIR, { recursive: true });
fs.mkdirSync(LOGS_DIR, { recursive: true });

// Health-check endpoint.
app.get("/health", (req, res) => {
  res.json({
    status: "ok",
    service: "air-quality-server",
    timestamp: new Date().toISOString()
  });
});

// Basic API endpoint to inspect incoming readings.
// MQTT integration will be added separately.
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

// Get all available daily report dates
app.get("/api/reports/dates", (req, res) => {
  try {
    const dates = getAvailableReportDates();

    res.json({
      success: true,
      dates,
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: error.message,
    });
  }
});


// Preview readings for a particular date
app.get("/api/readings/daily", (req, res) => {
  try {
    const { date } = req.query;

    if (!date || !/^\d{4}-\d{2}-\d{2}$/.test(date)) {
      return res.status(400).json({
        success: false,
        message: "Provide a valid date in YYYY-MM-DD format.",
      });
    }

    const readings = getDailyReadings(date);

    res.json({
      success: true,
      date,
      totalReadings: readings.length,
      readings,
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: error.message,
    });
  }
});


// Download a daily CSV report
app.get("/api/readings/export", (req, res) => {
  try {
    const { date } = req.query;

    if (!date || !/^\d{4}-\d{2}-\d{2}$/.test(date)) {
      return res.status(400).json({
        success: false,
        message: "Provide a valid date in YYYY-MM-DD format.",
      });
    }

    const filePath = getDailyCsvPath(date);

    if (!fs.existsSync(filePath)) {
      return res.status(404).json({
        success: false,
        message: "No CSV report found for this date.",
      });
    }

    res.download(filePath, `${date}.csv`);
  } catch (error) {
    res.status(500).json({
      success: false,
      message: error.message,
    });
  }
});

// Manually submit a daily CSV to CIDCO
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


// Get submission statistics for a date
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


// Get individual submission statuses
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


const PORT = process.env.PORT || 3000;

app.listen(PORT, () => {
  console.log(`Server running at http://localhost:${PORT}`);

  startMqttClient();
  startCidcoScheduler();
});