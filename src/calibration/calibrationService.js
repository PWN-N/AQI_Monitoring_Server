const db = require("../auth/database");
const { isValidISO8601 } = require("../validation");

db.exec(`
    CREATE TABLE IF NOT EXISTS calibration_runs (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        target_site_id TEXT NOT NULL,
        target_device_id TEXT NOT NULL,
        reference_device_id TEXT NOT NULL,
        start_time TEXT NOT NULL,
        end_time TEXT NOT NULL,
        settling_minutes INTEGER NOT NULL,
        matched_minutes INTEGER NOT NULL,
        reference_pm25_average REAL NOT NULL,
        site_pm25_raw_average REAL NOT NULL,
        pm25_offset REAL NOT NULL,
        reference_pm10_average REAL NOT NULL,
        site_pm10_raw_average REAL NOT NULL,
        pm10_offset REAL NOT NULL,
        pm25_variation REAL NOT NULL,
        pm10_variation REAL NOT NULL,
        warnings TEXT NOT NULL,
        state TEXT NOT NULL CHECK(state IN ('calculated','pending_approval','approved','published','applied','rejected','failed')),
        calculated_by INTEGER,
        approved_by INTEGER,
        approved_at TEXT,
        rejection_reason TEXT,
        created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );
    CREATE INDEX IF NOT EXISTS idx_calibration_target ON calibration_runs(target_device_id, created_at);

    CREATE TABLE IF NOT EXISTS calibration_configurations (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        calibration_id INTEGER NOT NULL UNIQUE,
        device_id TEXT NOT NULL,
        site_id TEXT NOT NULL,
        config_version INTEGER NOT NULL,
        pm25_slope REAL NOT NULL DEFAULT 1.0 CHECK(pm25_slope = 1.0),
        pm25_offset REAL NOT NULL CHECK(pm25_offset BETWEEN -200 AND 200),
        pm10_slope REAL NOT NULL DEFAULT 1.0 CHECK(pm10_slope = 1.0),
        pm10_offset REAL NOT NULL CHECK(pm10_offset BETWEEN -200 AND 200),
        state TEXT NOT NULL DEFAULT 'pending' CHECK(state IN ('pending','published','applied','rejected','failed')),
        publish_attempts INTEGER NOT NULL DEFAULT 0,
        last_error TEXT,
        created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
        updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
        UNIQUE(device_id, config_version),
        FOREIGN KEY(calibration_id) REFERENCES calibration_runs(id)
    );
`);
if (!db.prepare("PRAGMA table_info(calibration_runs)").all().some(column => column.name === "rejection_reason")) {
    db.exec("ALTER TABLE calibration_runs ADD COLUMN rejection_reason TEXT");
}

const MIN_MATCHED = Number.parseInt(process.env.CALIBRATION_MIN_MATCHED_MINUTES || "10", 10);
const MAX_VARIATION = Number.parseFloat(process.env.CALIBRATION_MAX_VARIATION || "20");
if (!Number.isSafeInteger(MIN_MATCHED) || MIN_MATCHED < 1 || !Number.isFinite(MAX_VARIATION) || MAX_VARIATION < 0) {
    throw new Error("Calibration warning thresholds must be valid positive numbers.");
}

function validIso(value) {
    return isValidISO8601(value);
}
function average(values) { return values.reduce((sum, value) => sum + value, 0) / values.length; }
function standardDeviation(values) {
    if (values.length < 2) return 0;
    const mean = average(values);
    return Math.sqrt(values.reduce((sum, value) => sum + ((value - mean) ** 2), 0) / (values.length - 1));
}
function minuteKey(timestamp) { return Math.floor(Date.parse(timestamp) / 60000); }
function averageByMinute(rows, field) {
    const buckets = new Map();
    for (const row of rows) {
        const key = minuteKey(row.timestamp);
        const bucket = buckets.get(key) || [];
        bucket.push(Number(row[field]));
        buckets.set(key, bucket);
    }
    return new Map([...buckets].map(([key, values]) => [key, average(values)]));
}

function calculateCalibration(input, userId = null) {
    const { target_site_id, target_device_id, reference_device_id, start_time, end_time } = input || {};
    const settling_minutes = input?.settling_minutes;
    if (![target_site_id, target_device_id, reference_device_id].every(value => typeof value === "string" && value.trim())) {
        throw Object.assign(new Error("Target site, target device and reference device are required."), { status: 400 });
    }
    if (target_device_id === reference_device_id) {
        throw Object.assign(new Error("Target and reference devices must be different."), { status: 400 });
    }
    if (!validIso(start_time) || !validIso(end_time) || Date.parse(start_time) >= Date.parse(end_time)) {
        throw Object.assign(new Error("Provide a valid start_time before end_time."), { status: 400 });
    }
    if (!Number.isSafeInteger(settling_minutes) || settling_minutes < 0 || settling_minutes > 1440) {
        throw Object.assign(new Error("settling_minutes must be a whole number from 0 to 1440."), { status: 400 });
    }

    const target = db.prepare(`SELECT d.device_id FROM devices d JOIN sites s ON s.id = d.site_id
        WHERE d.device_id = ? AND s.site_id = ? AND d.is_active = 1 AND s.is_active = 1 AND s.is_deleted = 0`).get(target_device_id, target_site_id);
    const reference = db.prepare(`SELECT d.device_id FROM devices d JOIN sites s ON s.id=d.site_id
        WHERE d.device_id=? AND d.is_active=1 AND s.is_active=1 AND s.is_deleted=0`).get(reference_device_id);
    if (!target || !reference) throw Object.assign(new Error("Selected target or reference device is unavailable."), { status: 404 });

    const usableStart = new Date(Date.parse(start_time) + settling_minutes * 60000).toISOString();
    const readRows = db.prepare(`SELECT timestamp, pm25, pm10, pm25_raw, pm10_raw FROM sensor_readings
        WHERE device_id = ? AND julianday(timestamp) >= julianday(?) AND julianday(timestamp) <= julianday(?) ORDER BY julianday(timestamp)`);
    const siteByMinute = averageByMinute(readRows.all(target_device_id, usableStart, end_time).filter(row => row.pm25_raw != null && row.pm10_raw != null), "pm25_raw");
    const sitePm10ByMinute = averageByMinute(readRows.all(target_device_id, usableStart, end_time).filter(row => row.pm25_raw != null && row.pm10_raw != null), "pm10_raw");
    const refRows = readRows.all(reference_device_id, usableStart, end_time).filter(row => row.pm25 != null && row.pm10 != null);
    const refPm25ByMinute = averageByMinute(refRows, "pm25");
    const refPm10ByMinute = averageByMinute(refRows, "pm10");
    const matched = [...siteByMinute.keys()].filter(key => sitePm10ByMinute.has(key) && refPm25ByMinute.has(key) && refPm10ByMinute.has(key));
    if (!matched.length) throw Object.assign(new Error("No matching minute readings were found in the selected period."), { status: 422 });

    const site25 = matched.map(key => siteByMinute.get(key));
    const site10 = matched.map(key => sitePm10ByMinute.get(key));
    const ref25 = matched.map(key => refPm25ByMinute.get(key));
    const ref10 = matched.map(key => refPm10ByMinute.get(key));
    const differences25 = matched.map((key, index) => ref25[index] - site25[index]);
    const differences10 = matched.map((key, index) => ref10[index] - site10[index]);
    const pm25_variation = standardDeviation(differences25);
    const pm10_variation = standardDeviation(differences10);
    const warnings = [];
    if (matched.length < MIN_MATCHED) warnings.push(`Only ${matched.length} matched minutes; minimum recommended is ${MIN_MATCHED}.`);
    if (pm25_variation > MAX_VARIATION) warnings.push(`PM2.5 offset standard deviation ${pm25_variation.toFixed(2)} exceeds ${MAX_VARIATION}.`);
    if (pm10_variation > MAX_VARIATION) warnings.push(`PM10 offset standard deviation ${pm10_variation.toFixed(2)} exceeds ${MAX_VARIATION}.`);

    const result = {
        target_site_id, target_device_id, reference_device_id,
        start_time, end_time, settling_minutes, matched_minutes: matched.length,
        reference_pm25_average: average(ref25), site_pm25_raw_average: average(site25),
        pm25_offset: average(ref25) - average(site25),
        reference_pm10_average: average(ref10), site_pm10_raw_average: average(site10),
        pm10_offset: average(ref10) - average(site10),
        pm25_variation, pm10_variation, warnings
    };
    const inserted = db.prepare(`INSERT INTO calibration_runs (
        target_site_id,target_device_id,reference_device_id,start_time,end_time,settling_minutes,matched_minutes,
        reference_pm25_average,site_pm25_raw_average,pm25_offset,reference_pm10_average,site_pm10_raw_average,
        pm10_offset,pm25_variation,pm10_variation,warnings,state,calculated_by
    ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(
        result.target_site_id,result.target_device_id,result.reference_device_id,result.start_time,result.end_time,
        result.settling_minutes,result.matched_minutes,result.reference_pm25_average,result.site_pm25_raw_average,
        result.pm25_offset,result.reference_pm10_average,result.site_pm10_raw_average,result.pm10_offset,
        result.pm25_variation,result.pm10_variation,JSON.stringify(warnings),"pending_approval",userId
    );
    return { id: Number(inserted.lastInsertRowid), ...result, state: "pending_approval" };
}

function listCalibrations() {
    return db.prepare("SELECT * FROM calibration_runs ORDER BY id DESC").all().map(row => ({ ...row, warnings: JSON.parse(row.warnings) }));
}
function getCalibration(id) {
    const row = db.prepare("SELECT * FROM calibration_runs WHERE id = ?").get(id);
    return row ? { ...row, warnings: JSON.parse(row.warnings) } : null;
}
function approveCalibration(id, userId) {
    const result = db.prepare(`UPDATE calibration_runs SET state='approved', approved_by=?, approved_at=CURRENT_TIMESTAMP
        WHERE id=? AND state='pending_approval'`).run(userId, id);
    return result.changes ? getCalibration(id) : null;
}
function rejectCalibration(id, userId, reason) {
    const cleanReason = typeof reason === "string" ? reason.trim().slice(0, 1000) : "Rejected by administrator.";
    const result = db.prepare(`UPDATE calibration_runs SET state='rejected', approved_by=?, approved_at=CURRENT_TIMESTAMP,
        rejection_reason=? WHERE id=? AND state IN ('pending_approval','approved')`).run(userId, cleanReason, id);
    if (!result.changes) return null;
    return getCalibration(id);
}

module.exports = { calculateCalibration, listCalibrations, getCalibration, approveCalibration, rejectCalibration, MAX_VARIATION, MIN_MATCHED };
