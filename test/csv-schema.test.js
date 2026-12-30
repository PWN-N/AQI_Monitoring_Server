const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { stringify } = require("csv-stringify/sync");
const { parse } = require("csv-parse/sync");

const readingsDir = fs.mkdtempSync(path.join(os.tmpdir(), "aqi-csv-schema-"));
process.env.AQI_READINGS_DIR = readingsDir;
const databaseDir = fs.mkdtempSync(path.join(os.tmpdir(), "aqi-csv-db-"));
process.env.AQI_DATA_DIR = databaseDir;
process.env.AQI_DATABASE_PATH = path.join(databaseDir, "auth.sqlite");

const {
    getDailyReadings,
    initializeCsvStorage,
    saveReading
} = require("../src/csvStorage");
const db = require("../src/auth/database");

const DATE = "2026-12-27";
const HEADER = [
    "site_id", "device_id", "timestamp", "aqi", "pm25", "pm10",
    "temperature", "humidity", "received_at", "SITE", "LONGITUDE", "LATITUDE",
    "pm25_raw", "pm10_raw", "calibration_version"
];
const OLD_HEADER = [
    "site_id", "device_id", "timestamp", "aqi", "pm25", "pm10",
    "temperature", "humidity", "received_at"
];

function siteFile(siteId, date = DATE) {
    return path.join(readingsDir, "sites", siteId, `${date}.csv`);
}

test("new readings use the extended schema and quote site metadata", t => {
    t.after(() => fs.rmSync(readingsDir, { recursive: true, force: true }));
    initializeCsvStorage();

    const siteName = 'Construction Site, Phase "North"';
    saveReading({
        site_id: "CSV_NEW_SITE",
        device_id: "ESP32_NEW_SITE",
        timestamp: `${DATE}T09:00:00.000Z`,
        aqi: 121,
        pm25: 67,
        pm10: 76,
        temperature: 23.75,
        humidity: 48.72,
        pm25_raw: 70,
        pm10_raw: 80,
        calibration_version: 2,
        SITE: siteName,
        LONGITUDE: 72.8777,
        LATITUDE: 19.076
    });

    const rows = parse(fs.readFileSync(siteFile("CSV_NEW_SITE"), "utf8"));
    assert.deepEqual(rows[0], HEADER);
    assert.equal(rows[1].length, 15);
    assert.equal(rows[1][9], siteName);
    assert.deepEqual(rows[1].slice(12), ["70", "80", "2"]);
    assert.equal(getDailyReadings(DATE, "CSV_NEW_SITE")[0].SITE, siteName);
    assert.equal(getDailyReadings(DATE, "CSV_NEW_SITE")[0].LONGITUDE, 72.8777);
    assert.equal(getDailyReadings(DATE, "CSV_NEW_SITE")[0].pm25, 67);
    assert.equal(getDailyReadings(DATE, "CSV_NEW_SITE")[0].pm25_raw, 70);

    const duplicate = saveReading({
        site_id: "CSV_NEW_SITE", device_id: "ESP32_NEW_SITE",
        timestamp: `${DATE}T09:00:00.000Z`, pm25: 999, pm10: 999
    });
    assert.equal(duplicate.duplicate, true);
    assert.equal(parse(fs.readFileSync(siteFile("CSV_NEW_SITE"), "utf8")).length, 2);
});

test("historical 9-column and mixed-width CSV rows normalize without loss or duplication", t => {
    t.after(() => fs.rmSync(readingsDir, { recursive: true, force: true }));
    initializeCsvStorage();

    const filePath = siteFile("CSV_HISTORY_SITE");
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    const historicalRow = [
        "CSV_HISTORY_SITE", "ESP32_HISTORY", `${DATE}T08:00:00.000Z`,
        "42", "12", "20", "25", "48", `${DATE}T08:01:00.000Z`
    ];
    const siteName = 'Tower A, "North"';
    const intermediateRow = [
        ...historicalRow.slice(0, 8), siteName, "72.8777", "19.076",
        `${DATE}T08:02:00.000Z`
    ];
    const appendedMetadataRow = [
        "CSV_HISTORY_SITE", "ESP32_HISTORY", `${DATE}T08:03:00.000Z`,
        "45", "13", "22", "25", "49", `${DATE}T08:04:00.000Z`,
        "Second Site", "73.1", "18.9"
    ];
    const partialIntermediateRow = [
        "CSV_HISTORY_SITE", "ESP32_HISTORY", `${DATE}T08:05:00.000Z`,
        "46", "14", "23", "25", "50", "Partial Site", "74.1", "17.3"
    ];

    // Keep the old header while exercising old and both observed 12-value layouts.
    fs.writeFileSync(
        filePath,
        stringify([OLD_HEADER, historicalRow, intermediateRow, appendedMetadataRow, partialIntermediateRow]),
        "utf8"
    );

    const intermediateHeaderPath = siteFile("CSV_INTERMEDIATE_HEADER_SITE");
    fs.mkdirSync(path.dirname(intermediateHeaderPath), { recursive: true });
    const intermediateHeader = [
        ...OLD_HEADER.slice(0, 8), "SITE", "LONGITUDE", "LATITUDE", "received_at"
    ];
    const intermediateHeaderHistoricalRow = [
        "CSV_INTERMEDIATE_HEADER_SITE", "ESP32_HISTORY", `${DATE}T07:00:00.000Z`,
        "40", "11", "19", "24", "47", `${DATE}T07:01:00.000Z`
    ];
    fs.writeFileSync(
        intermediateHeaderPath,
        stringify([intermediateHeader, intermediateHeaderHistoricalRow]),
        "utf8"
    );

    initializeCsvStorage();
    const normalizedRows = parse(fs.readFileSync(filePath, "utf8"));
    assert.deepEqual(normalizedRows[0], HEADER);
    assert.equal(normalizedRows.length, 5);
    assert.ok(normalizedRows.slice(1).every(row => row.length === 15));

    const readings = getDailyReadings(DATE, "CSV_HISTORY_SITE");
    assert.equal(readings.length, 4);
    assert.equal(readings[0].SITE, null);
    assert.equal(readings[0].LONGITUDE, null);
    assert.equal(readings[0].LATITUDE, null);
    assert.equal(readings[1].SITE, siteName);
    assert.equal(readings[1].LONGITUDE, 72.8777);
    assert.equal(readings[1].LATITUDE, 19.076);
    assert.equal(readings[2].received_at, `${DATE}T08:04:00.000Z`);
    assert.equal(readings[2].SITE, "Second Site");
    assert.equal(readings[3].SITE, "Partial Site");
    assert.equal(readings[3].received_at, "");

    const migratedIntermediate = getDailyReadings(DATE, "CSV_INTERMEDIATE_HEADER_SITE")[0];
    assert.equal(migratedIntermediate.SITE, null);
    assert.equal(migratedIntermediate.received_at, `${DATE}T07:01:00.000Z`);

    initializeCsvStorage();
    assert.equal(getDailyReadings(DATE, "CSV_HISTORY_SITE").length, 4);
});

test("missing metadata is stored as empty CSV fields and returned as null", t => {
    t.after(() => fs.rmSync(readingsDir, { recursive: true, force: true }));
    t.after(() => {
        db.close();
        fs.rmSync(databaseDir, { recursive: true, force: true });
    });
    initializeCsvStorage();

    saveReading({
        site_id: "CSV_NO_METADATA",
        device_id: "ESP32_NO_METADATA",
        timestamp: `${DATE}T10:00:00.000Z`,
        pm25: 15,
        pm10: 30
    });

    const reading = getDailyReadings(DATE, "CSV_NO_METADATA")[0];
    assert.equal(reading.SITE, null);
    assert.equal(reading.LONGITUDE, null);
    assert.equal(reading.LATITUDE, null);
    assert.equal(parse(fs.readFileSync(siteFile("CSV_NO_METADATA"), "utf8"))[1].length, 15);
});
