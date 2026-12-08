const fs = require("fs");
const path = require("path");
const { createHash } = require("crypto");

const {
    getDailyReadingsForSubmission
} = require("./csvStorage");

const {
    sendReadingToGovernment
} = require("./governmentApi");

// Submission status storage
const STATUS_FILE = path.join(
    __dirname,
    "../data/submission_status.json"
);

// Retry configuration
const MAX_ATTEMPTS = 5;
const INITIAL_RETRY_DELAY_MS = 5000;
const MAX_RETRY_DELAY_MS = 60000;

let isSubmitting = false;


// ============================================
// 1. INITIALIZE SUBMISSION STATUS
// ============================================

function initializeSubmissionStatus() {

    const dataDir = path.dirname(STATUS_FILE);

    fs.mkdirSync(dataDir, { recursive: true });

    if (!fs.existsSync(STATUS_FILE)) {

        fs.writeFileSync(
            STATUS_FILE,
            JSON.stringify([], null, 2),
            "utf8"
        );

    }
}


// ============================================
// 2. READ SUBMISSION STATUS
// ============================================

function readSubmissionStatus() {

    initializeSubmissionStatus();

    let records;

    try {

        records = JSON.parse(
            fs.readFileSync(STATUS_FILE, "utf8")
        );

    } catch (error) {

        throw new Error(
            `Submission status file is corrupted: ${error.message}`
        );

    }

    if (!Array.isArray(records)) {

        throw new Error(
            "Submission status must be a JSON array."
        );

    }

    return records;

}


// ============================================
// 3. WRITE STATUS ATOMICALLY
// ============================================

function writeSubmissionStatus(records) {

    const temporaryFile = `${STATUS_FILE}.tmp`;

    fs.writeFileSync(
        temporaryFile,
        JSON.stringify(records, null, 2),
        "utf8"
    );

    fs.renameSync(temporaryFile, STATUS_FILE);

}


// ============================================
// 4. GENERATE UNIQUE READING ID
// ============================================

function createReadingId(reading) {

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

    return createHash("sha256")
        .update(uniqueData)
        .digest("hex");

}


// ============================================
// 5. GET READING STATUS
// ============================================

function getReadingStatus(readingId) {

    return readSubmissionStatus().find(
        record => record.readingId === readingId
    );

}


// ============================================
// 6. UPDATE READING STATUS
// ============================================

function updateReadingStatus(readingId, updates) {

    const records = readSubmissionStatus();

    const index = records.findIndex(
        record => record.readingId === readingId
    );

    const updatedRecord = {

        readingId,

        ...(index === -1 ? {} : records[index]),

        ...updates,

        updatedAt: new Date().toISOString()

    };

    if (index === -1) {

        records.push(updatedRecord);

    } else {

        records[index] = updatedRecord;

    }

    writeSubmissionStatus(records);

}


// ============================================
// 7. WAIT FUNCTION
// ============================================

function wait(milliseconds) {

    return new Promise(resolve =>
        setTimeout(resolve, milliseconds)
    );

}


// ============================================
// 8. VALIDATE REPORT DATE
// ============================================

function validateReportDate(date) {

    if (
        typeof date !== "string" ||
        !/^\d{4}-\d{2}-\d{2}$/.test(date)
    ) {

        throw new Error(
            "Date must be in YYYY-MM-DD format."
        );

    }

    const parsed = new Date(`${date}T00:00:00Z`);

    if (
        Number.isNaN(parsed.getTime()) ||
        parsed.toISOString().slice(0, 10) !== date
    ) {

        throw new Error("Invalid calendar date.");

    }

}


// ============================================
// 9. RECOVER INTERRUPTED SUBMISSIONS
// ============================================

function recoverInterruptedSubmissions() {

    const records = readSubmissionStatus();

    let recovered = 0;

    const updatedRecords = records.map(record => {

        if (record.status !== "processing") {

            return record;

        }

        recovered++;

        return {

            ...record,

            status: "unknown",

            lastError:
                "Server interrupted during submission. CIDCO acceptance is unknown.",

            updatedAt: new Date().toISOString()

        };

    });

    if (recovered > 0) {

        writeSubmissionStatus(updatedRecords);

    }

    console.log(
        `Recovered ${recovered} interrupted CIDCO submissions.`
    );

}


// ============================================
// 10. SUBMIT DAILY CSV TO CIDCO
// ============================================

async function submitDailyCsv(date) {

    // Prevent concurrent submissions in this process
    if (isSubmitting) {

        return {

            success: false,

            message:
                "Another CSV submission is already running."

        };

    }

    // Validate date
    try {

        validateReportDate(date);

    } catch (error) {

        return {

            success: false,

            message: error.message

        };

    }

    // Validate CIDCO configuration
    if (
        !process.env.GOV_API_URL ||
        !process.env.GOV_API_KEY ||
        !process.env.PUBLIC_SITE_ID
    ) {

        return {

            success: false,

            message:
                "CIDCO API configuration is incomplete."

        };

    }

    isSubmitting = true;

    const results = {

        date,

        total: 0,

        submitted: 0,

        failed: 0,

        skipped: 0,

        unknown: 0

    };

    try {

        // Read CSV records
        const readings = getDailyReadingsForSubmission(date);

        results.total = readings.length;

        if (readings.length === 0) {

            return {

                success: false,

                message: "No readings found for this date.",

                results

            };

        }

        console.log(
            `Starting CIDCO submission for ${date}. Total: ${readings.length}`
        );


        // Process each CSV reading individually
        for (const reading of readings) {

            const readingId = createReadingId(reading);

            const previousStatus = getReadingStatus(readingId);


            // --------------------------------
            // Skip already submitted readings
            // --------------------------------

            if (previousStatus?.status === "submitted") {

                results.skipped++;

                continue;

            }


            // --------------------------------
            // Skip uncertain submissions
            // --------------------------------

            if (previousStatus?.status === "unknown") {

                results.unknown++;

                continue;

            }


            // --------------------------------
            // Respect retry limits
            // --------------------------------

            if (
                previousStatus?.status === "failed" &&
                previousStatus.attempts >= MAX_ATTEMPTS
            ) {

                results.failed++;

                continue;

            }


            let attempts = previousStatus?.attempts || 0;

            let submitted = false;


            // ====================================
            // RETRY LOOP
            // ====================================

            while (
                attempts < MAX_ATTEMPTS &&
                !submitted
            ) {

                attempts++;

                // Mark reading as processing
                updateReadingStatus(readingId, {

                    date,

                    deviceId: reading.device_id,

                    timestamp: reading.timestamp,

                    status: "processing",

                    attempts,

                    lastAttemptAt: new Date().toISOString()

                });


                try {

                    // Send ONE JSON request to CIDCO
                    const response =
                        await sendReadingToGovernment(reading);


                    // --------------------------------
                    // CASE 1: SUCCESSFUL SUBMISSION
                    // --------------------------------

                    if (response.success === true) {

                        updateReadingStatus(readingId, {

                            date,

                            deviceId: reading.device_id,

                            timestamp: reading.timestamp,

                            status: "submitted",

                            attempts,

                            submittedAt: new Date().toISOString(),

                            governmentResponse: response.data || null,

                            lastError: null

                        });

                        results.submitted++;

                        submitted = true;

                        continue;

                    }


                    // --------------------------------
                    // CASE 2: HTTP 2XX BUT REJECTED
                    // --------------------------------

                    if (
                        response.status >= 200 &&
                        response.status < 300
                    ) {

                        updateReadingStatus(readingId, {

                            date,

                            deviceId: reading.device_id,

                            timestamp: reading.timestamp,

                            status: "failed",

                            attempts,

                            lastError:
                                response.data?.message ||
                                response.message ||
                                "CIDCO rejected the reading.",

                            lastErrorStatus: response.status,

                            governmentResponse: response.data || null

                        });

                        results.failed++;

                        break;

                    }


                    // --------------------------------
                    // CASE 3: UNKNOWN NETWORK RESULT
                    // --------------------------------

                    if (!response.status) {

                        updateReadingStatus(readingId, {

                            date,

                            deviceId: reading.device_id,

                            timestamp: reading.timestamp,

                            status: "unknown",

                            attempts,

                            lastError:
                                response.message ||
                                "Submission outcome is unknown."

                        });

                        results.unknown++;

                        break;

                    }


                    // --------------------------------
                    // CASE 4: PERMANENT HTTP ERROR
                    // --------------------------------

                    const permanentError = [

                        400,
                        401,
                        403,
                        404,
                        422

                    ].includes(response.status);


                    if (permanentError) {

                        updateReadingStatus(readingId, {

                            date,

                            deviceId: reading.device_id,

                            timestamp: reading.timestamp,

                            status: "failed",

                            attempts,

                            lastError: response.message,

                            lastErrorStatus: response.status,

                            governmentResponse: response.data || null

                        });

                        results.failed++;

                        break;

                    }


                    // --------------------------------
                    // CASE 5: RETRYABLE HTTP ERROR
                    // --------------------------------

                    if (attempts >= MAX_ATTEMPTS) {

                        updateReadingStatus(readingId, {

                            date,

                            deviceId: reading.device_id,

                            timestamp: reading.timestamp,

                            status: "failed",

                            attempts,

                            lastError: response.message,

                            lastErrorStatus: response.status,

                            governmentResponse: response.data || null

                        });

                        results.failed++;

                        break;

                    }

                } catch (error) {

                    // Unexpected errors are uncertain
                    updateReadingStatus(readingId, {

                        date,

                        deviceId: reading.device_id,

                        timestamp: reading.timestamp,

                        status: "unknown",

                        attempts,

                        lastError: error.message

                    });

                    results.unknown++;

                    break;

                }


                // --------------------------------
                // EXPONENTIAL RETRY DELAY
                // --------------------------------

                const retryDelay = Math.min(

                    INITIAL_RETRY_DELAY_MS *
                    (2 ** (attempts - 1)),

                    MAX_RETRY_DELAY_MS

                );

                console.log(
                    `Retrying reading ${readingId} in ${retryDelay} ms.`
                );

                await wait(retryDelay);

            }


            // --------------------------------
            // SMALL GAP BETWEEN READINGS
            // --------------------------------

            await wait(250);

        }


        // ====================================
        // SUBMISSION SUMMARY
        // ====================================

        console.log(
            `CIDCO submission completed for ${date}:`,
            results
        );

        return {

            success:
                results.failed === 0 &&
                results.unknown === 0,

            message:
                "Daily CSV submission processing completed.",

            results

        };


    } catch (error) {

        console.error(
            "CSV submission error:",
            error.message
        );

        return {

            success: false,

            message: error.message,

            results

        };

    } finally {

        // Always release submission lock
        isSubmitting = false;

    }

}


// ============================================
// 11. GET DAILY SUBMISSION STATISTICS
// ============================================

function getDailySubmissionStats(date) {

    const records = readSubmissionStatus().filter(
        record => record.date === date
    );

    return {

        total: records.length,

        submitted: records.filter(
            record => record.status === "submitted"
        ).length,

        failed: records.filter(
            record => record.status === "failed"
        ).length,

        processing: records.filter(
            record => record.status === "processing"
        ).length,

        unknown: records.filter(
            record => record.status === "unknown"
        ).length

    };

}


// ============================================
// 12. EXPORT FUNCTIONS
// ============================================

module.exports = {

    initializeSubmissionStatus,

    submitDailyCsv,

    getDailySubmissionStats,

    readSubmissionStatus,

    recoverInterruptedSubmissions

};