const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const Module = require("node:module");
const { EventEmitter } = require("node:events");

const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), "aqi-http-integration-"));
process.env.NODE_ENV = "test";
const dataDir = path.join(tempRoot, "data");
const readingsDir = path.join(tempRoot, "readings");
fs.mkdirSync(dataDir, { recursive: true });

process.env.AQI_DATABASE_PATH = path.join(dataDir, "auth.sqlite");
process.env.AQI_DATA_DIR = dataDir;
process.env.AQI_READINGS_DIR = readingsDir;
process.env.JWT_SECRET = crypto.randomBytes(48).toString("hex");
process.env.CIDCO_ENCRYPTION_KEY = crypto.randomBytes(32).toString("hex");
process.env.MQTT_URL = "mqtts://fixture.invalid";
process.env.MQTT_USERNAME = "fixture-user";
process.env.MQTT_PASSWORD = "fixture-password";
process.env.MQTT_QOS = "1";
process.env.MQTT_TOPIC = "airquality/+/sensors";
delete process.env.PUBLIC_VIEWER_SITE_IDS;
delete process.env.CIDCO_SUBMISSION_ENABLED;

const db = require("../src/auth/database");
const jwt = require("jsonwebtoken");
const axios = require("axios");
const bcrypt = require("bcryptjs");
let mqttConnectStub;
const mqttStub = { connect: (...args) => mqttConnectStub(...args) };
const originalModuleLoad = Module._load;
Module._load = function loadWithMqttStub(requestName, parent, isMain) {
    if (requestName === "mqtt") return mqttStub;
    return originalModuleLoad.call(this, requestName, parent, isMain);
};
const { startMqttClient, extractSiteIdFromTopic, processIncomingReading } = require("../src/mqttClient");
const { validateSensorData } = require("../src/validation");
const app = require("../src/server");
Module._load = originalModuleLoad;
const { saveReading, initializeCsvStorage, enforceRetention, getDailyReadings } = require("../src/csvStorage");
const { enqueueReading, getQueueStats } = require("../src/submissionQueue");
const { processQueue } = require("../src/retryWorker");
const { sendReadingToNMMC } = require("../src/governmentApi");
const { submitDailyCsv, getDailySubmissionStats, readSubmissionStatus } = require("../src/csvSubmissionService");
const { saveSiteCredentials, getDecryptedSiteCredentials, getSiteCredentialStatus } = require("../src/sites/siteCredentialService");
const { broadcastReadingSaved, addClient, getConnectedClientCount } = require("../src/liveUpdates");
const { validateRegisteredDevice } = require("../src/validation");

const REPORT_DATE = "2026-12-25";
const READING_A = {
    site_id: "SITE_A", device_id: "DEVICE_A", timestamp: "2026-12-25T06:00:00.000Z",
    aqi: 42, pm25: 12, pm10: 20, temperature: 25, humidity: 48
};
const READING_B = {
    site_id: "SITE_B", device_id: "DEVICE_B", timestamp: "2026-12-25T07:00:00.000Z",
    aqi: 65, pm25: 18, pm10: 29, temperature: 26, humidity: 51
};

let httpServer;
let baseUrl;
let originalAxiosPost;
const userIds = { admin: 1, operatorA: 2, operatorB: 3, inactive: 4, viewer: 5 };

function createToken(userId, { expiresIn = "1h" } = {}) {
    const normalizedId = userId === "admin" ? userIds.admin : userId;
    return jwt.sign(
        { sub: normalizedId === "public" ? "public-viewer" : String(normalizedId), ...(normalizedId === "public" ? { role: "viewer", sessionType: "public-viewer" } : {}) },
        process.env.JWT_SECRET,
        { expiresIn, issuer: "aqi-monitoring-server", audience: "aqi-monitoring-dashboard" }
    );
}

function request(route, user = "admin", options = {}) {
    const token = options.token || createToken(user);
    const headers = {
        Cookie: `aqi_token=${token}`,
        ...(options.body === undefined ? {} : { "Content-Type": "application/json" }),
        ...(options.method && !["GET", "HEAD"].includes(options.method) ? { Origin: baseUrl } : {}),
        ...(options.headers || {})
    };
    return fetch(`${baseUrl}${route}`, {
        method: options.method || "GET",
        headers,
        ...(options.body === undefined ? {} : { body: JSON.stringify(options.body) })
    });
}

async function responseJson(response) {
    return response.json();
}

function clearStatuses() {
    fs.writeFileSync(path.join(dataDir, "submission_status.json"), "[]", "utf8");
}

function readingId(reading) {
    const uniqueData = [reading.site_id, reading.device_id, reading.timestamp, reading.aqi, reading.pm25, reading.pm10, reading.temperature, reading.humidity].join("|");
    return crypto.createHash("sha256").update(uniqueData).digest("hex");
}

function saveStatus(reading, status, attempts = 1) {
    const records = JSON.parse(fs.readFileSync(path.join(dataDir, "submission_status.json"), "utf8"));
    records.push({
        readingId: readingId(reading), date: REPORT_DATE, siteId: reading.site_id,
        deviceId: reading.device_id, timestamp: reading.timestamp, status, attempts
    });
    fs.writeFileSync(path.join(dataDir, "submission_status.json"), JSON.stringify(records), "utf8");
}

function resetFixtureState() {
    db.prepare("UPDATE users SET is_active = 1").run();
    db.prepare("UPDATE sites SET is_active = 1").run();
    db.prepare("UPDATE sites SET is_active = 0 WHERE site_id LIKE 'SITE_FEATURE_%'").run();
    db.prepare("UPDATE sites SET is_deleted = 0").run();
    db.prepare("UPDATE devices SET is_active = 1").run();
    db.prepare("DELETE FROM user_devices").run();
    db.prepare("INSERT INTO user_devices (user_id, device_id) VALUES (?, ?)").run(userIds.operatorA, 101);
    clearStatuses();
    fs.writeFileSync(path.join(dataDir, "submission_queue.json"), "[]", "utf8");
    fs.writeFileSync(path.join(dataDir, "processed_readings.json"), "[]", "utf8");
}

function parseSseBlock(block) {
    let event = "message";
    const data = [];
    for (const line of block.split(/\r?\n/)) {
        if (line.startsWith("event:")) event = line.slice(6).trim();
        if (line.startsWith("data:")) data.push(line.slice(5).trim());
    }
    return { event, data: data.join("\n") };
}

async function readSseEvent(client, expectedEvent, timeoutMs = 1500) {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
        const boundary = client.buffer.indexOf("\n\n");
        if (boundary >= 0) {
            const block = client.buffer.slice(0, boundary);
            client.buffer = client.buffer.slice(boundary + 2);
            const parsed = parseSseBlock(block);
            if (parsed.event === expectedEvent) return parsed.data;
            continue;
        }
        if (client.done) return null;
        if (!client.pendingRead) {
            client.pendingRead = client.reader.read().then(result => {
                client.pendingRead = null;
                if (result.done) client.done = true;
                else client.buffer += new TextDecoder().decode(result.value);
                return result;
            });
        }
        const remaining = deadline - Date.now();
        let timer;
        const result = await Promise.race([
            client.pendingRead,
            new Promise(resolve => { timer = setTimeout(() => resolve(null), remaining); })
        ]);
        clearTimeout(timer);
        if (!result) return null;
    }
    return null;
}

async function readSseReading(client, deviceId, timeoutMs = 1500) {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
        const event = await readSseEvent(client, "reading", deadline - Date.now());
        if (event === null) return null;
        if (JSON.parse(event).device_id === deviceId) return event;
    }
    return null;
}

async function openSse(user, token = createToken(user)) {
    const response = await request("/api/readings/stream", user, { token });
    assert.equal(response.status, 200);
    const client = { reader: response.body.getReader(), buffer: "", pendingRead: null, done: false };
    assert.equal(await readSseEvent(client, "connected"), "{}");
    return client;
}

async function closeSse(client) {
    if (!client.done) await client.reader.cancel();
    await new Promise(resolve => setTimeout(resolve, 30));
}

test.before(async () => {
    db.exec(`
        CREATE TABLE sites (
            id INTEGER PRIMARY KEY, site_id TEXT NOT NULL UNIQUE, name TEXT NOT NULL,
            location TEXT, description TEXT, government_authority TEXT NOT NULL DEFAULT 'CIDCO', is_active INTEGER NOT NULL DEFAULT 1,
            is_deleted INTEGER NOT NULL DEFAULT 0,
            created_at TEXT DEFAULT CURRENT_TIMESTAMP, updated_at TEXT DEFAULT CURRENT_TIMESTAMP
        );
        CREATE TABLE devices (
            id INTEGER PRIMARY KEY, device_id TEXT NOT NULL UNIQUE, site_id INTEGER NOT NULL,
            api_key_hash TEXT NOT NULL DEFAULT '', is_active INTEGER NOT NULL DEFAULT 1,
            last_seen_at TEXT, created_at TEXT DEFAULT CURRENT_TIMESTAMP, updated_at TEXT DEFAULT CURRENT_TIMESTAMP
        );
        CREATE TABLE user_devices (
            id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL UNIQUE, device_id INTEGER NOT NULL,
            created_at TEXT DEFAULT CURRENT_TIMESTAMP, UNIQUE(user_id, device_id)
        );
        CREATE TABLE site_credentials (
            id INTEGER PRIMARY KEY, site_id INTEGER NOT NULL UNIQUE, cidco_api_url TEXT,
            public_site_id TEXT, cidco_api_key_encrypted TEXT, cidco_api_key_iv TEXT,
            cidco_api_key_auth_tag TEXT, created_at TEXT DEFAULT CURRENT_TIMESTAMP,
            updated_at TEXT DEFAULT CURRENT_TIMESTAMP
        );
        CREATE TABLE site_settings (
            id INTEGER PRIMARY KEY, site_id INTEGER NOT NULL UNIQUE,
            auto_submission INTEGER NOT NULL DEFAULT 0,
            submission_time TEXT NOT NULL DEFAULT '00:15',
            timezone TEXT NOT NULL DEFAULT 'Asia/Kolkata'
        );
        INSERT INTO users (id,name,email,password_hash,role,is_active) VALUES
            (1,'Test Admin','admin@example.test','unused','admin',1),
            (2,'Operator A','operator-a@example.test','unused','operator',1),
            (3,'Operator B','operator-b@example.test','unused','operator',1),
            (4,'Inactive Operator','inactive@example.test','unused','operator',0),
            (5,'Viewer','viewer@example.test','unused','viewer',1);
        INSERT INTO sites (id,site_id,name,is_active) VALUES
            (10,'SITE_A','Site A',1),(20,'SITE_B','Site B',1),(30,'SITE_OFF','Inactive Site',0);
        INSERT INTO devices (id,device_id,site_id,is_active) VALUES
            (101,'DEVICE_A',10,1),(102,'DEVICE_B',20,1),(104,'DEVICE_SITE_OFF',30,1);
    `);
    db.prepare("UPDATE users SET password_hash = ? WHERE id = ?").run(
        bcrypt.hashSync("test-admin-password", 4), userIds.admin
    );
    initializeCsvStorage();
    saveReading(READING_A);
    saveReading(READING_B);
    saveSiteCredentials(10, { cidco_api_url: "https://cidco.invalid/test", cidco_api_key: "fixture-key-a", public_site_id: "PUBLIC_A" });
    saveSiteCredentials(20, { cidco_api_url: "https://cidco.invalid/test", cidco_api_key: "fixture-key-b", public_site_id: "PUBLIC_B" });
    httpServer = app.listen(0, "127.0.0.1");
    await new Promise(resolve => httpServer.once("listening", resolve));
    baseUrl = `http://127.0.0.1:${httpServer.address().port}`;
    originalAxiosPost = axios.post;
});

test.after(async () => {
    axios.post = originalAxiosPost;
    if (httpServer?.listening) await new Promise(resolve => httpServer.close(resolve));
    db.close();
    fs.rmSync(tempRoot, { recursive: true, force: true });
});

test("HTTP routes enforce admin, assigned operator, unassigned operator, and inactive-record scope", async () => {
    resetFixtureState();
    db.prepare("UPDATE users SET is_active = 0 WHERE id = ?").run(userIds.inactive);
    const loginResponse = await request("/api/auth/login", "admin", {
        method: "POST",
        body: { email: "admin@example.test", password: "test-admin-password" }
    });
    assert.equal(loginResponse.status, 200);
    const loginCookie = loginResponse.headers.get("set-cookie").split(";")[0];
    const currentUserResponse = await fetch(`${baseUrl}/api/auth/me`, { headers: { Cookie: loginCookie } });
    assert.equal(currentUserResponse.status, 200);

    const assignment = await request(`/api/users/${userIds.operatorA}/device-assignment`, "admin", { method: "POST", body: { device_id: 101 } });
    assert.equal(assignment.status, 200);

    assert.equal((await request(`/api/reports/dates?site_id=SITE_A`, "admin")).status, 200);
    assert.equal((await request(`/api/reports/dates?site_id=SITE_B`, "admin")).status, 200);
    const adminReadings = await responseJson(await request(`/api/readings/daily?date=${REPORT_DATE}`, "admin"));
    assert.equal(adminReadings.totalReadings, 2);

    const ownReadings = await responseJson(await request(`/api/readings/daily?date=${REPORT_DATE}&site_id=SITE_A`, userIds.operatorA));
    assert.equal(ownReadings.totalReadings, 1);
    assert.equal(ownReadings.readings[0].device_id, "DEVICE_A");
    assert.equal((await request(`/api/readings/daily?date=${REPORT_DATE}&site_id=SITE_B`, userIds.operatorA)).status, 403);
    assert.equal((await request(`/api/reports/dates?site_id=SITE_B`, userIds.operatorA)).status, 403);
    assert.equal((await request(`/api/readings/export?date=${REPORT_DATE}&site_id=SITE_B`, userIds.operatorA)).status, 403);
    assert.equal((await request(`/api/readings/export?date=${REPORT_DATE}`, userIds.operatorA)).status, 200);
    assert.equal((await request(`/api/reports/dates`, userIds.operatorB)).status, 403);
    assert.equal((await request(`/api/readings/daily?date=${REPORT_DATE}`, userIds.operatorB)).status, 403);
    assert.equal((await request(`/api/readings/export?date=${REPORT_DATE}`, userIds.operatorB)).status, 403);
    assert.equal((await request("/api/queue/stats", userIds.operatorA)).status, 403);
    assert.equal((await request("/api/queue/stats", "admin")).status, 200);
    assert.equal((await request(`/api/users/${userIds.operatorB}/device-assignment`, userIds.operatorA)).status, 403);
    assert.equal((await request(`/api/users/${userIds.operatorB}/device-assignment`, userIds.operatorA, { method: "POST", body: { device_id: 101 } })).status, 403);
    assert.equal((await request(`/api/users/${userIds.operatorB}/device-assignment`, userIds.operatorA, { method: "DELETE" })).status, 403);

    const created = await responseJson(await request("/api/users", "admin", {
        method: "POST",
        body: { name: "Integration Operator", email: "integration-operator@example.test", password: "temporary-test-password", role: "operator" }
    }));
    assert.equal(created.user.role, "operator");
    const createdId = created.user.id;
    let managedAssignment = await request(`/api/users/${createdId}/device-assignment`, "admin", { method: "POST", body: { device_id: 101 } });
    assert.equal(managedAssignment.status, 200);
    managedAssignment = await request(`/api/users/${createdId}/device-assignment`, "admin", { method: "POST", body: { device_id: 102 } });
    assert.equal(managedAssignment.status, 200);
    assert.equal((await responseJson(await request(`/api/users/${createdId}/device-assignment`))).assignment.site_id, "SITE_B");
    assert.equal((await request(`/api/users/${createdId}/device-assignment`, "admin", { method: "DELETE" })).status, 200);
    assert.equal(db.prepare("SELECT id FROM users WHERE id = ?").get(createdId).id, createdId);

    clearStatuses();
    saveStatus(READING_A, "failed", 1);
    saveStatus(READING_B, "submitted", 1);
    const statusFile = path.join(dataDir, "submission_status.json");
    const statusRows = JSON.parse(fs.readFileSync(statusFile, "utf8"));
    statusRows[0].lastError = "fixture-only hidden text";
    statusRows[0].governmentResponse = { detail: "fixture-only hidden body" };
    fs.writeFileSync(statusFile, JSON.stringify(statusRows), "utf8");
    const statusBody = await responseJson(await request(`/api/cidco/status?date=${REPORT_DATE}`, userIds.operatorA));
    assert.equal(statusBody.total, 1);
    assert.equal(statusBody.records[0].siteId, "SITE_A");
    assert.equal("lastError" in statusBody.records[0], false);
    assert.equal("governmentResponse" in statusBody.records[0], false);
    const operatorStats = await responseJson(await request(`/api/cidco/stats?date=${REPORT_DATE}`, userIds.operatorA));
    assert.equal(operatorStats.stats.total, 1);
    const globalStats = await responseJson(await request(`/api/cidco/stats?date=${REPORT_DATE}`, "admin"));
    assert.equal(globalStats.stats.total, 2);

    const forbiddenSubmission = await request("/api/cidco/submit", userIds.operatorA, { method: "POST", body: { date: REPORT_DATE, site_id: "SITE_B" } });
    assert.equal(forbiddenSubmission.status, 403);

    assert.equal((await request("/api/reports/dates", userIds.inactive)).status, 401);
    db.prepare("UPDATE devices SET is_active = 0 WHERE id = 101").run();
    assert.equal((await request(`/api/readings/daily?date=${REPORT_DATE}`, userIds.operatorA)).status, 403);
    db.prepare("UPDATE devices SET is_active = 1 WHERE id = 101").run();
    db.prepare("UPDATE sites SET is_active = 0 WHERE id = 10").run();
    assert.equal((await request(`/api/readings/daily?date=${REPORT_DATE}`, userIds.operatorA)).status, 403);
});

test("public viewer remains deny-by-default and is limited to configured active sites", async () => {
    resetFixtureState();
    db.prepare("UPDATE sites SET is_active = 0 WHERE id = 30").run();
    for (const value of [undefined, ""]) {
        if (value === undefined) delete process.env.PUBLIC_VIEWER_SITE_IDS;
        else process.env.PUBLIC_VIEWER_SITE_IDS = value;
        assert.equal((await request("/api/reports/dates", "public")).status, 403);
    }

    process.env.PUBLIC_VIEWER_SITE_IDS = "SITE_A";
    assert.equal((await request(`/api/readings/daily?date=${REPORT_DATE}&site_id=SITE_A`, "public")).status, 200);
    assert.equal((await request(`/api/readings/daily?date=${REPORT_DATE}&site_id=SITE_B`, "public")).status, 403);

    process.env.PUBLIC_VIEWER_SITE_IDS = "SITE_A,SITE_B";
    assert.equal((await request(`/api/readings/daily?date=${REPORT_DATE}&site_id=SITE_B`, "public")).status, 200);
    assert.equal((await request(`/api/readings/daily?date=${REPORT_DATE}&site_id=SITE_OFF`, "public")).status, 403);
    process.env.PUBLIC_VIEWER_SITE_IDS = "SITE_OFF";
    assert.equal((await request("/api/reports/dates", "public")).status, 403);
    const unavailableViewer = await responseJson(await request("/api/auth/me", "public"));
    assert.equal(unavailableViewer.user.site_id, null);
    assert.deepEqual(unavailableViewer.user.site_ids, []);
    process.env.PUBLIC_VIEWER_SITE_IDS = "../outside,??bad";
    assert.equal((await request("/api/reports/dates", "public")).status, 403);

    assert.equal((await request("/api/users", "public")).status, 403);
    assert.equal((await request(`/api/readings/export?date=${REPORT_DATE}`, "public")).status, 403);
    assert.equal((await request("/api/queue/stats", "public")).status, 403);
    assert.equal((await request("/api/cidco/submit", "public", { method: "POST", body: { date: REPORT_DATE } })).status, 403);
    assert.equal((await request("/api/cidco/stats?date=2026-12-25", "public")).status, 403);
    delete process.env.PUBLIC_VIEWER_SITE_IDS;
});

test("admin site management registers, switches, deactivates, preserves, and reactivates a site", async () => {
    resetFixtureState();
    const siteCode = "SITE_FEATURE_TEST_001";
    const siteReading = {
        site_id: siteCode, device_id: "DEVICE_FEATURE_TEST_001", timestamp: "2026-12-25T08:00:00.000Z",
        aqi: 31, pm25: 8, pm10: 15, temperature: 23, humidity: 44
    };
    const registration = {
        site_id: siteCode,
        name: "Feature Testing Site",
        location: "Temporary integration fixture",
        description: "Temporary site management integration test",
        device_id: siteReading.device_id
    };
    const existingCredential = db.prepare("SELECT cidco_api_key_encrypted, cidco_api_key_iv, cidco_api_key_auth_tag FROM site_credentials WHERE site_id = 10").get();

    assert.equal((await request("/api/sites", userIds.operatorA, { method: "POST", body: registration })).status, 403);
    assert.equal((await request("/api/sites", "admin", { method: "POST", body: { ...registration, site_id: "!invalid" } })).status, 400);
    assert.equal((await request("/api/sites", "admin", { method: "POST", body: { ...registration, name: " " } })).status, 400);

    let response = await request("/api/sites", "admin", { method: "POST", body: registration });
    assert.equal(response.status, 201);
    const created = (await responseJson(response)).site;
    assert.equal(created.site_id, siteCode);
    assert.equal(created.is_active, true);
    assert.equal(created.description, registration.description);
    assert.equal(created.device.device_id, siteReading.device_id);
    assert.equal(created.site_id, siteCode);
    assert.equal(db.prepare("SELECT site_id FROM devices WHERE device_id = ?").get(siteReading.device_id).site_id, created.id);
    assert.equal(getSiteCredentialStatus(created.id).configured, false);
    assert.deepEqual(db.prepare("SELECT cidco_api_key_encrypted, cidco_api_key_iv, cidco_api_key_auth_tag FROM site_credentials WHERE site_id = 10").get(), existingCredential);
    const configuredSiteResponse = await request("/api/sites", "admin", { method: "POST", body: { site_id: "SITE_FEATURE_CRED_001", name: "Feature Credential Site" } });
    assert.equal(configuredSiteResponse.status, 201);
    const configuredSite = (await responseJson(configuredSiteResponse)).site;
    const configuredSiteCredentials = await request(`/api/sites/${configuredSite.id}/cidco-credentials`, "admin", { method: "PUT", body: { cidco_api_url: "https://cidco.invalid/test", cidco_api_key: "fixture-key-sequential", public_site_id: "PUBLIC_SEQUENTIAL" } });
    assert.equal(configuredSiteCredentials.status, 200);
    assert.equal(getDecryptedSiteCredentials("SITE_FEATURE_CRED_001").cidco_api_key, "fixture-key-sequential");
    assert.equal((await request("/api/sites", "admin", { method: "POST", body: registration })).status, 409);
    const duplicateDeviceSiteCode = "SITE_FEATURE_DUPLICATE_DEVICE";
    const duplicateDeviceResponse = await request("/api/sites", "admin", { method: "POST", body: { site_id: duplicateDeviceSiteCode, name: "Duplicate Device Site", device_id: siteReading.device_id } });
    assert.equal(duplicateDeviceResponse.status, 409);
    assert.equal(db.prepare("SELECT COUNT(*) AS count FROM sites WHERE site_id = ?").get(duplicateDeviceSiteCode).count, 0);
    const invalidDeviceResponse = await request("/api/sites", "admin", { method: "POST", body: { site_id: "SITE_FEATURE_BAD_DEVICE", name: "Invalid Device Site", device_id: "bad id" } });
    assert.equal(invalidDeviceResponse.status, 400);
    assert.equal(db.prepare("SELECT COUNT(*) AS count FROM sites WHERE site_id = 'SITE_FEATURE_BAD_DEVICE'").get().count, 0);
    assert.equal((await request(`/api/readings/daily?date=${REPORT_DATE}&site_id=${siteCode}`, "admin")).status, 200);
    const emptyDashboard = await responseJson(await request(`/api/readings/daily?date=${REPORT_DATE}&site_id=${siteCode}`, "admin"));
    assert.equal(emptyDashboard.totalReadings, 0);

    const assignedDeviceId = created.device.id;
    const secondDeviceId = "DEVICE_FEATURE_TEST_002";
    assert.equal((await request(`/api/sites/${created.id}/devices`, "admin", { method: "POST", body: { device_id: secondDeviceId } })).status, 201);
    const featureDevices = await responseJson(await request(`/api/sites/${created.id}/devices`, "admin"));
    assert.deepEqual(featureDevices.devices.map((device) => device.device_id).sort(), [siteReading.device_id, secondDeviceId].sort());
    assert.equal(featureDevices.count, 2);
    assert.equal(featureDevices.devices.some((device) => Object.hasOwn(device, "api_key_hash")), false);
    const siteBDevices = await responseJson(await request("/api/sites/20/devices", "admin"));
    assert.deepEqual(siteBDevices.devices.map((device) => device.device_id), ["DEVICE_B"]);
    const emptySiteDevices = await responseJson(await request(`/api/sites/${configuredSite.id}/devices`, "admin"));
    assert.deepEqual(emptySiteDevices.devices, []);
    assert.equal((await request(`/api/users/${userIds.operatorA}/device-assignment`, "admin", { method: "POST", body: { device_id: assignedDeviceId } })).status, 200);
    const operatorStream = await openSse(userIds.operatorA);

    saveReading(siteReading);
    enqueueReading(siteReading);
    saveStatus(siteReading, "failed", 2);
    assert.equal((await request(`/api/sites/${created.id}/cidco-credentials`, userIds.operatorA)).status, 403);
    assert.equal((await request(`/api/sites/${created.id}/cidco-credentials`, "public")).status, 403);
    assert.equal((await request(`/api/sites/${created.id}/cidco-credentials`, userIds.operatorA, { method: "PUT", body: { cidco_api_url: "https://cidco.invalid/test", cidco_api_key: "operator-key-attempt", public_site_id: "PUBLIC_FEATURE" } })).status, 403);
    const partialCredentialSave = await request(`/api/sites/${created.id}/cidco-credentials`, "admin", { method: "PUT", body: { cidco_api_url: "http://invalid.test", cidco_api_key: "fixture-key-feature", public_site_id: "PUBLIC_FEATURE" } });
    assert.equal(partialCredentialSave.status, 400);
    assert.equal((await responseJson(await request("/api/sites", "admin"))).sites.some((site) => site.site_id === siteCode), true);
    assert.equal(getSiteCredentialStatus(created.id).configured, false);
    const credentialSave = await request(`/api/sites/${created.id}/cidco-credentials`, "admin", { method: "PUT", body: { cidco_api_url: "https://cidco.invalid/test", cidco_api_key: "fixture-key-feature", public_site_id: "PUBLIC_FEATURE" } });
    assert.equal(credentialSave.status, 200);
    const credentialSaveBody = await responseJson(credentialSave);
    assert.equal(credentialSaveBody.credential_status.configured, true);
    assert.equal(JSON.stringify(credentialSaveBody).includes("fixture-key-feature"), false);
    assert.equal(getDecryptedSiteCredentials(siteCode).cidco_api_key, "fixture-key-feature");
    const queueCount = getQueueStats().total;
    assert.equal(validateRegisteredDevice(siteCode, siteReading.device_id).valid, true);

    response = await request(`/api/sites/${created.id}/status`, "admin", { method: "PATCH", body: { is_active: false } });
    assert.equal(response.status, 200);
    broadcastReadingSaved(siteReading);
    assert.equal(await readSseEvent(operatorStream, "reading", 300), null);
    assert.equal(operatorStream.done, true);
    await closeSse(operatorStream);
    assert.equal((await request(`/api/reports/dates?site_id=${siteCode}`, userIds.operatorA)).status, 403);
    assert.equal((await request(`/api/reports/dates?site_id=${siteCode}`, "admin")).status, 404);
    assert.equal(validateRegisteredDevice(siteCode, siteReading.device_id).valid, false);
    assert.equal((await request(`/api/cidco/submit`, "admin", { method: "POST", body: { date: REPORT_DATE, site_id: siteCode } })).status, 404);
    const inactiveOutbound = [];
    axios.post = async (_url, payload) => {
        inactiveOutbound.push(payload.publicSiteId);
        return { status: 200, data: { success: true, readingId: `fixture-${inactiveOutbound.length}` } };
    };
    assert.equal((await request("/api/cidco/submit", "admin", { method: "POST", body: { date: REPORT_DATE } })).status, 200);
    assert.equal(inactiveOutbound.includes("PUBLIC_FEATURE"), false);
    axios.post = originalAxiosPost;

    const inactiveSite = (await responseJson(await request("/api/sites", "admin"))).sites.find((site) => site.site_id === siteCode);
    assert.equal(inactiveSite.is_active, false);
    assert.equal(getDailyReadings(REPORT_DATE, siteCode).length, 1);
    assert.equal(db.prepare("SELECT id FROM devices WHERE device_id = ?").get(siteReading.device_id).id > 0, true);
    assert.equal(getQueueStats().total, queueCount);
    assert.equal(JSON.parse(fs.readFileSync(path.join(dataDir, "submission_status.json"), "utf8")).some((record) => record.siteId === siteCode), true);
    assert.equal(db.prepare("SELECT id FROM site_credentials WHERE site_id = ?").get(created.id).id > 0, true);

    response = await request(`/api/sites/${created.id}/status`, userIds.operatorA, { method: "PATCH", body: { is_active: true } });
    assert.equal(response.status, 403);
    response = await request(`/api/sites/${created.id}/status`, "admin", { method: "PATCH", body: { is_active: true } });
    assert.equal(response.status, 200);
    assert.equal((await responseJson(await request("/api/sites", "admin"))).sites.find((site) => site.site_id === siteCode).is_active, true);
    assert.equal((await request(`/api/reports/dates?site_id=${siteCode}`, userIds.operatorA)).status, 200);

    const archiveResponse = await request(`/api/sites/${created.id}`, "admin", { method: "DELETE" });
    assert.equal(archiveResponse.status, 200);
    const archiveBody = await responseJson(archiveResponse);
    assert.equal(archiveBody.site.is_deleted, true);
    assert.equal(JSON.stringify(archiveBody).includes("fixture-key-feature"), false);
    const archivedRow = db.prepare("SELECT is_active, is_deleted FROM sites WHERE id = ?").get(created.id);
    assert.deepEqual(archivedRow, { is_active: 0, is_deleted: 1 });
    const archivedSiteList = await responseJson(await request("/api/sites", "admin"));
    const archivedSiteSummary = archivedSiteList.sites.find((site) => site.site_id === siteCode);
    assert.equal(archivedSiteSummary.is_deleted, true);
    assert.equal(JSON.stringify(archivedSiteSummary).includes("fixture-key-feature"), false);
    assert.equal((await request(`/api/sites/${created.id}`, "admin")).status, 404);
    assert.equal((await request(`/api/reports/dates?site_id=${siteCode}`, "admin")).status, 404);
    assert.equal((await request(`/api/readings/daily?date=${REPORT_DATE}&site_id=${siteCode}`, "admin")).status, 404);
    assert.equal((await request(`/api/sites/${created.id}/status`, "admin", { method: "PATCH", body: { is_active: true } })).status, 409);
    assert.equal((await request(`/api/sites/${created.id}/devices`, "admin", { method: "POST", body: { device_id: "DEVICE_ARCHIVED_TRY" } })).status, 409);
    assert.equal((await request(`/api/sites/${created.id}/cidco-credentials`, "admin")).status, 404);
    assert.equal((await request(`/api/reports/dates?site_id=${siteCode}`, userIds.operatorA)).status, 403);
    assert.equal(validateRegisteredDevice(siteCode, siteReading.device_id).valid, false);
    assert.equal(getDecryptedSiteCredentials(siteCode), null);
    assert.equal(getDailyReadings(REPORT_DATE, siteCode).length, 1);
    assert.equal(getQueueStats().total, queueCount);
    assert.equal(JSON.parse(fs.readFileSync(path.join(dataDir, "submission_status.json"), "utf8")).some((record) => record.siteId === siteCode), true);
    assert.equal(db.prepare("SELECT id FROM site_credentials WHERE site_id = ?").get(created.id).id > 0, true);
    const archivedOutbound = [];
    axios.post = async (_url, payload) => {
        archivedOutbound.push(payload.publicSiteId);
        return { status: 200, data: { success: true, readingId: `archive-fixture-${archivedOutbound.length}` } };
    };
    await request("/api/cidco/submit", "admin", { method: "POST", body: { date: REPORT_DATE } });
    assert.equal(archivedOutbound.includes("PUBLIC_FEATURE"), false);
    axios.post = originalAxiosPost;
    assert.equal((await request(`/api/readings/daily?date=${REPORT_DATE}&site_id=SITE_A`, "admin")).status, 200);
    assert.equal(validateRegisteredDevice("SITE_A", "DEVICE_A").valid, true);

    for (const siteId of [10, 20, created.id, configuredSite.id]) {
        const site = db.prepare("SELECT is_active FROM sites WHERE id = ?").get(siteId);
        if (site.is_active === 1) {
            const activeCount = db.prepare("SELECT COUNT(*) AS count FROM sites WHERE is_active = 1").get().count;
            if (activeCount > 1) db.prepare("UPDATE sites SET is_active = 0 WHERE id = ?").run(siteId);
        }
    }
    const finalSiteId = db.prepare("SELECT id FROM sites WHERE is_active = 1").get().id;
    response = await request(`/api/sites/${finalSiteId}/status`, "admin", { method: "PATCH", body: { is_active: false } });
    assert.equal(response.status, 409);
});

test("SSE delivers by current scope and removes stale or disconnected clients", async () => {
    resetFixtureState();
    const startCount = getConnectedClientCount();
    const admin = await openSse("admin");
    const operator = await openSse(userIds.operatorA);
    assert.equal(getConnectedClientCount(), startCount + 2);

    broadcastReadingSaved({ date: REPORT_DATE, site_id: "SITE_A", device_id: "DEVICE_A" });
    assert.match(await readSseReading(admin, "DEVICE_A"), /DEVICE_A/);
    assert.match(await readSseReading(operator, "DEVICE_A"), /DEVICE_A/);
    broadcastReadingSaved({ date: REPORT_DATE, site_id: "SITE_B", device_id: "DEVICE_B" });
    assert.match(await readSseReading(admin, "DEVICE_B"), /DEVICE_B/);
    assert.equal(await readSseReading(operator, "DEVICE_B", 100), null);

    db.prepare("UPDATE user_devices SET device_id = 102 WHERE user_id = ?").run(userIds.operatorA);
    broadcastReadingSaved({ date: REPORT_DATE, site_id: "SITE_B", device_id: "DEVICE_B" });
    assert.match(await readSseReading(operator, "DEVICE_B"), /DEVICE_B/);
    assert.match(await readSseReading(admin, "DEVICE_B"), /DEVICE_B/);

    db.prepare("UPDATE devices SET is_active = 0 WHERE id = 102").run();
    broadcastReadingSaved({ date: REPORT_DATE, site_id: "SITE_B", device_id: "DEVICE_B" });
    assert.equal(await readSseEvent(operator, "reading", 300), null);
    assert.equal(operator.done, true);
    await closeSse(operator);
    db.prepare("UPDATE devices SET is_active = 1 WHERE id = 102").run();

    const siteScopedOperator = await openSse(userIds.operatorA);
    db.prepare("UPDATE sites SET is_active = 0 WHERE id = 20").run();
    broadcastReadingSaved({ date: REPORT_DATE, site_id: "SITE_B", device_id: "DEVICE_B" });
    assert.match(await readSseReading(admin, "DEVICE_B"), /DEVICE_B/);
    assert.equal(await readSseReading(siteScopedOperator, "DEVICE_B", 300), null);
    assert.equal(siteScopedOperator.done, true);
    await closeSse(siteScopedOperator);
    db.prepare("UPDATE sites SET is_active = 1 WHERE id = 20").run();

    const userScopedOperator = await openSse(userIds.operatorA);
    db.prepare("UPDATE users SET is_active = 0 WHERE id = ?").run(userIds.operatorA);
    broadcastReadingSaved({ date: REPORT_DATE, site_id: "SITE_B", device_id: "DEVICE_B" });
    assert.match(await readSseReading(admin, "DEVICE_B"), /DEVICE_B/);
    assert.equal(await readSseReading(userScopedOperator, "DEVICE_B", 300), null);
    assert.equal(userScopedOperator.done, true);
    await closeSse(userScopedOperator);
    db.prepare("UPDATE users SET is_active = 1 WHERE id = ?").run(userIds.operatorA);
    assert.equal(getConnectedClientCount(), startCount + 1);

    process.env.PUBLIC_VIEWER_SITE_IDS = "SITE_A";
    const viewer = await openSse("public");
    broadcastReadingSaved({ date: REPORT_DATE, site_id: "SITE_A", device_id: "DEVICE_A" });
    assert.match(await readSseReading(viewer, "DEVICE_A"), /DEVICE_A/);
    assert.match(await readSseReading(admin, "DEVICE_A"), /DEVICE_A/);
    broadcastReadingSaved({ date: REPORT_DATE, site_id: "SITE_B", device_id: "DEVICE_B" });
    assert.equal(await readSseReading(viewer, "DEVICE_B", 100), null);
    assert.match(await readSseReading(admin, "DEVICE_B"), /DEVICE_B/);
    await closeSse(viewer);
    delete process.env.PUBLIC_VIEWER_SITE_IDS;

    for (let count = 0; count < 10; count += 1) {
        if (await readSseEvent(admin, "reading", 100) === null) break;
    }
    db.prepare("UPDATE users SET role = 'operator' WHERE id = ?").run(userIds.admin);
    broadcastReadingSaved({ date: REPORT_DATE, site_id: "SITE_B", device_id: "DEVICE_B" });
    assert.equal(await readSseEvent(admin, "reading", 300), null);
    assert.equal(admin.done, true);
    db.prepare("UPDATE users SET role = 'admin' WHERE id = ?").run(userIds.admin);
    await closeSse(admin);
    assert.equal(getConnectedClientCount(), startCount);

    const invalid = await request("/api/readings/stream", "admin", { token: "not-a-valid-session" });
    assert.equal(invalid.status, 401);
    const expired = await request("/api/readings/stream", "admin", { token: createToken("admin", { expiresIn: "-1s" }) });
    assert.equal(expired.status, 401);
    const nonExpiring = jwt.sign({ sub: String(userIds.admin) }, process.env.JWT_SECRET, {
        issuer: "aqi-monitoring-server", audience: "aqi-monitoring-dashboard"
    });
    assert.equal((await request("/api/readings/stream", "admin", { token: nonExpiring })).status, 401);

    const expiring = await openSse("admin", createToken("admin", { expiresIn: "1s" }));
    await new Promise(resolve => setTimeout(resolve, 1100));
    broadcastReadingSaved({ date: REPORT_DATE, site_id: "SITE_A", device_id: "DEVICE_A" });
    assert.equal(await readSseEvent(expiring, "reading", 300), null);
    assert.equal(expiring.done, true);
    await closeSse(expiring);

    const fakeResponse = shouldThrow => ({
        writes: [], ended: false,
        setHeader() {}, flushHeaders() {},
        write(value) { if (shouldThrow && value.includes("event: reading")) throw new Error("closed client"); this.writes.push(value); },
        end() { this.ended = true; }
    });
    const brokenResponse = fakeResponse(true);
    const healthyResponse = fakeResponse(false);
    const fakeRequests = [];
    const addFake = response => {
        const req = new EventEmitter();
        req.user = { id: userIds.admin, role: "admin" };
        req.authExpiresAt = Date.now() + 5000;
        fakeRequests.push(req);
        addClient(req, response);
    };
    const fakeStartCount = getConnectedClientCount();
    addFake(brokenResponse);
    addFake(healthyResponse);
    broadcastReadingSaved({ date: REPORT_DATE, site_id: "SITE_A", device_id: "DEVICE_A" });
    assert.equal(brokenResponse.ended, true);
    assert.equal(healthyResponse.writes.some(value => value.includes("event: reading")), true);
    assert.equal(getConnectedClientCount(), fakeStartCount + 1);
    for (const req of fakeRequests) req.emit("close");
    assert.equal(getConnectedClientCount(), fakeStartCount);
});

test("CIDCO HTTP submissions filter readings before mocked outbound calls", async () => {
    resetFixtureState();
    const credentialStatus = await responseJson(await request("/api/sites/10/cidco-credentials"));
    assert.equal(credentialStatus.credential_status.configured, true);
    assert.equal(JSON.stringify(credentialStatus).includes("fixture-key-a"), false);
    assert.equal(JSON.stringify(credentialStatus).includes("encrypted"), false);
    const outbound = [];
    axios.post = async (_url, payload) => {
        outbound.push(payload.publicSiteId);
        return { status: 200, data: { success: true, readingId: `fixture-${outbound.length}` } };
    };
    clearStatuses();

    let response = await request("/api/cidco/submit", "admin", { method: "POST", body: { date: REPORT_DATE } });
    assert.equal(response.status, 200);
    assert.deepEqual(outbound, ["PUBLIC_A", "PUBLIC_B"]);

    clearStatuses();
    outbound.length = 0;
    response = await request("/api/cidco/submit", "admin", { method: "POST", body: { date: REPORT_DATE, site_id: "SITE_A" } });
    assert.equal(response.status, 200);
    assert.deepEqual(outbound, ["PUBLIC_A"]);

    clearStatuses();
    outbound.length = 0;
    response = await request("/api/cidco/submit", userIds.operatorA, { method: "POST", body: { date: REPORT_DATE } });
    assert.equal(response.status, 200);
    assert.deepEqual(outbound, ["PUBLIC_A"]);

    clearStatuses();
    outbound.length = 0;
    response = await request("/api/cidco/submit", userIds.operatorA, { method: "POST", body: { date: REPORT_DATE, site_id: "SITE_B" } });
    assert.equal(response.status, 403);
    assert.deepEqual(outbound, []);

    db.prepare("DELETE FROM site_credentials WHERE site_id = 20").run();
    response = await request("/api/cidco/submit", "admin", { method: "POST", body: { date: REPORT_DATE, site_id: "SITE_B" } });
    assert.equal(response.status, 400);
    const missingCredentialResult = await responseJson(response);
    assert.equal(missingCredentialResult.results.skipped, 1);
    assert.equal(missingCredentialResult.results.missingCredentials, 1);
    assert.deepEqual(outbound, []);
    saveSiteCredentials(20, { cidco_api_url: "https://cidco.invalid/test", cidco_api_key: "fixture-key-b", public_site_id: "PUBLIC_B" });

    clearStatuses();
    outbound.length = 0;
    response = await request("/api/cidco/submit", "admin", { method: "POST", body: { date: REPORT_DATE, site_id: "SITE_A" } });
    assert.equal(response.status, 200);
    const callsAfterSubmit = outbound.length;
    response = await request("/api/cidco/submit", "admin", { method: "POST", body: { date: REPORT_DATE, site_id: "SITE_A" } });
    assert.equal(response.status, 200);
    assert.equal(outbound.length, callsAfterSubmit);

    clearStatuses();
    saveStatus(READING_A, "unknown", 1);
    saveStatus(READING_B, "failed", 5);
    outbound.length = 0;
    response = await request("/api/cidco/submit", "admin", { method: "POST", body: { date: REPORT_DATE } });
    assert.equal(response.status, 400);
    assert.deepEqual(outbound, []);
    const skipped = await responseJson(response);
    assert.equal(skipped.results.unknown, 1);
    assert.equal(skipped.results.failed, 1);

    clearStatuses();
    outbound.length = 0;
    axios.post = async (_url, payload) => {
        outbound.push(payload.publicSiteId);
        return { status: 200, data: { success: false } };
    };
    response = await request("/api/cidco/submit", "admin", { method: "POST", body: { date: REPORT_DATE, site_id: "SITE_A" } });
    assert.equal(response.status, 400);
    assert.deepEqual(outbound, ["PUBLIC_A"]);

    clearStatuses();
    outbound.length = 0;
    let releaseOutbound;
    let enteredOutbound;
    const outboundEntered = new Promise(resolve => { enteredOutbound = resolve; });
    const outboundGate = new Promise(resolve => { releaseOutbound = resolve; });
    axios.post = async () => {
        enteredOutbound();
        return outboundGate;
    };
    const firstSubmission = request("/api/cidco/submit", "admin", { method: "POST", body: { date: REPORT_DATE, site_id: "SITE_A" } });
    await outboundEntered;
    const concurrentResponse = await request("/api/cidco/submit", "admin", { method: "POST", body: { date: REPORT_DATE, site_id: "SITE_A" } });
    assert.equal(concurrentResponse.status, 400);
    releaseOutbound({ status: 200, data: { success: true, readingId: "fixture-concurrent" } });
    assert.equal((await firstSubmission).status, 200);
});

test("CIDCO retry and failure outcomes use mocked HTTP responses", async () => {
    resetFixtureState();
    const outbound = [];
    const httpFailure = status => {
        const error = new Error(`fixture HTTP ${status}`);
        error.response = { status, data: { message: "fixture response" } };
        return error;
    };

    clearStatuses();
    let statuses = [500, 502, 503, 200];
    axios.post = async (_url, payload) => {
        outbound.push(payload.publicSiteId);
        const status = statuses.shift();
        if (status !== 200) throw httpFailure(status);
        return { status: 200, data: { success: true, readingId: "fixture-retried" } };
    };
    let response = await request("/api/cidco/submit", "admin", { method: "POST", body: { date: REPORT_DATE, site_id: "SITE_A" } });
    assert.equal(response.status, 200);
    assert.deepEqual(outbound, ["PUBLIC_A", "PUBLIC_A", "PUBLIC_A", "PUBLIC_A"]);
    let records = JSON.parse(fs.readFileSync(path.join(dataDir, "submission_status.json"), "utf8"));
    assert.equal(records[0].status, "submitted");
    assert.equal(records[0].attempts, 4);
    response = await request("/api/cidco/submit", "admin", { method: "POST", body: { date: REPORT_DATE, site_id: "SITE_A" } });
    assert.equal(response.status, 200);
    assert.equal(outbound.length, 4, "submitted readings are not sent again");

    for (const kind of ["timeout", "reset"]) {
        clearStatuses();
        outbound.length = 0;
        axios.post = async () => {
            outbound.push("PUBLIC_A");
            const error = new Error(kind === "timeout" ? "fixture timeout" : "fixture connection reset");
            error.code = kind === "timeout" ? "ECONNABORTED" : "ECONNRESET";
            throw error;
        };
        response = await request("/api/cidco/submit", "admin", { method: "POST", body: { date: REPORT_DATE, site_id: "SITE_A" } });
        assert.equal(response.status, 400);
        records = JSON.parse(fs.readFileSync(path.join(dataDir, "submission_status.json"), "utf8"));
        assert.equal(records[0].status, "unknown");
        assert.equal(records[0].attempts, 1);
        assert.equal(outbound.length, 1);
    }

    clearStatuses();
    outbound.length = 0;
    axios.post = async () => {
        outbound.push("PUBLIC_A");
        throw httpFailure(400);
    };
    response = await request("/api/cidco/submit", "admin", { method: "POST", body: { date: REPORT_DATE, site_id: "SITE_A" } });
    assert.equal(response.status, 400);
    records = JSON.parse(fs.readFileSync(path.join(dataDir, "submission_status.json"), "utf8"));
    assert.equal(records[0].status, "failed");
    assert.equal(records[0].attempts, 1);
    assert.equal(outbound.length, 1);

    clearStatuses();
    outbound.length = 0;
    axios.post = async () => {
        outbound.push("PUBLIC_A");
        throw httpFailure(503);
    };
    response = await request("/api/cidco/submit", "admin", { method: "POST", body: { date: REPORT_DATE, site_id: "SITE_A" } });
    assert.equal(response.status, 400);
    records = JSON.parse(fs.readFileSync(path.join(dataDir, "submission_status.json"), "utf8"));
    assert.equal(records[0].status, "failed");
    assert.equal(records[0].attempts, 5);
    assert.equal(outbound.length, 5);
});

test("mixed CIDCO and NMMC authorities preserve per-site dispatch and pending state", async () => {
    resetFixtureState();
    db.prepare("UPDATE sites SET government_authority = 'NMMC' WHERE site_id = 'SITE_B'").run();
    clearStatuses();
    const outbound = [];
    axios.post = async (_url, payload, options) => {
        outbound.push({ publicSiteId: payload.publicSiteId, key: options.headers['X-API-KEY'] });
        return { status: 200, data: { success: true, readingId: 'fixture-cidco' } };
    };
    const nmmc = await sendReadingToNMMC(READING_B);
    assert.equal(nmmc.status, "configuration_pending");
    assert.equal(nmmc.success, false);
    const result = await submitDailyCsv(REPORT_DATE);
    assert.equal(result.results.configurationPending, 1);
    assert.equal(result.results.submitted, 1);
    assert.deepEqual(outbound, [{ publicSiteId: "PUBLIC_A", key: "fixture-key-a" }]);
    const pending = readSubmissionStatus().find(record => record.siteId === "SITE_B");
    assert.equal(pending.status, "configuration_pending");
    assert.equal(pending.attempts, 0);
    assert.equal(getDailySubmissionStats(REPORT_DATE).configurationPending, 1);
    assert.equal(getDailySubmissionStats(REPORT_DATE).submitted, 1);
    assert.equal(getDailySubmissionStats(REPORT_DATE).failed, 0);

    clearStatuses();
    fs.writeFileSync(path.join(dataDir, "submission_queue.json"), "[]", "utf8");
    enqueueReading(READING_A);
    enqueueReading(READING_B);
    await processQueue();
    const queue = JSON.parse(fs.readFileSync(path.join(dataDir, "submission_queue.json"), "utf8"));
    assert.equal(queue.find(item => item.reading.site_id === "SITE_B").status, "configuration_pending");
    assert.equal(queue.find(item => item.reading.site_id === "SITE_B").attempts, 0);
    assert.equal(queue.find(item => item.reading.site_id === "SITE_A").status, "submitted");
    assert.equal(outbound.filter(item => item.publicSiteId === "PUBLIC_B").length, 0);
});

test("new PM-only firmware payload validates and persists by wildcard topic site", async () => {
    resetFixtureState();
    const siteName = 'Construction Site, Phase "North"';
    const payload = { site_id: "SITE_A", device_id: "DEVICE_A", SITE: siteName, LONGITUDE: 72.8777, LATITUDE: 19.076, timestamp: "2026-12-27T09:00:00Z", pm25: 35.5, pm10: 68 };
    assert.equal(validateSensorData(payload).valid, true);
    for (const siteId of ["SITE_A", "SITE_B"]) {
        assert.equal(extractSiteIdFromTopic(`airquality/${siteId}/sensors`), siteId);
    }
    processIncomingReading("airquality/SITE_A/sensors", Buffer.from(JSON.stringify(payload)));
    const saved = getDailyReadings("2026-12-27", "SITE_A").find(item => item.device_id === "DEVICE_A" && item.timestamp === payload.timestamp);
    assert.ok(saved);
    assert.equal(saved.aqi, null);
    assert.equal(saved.temperature, null);
    assert.equal(saved.humidity, null);
    assert.equal(saved.pm25, 35.5);
    assert.equal(saved.LONGITUDE, 72.8777);
    assert.equal(saved.LATITUDE, 19.076);
    const dailyResponse = await responseJson(await request("/api/readings/daily?date=2026-12-27&site_id=SITE_A", "admin"));
    const apiSaved = dailyResponse.readings.find(item => item.timestamp === payload.timestamp);
    assert.equal(apiSaved.SITE, siteName);
    assert.equal(apiSaved.LONGITUDE, payload.LONGITUDE);
    assert.equal(apiSaved.LATITUDE, payload.LATITUDE);

    const historicalPath = path.join(readingsDir, "sites", "SITE_A", "2026-12-26.csv");
    fs.mkdirSync(path.dirname(historicalPath), { recursive: true });
    fs.writeFileSync(
        historicalPath,
        "site_id,device_id,timestamp,aqi,pm25,pm10,temperature,humidity,received_at\n" +
        "SITE_A,DEVICE_A,2026-12-26T09:00:00.000Z,44,14,25,24,48,2026-12-26T09:01:00.000Z\n",
        "utf8"
    );
    initializeCsvStorage();
    const migratedApiResponse = await responseJson(await request("/api/readings/daily?date=2026-12-26&site_id=SITE_A", "admin"));
    assert.equal(migratedApiResponse.readings.length, 1);
    assert.equal(migratedApiResponse.readings[0].pm25, 14);
    assert.equal(migratedApiResponse.readings[0].SITE, null);
    assert.equal(migratedApiResponse.readings[0].LONGITUDE, null);
    assert.equal(migratedApiResponse.readings[0].LATITUDE, null);

    assert.equal(getDailyReadings("2026-12-27", "SITE_B").some(item => item.timestamp === payload.timestamp), false);
    assert.equal(validateSensorData({ ...payload, LONGITUDE: 181 }).valid, false);
    assert.equal(validateSensorData({ ...payload, LATITUDE: -91 }).valid, false);
    assert.equal(validateSensorData({ ...payload, LONGITUDE: "72.8777" }).valid, false);
    assert.equal(validateSensorData({ ...payload, LATITUDE: "19.076" }).valid, false);
    assert.equal(validateSensorData({ ...payload, SITE: null, LONGITUDE: null, LATITUDE: null }).valid, true);
    assert.equal(validateSensorData({ ...payload, timestamp: "bad" }).valid, false);
    assert.equal(validateSensorData({ ...payload, pm25: -1 }).valid, false);
    assert.equal(validateSensorData({ ...payload, pm10: undefined }).valid, false);
    processIncomingReading("airquality/SITE_B/sensors", Buffer.from(JSON.stringify(payload)));
});

test("frontend build and source expose the requested role controls", async () => {
    const appSource = fs.readFileSync(path.join(__dirname, "../dashboard/src/App.jsx"), "utf8");
    const userSource = fs.readFileSync(path.join(__dirname, "../dashboard/src/userManagement.jsx"), "utf8");
    const siteSource = fs.readFileSync(path.join(__dirname, "../dashboard/src/siteManagement.jsx"), "utf8");
    const cssSource = fs.readFileSync(path.join(__dirname, "../dashboard/src/App.css"), "utf8");
    const mqttSource = fs.readFileSync(path.join(__dirname, "../src/mqttClient.js"), "utf8");
    const csvSource = fs.readFileSync(path.join(__dirname, "../src/csvStorage.js"), "utf8");
    const credentialSource = fs.readFileSync(path.join(__dirname, "../src/sites/siteCredentialService.js"), "utf8");
    assert.match(userSource, /device-assignment/);
    assert.match(userSource, /Unassigned/);
    assert.match(userSource, /value="operator"/);
    assert.match(appSource, /user\.role === "admin"/);
    assert.match(appSource, /user\.site_ids/);
    assert.match(appSource, /activePage === "users" && user\.role === "admin"/);
    assert.match(appSource, /canManageSubmissions &&/);
    assert.match(appSource, /canExportCSV &&/);
    assert.match(appSource, /admin-site-switcher/);
    assert.match(appSource, /activeSites\.map/);
    assert.match(siteSource, /Register new site/);
    assert.match(siteSource, /SITE NAME/);
    assert.match(siteSource, /SITE ID/);
    assert.match(siteSource, /DEVICE IDs/);
    assert.doesNotMatch(siteSource, /DEVICE COUNT/);
    assert.match(siteSource, /No devices registered/);
    assert.doesNotMatch(siteSource, /copyIdentifier|copy-id-button/);
    assert.match(siteSource, /method: "DELETE"/);
    assert.match(siteSource, /Historical CSV readings, SQLite records, government submission history, queued records, and credentials will be preserved/);
    assert.match(siteSource, /site\.is_deleted\s*\? "Archived"\s*:\s*site\.is_active/);
    assert.match(cssSource, /\.button-danger/);
    assert.match(cssSource, /background: var\(--white\)/);
    assert.match(siteSource, /className="site-actions"/);
    assert.match(siteSource, /className="site-actions-menu"/);
    assert.match(cssSource, /\.site-row-actions\s*\{[\s\S]*?width: 292px/);
    assert.match(siteSource, /CIDCO API Configuration \(Optional\)/);
    assert.match(siteSource, /const hasCredentialInput = isCidco && Boolean\(/);
    assert.match(siteSource, /hasCredentialInput &&/);
    assert.match(siteSource, /form\.cidco_api_key\.trim\(\) &&\s*form\.cidco_api_url\.trim\(\) &&\s*form\.public_site_id\.trim\(\)/);
    assert.match(siteSource, /You can leave all three blank and configure them later\./);
    assert.match(siteSource, /The site was created, but CIDCO credentials were not saved/);
    assert.match(siteSource, /Deactivate/);
    assert.match(siteSource, /site\.is_active \? "Deactivate" : "Activate"/);
    assert.match(mqttSource, /airquality\/\+\/sensors/);
    assert.match(mqttSource, /validateRegisteredDevice/);
    assert.match(mqttSource, /reading\.site_id !== topicSiteId/);
    assert.match(csvSource, /MAX_CSV_FILES = 100/);
    assert.match(credentialSource, /getDecryptedSiteCredentials/);
});

test("CSV site persistence, retention, and registered-device validation remain intact", async () => {
    resetFixtureState();
    assert.equal(getDailyReadings(REPORT_DATE, "SITE_A").length, 1);
    assert.equal(getDailyReadings(REPORT_DATE, "SITE_B").length, 1);
    assert.equal(validateRegisteredDevice("SITE_A", "DEVICE_A").valid, true);
    assert.equal(validateRegisteredDevice("SITE_B", "DEVICE_A").valid, false);
    db.prepare("UPDATE devices SET is_active = 0 WHERE id = 101").run();
    assert.equal(validateRegisteredDevice("SITE_A", "DEVICE_A").valid, false);
    db.prepare("UPDATE devices SET is_active = 1 WHERE id = 101").run();

    const expiredFile = path.join(readingsDir, "sites", "SITE_A", "2026-01-01.csv");
    fs.mkdirSync(path.dirname(expiredFile), { recursive: true });
    fs.writeFileSync(expiredFile, "site_id,device_id\nSITE_A,DEVICE_A\n", "utf8");
    enforceRetention();
    assert.equal(fs.existsSync(expiredFile), false);
    assert.equal(fs.existsSync(path.join(readingsDir, "sites", "SITE_A", `${REPORT_DATE}.csv`)), true);

    const legacyDate = "2026-12-24";
    const legacyFile = path.join(readingsDir, `${legacyDate}.csv`);
    const legacyRow = "SITE_A,DEVICE_A,2026-12-24T06:00:00.000Z,40,10,18,24,45,2026-12-24T06:01:00.000Z";
    fs.writeFileSync(legacyFile, `site_id,device_id,timestamp,aqi,pm25,pm10,temperature,humidity,received_at\n${legacyRow}\n`, "utf8");
    initializeCsvStorage();
    const legacyBackup = path.join(readingsDir, "legacy-backup", `${legacyDate}.csv`);
    assert.equal(fs.existsSync(legacyFile), false);
    assert.match(fs.readFileSync(legacyBackup, "utf8"), /SITE_A,DEVICE_A/);

    const conflictDate = "2026-12-23";
    const conflictSource = path.join(readingsDir, `${conflictDate}.csv`);
    const conflictBackup = path.join(readingsDir, "legacy-backup", `${conflictDate}.csv`);
    fs.writeFileSync(conflictSource, `site_id,device_id,timestamp,aqi,pm25,pm10,temperature,humidity,received_at\n${legacyRow}\n`, "utf8");
    fs.writeFileSync(conflictBackup, "preserve existing backup\n", "utf8");
    assert.throws(() => initializeCsvStorage(), /Migration stopped to prevent overwriting it/);
    assert.equal(fs.readFileSync(conflictBackup, "utf8"), "preserve existing backup\n");
    assert.equal(fs.existsSync(conflictSource), true);
});

test("MQTT startup subscribes to the configured pattern and validates site/device before persistence", async () => {
    resetFixtureState();
    assert.equal(extractSiteIdFromTopic("airquality/SITE_A/sensors"), "SITE_A");
    assert.equal(extractSiteIdFromTopic("airquality/SITE_A/other"), null);

    let subscribedTopic;
    let subscribedOptions;
    const client = new EventEmitter();
    client.connected = true;
    client.stream = null;
    client.subscribe = (topic, options, callback) => {
        subscribedTopic = topic;
        subscribedOptions = options;
        callback(null, [{ topic, qos: options.qos }]);
    };
    let connectedUrl;
    mqttConnectStub = (url) => {
        connectedUrl = url;
        return client;
    };
    const returnedClient = startMqttClient();
    assert.equal(returnedClient, client);
    assert.equal(connectedUrl, "mqtts://fixture.invalid");
    client.emit("connect", { sessionPresent: false, returnCode: 0 });
    assert.equal(subscribedTopic, "airquality/+/sensors");
    assert.equal(subscribedOptions.qos, 1);

    const validReading = {
        site_id: "SITE_B", device_id: "DEVICE_B", timestamp: "2026-12-26T08:00:00.000Z",
        aqi: 55, pm25: 16, pm10: 25, temperature: 24, humidity: 49
    };
    client.emit("message", "airquality/SITE_B/sensors", Buffer.from(JSON.stringify(validReading)));
    assert.equal(getDailyReadings("2026-12-26", "SITE_B").length, 1);
    assert.equal(getQueueStats().total, 1);
    db.prepare("UPDATE sites SET is_active = 0 WHERE id = 20").run();
    client.emit("message", "airquality/SITE_B/sensors", Buffer.from(JSON.stringify({ ...validReading, timestamp: "2026-12-26T08:05:00.000Z" })));
    assert.equal(getDailyReadings("2026-12-26", "SITE_B").length, 1);
    db.prepare("UPDATE sites SET is_active = 1 WHERE id = 20").run();
    assert.ok(db.prepare("SELECT last_seen_at FROM devices WHERE id = 102").get().last_seen_at);

    client.emit("message", "airquality/SITE_B/sensors", Buffer.from(JSON.stringify({ ...validReading, site_id: "SITE_A" })));
    client.emit("message", "airquality/SITE_B/sensors", Buffer.from(JSON.stringify({ ...validReading, device_id: "UNKNOWN_DEVICE" })));
    client.emit("message", "airquality/SITE_B/sensors", Buffer.from(JSON.stringify(validReading)));
    assert.equal(getDailyReadings("2026-12-26", "SITE_B").length, 1);
    assert.equal(getQueueStats().total, 1);
    db.prepare("UPDATE sites SET is_active = 0, is_deleted = 1 WHERE id = 20").run();
    client.emit("message", "airquality/SITE_B/sensors", Buffer.from(JSON.stringify({ ...validReading, timestamp: "2026-12-26T08:10:00.000Z" })));
    assert.equal(getDailyReadings("2026-12-26", "SITE_B").length, 1);
    assert.equal(getQueueStats().total, 1);
    mqttConnectStub = null;
});
