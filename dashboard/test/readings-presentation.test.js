import test from "node:test";
import assert from "node:assert/strict";
import {
  ADDITIONAL_READING_COLUMNS,
  API_READING_FIELDS,
  MAIN_READING_COLUMNS,
  READING_DETAIL_GROUPS,
  filterReadings,
  findSubmissionRecord,
  formatReadingValue,
} from "../src/readingPresentation.js";

const reading = {
  site_id: "SITE_A",
  device_id: "DEVICE_A",
  timestamp: "2026-12-30T10:30:00.000Z",
  aqi: 0,
  pm25: 0,
  pm10: 12.4,
  temperature: 0,
  humidity: 0,
  received_at: "2026-12-30T10:30:01.000Z",
  SITE: null,
  LONGITUDE: 0,
  LATITUDE: null,
  pm25_raw: 17,
  pm10_raw: 19,
  calibration_version: 0,
};

test("all daily reading API fields have a table column and a details field", () => {
  const columnFields = [...MAIN_READING_COLUMNS, ...ADDITIONAL_READING_COLUMNS]
    .map((column) => column.key)
    .filter((key) => key !== "cidco_status");
  const detailFields = READING_DETAIL_GROUPS.flatMap((group) => group.fields)
    .filter(([, , source]) => source !== "submission")
    .map(([, key]) => key);

  assert.deepEqual([...new Set(columnFields)].sort(), [...API_READING_FIELDS].sort());
  assert.deepEqual([...new Set(detailFields)].sort(), [...API_READING_FIELDS].sort());
});

test("optional nulls stay blank while numeric zeros remain visible", () => {
  assert.equal(formatReadingValue("SITE", null), "—");
  assert.equal(formatReadingValue("LATITUDE", null), "—");
  assert.equal(formatReadingValue("aqi", null), "—");
  assert.equal(formatReadingValue("temperature", null), "—");
  assert.equal(formatReadingValue("LONGITUDE", 0), "0");
  assert.equal(formatReadingValue("aqi", 0), "0");
  assert.equal(formatReadingValue("pm25", 0), "0");
  assert.equal(formatReadingValue("temperature", 0), "0 °C");
  assert.equal(formatReadingValue("humidity", 0), "0 %");
  assert.equal(formatReadingValue("LATITUDE", 18.123456), "18.12346");
});

test("raw and corrected particulate readings remain distinct", () => {
  assert.equal(formatReadingValue("pm25", reading.pm25), "0");
  assert.equal(formatReadingValue("pm25_raw", reading.pm25_raw), "17");
  assert.notEqual(reading.pm25, reading.pm25_raw);
});

test("reading filters support site, AQI range, text search, and CIDCO status", () => {
  const other = { ...reading, site_id: "SITE_B", device_id: "DEVICE_B", aqi: 82 };
  const submissions = [
    { siteId: "SITE_A", deviceId: "DEVICE_A", timestamp: reading.timestamp, status: "submitted", attempts: 1 },
    { siteId: "SITE_B", deviceId: "DEVICE_B", timestamp: other.timestamp, status: "failed", attempts: 3 },
  ];

  assert.deepEqual(filterReadings([reading, other], { siteId: "SITE_B" }), [other]);
  assert.deepEqual(filterReadings([reading, other], { minAqi: "80", maxAqi: "90" }), [other]);
  assert.deepEqual(filterReadings([reading, other], { search: "DEVICE_B" }), [other]);
  assert.deepEqual(filterReadings([reading, other], { submissionStatus: "failed", submissionRecords: submissions }), [other]);
  assert.equal(findSubmissionRecord(reading, submissions)?.status, "submitted");
});
