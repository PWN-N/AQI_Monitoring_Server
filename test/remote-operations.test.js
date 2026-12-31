const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");

test("device status adapter accepts the documented provisional fields", () => {
    const { normalizeDeviceStatus } = require("../src/devices/deviceStatusAdapter");
    const status = normalizeDeviceStatus({
        site_id: "SITE_A", device_id: "DEVICE_A", timestamp: "2026-12-01T10:00:00Z",
        firmware_version: "1.2.0", calibration_version: 3,
        calibration_requested_version: 4, calibration_result: { status: "applied" },
        ota_result: "success", sensor_health: "ok", sd_card_health: "ok"
    });
    assert.equal(status.calibration_requested_version, 4);
    assert.equal(status.calibration_result.status, "applied");
    assert.equal(status.timestamp, "2026-12-01T10:00:00.000Z");
});

test("status adapter rejects a non-integer calibration version", () => {
    const { normalizeDeviceStatus } = require("../src/devices/deviceStatusAdapter");
    assert.throws(() => normalizeDeviceStatus({
        site_id: "SITE_A", device_id: "DEVICE_A", timestamp: "2026-12-01T10:00:00Z",
        firmware_version: "1.2.0", calibration_version: 1.5
    }), /whole number/);
});

test("calibration variation is sample standard deviation and offsets honor signed values", async () => {
    process.env.AQI_DATABASE_PATH = `/tmp/aqi-calibration-${process.pid}.sqlite`;
    process.env.CALIBRATION_MIN_MATCHED_MINUTES = "1";
    const db = require("../src/auth/database");
    const { calculateCalibration, approveCalibration } = require("../src/calibration/calibrationService");
    db.exec(`CREATE TABLE sites(id INTEGER PRIMARY KEY,site_id TEXT UNIQUE,name TEXT,is_active INTEGER DEFAULT 1,is_deleted INTEGER DEFAULT 0);
        CREATE TABLE devices(id INTEGER PRIMARY KEY,device_id TEXT UNIQUE,site_id INTEGER,api_key_hash TEXT,is_active INTEGER DEFAULT 1);
        INSERT INTO sites(site_id,name) VALUES('SITE_A','Site A');
        INSERT INTO devices(device_id,site_id,api_key_hash) VALUES('TARGET_A',1,'');
        INSERT INTO sites(site_id,name) VALUES('REF_SITE','Reference');
        INSERT INTO devices(device_id,site_id,api_key_hash) VALUES('REF_A',2,'');`);
    const insert = db.prepare(`INSERT INTO sensor_readings(site_id,device_id,timestamp,pm25,pm10,pm25_raw,pm10_raw,received_at)
        VALUES(?,?,?,?,?,?,?,?)`);
    for (let minute = 0; minute < 3; minute++) {
        const timestamp = `2026-12-01T10:0${minute}:10Z`;
        insert.run("SITE_A", "TARGET_A", timestamp, 10, 20, 20, 40, timestamp);
        insert.run("REF_SITE", "REF_A", timestamp, 12 + minute, 24 + minute, null, null, timestamp);
    }
    const result = calculateCalibration({ target_site_id: "SITE_A", target_device_id: "TARGET_A",
        reference_device_id: "REF_A", start_time: "2026-12-01T10:00:00Z",
        end_time: "2026-12-01T10:03:00Z", settling_minutes: 0 }, 1);
    assert.equal(result.matched_minutes, 3);
    assert.equal(result.pm25_offset, -7);
    assert.equal(result.pm10_offset, -15);
    assert.ok(Math.abs(result.pm25_variation - 1) < 1e-10);
    assert.equal(result.state, "pending_approval");

    const { validateSensorData } = require("../src/validation");
    const validReading = validateSensorData({ site_id: "SITE_A", device_id: "TARGET_A",
        timestamp: "2026-12-01T10:00:00Z", pm25: 10, pm10: 20, pm25_raw: 15,
        pm10_raw: 25, calibration_version: 4, SITE: null, LONGITUDE: null, LATITUDE: null });
    assert.equal(validReading.valid, true);
    assert.equal(validateSensorData({ site_id: "SITE_A", device_id: "TARGET_A",
        timestamp: "2026-12-01T10:00:00Z", pm25: 10, pm10: 20, pm25_raw: 15.5 }).valid, false);

    const { ingestDeviceStatus, getDeviceStatus } = require("../src/devices/deviceStatusService");
    const online = ingestDeviceStatus({ site_id: "SITE_A", device_id: "TARGET_A",
        timestamp: new Date().toISOString(), firmware_version: "1.0.0", calibration_version: 4,
        calibration_result: "applied", ota_result: "success", sensor_health: "ok", sd_card_health: "ok" });
    assert.equal(online.online, true);
    assert.ok(online.last_status_at);
    assert.ok(online.last_communication_at);
    assert.equal(online.last_reading_at, null);
    const stale = ingestDeviceStatus({ site_id: "SITE_A", device_id: "TARGET_A",
        timestamp: "2000-01-01T00:00:00Z", firmware_version: "stale-version", calibration_version: 1 });
    assert.equal(stale.online, true);
    assert.equal(stale.firmware_version, "1.0.0");
    db.prepare("UPDATE device_status SET received_at=? WHERE device_id='TARGET_A'").run("2000-01-01T00:00:00.000Z");
    db.prepare(`UPDATE devices SET last_status_at=?,last_communication_at=?,last_seen_at=? WHERE device_id='TARGET_A'`)
        .run("2000-01-01T00:00:00.000Z", "2000-01-01T00:00:00.000Z", "2000-01-01T00:00:00.000Z");
    assert.equal(getDeviceStatus("TARGET_A").online, false);

    const { publishApprovedCalibration } = require("../src/calibration/calibrationPublisher");
    await assert.rejects(publishApprovedCalibration(result.id), /approved/);
    approveCalibration(result.id, 1);
    const pending = await publishApprovedCalibration(result.id);
    assert.equal(pending.config_version, 5);
    assert.equal(pending.state, "pending");

    process.env.AWS_REGION = "us-east-1";
    process.env.AWS_S3_BUCKET = "aqi-fixture";
    const { S3Client } = require("@aws-sdk/client-s3");
    const originalSend = S3Client.prototype.send;
    const uploadedCommands = [];
    S3Client.prototype.send = async command => { uploadedCommands.push(command); return {}; };
    const ota = require("../src/ota/otaService");
    const bytes = Buffer.from("firmware fixture");
    try {
        const build = await ota.uploadFirmware("1.2.0", bytes, 1);
        assert.equal(build.sha256, crypto.createHash("sha256").update(bytes).digest("hex"));
        assert.match(build.object_key, /1\.2\.0\/.+-aqi_firmware\.bin$/);
        assert.equal(uploadedCommands.length, 1);
        assert.equal(uploadedCommands[0].input.IfNoneMatch, "*");

        const rolloutId = ota.createDeployment({ firmwareId: build.id, scope: "site", userId: 1,
            targets: [{ device_id: "TARGET_A", site_id: "SITE_A" }, { device_id: "TARGET_B", site_id: "SITE_A" }] });
        db.prepare("UPDATE ota_deployment_devices SET state='published' WHERE deployment_id=? AND device_id='TARGET_A'").run(rolloutId);
        ota.handleOtaAcknowledgement({ device_id: "TARGET_A", firmware_version: "1.2.0", ota_result: "rolled_back" });
        const stopped = ota.getDeployment(rolloutId);
        assert.equal(stopped.state, "stopped");
        assert.equal(stopped.devices[0].state, "rolled_back");
        assert.equal(stopped.devices[1].state, "skipped");
    } finally {
        S3Client.prototype.send = originalSend;
    }
    db.close();
});
