
const mqtt = require("mqtt");
const crypto = require("crypto");

const {
    validateSensorData,
    validateRegisteredDevice
} = require("./validation");

const { saveReading } = require("./csvStorage");
const { enqueueReading } = require("./submissionQueue");
const { ingestDeviceStatus } = require("./devices/deviceStatusService");
const { markSensorReadingReceived } = require("./devices/deviceCommunicationService");

const {
    initializeDeduplication,
    hasProcessedReading,
    markReadingProcessed
} = require("./deduplication");

const {
    broadcastReadingSaved
} = require("./liveUpdates");

const MQTT_URL = process.env.MQTT_URL;
const MQTT_USERNAME = process.env.MQTT_USERNAME;
const MQTT_PASSWORD = process.env.MQTT_PASSWORD;

const MQTT_TOPIC =
    process.env.MQTT_TOPIC || "airquality/+/sensors";

const MQTT_QOS = Number(process.env.MQTT_QOS || 1);

const RECONNECT_PERIOD = Number(
    process.env.MQTT_RECONNECT_PERIOD || 5000
);

const CONNECT_TIMEOUT = Number(
    process.env.MQTT_CONNECT_TIMEOUT || 30000
);

let sharedClient = null;

function createReadingFingerprint(reading) {
    const uniqueData = [
        reading.site_id,
        reading.device_id,
        reading.timestamp,
        reading.aqi,
        reading.pm25,
        reading.pm10,
        reading.temperature,
        reading.humidity
    ].join("|");

    return crypto
        .createHash("sha256")
        .update(uniqueData)
        .digest("hex");
}

// Extract the site ID from the configured MQTT topic pattern.
// Example: airquality/+/sensors
// Incoming: airquality/SITE001/sensors
function extractSiteIdFromTopic(topic) {
    const expectedSegments = MQTT_TOPIC.split("/");
    const actualSegments = topic.split("/");

    if (expectedSegments.length !== actualSegments.length) {
        return null;
    }

    const wildcardIndexes = [];

    for (let i = 0; i < expectedSegments.length; i++) {
        if (expectedSegments[i] === "+") {
            wildcardIndexes.push(i);
            continue;
        }

        if (
            expectedSegments[i] !== actualSegments[i] ||
            actualSegments[i] === ""
        ) {
            return null;
        }
    }

    // We need exactly one wildcard to identify the site.
    if (wildcardIndexes.length !== 1) {
        return null;
    }

    const siteId = actualSegments[wildcardIndexes[0]];

    return siteId || null;
}

function processIncomingReading(topic, message) {
    console.log("[MQTT] Message received:", {
        topic,
        bytes: message.length
    });

    let reading;

    try {
        reading = JSON.parse(message.toString());
    } catch (error) {
        console.error("[MQTT] Invalid JSON:", error.message);
        return;
    }

    // 1. Identify site from MQTT topic.
    const topicSiteId = extractSiteIdFromTopic(topic);

    if (!topicSiteId) {
        console.warn("[MQTT] Rejected unexpected topic:", topic);
        return;
    }

    if (
        reading === null ||
        typeof reading !== "object" ||
        Array.isArray(reading)
    ) {
        console.warn("[MQTT] Rejected non-object sensor payload:", {
            topicSiteId
        });
        return;
    }

    console.log("[MQTT] Sensor payload identified:", {
        topicSiteId,
        payloadSiteId: reading.site_id || null,
        deviceId: reading.device_id || null,
        hasSiteMetadata: typeof reading.SITE === "string" && Boolean(reading.SITE.trim()),
        hasLongitude: typeof reading.LONGITUDE === "number",
        hasLatitude: typeof reading.LATITUDE === "number"
    });

    // 2. Ensure the payload belongs to the topic's site.
    if (reading.site_id !== topicSiteId) {
        console.warn("[MQTT] Site ID mismatch. Reading rejected.", {
            topicSiteId,
            payloadSiteId: reading.site_id,
            deviceId: reading.device_id
        });
        return;
    }

    // 3. Validate sensor payload.
    const validation = validateSensorData(reading);

    if (!validation.valid) {
        console.warn("[MQTT] Invalid sensor reading:", {
            siteId: topicSiteId,
            deviceId: reading.device_id,
            errors: validation.errors
        });
        return;
    }

    // 4. Verify site/device registration and active status.
    let registration;

    try {
        registration = validateRegisteredDevice(
            topicSiteId,
            reading.device_id
        );
    } catch (error) {
        console.error(
            "[MQTT] Device registration lookup failed:",
            error.message
        );
        return;
    }

    if (!registration.valid) {
        console.warn("[MQTT] Unregistered or inactive device:", {
            siteId: topicSiteId,
            deviceId: reading.device_id,
            reason: registration.message
        });
        return;
    }

    // 5. Deduplicate the reading.
    const fingerprint = createReadingFingerprint(reading);

    try {
        if (hasProcessedReading(fingerprint)) {
            console.log("[MQTT] Duplicate reading ignored:", {
                siteId: topicSiteId,
                deviceId: reading.device_id
            });
            return;
        }
    } catch (error) {
        console.error(
            "[MQTT] Deduplication check failed:",
            error.message
        );
        return;
    }

    // 6. Save the reading.
    let storageResult;

    try {
        storageResult = saveReading(reading);

        if (storageResult.duplicate) {
            console.log("[MQTT] Duplicate device timestamp ignored:", {
                siteId: topicSiteId,
                deviceId: reading.device_id,
                timestamp: reading.timestamp
            });
            return;
        }

        console.log("[MQTT] Reading saved:", {
            siteId: topicSiteId,
            deviceId: reading.device_id,
            file: storageResult.file
        });
    } catch (error) {
        console.error("[MQTT] CSV storage failed:", error.message);
        return;
    }

    try {
        markSensorReadingReceived(reading.device_id, topicSiteId, storageResult.received_at);
    } catch (error) {
        console.error("[MQTT] Device communication timestamp update failed:", error.message);
    }

    // 7. Notify connected dashboards.
    try {
        broadcastReadingSaved({
            date: storageResult.date,
            device_id: reading.device_id,
            site_id: topicSiteId
        });

        console.log("[MQTT] Dashboard notification sent:", {
            siteId: topicSiteId,
            deviceId: reading.device_id
        });
    } catch (error) {
        console.error(
            "[MQTT] Live dashboard notification failed:",
            error.message
        );
    }

    // 8. Add the reading to the CIDCO submission queue.
    try {
        enqueueReading(reading);

        console.log("[MQTT] Reading added to submission queue.");
    } catch (error) {
        console.error("[MQTT] Queue insertion failed:", error.message);
        return;
    }

    // 9. Mark as processed after successful storage and queue insertion.
    try {
        markReadingProcessed(fingerprint);

        console.log("[MQTT] Reading successfully processed:", {
            siteId: topicSiteId,
            deviceId: reading.device_id
        });
    } catch (error) {
        console.error(
            "[MQTT] Failed to mark reading as processed:",
            error.message
        );
    }
}

function processIncomingDeviceStatus(topic, message) {
    const parts = topic.split("/");
    if (parts.length !== 5 || parts[0] !== "airquality" || !parts[1] ||
        parts[2] !== "devices" || !parts[3] || parts[4] !== "status") {
        console.warn("[MQTT] Rejected unexpected status topic:", topic);
        return;
    }
    let payload;
    try {
        payload = JSON.parse(message.toString());
        if (payload.site_id !== parts[1] || payload.device_id !== parts[3]) {
            throw new Error("Status topic and payload identity do not match.");
        }
        ingestDeviceStatus(payload);
    } catch (error) {
        console.warn("[MQTT] Invalid device status:", error.message);
    }
}

function publishMqtt(topic, payload, options = { qos: 1, retain: true }) {
    if (!sharedClient || !sharedClient.connected) {
        return Promise.reject(new Error("MQTT client is not connected; message remains pending."));
    }
    return new Promise((resolve, reject) => {
        sharedClient.publish(topic, payload, options, error => error ? reject(error) : resolve());
    });
}

function startMqttClient() {
    if (!MQTT_URL || !MQTT_USERNAME || !MQTT_PASSWORD) {
        throw new Error(
            "MQTT configuration missing. Check MQTT_URL, MQTT_USERNAME and MQTT_PASSWORD in .env"
        );
    }

    if (!MQTT_URL.startsWith("mqtts://")) {
        throw new Error(
            "MQTT connection must use mqtts:// for TLS."
        );
    }

    if (![0, 1, 2].includes(MQTT_QOS)) {
        throw new Error("MQTT_QOS must be 0, 1 or 2.");
    }

    initializeDeduplication();

    const options = {
        username: MQTT_USERNAME,
        password: MQTT_PASSWORD,
        clientId: `aqi_backend_${process.pid}`,
        rejectUnauthorized: true,
        reconnectPeriod: RECONNECT_PERIOD,
        connectTimeout: CONNECT_TIMEOUT,
        clean: true
    };

    const clientId = options.clientId;

    console.log("========== MQTT DIAGNOSTICS ==========");
    console.log("MQTT client ID:", clientId);
    console.log("MQTT protocol:", "MQTT 3.1.1");
    console.log("MQTT topic:", MQTT_TOPIC);
    console.log("MQTT QoS:", MQTT_QOS);
    console.log("Reconnect period:", RECONNECT_PERIOD);
    console.log("Connect timeout:", CONNECT_TIMEOUT);
    console.log("Keepalive:", options.keepalive || 60);
    console.log("Clean session:", options.clean);
    console.log("======================================");

    console.log("Connecting to EMQX Cloud...");

    const client = mqtt.connect(MQTT_URL, options);
    sharedClient = client;

    client.on("connect", (connack) => {
        console.log(
            `[MQTT CONNECT] ${new Date().toISOString()}`,
            {
                clientId,
                sessionPresent: connack.sessionPresent,
                returnCode: connack.returnCode
            }
        );

        client.subscribe(
            [MQTT_TOPIC, "airquality/+/devices/+/status"],
            { qos: MQTT_QOS },
            (error, granted) => {
                if (error) {
                    console.error(
                        "[MQTT SUBSCRIBE ERROR]",
                        error.message
                    );
                    return;
                }

                console.log("[MQTT SUBSCRIBE SUCCESS]", granted);
            }
        );
        Promise.resolve().then(() => require("./calibration/calibrationPublisher").retryPendingCalibrationPublishes())
            .catch(error => console.error("[MQTT] Calibration outbox retry failed:", error.message));
        Promise.resolve().then(() => require("./ota/otaService").retryQueuedOtaDeployments())
            .catch(error => console.error("[MQTT] OTA outbox retry failed:", error.message));
    });

    client.on("message", (topic, message) => {
        if (topic.endsWith("/status")) {
            processIncomingDeviceStatus(topic, message);
        } else {
            processIncomingReading(topic, message);
        }
    });

    client.on("error", (error) => {
        console.error("[MQTT ERROR]", {
            timestamp: new Date().toISOString(),
            name: error.name,
            message: error.message,
            code: error.code,
            errno: error.errno,
            syscall: error.syscall
        });
    });

    client.on("reconnect", () => {
        console.warn("[MQTT RECONNECT]", new Date().toISOString());
    });

    client.on("close", () => {
        console.warn(
            "[MQTT CLOSE]",
            new Date().toISOString(),
            "Connected:",
            client.connected
        );
    });

    client.on("offline", () => {
        console.warn("[MQTT OFFLINE]", new Date().toISOString());
    });

    client.on("disconnect", (packet) => {
        console.warn(
            "[MQTT DISCONNECT PACKET]",
            new Date().toISOString(),
            packet
        );
    });

    client.on("end", () => {
        console.warn("[MQTT END]", new Date().toISOString());
    });

    client.on("connect", () => {
        const stream = client.stream;

        if (!stream) return;

        stream.on("error", (error) => {
            console.error("[MQTT SOCKET ERROR]", {
                timestamp: new Date().toISOString(),
                message: error.message,
                code: error.code,
                syscall: error.syscall
            });
        });

        stream.on("close", (hadError) => {
            console.warn(
                "[MQTT SOCKET CLOSE]",
                new Date().toISOString(),
                "Had error:",
                hadError
            );
        });
    });

    return client;
}

module.exports = {
    startMqttClient,
    createReadingFingerprint,
    extractSiteIdFromTopic,
    processIncomingReading,
    processIncomingDeviceStatus,
    publishMqtt
};
