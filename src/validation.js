/*
const REQUIRED_FIELDS = [
  "site_id",
  "device_id",
  "timestamp",
  "aqi",
  "pm25",
  "pm10",
  "temperature",
  "humidity"
];

// Validate ISO 8601 date-time with timezone
function isValidISO8601(value) {
  if (typeof value !== "string") {
    return false;
  }

  const isoRegex =
    /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/;

  if (!isoRegex.test(value)) {
    return false;
  }

  const timestamp = Date.parse(value);

  if (!Number.isFinite(timestamp)) {
    return false;
  }

  // Reject impossible calendar dates that JavaScript may normalize.
  const datePart = value.split("T")[0];
  const [year, month, day] = datePart.split("-").map(Number);

  const calendarDate = new Date(Date.UTC(year, month - 1, day));

  return (
    calendarDate.getUTCFullYear() === year &&
    calendarDate.getUTCMonth() === month - 1 &&
    calendarDate.getUTCDate() === day
  );
}

function validateSensorData(data) {
  const errors = [];

  // Check whether request is a JSON object
  if (
    data === null ||
    typeof data !== "object" ||
    Array.isArray(data)
  ) {
    return {
      valid: false,
      errors: ["Request body must be a JSON object"]
    };
  }

  // Check required fields
  for (const field of REQUIRED_FIELDS) {
    if (
      data[field] === undefined ||
      data[field] === null ||
      data[field] === ""
    ) {
      errors.push(`${field} is required`);
    }
  }

  if (errors.length > 0) {
    return {
      valid: false,
      errors
    };
  }

  // Validate site ID
  if (
    typeof data.site_id !== "string" ||
    data.site_id.trim() === ""
  ) {
    errors.push("site_id must be a non-empty string");
  }

  // Validate device ID
  if (
    typeof data.device_id !== "string" ||
    data.device_id.trim() === ""
  ) {
    errors.push("device_id must be a non-empty string");
  }

  // Validate timestamp
  if (!isValidISO8601(data.timestamp)) {
    errors.push(
      "timestamp must be a valid ISO 8601 datetime with timezone"
    );
  }

  // Validate numeric fields
  const numericFields = [
    "aqi",
    "pm25",
    "pm10",
    "temperature",
    "humidity"
  ];

  for (const field of numericFields) {
    if (
      typeof data[field] !== "number" ||
      !Number.isFinite(data[field])
    ) {
      errors.push(`${field} must be a valid number`);
    }
  }

  if (errors.length > 0) {
    return {
      valid: false,
      errors
    };
  }

  // AQI validation
  if (
    !Number.isInteger(data.aqi) ||
    data.aqi < 0 ||
    data.aqi > 500
  ) {
    errors.push("aqi must be an integer between 0 and 500");
  }

  // PM2.5 validation
  if (data.pm25 < 0) {
    errors.push("pm25 cannot be negative");
  }

  // PM10 validation
  if (data.pm10 < 0) {
    errors.push("pm10 cannot be negative");
  }

  if (data.pm25 > data.pm10) {
    errors.push("pm25 should not exceed pm10");
  }

  // Temperature validation
  if (
    data.temperature < -40 ||
    data.temperature > 85
  ) {
    errors.push("temperature is outside the accepted range");
  }

  // Humidity validation
  if (
    data.humidity < 0 ||
    data.humidity > 100
  ) {
    errors.push("humidity must be between 0 and 100");
  }

  return {
    valid: errors.length === 0,
    errors
  };
}

module.exports = {
  validateSensorData,
  isValidISO8601
};*/