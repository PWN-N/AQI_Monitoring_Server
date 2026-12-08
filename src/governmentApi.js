const axios = require("axios");

const GOV_API_URL = process.env.GOV_API_URL;
const GOV_API_KEY = process.env.GOV_API_KEY;
const PUBLIC_SITE_ID = process.env.PUBLIC_SITE_ID;

// Convert one CSV reading into CIDCO JSON and submit it.
async function sendReadingToGovernment(reading) {

    // Validate configuration
    if (!GOV_API_URL || !GOV_API_KEY || !PUBLIC_SITE_ID) {
        console.warn("CIDCO API configuration is incomplete.");

        return {
            success: false,
            skipped: true,
            message: "CIDCO API credentials are not configured"
        };
    }

    // Prepare individual JSON payload
    const payload = {
        publicSiteId: PUBLIC_SITE_ID,
        readingDateTime: reading.timestamp,
        aqi: Number(reading.aqi),
        pm25: Number(reading.pm25),
        pm10: Number(reading.pm10),
        temperature: Number(reading.temperature),
        humidity: Number(reading.humidity)
    };

    try {

        const response = await axios.post(
            GOV_API_URL,
            payload,
            {
                headers: {
                    "Content-Type": "application/json",
                    "X-API-KEY": GOV_API_KEY
                },
                timeout: 10000
            }
        );

        // Verify CIDCO response
        if (response.data?.success !== true) {
            return {
                success: false,
                status: response.status,
                message: "CIDCO did not confirm the reading",
                data: response.data
            };
        }

        console.log(
            "CIDCO accepted reading:",
            response.data.readingId
        );

        return {
            success: true,
            status: response.status,
            readingId: response.data.readingId,
            data: response.data
        };

    } catch (error) {

        console.error(
            "CIDCO submission failed:",
            error.response?.data || error.message
        );

        return {
            success: false,
            message: "CIDCO submission failed",
            status: error.response?.status || null,
            data: error.response?.data || null
        };
    }
}

module.exports = {
    sendReadingToGovernment
};