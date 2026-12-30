export const API_READING_FIELDS = [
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
  "calibration_version",
];

export const MAIN_READING_COLUMNS = [
  { key: "timestamp", label: "Timestamp" },
  { key: "device_id", label: "Device ID" },
  { key: "site_id", label: "Site ID" },
  { key: "aqi", label: "AQI" },
  { key: "pm25", label: "PM2.5" },
  { key: "pm10", label: "PM10" },
  { key: "temperature", label: "Temperature" },
  { key: "humidity", label: "Humidity" },
];

export const ADDITIONAL_READING_COLUMNS = [
  { key: "received_at", label: "Received At" },
  { key: "SITE", label: "SITE" },
  { key: "LATITUDE", label: "Latitude" },
  { key: "LONGITUDE", label: "Longitude" },
  { key: "pm25_raw", label: "PM2.5 Raw" },
  { key: "pm10_raw", label: "PM10 Raw" },
  { key: "calibration_version", label: "Calibration Version" },
  { key: "cidco_status", label: "CIDCO Submission Status" },
];

export const DEFAULT_ADDITIONAL_COLUMNS = ["cidco_status"];

export const READING_DETAIL_GROUPS = [
  {
    title: "Device and Site Information",
    fields: [
      ["Device ID", "device_id"],
      ["Site ID", "site_id"],
      ["Sensor Timestamp", "timestamp"],
      ["Backend Received At", "received_at"],
    ],
  },
  {
    title: "Location Information",
    fields: [["SITE", "SITE"], ["Latitude", "LATITUDE"], ["Longitude", "LONGITUDE"]],
  },
  {
    title: "Air Quality Measurements",
    fields: [
      ["AQI", "aqi"],
      ["PM2.5 (corrected)", "pm25"],
      ["PM10 (corrected)", "pm10"],
      ["PM2.5 (raw)", "pm25_raw"],
      ["PM10 (raw)", "pm10_raw"],
    ],
  },
  {
    title: "Environmental Measurements",
    fields: [["Temperature", "temperature"], ["Humidity", "humidity"]],
  },
  {
    title: "Calibration Information",
    fields: [["Calibration Version", "calibration_version"]],
  },
  {
    title: "Submission Information",
    fields: [
      ["CIDCO Status", "status", "submission"],
      ["Attempts", "attempts", "submission"],
      ["Submitted At", "submittedAt", "submission"],
      ["Last Updated", "updatedAt", "submission"],
      ["Last HTTP Status", "lastErrorStatus", "submission"],
    ],
  },
];

export function findSubmissionRecord(reading, records = []) {
  return records.find((record) =>
    record.timestamp === reading.timestamp &&
    record.deviceId === reading.device_id &&
    (!record.siteId || record.siteId === reading.site_id)
  ) || null;
}

export function formatReadingValue(key, value) {
  if (value === null || value === undefined || value === "") return "—";

  if (key === "timestamp" || key === "received_at" || key === "submittedAt" || key === "updatedAt") {
    const date = new Date(value);
    return Number.isNaN(date.getTime())
      ? String(value)
      : date.toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "medium" });
  }

  if (key === "LATITUDE" || key === "LONGITUDE") {
    const coordinate = Number(value);
    if (!Number.isFinite(coordinate)) return String(value);
    return coordinate === 0 ? "0" : coordinate.toFixed(5);
  }

  if (key === "temperature") return `${value} °C`;
  if (key === "humidity") return `${value} %`;
  return String(value);
}

export function filterReadings(readings, {
  search = "",
  siteId = "all",
  minAqi = "",
  maxAqi = "",
  submissionStatus = "all",
  submissionRecords = [],
}) {
  const query = search.trim().toLowerCase();
  const minimum = minAqi === "" ? null : Number(minAqi);
  const maximum = maxAqi === "" ? null : Number(maxAqi);

  return readings.filter((reading) => {
    const submission = findSubmissionRecord(reading, submissionRecords);
    const status = submission?.status || "pending";
    if (siteId !== "all" && reading.site_id !== siteId) return false;
    if (submissionStatus !== "all" && status !== submissionStatus) return false;
    if ((minimum !== null || maximum !== null) && reading.aqi == null) return false;
    if (minimum !== null && Number(reading.aqi) < minimum) return false;
    if (maximum !== null && Number(reading.aqi) > maximum) return false;
    if (!query) return true;

    const searchValues = [
      ...API_READING_FIELDS.map((field) => reading[field]),
      status,
      submission?.attempts,
      submission?.lastErrorStatus,
    ];
    return searchValues.join(" ").toLowerCase().includes(query);
  });
}
