
const fs = require("fs");
const path = require("path");
const { createHash } = require("crypto");

const {
    getDailyReadingsForSubmission
} = require("./csvStorage");

const {
    sendReadingToGovernment
} = require("./governmentApi");

const {
    getDecryptedSiteCredentials
} = require("./sites/siteCredentialService");
const db = require("./auth/database");

// Submission status storage
const STATUS_FILE = path.join(
    process.env.AQI_DATA_DIR || path.join(__dirname, "../data"),
    "submission_status.json"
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

function hasProcessingSubmissionForSite(siteId) {
    return readSubmissionStatus().some(record =>
        record.siteId === siteId && record.status === "processing"
    );
}

function removeSubmissionStatusForSite(siteId) {
    const records = readSubmissionStatus();
    const retained = records.filter(record => record.siteId !== siteId);
    const removed = records.length - retained.length;

    if (removed > 0) writeSubmissionStatus(retained);
    return removed;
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
    const delay = process.env.NODE_ENV === "test" ? 0 : milliseconds;
    return new Promise(resolve =>
        setTimeout(resolve, delay)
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
// 10. SUBMIT DAILY READINGS TO CIDCO
// ============================================

async function submitDailyCsv(date, siteId = null) {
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

    isSubmitting = true;

    const results = {
        date,
        total: 0,
        submitted: 0,
        failed: 0,
        skipped: 0,
        missingCredentials: 0,
        unknown: 0,
        configurationPending: 0
    };

    try {
        // Read CSV records
        if (siteId !== null && (typeof siteId !== "string" || !/^[A-Za-z0-9_-]{1,100}$/.test(siteId))) {
            return { success: false, message: "Invalid site ID." };
        }
        const activeSites = new Map(db.prepare("SELECT site_id, government_authority FROM sites WHERE is_active = 1 AND is_deleted = 0").all().map(site => [site.site_id, site.government_authority || "CIDCO"]));
        const readings = getDailyReadingsForSubmission(date, siteId)
            .filter(reading => activeSites.has(reading.site_id));

        results.total = readings.length;

        if (readings.length === 0) {
            return {
                success: false,
                message: "No readings found for this date.",
                results
            };
        }

        console.log(
            `Starting authority-aware submission for ${date}. Total: ${readings.length}`
        );

        // Process each reading individually
        for (const reading of readings) {
            const readingId = createReadingId(reading);

            const previousStatus = getReadingStatus(readingId);
            const authority = activeSites.get(reading.site_id);

            if (authority === "NMMC") {
                if (previousStatus?.status !== "configuration_pending") {
                    updateReadingStatus(readingId, { date, siteId: reading.site_id, deviceId: reading.device_id, timestamp: reading.timestamp, authority, status: "configuration_pending", attempts: previousStatus?.attempts || 0, lastError: "NMMC integration configuration pending official API documentation." });
                }
                results.configurationPending++;
                continue;
            }
            if (authority !== "CIDCO") {
                results.failed++;
                updateReadingStatus(readingId, { date, siteId: reading.site_id, deviceId: reading.device_id, timestamp: reading.timestamp, authority, status: "failed", attempts: previousStatus?.attempts || 0, lastError: "Unsupported government authority." });
                continue;
            }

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

            // --------------------------------
            // GET CREDENTIALS FOR THIS SITE
            // --------------------------------

            let credentials;

            try {
                credentials = getDecryptedSiteCredentials(
                    reading.site_id
                );
            } catch (error) {
                console.error(
                    `Unable to load CIDCO credentials for site ${reading.site_id}:`,
                    error.message
                );

                results.failed++;
                continue;
            }

            if (!credentials) {
                console.log(
                    `Skipping CIDCO submission: credentials not configured for site ${reading.site_id}.`
                );

                results.skipped++;
                results.missingCredentials++;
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
                    siteId: reading.site_id,
                    deviceId: reading.device_id,
                    timestamp: reading.timestamp,
                    status: "processing",
                    attempts,
                    lastAttemptAt: new Date().toISOString()
                });

                try {
                    // Send ONE JSON request using this site's credentials
                    const response =
                        await sendReadingToGovernment(
                            reading,
                            credentials
                        );

                    // --------------------------------
                    // CASE 1: SUCCESSFUL SUBMISSION
                    // --------------------------------

                    if (response.success === true) {
                        updateReadingStatus(readingId, {
                            date,
                            siteId: reading.site_id,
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
                            siteId: reading.site_id,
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
                            siteId: reading.site_id,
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
                            siteId: reading.site_id,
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
                            siteId: reading.site_id,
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
                        siteId: reading.site_id,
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
            `Authority-aware submission completed for ${date}:`,
            results
        );

        return {
            success:
                results.failed === 0 &&
                results.unknown === 0 &&
                results.missingCredentials === 0 && results.configurationPending === 0,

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

function getDailySubmissionStats(date, siteId = null) {
    let records = readSubmissionStatus().filter(record => record.date === date);
    if (Array.isArray(siteId)) records = records.filter(record => siteId.includes(record.siteId));
    else if (siteId) records = records.filter(record => record.siteId === siteId);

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
        ).length,
        configurationPending: records.filter(record => record.status === "configuration_pending").length
    };
}

// ============================================
// 12. EXPORT FUNCTIONS
// ============================================

module.exports = {
    initializeSubmissionStatus,
    hasProcessingSubmissionForSite,
    removeSubmissionStatusForSite,
    submitDailyCsv,
    getDailySubmissionStats,
    readSubmissionStatus,
    recoverInterruptedSubmissions
};
