const {
    initializeQueue,
    getPendingReadings,
    updateQueueItem,
    recoverInterruptedReadings
} = require("./submissionQueue");

const {
    sendReadingToGovernment
} = require("./governmentApi");
const db = require("./auth/database");
const { getDecryptedSiteCredentials } = require("./sites/siteCredentialService");

let isProcessing = false;
let retryTimer = null;
let missingCredentialsWarningShown = false;

const MAX_ATTEMPTS = 10;
const RETRY_INTERVAL_MS = 5000;
const MAX_RETRY_DELAY_MS = 5 * 60 * 1000;

// Exponential retry delay
function getRetryDelay(attempts) {
    return Math.min(
        RETRY_INTERVAL_MS * Math.pow(2, attempts - 1),
        MAX_RETRY_DELAY_MS
    );
}

// HTTP errors that generally require intervention
function isPermanentError(status) {
    return [400, 401, 403, 404, 422].includes(status);
}

// Process pending government submissions
async function processQueue() {

    if (isProcessing) return;

    missingCredentialsWarningShown = false;
    isProcessing = true;

    try {

        const pendingItems = getPendingReadings();

        for (const item of pendingItems) {

            const site = db.prepare("SELECT government_authority FROM sites WHERE site_id = ? AND is_active = 1 AND is_deleted = 0").get(item.reading?.site_id);
            if (!site) continue;
            const authority = site.government_authority || "CIDCO";
            if (authority === "NMMC") {
                updateQueueItem(item.id, { status: "configuration_pending", attempts: item.attempts, lastError: "NMMC integration configuration pending official API documentation." });
                continue;
            }
            if (authority !== "CIDCO") {
                updateQueueItem(item.id, { status: "failed", attempts: item.attempts, lastError: "Unsupported government authority." });
                continue;
            }

            const credentials = getDecryptedSiteCredentials(item.reading.site_id);
            if (!credentials) continue;

            const attempts = item.attempts + 1;

            try {

                // Mark item as processing
                updateQueueItem(item.id, {
                    status: "processing",
                    attempts,
                    lastAttemptAt: new Date().toISOString()
                });

                console.log(
                    `Submitting ${item.id}. Attempt ${attempts}/${MAX_ATTEMPTS}`
                );

                const result = await sendReadingToGovernment(
                    item.reading,
                    credentials
                );

                // Successful submission
                if (result.success) {

                    updateQueueItem(item.id, {
                        status: "submitted",
                        submittedAt: new Date().toISOString(),
                        lastError: null,
                        governmentResponse: result.data || null
                    });

                    console.log(
                        "Government API submission successful:",
                        item.id
                    );

                    continue;
                }

                // Credentials/configuration skipped
                if (result.skipped) {

                    updateQueueItem(item.id, {
                        status: "pending",
                        attempts: item.attempts
                    });

                    continue;
                }

                // Actual API failure
                const error = new Error(
                    result.message || "Government API submission failed"
                );

                error.status = result.status;

                throw error;

            } catch (error) {

                const permanent = isPermanentError(error.status);

                const finalAttempt = attempts >= MAX_ATTEMPTS;

                // Permanent error or maximum attempts reached
                if (permanent || finalAttempt) {

                    updateQueueItem(item.id, {
                        status: "failed",
                        attempts,
                        lastError: error.message,
                        failedAt: new Date().toISOString()
                    });

                    console.error(
                        permanent
                            ? "Permanent government API error:"
                            : "Maximum retry attempts reached:",
                        item.id,
                        error.message
                    );

                    continue;
                }

                // Schedule retry
                const retryDelay = getRetryDelay(attempts);

                updateQueueItem(item.id, {
                    status: "pending",
                    attempts,
                    lastError: error.message,
                    nextAttemptAt: new Date(
                        Date.now() + retryDelay
                    ).toISOString()
                });

                console.warn(
                    `Retry scheduled for ${item.id} in ${retryDelay / 1000} seconds.`
                );
            }
        }

    } catch (error) {

        console.error(
            "Unable to process submission queue:",
            error.message
        );

    } finally {

        isProcessing = false;
    }
}

// Start retry worker
function startRetryWorker() {

    initializeQueue();

    recoverInterruptedReadings();

    console.log("Government API retry worker started.");

    if (retryTimer) return;

    processQueue();

    retryTimer = setInterval(
        processQueue,
        RETRY_INTERVAL_MS
    );
}

module.exports = {
    startRetryWorker,
    processQueue,
    getRetryDelay
};
