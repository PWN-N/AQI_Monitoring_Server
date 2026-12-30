const crypto = require("crypto");
const { randomUUID } = require("crypto");
const db = require("../auth/database");

db.exec(`
    CREATE TABLE IF NOT EXISTS firmware (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        version TEXT NOT NULL UNIQUE,
        object_key TEXT NOT NULL UNIQUE,
        sha256 TEXT NOT NULL,
        file_size INTEGER NOT NULL,
        uploaded_at TEXT NOT NULL,
        uploader_id INTEGER NOT NULL,
        url_expiry_seconds INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS ota_deployments (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        firmware_id INTEGER NOT NULL,
        scope TEXT NOT NULL CHECK(scope IN ('device','site','global')),
        state TEXT NOT NULL DEFAULT 'running' CHECK(state IN ('running','completed','stopped','failed')),
        created_by INTEGER NOT NULL,
        created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
        updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
        FOREIGN KEY(firmware_id) REFERENCES firmware(id)
    );
    CREATE TABLE IF NOT EXISTS ota_deployment_devices (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        deployment_id INTEGER NOT NULL,
        device_id TEXT NOT NULL,
        site_id TEXT NOT NULL,
        expected_version TEXT NOT NULL,
        state TEXT NOT NULL DEFAULT 'queued' CHECK(state IN ('queued','published','success','failed','rolled_back','skipped')),
        last_error TEXT,
        published_at TEXT,
        updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
        UNIQUE(deployment_id, device_id),
        FOREIGN KEY(deployment_id) REFERENCES ota_deployments(id)
    );
`);

function s3Client() {
    const { S3Client } = require("@aws-sdk/client-s3");
    return new S3Client({ region: process.env.AWS_REGION });
}
function bucket() {
    if (!process.env.AWS_S3_BUCKET || !process.env.AWS_REGION) throw new Error("AWS_REGION and AWS_S3_BUCKET are required.");
    return process.env.AWS_S3_BUCKET;
}
function validateVersion(version) {
    if (typeof version !== "string" || !/^[A-Za-z0-9][A-Za-z0-9._+-]{0,63}$/.test(version)) {
        throw Object.assign(new Error("Firmware version must be 1–64 safe characters."), { status: 400 });
    }
}
async function uploadFirmware(version, bytes, uploaderId) {
    validateVersion(version);
    if (!Buffer.isBuffer(bytes) || bytes.length === 0) throw Object.assign(new Error("Firmware binary is empty."), { status: 400 });
    if (db.prepare("SELECT id FROM firmware WHERE version=?").get(version)) throw Object.assign(new Error("Firmware version already exists."), { status: 409 });
    const expiry = Number.parseInt(process.env.OTA_URL_EXPIRY_SECONDS || "604800", 10);
    if (!Number.isSafeInteger(expiry) || expiry < 3600 || expiry > 604800) throw new Error("OTA_URL_EXPIRY_SECONDS must be between 3600 and 604800.");
    const prefix = (process.env.AWS_S3_FIRMWARE_PREFIX || "firmware").replace(/^\/+|\/+$/g, "");
    const key = `${prefix}/${version}/${randomUUID()}-aqi_firmware.bin`;
    const sha256 = crypto.createHash("sha256").update(bytes).digest("hex");
    const { PutObjectCommand } = require("@aws-sdk/client-s3");
    await s3Client().send(new PutObjectCommand({ Bucket: bucket(), Key: key, Body: bytes,
        ContentType: "application/octet-stream", ChecksumSHA256: Buffer.from(sha256, "hex").toString("base64"), IfNoneMatch: "*" }));
    const result = db.prepare(`INSERT INTO firmware(version,object_key,sha256,file_size,uploaded_at,uploader_id,url_expiry_seconds)
        VALUES(?,?,?,?,?,?,?)`).run(version, key, sha256, bytes.length, new Date().toISOString(), uploaderId, expiry);
    return db.prepare("SELECT * FROM firmware WHERE id=?").get(result.lastInsertRowid);
}
function listFirmware() { return db.prepare("SELECT * FROM firmware ORDER BY id DESC").all(); }
function getFirmware(id) { return db.prepare("SELECT * FROM firmware WHERE id=?").get(id); }
async function downloadUrl(firmware) {
    const { GetObjectCommand } = require("@aws-sdk/client-s3");
    const { getSignedUrl } = require("@aws-sdk/s3-request-presigner");
    const url = await getSignedUrl(s3Client(), new GetObjectCommand({ Bucket: bucket(), Key: firmware.object_key }), { expiresIn: firmware.url_expiry_seconds });
    if (!url.startsWith("https://") || url.length > 2048) throw new Error("Generated firmware URL must use HTTPS and be at most 2048 characters.");
    return url;
}
function activeDevices({ deviceId, siteId, global = false }) {
    if (global) return db.prepare(`SELECT d.device_id,s.site_id FROM devices d JOIN sites s ON s.id=d.site_id WHERE d.is_active=1 AND s.is_active=1 AND s.is_deleted=0 ORDER BY s.site_id,d.device_id`).all();
    if (siteId) return db.prepare(`SELECT d.device_id,s.site_id FROM devices d JOIN sites s ON s.id=d.site_id WHERE s.site_id=? AND d.is_active=1 AND s.is_active=1 AND s.is_deleted=0 ORDER BY d.device_id`).all(siteId);
    return db.prepare(`SELECT d.device_id,s.site_id FROM devices d JOIN sites s ON s.id=d.site_id WHERE d.device_id=? AND d.is_active=1 AND s.is_active=1 AND s.is_deleted=0`).all(deviceId);
}
function createDeployment({ firmwareId, scope, targets, userId }) {
    const create = db.transaction(() => {
        const row = db.prepare("INSERT INTO ota_deployments(firmware_id,scope,created_by) VALUES(?,?,?)").run(firmwareId, scope, userId);
        const id = Number(row.lastInsertRowid);
        const insert = db.prepare(`INSERT INTO ota_deployment_devices(deployment_id,device_id,site_id,expected_version) VALUES(?,?,?,?)`);
        const version = db.prepare("SELECT version FROM firmware WHERE id=?").get(firmwareId)?.version;
        if (!version) throw Object.assign(new Error("Firmware version not found."), { status: 404 });
        for (const target of targets) {
            const conflict = db.prepare(`SELECT 1 FROM ota_deployment_devices x JOIN ota_deployments d ON d.id=x.deployment_id
                WHERE x.device_id=? AND x.state IN ('queued','published') AND d.state='running' AND d.id<>? LIMIT 1`).get(target.device_id, id);
            if (conflict) throw Object.assign(new Error(`Device ${target.device_id} already has a rollout in progress.`), { status: 409 });
            insert.run(id, target.device_id, target.site_id, version);
        }
        return id;
    });
    return create.immediate();
}
function nextQueued(deploymentId) { return db.prepare("SELECT * FROM ota_deployment_devices WHERE deployment_id=? AND state='queued' ORDER BY id LIMIT 1").get(deploymentId); }
function getDeployment(id) {
    const deployment = db.prepare("SELECT * FROM ota_deployments WHERE id=?").get(id);
    return deployment ? { ...deployment, devices: db.prepare("SELECT * FROM ota_deployment_devices WHERE deployment_id=? ORDER BY id").all(id) } : null;
}
async function publishNext(deploymentId) {
    const target = nextQueued(deploymentId);
    if (!target) {
        db.prepare("UPDATE ota_deployments SET state='completed', updated_at=CURRENT_TIMESTAMP WHERE id=? AND state='running'").run(deploymentId);
        return getDeployment(deploymentId);
    }
    const deployment = getDeployment(deploymentId);
    const firmware = getFirmware(deployment.firmware_id);
    await publishOtaTarget(target, firmware);
    return getDeployment(deploymentId);
}
async function publishOtaTarget(target, firmware) {
    try {
        const url = await downloadUrl(firmware);
        const payload = { device_id: target.device_id, site_id: target.site_id, version: firmware.version, url, sha256: firmware.sha256 };
        const { publishMqtt } = require("../mqttClient");
        await publishMqtt(`airquality/${target.site_id}/devices/${target.device_id}/ota`, JSON.stringify(payload), { qos: 1, retain: true });
        db.prepare("UPDATE ota_deployment_devices SET state='published', published_at=?, last_error=NULL, updated_at=CURRENT_TIMESTAMP WHERE id=? AND state IN ('queued','published')").run(new Date().toISOString(), target.id);
    } catch (error) {
        db.prepare("UPDATE ota_deployment_devices SET last_error=?, updated_at=CURRENT_TIMESTAMP WHERE id=?").run(error.message, target.id);
        // Queued or published state remains recoverable for the next reconnect/expiry refresh.
    }
}
async function retryQueuedOtaDeployments() {
    const rows = db.prepare("SELECT DISTINCT deployment_id FROM ota_deployment_devices WHERE state='queued' ORDER BY deployment_id").all();
    for (const row of rows) await publishNext(row.deployment_id);
    await refreshPublishedOtaCommands(true);
}
async function refreshPublishedOtaCommands(force = false) {
    const rows = db.prepare(`SELECT x.*,f.version,f.object_key,f.sha256,f.file_size,f.uploaded_at,f.uploader_id,f.url_expiry_seconds
        FROM ota_deployment_devices x JOIN ota_deployments d ON d.id=x.deployment_id
        JOIN firmware f ON f.id=d.firmware_id WHERE x.state='published' AND d.state='running'`).all();
    for (const target of rows) {
        const age = Date.now() - Date.parse(target.published_at);
        if (force || age >= target.url_expiry_seconds * 750) await publishOtaTarget(target, target);
    }
}
function handleOtaAcknowledgement(status) {
    const state = typeof status.ota_result === "string" ? status.ota_result.toLowerCase() : String(status.ota_result?.status || status.ota_result?.result || "").toLowerCase();
    if (!["success", "failed", "rolled_back"].includes(state)) return;
    const target = db.prepare(`SELECT x.*,d.state AS deployment_state FROM ota_deployment_devices x JOIN ota_deployments d ON d.id=x.deployment_id
        WHERE x.device_id=? AND x.state='published' AND d.state='running' ORDER BY x.id DESC LIMIT 1`).get(status.device_id);
    if (!target) return;
    if (state === "success" && status.firmware_version === target.expected_version) {
        db.prepare("UPDATE ota_deployment_devices SET state='success',updated_at=CURRENT_TIMESTAMP WHERE id=?").run(target.id);
        Promise.resolve().then(() => publishNext(target.deployment_id)).catch(error => console.error("OTA staged rollout failed:", error.message));
        return;
    }
    const reason = state === "success" ? `Reported firmware version ${status.firmware_version} does not match ${target.expected_version}.` : String(status.ota_result?.reason || `Device reported ${state}.`);
    db.prepare("UPDATE ota_deployment_devices SET state=?,last_error=?,updated_at=CURRENT_TIMESTAMP WHERE id=?").run(state === "rolled_back" ? "rolled_back" : "failed", reason, target.id);
    db.prepare("UPDATE ota_deployment_devices SET state='skipped',last_error='Stopped after prior device failure.' WHERE deployment_id=? AND state='queued'").run(target.deployment_id);
    db.prepare("UPDATE ota_deployments SET state='stopped',updated_at=CURRENT_TIMESTAMP WHERE id=?").run(target.deployment_id);
    console.error("[OTA ADMIN ALERT] Staged rollout stopped:", { deployment_id: target.deployment_id, device_id: target.device_id, reason });
}
function listDeployments() { return db.prepare("SELECT id FROM ota_deployments ORDER BY id DESC").all().map(row => getDeployment(row.id)); }

module.exports = { uploadFirmware, listFirmware, getFirmware, activeDevices, createDeployment, getDeployment, publishNext, retryQueuedOtaDeployments, refreshPublishedOtaCommands, listDeployments, handleOtaAcknowledgement };
