const fs = require("fs");
const path = require("path");

const DATA_DIR = process.env.AQI_DATA_DIR || path.join(__dirname, "../data");
const DEDUP_FILE = path.join(DATA_DIR, "processed_readings.json");

function initializeDeduplication() {
  fs.mkdirSync(DATA_DIR, { recursive: true });

  if (!fs.existsSync(DEDUP_FILE)) {
    fs.writeFileSync(DEDUP_FILE, "[]", "utf8");
  }
}

function hasProcessedReading(fingerprint) {
  initializeDeduplication();

  const fingerprints = JSON.parse(
    fs.readFileSync(DEDUP_FILE, "utf8")
  );

  return fingerprints.includes(fingerprint);
}

function markReadingProcessed(fingerprint) {
  initializeDeduplication();

  const fingerprints = JSON.parse(
    fs.readFileSync(DEDUP_FILE, "utf8")
  );

  if (!fingerprints.includes(fingerprint)) {
    fingerprints.push(fingerprint);

    fs.writeFileSync(
      DEDUP_FILE,
      JSON.stringify(fingerprints, null, 2),
      "utf8"
    );
  }
}

module.exports = {
  initializeDeduplication,
  hasProcessedReading,
  markReadingProcessed
};
