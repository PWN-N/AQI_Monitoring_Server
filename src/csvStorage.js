
const fs = require("fs");
const path = require("path");

const { stringify } = require("csv-stringify/sync");
const { parse } = require("csv-parse/sync");
const db = require("./auth/database");

const DATA_DIR = process.env.AQI_READINGS_DIR || path.join(__dirname, "../data/readings");
const SITES_DIR = path.join(DATA_DIR, "sites");
const LEGACY_BACKUP_DIR = path.join(DATA_DIR, "legacy-backup");
const EXPORTS_DIR = path.join(DATA_DIR, "exports");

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
    "received_at",
    "SITE",
    "LONGITUDE",
    "LATITUDE",
    "pm25_raw",
    "pm10_raw",
    "calibration_version"
];
const LEGACY_INTERMEDIATE_CSV_COLUMNS = [
    ...CSV_COLUMNS.slice(0, 8),
    "SITE",
    "LONGITUDE",
    "LATITUDE",
    "received_at"
];

function validateSiteId(siteId) {
    if (
        typeof siteId !== "string" ||
        !/^[A-Za-z0-9_-]{1,100}$/.test(siteId)
    ) {
        throw new Error("Invalid site_id.");
    }

    return siteId;
}

function getReadingDate(timestamp) {
    const date = new Date(timestamp);

    if (Number.isNaN(date.getTime())) {
        throw new Error("Invalid reading timestamp.");
    }

    return new Intl.DateTimeFormat("en-CA", {
        timeZone: TIMEZONE,
        year: "numeric",
        month: "2-digit",
        day: "2-digit"
    }).format(date);
}

function validateDate(date) {
    if (
        typeof date !== "string" ||
        !/^\d{4}-\d{2}-\d{2}$/.test(date)
    ) {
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

function getSiteDirectory(siteId) {
    return path.join(SITES_DIR, validateSiteId(siteId));
}

function getSiteDailyCsvPath(date, siteId) {
    validateDate(date);

    return path.join(
        getSiteDirectory(siteId),
        `${date}.csv`
    );
}

function initializeSiteDailyCsv(date, siteId) {
    const directory = getSiteDirectory(siteId);

    fs.mkdirSync(directory, { recursive: true });

    const filePath = getSiteDailyCsvPath(date, siteId);

    if (!fs.existsSync(filePath)) {
        fs.writeFileSync(
            filePath,
            stringify([CSV_COLUMNS]),
            "utf8"
        );
    }

    return filePath;
}

function normalizeReading(record) {
    return {
        site_id: record.site_id,
        device_id: record.device_id,
        timestamp: record.timestamp,
        aqi: record.aqi === "" || record.aqi == null ? null : Number(record.aqi),
        pm25: record.pm25 === "" || record.pm25 == null ? null : Number(record.pm25),
        pm10: record.pm10 === "" || record.pm10 == null ? null : Number(record.pm10),
        temperature: record.temperature === "" || record.temperature == null ? null : Number(record.temperature),
        humidity: record.humidity === "" || record.humidity == null ? null : Number(record.humidity),
        pm25_raw: record.pm25_raw === "" || record.pm25_raw == null ? null : Number(record.pm25_raw),
        pm10_raw: record.pm10_raw === "" || record.pm10_raw == null ? null : Number(record.pm10_raw),
        calibration_version: record.calibration_version === "" || record.calibration_version == null ? null : Number(record.calibration_version),
        SITE: record.SITE || null,
        LONGITUDE: record.LONGITUDE === "" || record.LONGITUDE == null ? null : Number(record.LONGITUDE),
        LATITUDE: record.LATITUDE === "" || record.LATITUDE == null ? null : Number(record.LATITUDE),
        received_at: record.received_at
    };
}

function isTimestamp(value) {
    return typeof value === "string" &&
        /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/.test(value);
}

function parseCsvContent(content) {
    if (!content.trim()) {
        return { records: [], needsNormalization: false };
    }

    const rows = parse(content, {
        relax_column_count: true,
        skip_empty_lines: true,
        trim: true
    });

    if (rows.length === 0) {
        return { records: [], needsNormalization: false };
    }

    const header = rows.shift().map(column => String(column));
    const missingColumns = CSV_COLUMNS.filter(column => !header.includes(column));
    const records = rows.map(row => {
        const record = {};

        header.forEach((column, index) => {
            if (CSV_COLUMNS.includes(column)) {
                record[column] = row[index] ?? "";
            }
        });

        // Older files have received_at as their ninth column. Some files were
        // appended using the intermediate 12-column order with metadata before
        // received_at despite retaining the old nine-column header.
        const hasOldHeader = header.length === 9 &&
            header.every((column, index) => column === CSV_COLUMNS[index]);
        const hasIntermediateHeader = header.length === LEGACY_INTERMEDIATE_CSV_COLUMNS.length &&
            header.every((column, index) => column === LEGACY_INTERMEDIATE_CSV_COLUMNS[index]);
        const hasIntermediateRow = hasOldHeader && row.length > 9 &&
            !isTimestamp(row[8]);

        if (hasIntermediateRow) {
            record.SITE = row[8] ?? "";
            record.LONGITUDE = row[9] ?? "";
            record.LATITUDE = row[10] ?? "";
            record.received_at = row[11] ?? "";
        } else if (hasIntermediateHeader && row.length === 9) {
            record.SITE = "";
            record.LONGITUDE = "";
            record.LATITUDE = "";
            record.received_at = row[8] ?? "";
        } else {
            row.slice(header.length).forEach((value, index) => {
                const column = missingColumns[index];
                if (column) record[column] = value;
            });
        }

        for (const column of CSV_COLUMNS) {
            record[column] ??= "";
        }

        return record;
    });

    return {
        records,
        needsNormalization: header.length !== CSV_COLUMNS.length ||
            header.some((column, index) => column !== CSV_COLUMNS[index]) ||
            rows.some(row => row.length !== CSV_COLUMNS.length)
    };
}

function readCsvFile(filePath) {
    if (!fs.existsSync(filePath)) {
        return [];
    }

    return parseCsvContent(fs.readFileSync(filePath, "utf8")).records;
}

function normalizeSiteDailyCsvFiles() {
    for (const file of getAllSiteCsvFiles()) {
        const content = fs.readFileSync(file.path, "utf8");
        const parsed = parseCsvContent(content);

        if (!parsed.needsNormalization) {
            continue;
        }

        const rows = parsed.records.map(record =>
            CSV_COLUMNS.map(column => record[column] ?? "")
        );
        const normalizedContent = stringify([CSV_COLUMNS, ...rows]);
        const temporaryPath = `${file.path}.normalizing`;

        fs.writeFileSync(temporaryPath, normalizedContent, "utf8");
        fs.renameSync(temporaryPath, file.path);
    }
}

function getSiteDirectories() {
    if (!fs.existsSync(SITES_DIR)) {
        return [];
    }

    return fs.readdirSync(SITES_DIR, { withFileTypes: true })
        .filter(entry => entry.isDirectory())
        .map(entry => entry.name)
        .filter(siteId => {
            try {
                validateSiteId(siteId);
                return true;
            } catch {
                return false;
            }
        });
}

function getSiteCsvFiles(siteId) {
    const directory = getSiteDirectory(siteId);

    if (!fs.existsSync(directory)) {
        return [];
    }

    return fs.readdirSync(directory)
        .filter(file => /^\d{4}-\d{2}-\d{2}\.csv$/.test(file))
        .map(file => ({
            name: file,
            date: file.slice(0, -4),
            site_id: siteId,
            path: path.join(directory, file)
        }))
        .sort((a, b) => a.date.localeCompare(b.date));
}

function getAllSiteCsvFiles() {
    return getSiteDirectories()
        .flatMap(siteId => getSiteCsvFiles(siteId));
}

// A stable representation prevents duplicate migration rows
// if migration is interrupted and run again.
function getRecordSignature(record) {
    return JSON.stringify(CSV_COLUMNS.map(column => record[column] ?? ""));
}

function migrateLegacyDailyCsvFiles() {
    const legacyFiles = fs.readdirSync(DATA_DIR)
        .filter(file => /^\d{4}-\d{2}-\d{2}\.csv$/.test(file));

    for (const file of legacyFiles) {
        const sourcePath = path.join(DATA_DIR, file);
        const records = readCsvFile(sourcePath);

        const recordsBySite = new Map();

        for (const record of records) {
            const siteId = /^[A-Za-z0-9_-]{1,100}$/.test(record.site_id || "")
                ? record.site_id
                : "UNASSIGNED";

            if (!recordsBySite.has(siteId)) {
                recordsBySite.set(siteId, []);
            }

            recordsBySite.get(siteId).push(record);
        }

        for (const [siteId, siteRecords] of recordsBySite.entries()) {
            const date = validateDate(file.slice(0, -4));
            const destinationPath = initializeSiteDailyCsv(date, siteId);

            const existingRecords = readCsvFile(destinationPath);
            const signatures = new Set(
                existingRecords.map(getRecordSignature)
            );

            const newRows = [];

            for (const record of siteRecords) {
                const normalized = CSV_COLUMNS.reduce((result, column) => {
                    result[column] = record[column] ?? "";
                    return result;
                }, {});

                const signature = getRecordSignature(normalized);

                if (signatures.has(signature)) {
                    continue;
                }

                signatures.add(signature);
                newRows.push(CSV_COLUMNS.map(column => normalized[column]));
            }

            if (newRows.length > 0) {
                fs.appendFileSync(
                    destinationPath,
                    stringify(newRows),
                    "utf8"
                );
            }
        }

        // Keep the original CSV as a backup after successful migration.
        const backupPath = path.join(LEGACY_BACKUP_DIR, file);

        if (fs.existsSync(backupPath)) {
            throw new Error(
                `Legacy backup already exists: ${backupPath}. Migration stopped to prevent overwriting it.`
            );
        }

        fs.renameSync(sourcePath, backupPath);

        console.log("Legacy CSV migrated:", file);
    }
}

function enforceSiteRetention(siteId) {
    const files = getSiteCsvFiles(siteId);

    const today = getReadingDate(new Date());
    const cutoff = new Date(`${today}T00:00:00Z`);

    cutoff.setUTCDate(
        cutoff.getUTCDate() - (RETENTION_DAYS - 1)
    );

    const cutoffDate = cutoff.toISOString().slice(0, 10);

    for (const file of files) {
        if (file.date < cutoffDate) {
            fs.unlinkSync(file.path);
            console.log("Expired site CSV deleted:", siteId, file.name);
        }
    }

    const remainingFiles = getSiteCsvFiles(siteId);

    while (remainingFiles.length > MAX_CSV_FILES) {
        const oldest = remainingFiles.shift();

        fs.unlinkSync(oldest.path);

        console.log("Oldest site CSV deleted:", siteId, oldest.name);
    }
}

function enforceRetention() {
    for (const siteId of getSiteDirectories()) {
        enforceSiteRetention(siteId);
    }
}

function initializeCsvStorage() {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    fs.mkdirSync(SITES_DIR, { recursive: true });
    fs.mkdirSync(LEGACY_BACKUP_DIR, { recursive: true });
    fs.mkdirSync(EXPORTS_DIR, { recursive: true });

    migrateLegacyDailyCsvFiles();
    normalizeSiteDailyCsvFiles();
    enforceRetention();

    console.log("Multi-site CSV storage initialized.");
}

function saveReading(reading) {
    if (!reading || typeof reading !== "object") {
        throw new Error("A valid reading object is required.");
    }

    const siteId = validateSiteId(reading.site_id);

    if (
        typeof reading.device_id !== "string" ||
        !reading.device_id.trim()
    ) {
        throw new Error("A valid device_id is required.");
    }

    const receivedAt = new Date().toISOString();
    const stored = db.prepare(`
        INSERT OR IGNORE INTO sensor_readings (
            site_id, device_id, timestamp, aqi, pm25, pm10,
            pm25_raw, pm10_raw, calibration_version, temperature, humidity,
            SITE, LONGITUDE, LATITUDE, received_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
        siteId, reading.device_id, reading.timestamp, reading.aqi ?? null,
        reading.pm25, reading.pm10, reading.pm25_raw ?? null,
        reading.pm10_raw ?? null, reading.calibration_version ?? null,
        reading.temperature ?? null, reading.humidity ?? null,
        reading.SITE ?? null, reading.LONGITUDE ?? null, reading.LATITUDE ?? null,
        receivedAt
    );
    const date = getReadingDate(reading.timestamp);
    const filePath = initializeSiteDailyCsv(date, siteId);

    const row = [
        siteId,
        reading.device_id,
        reading.timestamp,
        reading.aqi ?? "",
        reading.pm25,
        reading.pm10,
        reading.temperature ?? "",
        reading.humidity ?? "",
        receivedAt,
        reading.SITE ?? "",
        reading.LONGITUDE ?? "",
        reading.LATITUDE ?? "",
        reading.pm25_raw ?? "",
        reading.pm10_raw ?? "",
        reading.calibration_version ?? ""
    ];

    if (stored.changes === 0) {
        const csvHasReading = readCsvFile(filePath).some(record =>
            record.device_id === reading.device_id && record.timestamp === reading.timestamp
        );
        if (!csvHasReading) fs.appendFileSync(filePath, stringify([row]), "utf8");
        return { success: true, duplicate: true, file: filePath, date, site_id: siteId, received_at: receivedAt };
    }

    fs.appendFileSync(
        filePath,
        stringify([row]),
        "utf8"
    );

    enforceSiteRetention(siteId);

    return {
        success: true,
        file: filePath,
        date,
        site_id: siteId,
        received_at: receivedAt
    };
}

// Retrieve readings across all sites, or for one specified site.
function getDailyReadings(date, siteId = null) {
    const validatedDate = validateDate(date);

    const siteIds = siteId
        ? [validateSiteId(siteId)]
        : getSiteDirectories();

    const readings = [];

    for (const currentSiteId of siteIds) {
        const filePath = getSiteDailyCsvPath(
            validatedDate,
            currentSiteId
        );

        const records = readCsvFile(filePath);

        readings.push(
            ...records.map(normalizeReading)
        );
    }

    return readings.sort((a, b) =>
        a.timestamp.localeCompare(b.timestamp)
    );
}

function getAvailableReportDates(siteId = null) {
    const files = siteId
        ? getSiteCsvFiles(validateSiteId(siteId))
        : getAllSiteCsvFiles();

    return [...new Set(files.map(file => file.date))]
        .sort((a, b) => a.localeCompare(b));
}

// Generate a combined or site-specific CSV export.
function getDailyCsvPath(date, siteId = null) {
    const validatedDate = validateDate(date);

    const readings = getDailyReadings(validatedDate, siteId);

    const exportName = siteId
        ? `${validatedDate}-${validateSiteId(siteId)}.csv`
        : `${validatedDate}-all-sites.csv`;

    const exportPath = path.join(EXPORTS_DIR, exportName);

    const rows = readings.map(reading =>
        CSV_COLUMNS.map(column => reading[column] ?? "")
    );

    fs.writeFileSync(
        exportPath,
        stringify([CSV_COLUMNS, ...rows]),
        "utf8"
    );

    return exportPath;
}

function writeCsvAtomically(filePath, rows) {
    const temporaryPath = `${filePath}.deleting`;
    fs.writeFileSync(temporaryPath, stringify(rows), "utf8");
    fs.renameSync(temporaryPath, filePath);
}

// Remove only records and exported files belonging to one public site ID.
// Shared legacy backups and all-site exports are filtered to preserve other sites.
function removeSiteReadings(siteId) {
    const validatedSiteId = validateSiteId(siteId);
    const siteDirectory = getSiteDirectory(validatedSiteId);
    fs.rmSync(siteDirectory, { recursive: true, force: true });

    if (fs.existsSync(EXPORTS_DIR)) {
        for (const file of fs.readdirSync(EXPORTS_DIR)) {
            const match = file.match(/^(\d{4}-\d{2}-\d{2})-all-sites\.csv$/);
            const siteExport = file.match(/^(\d{4}-\d{2}-\d{2})-(.+)\.csv$/);
            if (match) {
                const exportPath = path.join(EXPORTS_DIR, file);
                const records = readCsvFile(exportPath)
                    .filter(record => record.site_id !== validatedSiteId);
                writeCsvAtomically(exportPath, [CSV_COLUMNS, ...records.map(record =>
                    CSV_COLUMNS.map(column => record[column] ?? "")
                )]);
            } else if (siteExport && siteExport[2] === validatedSiteId) {
                fs.rmSync(path.join(EXPORTS_DIR, file), { force: true });
            }
        }
    }

    if (fs.existsSync(LEGACY_BACKUP_DIR)) {
        for (const file of fs.readdirSync(LEGACY_BACKUP_DIR)) {
            if (!/^\d{4}-\d{2}-\d{2}\.csv$/.test(file)) continue;
            const backupPath = path.join(LEGACY_BACKUP_DIR, file);
            const records = readCsvFile(backupPath);
            const retained = records.filter(record => record.site_id !== validatedSiteId);
            if (retained.length === records.length) continue;
            if (retained.length === 0) {
                fs.rmSync(backupPath, { force: true });
            } else {
                writeCsvAtomically(backupPath, [CSV_COLUMNS, ...retained.map(record =>
                    CSV_COLUMNS.map(column => record[column] ?? "")
                )]);
            }
        }
    }
}

// Keep the existing CIDCO service interface compatible.
// Optional siteId allows site-specific submissions.
function getDailyReadingsForSubmission(date, siteId = null) {
    return getDailyReadings(date, siteId).map(reading => ({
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
    removeSiteReadings,
    enforceRetention
};
