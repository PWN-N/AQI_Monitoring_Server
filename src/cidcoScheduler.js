const cron = require("node-cron");
const { submitDailyCsv } = require("./csvSubmissionService");

const TIMEZONE = "Asia/Kolkata";

let schedulerTask = null;

function getPreviousDateIST() {
const now = new Date();

const istDate = new Intl.DateTimeFormat("en-CA", {
    timeZone: TIMEZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit"
}).format(now);

const [year, month, day] = istDate.split("-").map(Number);

// Calculate the previous calendar day using UTC.
const previousDate = new Date(
    Date.UTC(year, month - 1, day - 1)
);

return previousDate.toISOString().slice(0, 10);

}

function startCidcoScheduler() {
if (process.env.CIDCO_SUBMISSION_ENABLED !== "true") {
console.log("CIDCO automatic submissions are disabled.");
return;
}

if (schedulerTask) {
    console.log("CIDCO scheduler is already running.");
    return;
}

const hour = Number(process.env.CIDCO_SUBMISSION_HOUR ?? 0);
const minute = Number(process.env.CIDCO_SUBMISSION_MINUTE ?? 15);

if (
    !Number.isInteger(hour) || hour < 0 || hour > 23 ||
    !Number.isInteger(minute) || minute < 0 || minute > 59
) {
    throw new Error("Invalid CIDCO scheduler time in .env");
}

const cronExpression = `${minute} ${hour} * * *`;

schedulerTask = cron.schedule(
    cronExpression,
    async () => {
        const date = getPreviousDateIST();

        console.log(`Starting scheduled CIDCO submission for ${date}`);

        try {
            const result = await submitDailyCsv(date);
            console.log("Scheduled CIDCO submission result:", result);
        } catch (error) {
            console.error(
                "Scheduled CIDCO submission failed:",
                error.message
            );
        }
    },
    {
        timezone: TIMEZONE
    }
);

console.log(
    `CIDCO scheduler started. Daily execution: ${hour}:${String(minute).padStart(2, "0")} IST`
);


}

function stopCidcoScheduler() {
if (schedulerTask) {
schedulerTask.stop();
schedulerTask = null;
console.log("CIDCO scheduler stopped.");
}
}

module.exports = {
startCidcoScheduler,
stopCidcoScheduler
};
