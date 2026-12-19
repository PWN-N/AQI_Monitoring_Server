
const mqtt = require("mqtt");
const crypto = require("crypto");

//const { validateSensorData } = require("./validation");
const { saveReading } = require("./csvStorage");
const { enqueueReading } = require("./submissionQueue");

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

    // Successful connection.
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
            MQTT_TOPIC,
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
    });

    // Incoming MQTT messages.
    client.on("message", (topic, message) => {
        console.log("Topic:", topic);
        console.log("Raw message:", message.toString());

        let reading;

        try {
            reading = JSON.parse(message.toString());
        } catch (error) {
            console.error("Invalid MQTT JSON:", error.message);
            return;
        }

        console.log("MQTT message received:", topic);

        const fingerprint = createReadingFingerprint(reading);

        try {
            if (hasProcessedReading(fingerprint)) {
                console.log(
                    "Duplicate reading ignored:",
                    reading.device_id
                );
                return;
            }
        } catch (error) {
            console.error("Deduplication check failed:", error.message);
            return;
        }

        let storageResult;

        try {
            storageResult = saveReading(reading);

            console.log(
                "Sensor reading saved:",
                reading.device_id,
                storageResult.file
            );
        } catch (error) {
            console.error("CSV storage failed:", error.message);
            return;
        }

        try {
            broadcastReadingSaved({
                date: storageResult.date,
                device_id: reading.device_id,
                site_id: reading.site_id
            });

            console.log(
                "Live dashboard notification sent:",
                reading.device_id
            );
        } catch (error) {
            console.error(
                "Live dashboard notification failed:",
                error.message
            );
        }

        try {
            enqueueReading(reading);
            console.log("Reading added to local queue.");
        } catch (error) {
            console.error("Queue insertion failed:", error.message);
            return;
        }

        try {
            markReadingProcessed(fingerprint);

            console.log(
                "Reading successfully processed:",
                reading.device_id
            );
        } catch (error) {
            console.error(
                "Failed to mark reading as processed:",
                error.message
            );
        }
    });

    // Connection errors.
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

    // Reconnection.
    client.on("reconnect", () => {
        console.warn(
            "[MQTT RECONNECT]",
            new Date().toISOString()
        );
    });

    // Connection closed.
    client.on("close", () => {
        console.warn(
            "[MQTT CLOSE]",
            new Date().toISOString(),
            "Connected:",
            client.connected
        );
    });

    // Connection lost.
    client.on("offline", () => {
        console.warn(
            "[MQTT OFFLINE]",
            new Date().toISOString()
        );
    });

    // MQTT 5 disconnect packet, if applicable.
    client.on("disconnect", (packet) => {
        console.warn(
            "[MQTT DISCONNECT PACKET]",
            new Date().toISOString(),
            packet
        );
    });

    // Connection ended.
    client.on("end", () => {
        console.warn(
            "[MQTT END]",
            new Date().toISOString()
        );
    });

    // Underlying TCP/TLS socket diagnostics.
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
    createReadingFingerprint
};
