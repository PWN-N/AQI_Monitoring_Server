require("dotenv").config();

const mqtt = require("mqtt");
let publishTimer = null;
const MQTT_URL = process.env.MQTT_URL;
const MQTT_USERNAME = process.env.MQTT_USERNAME;
const MQTT_PASSWORD = process.env.MQTT_PASSWORD;

const PUBLISH_TOPIC = "airquality/SITE001/sensors";

const PUBLISH_INTERVAL = 15 * 1000;

// Generate a random decimal value.
function randomValue(min, max, decimals = 1) {
    return Number(
        (Math.random() * (max - min) + min).toFixed(decimals)
    );
}

// Generate simulated sensor data.
function generateSensorReading() {
    const pm25 = randomValue(10, 60);
    const pm10 = randomValue(pm25, 100);

    return {
        site_id: "SITE001",
        device_id: "ESP32_001",

        timestamp: new Date().toISOString(),

        // Placeholder AQI value for transport testing only.
        // Replace with firmware-equivalent AQI calculation.
        aqi: Math.floor(randomValue(20, 150, 0)),

        pm25,
        pm10,

        temperature: randomValue(24, 38),
        humidity: randomValue(40, 80)
    };
}

// Connect to EMQX Cloud.
const client = mqtt.connect(MQTT_URL, {
    username: MQTT_USERNAME,
    password: MQTT_PASSWORD,

    clientId: `aqi_simulator_${process.pid}`,

    rejectUnauthorized: true,

    reconnectPeriod: 5000,
    connectTimeout: 30000
});

client.on("connect", () => {
    console.log("Simulator connected to EMQX Cloud.");

    if (publishTimer) {
        clearInterval(publishTimer);
    }

    publishReading();

    publishTimer = setInterval(() => {
        publishReading();
    }, PUBLISH_INTERVAL);
});

// Publish one sensor reading.
function publishReading() {
    const reading = generateSensorReading();

    const payload = JSON.stringify(reading);

    client.publish(
        PUBLISH_TOPIC,
        payload,
        { qos: 1 },
        (error) => {
            if (error) {
                console.error("Publishing failed:", error.message);
                return;
            }

            console.log("\nSensor reading published:");
            console.log(JSON.stringify(reading, null, 2));
        }
    );
}

client.on("reconnect", () => {
    console.log("Simulator reconnecting...");
});

client.on("error", (error) => {
    console.error("Simulator MQTT error:", error.message);
});

client.on("offline", () => {
    console.log("Simulator is offline.");
});

client.on("close", () => {
    console.log("Simulator connection closed.");
});