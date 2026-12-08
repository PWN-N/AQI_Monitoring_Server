const fs = require("fs");
const path = require("path");

const { stringify } = require("csv-stringify/sync");
const { parse } = require("csv-parse/sync");

const DATA_DIR = path.join(__dirname, "../data/readings");

const LEGACY_CSV_FILE = path.join(
    DATA_DIR,
    "sensor_readings.csv"
);

const TIMEZONE = "Asia/Kolkata";

const MAX_CSV_FILES = 100;
const RETENTION_DAYS = 100;

const CSV_COLUMNS = [
    "site_id",
    "device_id",
    "timestamp",
    "aqi",
    "pm25",
    "pm10",
    "temperature",
    "humidity",
    "received_at"
];

// Get YYYY-MM-DD using Indian Standard Time.
function getReadingDate(timestamp) {
    const date = new Date(timestamp);

    if (Number.isNaN(date.getTime())) {
        throw new Error("Invalid reading timestamp");
    }

    return new Intl.DateTimeFormat("en-CA", {
        timeZone: TIMEZONE,
        year: "numeric",
        month: "2-digit",
        day: "2-digit"
    }).format(date);
}

// Validate date format and actual calendar date.
function validateDate(date) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
        throw new Error("Invalid date format. Expected YYYY-MM-DD.");
    }

    const parsed = new Date(`${date}T00:00:00Z`);

    if (
        Number.isNaN(parsed.getTime()) ||
        parsed.toISOString().slice(0, 10) !== date
    ) {
        throw new Error("Invalid calendar date.");
    }

    return date;
}

// Get daily CSV path.
function getDailyCsvPath(date) {
    validateDate(date);

    return path.join(DATA_DIR, `${date}.csv`);
}

// Initialize a daily CSV.
function initializeDailyCsv(date) {
    const filePath = getDailyCsvPath(date);

    if (!fs.existsSync(filePath)) {
        fs.writeFileSync(
            filePath,
            stringify([CSV_COLUMNS]),
            "utf8"
        );
    }

    return filePath;
}

// Convert CSV values into correctly typed readings.
function normalizeReading(record) {
    return {
        site_id: record.site_id,
        device_id: record.device_id,
        timestamp: record.timestamp,

        aqi: Number(record.aqi),
        pm25: Number(record.pm25),
        pm10: Number(record.pm10),

        temperature: Number(record.temperature),
        humidity: Number(record.humidity),

        received_at: record.received_at
    };
}

// Read and parse a CSV file.
function readCsvFile(filePath) {
    if (!fs.existsSync(filePath)) {
        return [];
    }

    const content = fs.readFileSync(filePath, "utf8");

    if (!content.trim()) {
        return [];
    }

    return parse(content, {
        columns: true,
        skip_empty_lines: true,
        trim: true
    });
}

// Migrate existing single CSV into daily files.
function migrateLegacyCsv() {
    if (!fs.existsSync(LEGACY_CSV_FILE)) {
        return;
    }

    const records = readCsvFile(LEGACY_CSV_FILE);

    for (const record of records) {
        if (!record.timestamp) continue;

        const date = getReadingDate(record.timestamp);
        const filePath = initializeDailyCsv(date);

        const row = CSV_COLUMNS.map(
            column => record[column] ?? ""
        );

        fs.appendFileSync(
            filePath,
            stringify([row]),
            "utf8"
        );
    }

    fs.unlinkSync(LEGACY_CSV_FILE);

    console.log("Legacy CSV migrated into daily files.");
}

// Get daily CSV files.
function getDailyCsvFiles() {
    return fs.readdirSync(DATA_DIR)
        .filter(file => /^\d{4}-\d{2}-\d{2}\.csv$/.test(file))
        .map(file => ({
            name: file,
            date: file.replace(".csv", ""),
            path: path.join(DATA_DIR, file)
        }))
        .sort((a, b) => a.date.localeCompare(b.date));
}

// Enforce both retention limits.
function enforceRetention() {
    const files = getDailyCsvFiles();

    const today = getReadingDate(new Date());

    const todayDate = new Date(`${today}T00:00:00Z`);

    todayDate.setUTCDate(
        todayDate.getUTCDate() - (RETENTION_DAYS - 1)
    );

    const cutoffDate = todayDate.toISOString().slice(0, 10);

    // Remove files outside the 100-day window.
    for (const file of files) {
        if (file.date < cutoffDate) {
            fs.unlinkSync(file.path);

            console.log("Expired CSV deleted:", file.name);
        }
    }

    // Enforce maximum file count.
    const remainingFiles = getDailyCsvFiles();

    while (remainingFiles.length > MAX_CSV_FILES) {
        const oldest = remainingFiles.shift();

        fs.unlinkSync(oldest.path);

        console.log("Oldest CSV deleted:", oldest.name);
    }
}

// Initialize CSV storage.
function initializeCsvStorage() {
    fs.mkdirSync(DATA_DIR, { recursive: true });

    migrateLegacyCsv();

    enforceRetention();
}

// Save a sensor reading.
function saveReading(reading) {
    if (!reading.timestamp) {
        throw new Error("Reading timestamp is required");
    }

    const date = getReadingDate(reading.timestamp);

    const filePath = initializeDailyCsv(date);

    const row = [
        reading.site_id,
        reading.device_id,
        reading.timestamp,
        reading.aqi,
        reading.pm25,
        reading.pm10,
        reading.temperature,
        reading.humidity,
        new Date().toISOString()
    ];

    fs.appendFileSync(
        filePath,
        stringify([row]),
        "utf8"
    );

    enforceRetention();

    return {
        success: true,
        file: filePath,
        date
    };
}

// Get readings for a selected date.
function getDailyReadings(date) {
    const filePath = getDailyCsvPath(date);

    const records = readCsvFile(filePath);

    return records.map(normalizeReading);
}

// Get available report dates.
function getAvailableReportDates() {
    return getDailyCsvFiles().map(file => file.date);
}

// Get all daily readings for CIDCO submission.
function getDailyReadingsForSubmission(date) {
    const validatedDate = validateDate(date);

    const readings = getDailyReadings(validatedDate);

    return readings.map(reading => ({
        site_id: reading.site_id,
        device_id: reading.device_id,
        timestamp: reading.timestamp,
        aqi: reading.aqi,
        pm25: reading.pm25,
        pm10: reading.pm10,
        temperature: reading.temperature,
        humidity: reading.humidity
    }));
}

module.exports = {
    initializeCsvStorage,
    saveReading,
    getDailyReadings,
    getAvailableReportDates,
    getDailyCsvPath,
    getDailyReadingsForSubmission,
    enforceRetention
};