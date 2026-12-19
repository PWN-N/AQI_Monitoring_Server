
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

// Live dashboard notifications.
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


// Generate a unique fingerprint for each reading.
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


// Start MQTT client.
function startMqttClient() {

    // Check MQTT configuration.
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

        // Unique client ID for this backend process.
        clientId: `aqi_backend_${process.pid}`,

        // TLS certificate verification.
        rejectUnauthorized: true,

        // Reconnection configuration.
        reconnectPeriod: RECONNECT_PERIOD,
        connectTimeout: CONNECT_TIMEOUT,

        // Maintain a clean session.
        clean: true
    };

    console.log("Connecting to EMQX Cloud...");
    console.log("MQTT topic:", MQTT_TOPIC);
    console.log("MQTT QoS:", MQTT_QOS);

    const client = mqtt.connect(MQTT_URL, options);


    // Successful connection.
    client.on("connect", () => {

        console.log("Connected to EMQX Cloud successfully.");

        client.subscribe(
            MQTT_TOPIC,
            { qos: MQTT_QOS },
            (error, granted) => {

                if (error) {
                    console.error(
                        "MQTT subscription failed:",
                        error.message
                    );
                    return;
                }

                console.log("MQTT subscription successful.");

                granted.forEach(subscription => {
                    console.log(
                        `Subscribed: ${subscription.topic}, QoS: ${subscription.qos}`
                    );
                });
            }
        );
    });


    // Incoming MQTT messages.
    client.on("message", (topic, message) => {
        console.log("Topic:", topic);
        console.log("Raw message:", message.toString());

        let reading;

        // 1. Parse JSON.
        try {
            reading = JSON.parse(message.toString());
        } catch (error) {
            console.error(
                "Invalid MQTT JSON:",
                error.message
            );
            return;
        }

        console.log("MQTT message received:", topic);


        // 2. Validate sensor data.
        /*const validation = validateSensorData(reading);

        if (!validation.valid) {
            console.error(
                "Sensor validation failed:",
                validation.errors
            );
            return;
        }*/


        // 3. Generate fingerprint.
        const fingerprint = createReadingFingerprint(reading);


        // 4. Check duplicate readings.
        try {

            if (hasProcessedReading(fingerprint)) {
                console.log(
                    "Duplicate reading ignored:",
                    reading.device_id
                );
                return;
            }

        } catch (error) {
            console.error(
                "Deduplication check failed:",
                error.message
            );
            return;
        }


        // 5. Save reading to daily CSV.
        let storageResult;

        try {

            storageResult = saveReading(reading);

            console.log(
                "Sensor reading saved:",
                reading.device_id,
                storageResult.file
            );

        } catch (error) {
            console.error(
                "CSV storage failed:",
                error.message
            );
            return;
        }


        // 6. Notify connected dashboards.
        // This happens only after successful CSV storage.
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


        // 7. Add reading to local queue.
        try {

            enqueueReading(reading);

            console.log(
                "Reading added to local queue."
            );

        } catch (error) {
            console.error(
                "Queue insertion failed:",
                error.message
            );
            return;
        }


        // 8. Mark reading as processed.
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
        console.error(
            "MQTT connection error:",
            error.message
        );
    });


    // Reconnection.
    client.on("reconnect", () => {
        console.log(
            "Reconnecting to EMQX Cloud..."
        );
    });


    // Connection closed.
    client.on("close", () => {
        console.log(
            "MQTT connection closed."
        );
    });


    // Connection lost.
    client.on("offline", () => {
        console.warn(
            "MQTT client is offline. Waiting for reconnection."
        );
    });


    // Connection ended.
    client.on("end", () => {
        console.log(
            "MQTT client connection ended."
        );
    });


    return client;
}


module.exports = {
    startMqttClient,
    createReadingFingerprint
};
