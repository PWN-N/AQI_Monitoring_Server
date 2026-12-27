const fs = require("fs");
const path = require("path");
const { randomUUID, createHash } = require("crypto");

const QUEUE_DIR = process.env.AQI_DATA_DIR || path.join(__dirname, "../data");
const QUEUE_FILE = path.join(QUEUE_DIR, "submission_queue.json");

// Initialize queue storage
function initializeQueue() {
    fs.mkdirSync(QUEUE_DIR, { recursive: true });

    if (!fs.existsSync(QUEUE_FILE)) {
        fs.writeFileSync(QUEUE_FILE, "[]", "utf8");
    }
}

// Read queue
function readQueue() {
    initializeQueue();

    const content = fs.readFileSync(QUEUE_FILE, "utf8");

    let queue;

    try {
        queue = JSON.parse(content);
    } catch (error) {
        throw new Error(
            `Submission queue JSON is corrupted: ${error.message}`
        );
    }

    if (!Array.isArray(queue)) {
        throw new Error("Submission queue must contain a JSON array");
    }

    return queue;
}

// Write queue safely
function writeQueue(queue) {
    const temporaryFile = `${QUEUE_FILE}.tmp`;

    fs.writeFileSync(
        temporaryFile,
        JSON.stringify(queue, null, 2),
        "utf8"
    );

    fs.renameSync(temporaryFile, QUEUE_FILE);
}

// Generate unique fingerprint
function createQueueFingerprint(reading) {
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

// Add reading to queue
function enqueueReading(reading) {
    const queue = readQueue();

    const fingerprint = createQueueFingerprint(reading);

    // Check for duplicate entries
    const duplicate = queue.find((item) => {
        if (item.fingerprint) {
            return item.fingerprint === fingerprint;
        }

        // Fallback for older queue entries
        if (item.reading) {
            return (
                createQueueFingerprint(item.reading) === fingerprint
            );
        }

        return false;
    });

    if (duplicate) {
        console.log(
            "Duplicate queue entry ignored:",
            reading.device_id
        );

        return duplicate;
    }

    // Preserve all sensor readings
    const savedReading = {
        site_id: reading.site_id,
        device_id: reading.device_id,
        timestamp: reading.timestamp,
        aqi: reading.aqi,
        pm25: reading.pm25,
        pm10: reading.pm10,
        temperature: reading.temperature,
        humidity: reading.humidity
    };

    const now = new Date().toISOString();

    const item = {
        id: randomUUID(),
        fingerprint,
        reading: savedReading,
        attempts: 0,
        status: "pending",
        createdAt: now,
        nextAttemptAt: now,
        lastAttemptAt: null,
        lastError: null
    };

    queue.push(item);

    writeQueue(queue);

    console.log(
        "New reading added to government queue:",
        item.id
    );

    return item;
}

// Get readings ready for submission
function getPendingReadings() {
    return readQueue().filter((item) =>
        item.status === "pending" &&
        Date.parse(item.nextAttemptAt) <= Date.now()
    );
}

function hasProcessingReadingForSite(siteId) {
    return readQueue().some(item =>
        item.status === "processing" &&
        (item.reading?.site_id || item.site_id) === siteId
    );
}

function removeQueuedReadingsForSite(siteId) {
    const queue = readQueue();
    const retained = queue.filter(item =>
        (item.reading?.site_id || item.site_id) !== siteId
    );
    const removed = queue.length - retained.length;

    if (removed > 0) writeQueue(retained);
    return removed;
}

// Update queue item
function updateQueueItem(id, updates) {
    const queue = readQueue();

    const index = queue.findIndex(
        (item) => item.id === id
    );

    if (index === -1) {
        throw new Error(`Queue item not found: ${id}`);
    }

    queue[index] = {
        ...queue[index],
        ...updates,
        updatedAt: new Date().toISOString()
    };

    writeQueue(queue);

    return queue[index];
}

// Recover interrupted readings after server restart
function recoverInterruptedReadings() {
    const queue = readQueue();

    let recoveredCount = 0;

    const recoveredQueue = queue.map((item) => {
        if (item.status === "processing") {
            recoveredCount++;

            return {
                ...item,
                status: "pending",
                nextAttemptAt: new Date().toISOString(),
                lastError: "Recovered after server restart",
                updatedAt: new Date().toISOString()
            };
        }

        return item;
    });

    if (recoveredCount > 0) {
        writeQueue(recoveredQueue);
    }

    console.log(
        `Recovered ${recoveredCount} interrupted queue items.`
    );

    return recoveredCount;
}

// Get queue statistics
function getQueueStats() {
    const queue = readQueue();

    return {
        total: queue.length,

        pending: queue.filter(
            item => item.status === "pending"
        ).length,

        processing: queue.filter(
            item => item.status === "processing"
        ).length,

        submitted: queue.filter(
            item => item.status === "submitted"
        ).length,

        failed: queue.filter(
            item => item.status === "failed"
        ).length
    };
}

module.exports = {
    initializeQueue,
    enqueueReading,
    getPendingReadings,
    hasProcessingReadingForSite,
    removeQueuedReadingsForSite,
    updateQueueItem,
    recoverInterruptedReadings,
    getQueueStats,
    createQueueFingerprint
};
