
const axios = require("axios");

// NMMC configuration from backend .env
const nmmcApiUrl = process.env.NMMC_API_URL;
const nmmcApiKey = process.env.NMMC_API_KEY;

// ======================================================
// CIDCO: Submit one reading using site-specific credentials
// ======================================================

async function sendReadingToGovernment(reading, credentials) {
    if (
        !credentials?.cidco_api_url ||
        !credentials?.cidco_api_key ||
        !credentials?.public_site_id
    ) {
        return {
            success: false,
            skipped: true,
            message: "Site CIDCO credentials are not configured."
        };
    }

    const payload = {
        publicSiteId: credentials.public_site_id,
        readingDateTime: reading.timestamp,
        aqi: Number(reading.aqi),
        pm25: Number(reading.pm25),
        pm10: Number(reading.pm10),
        temperature: Number(reading.temperature),
        humidity: Number(reading.humidity)
    };

    try {
        const response = await axios.post(
            credentials.cidco_api_url,
            payload,
            {
                headers: {
                    "Content-Type": "application/json",
                    "X-API-KEY": credentials.cidco_api_key
                },
                timeout: 10000
            }
        );

        if (response.data?.success !== true) {
            return {
                success: false,
                status: response.status,
                message: "CIDCO did not confirm the reading.",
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
            "CIDCO submission failed. HTTP status:",
            error.response?.status || "No response"
        );

        return {
            success: false,
            message: "CIDCO submission failed.",
            status: error.response?.status || null,
            data: error.response?.data || null
        };
    }
}


// ======================================================
// NMMC: Submit one reading
// ======================================================

async function sendReadingToNMMC(reading) {
    if (!nmmcApiUrl || !nmmcApiKey) {
        return {
            success: false,
            skipped: true,
            message: "NMMC API configuration is missing."
        };
    }

    // NMMC integration is pending official API documentation.
    // Do not send requests until the endpoint, payload,
    // authentication method and success response are confirmed.

    return {
        success: false,
        skipped: true,
        message: "NMMC integration is pending official API documentation."
    };
}


// ======================================================
// Exports
// ======================================================

module.exports = {
    sendReadingToGovernment,
    sendReadingToNMMC
};
