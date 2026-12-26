const { getUserScope } = require("./auth/accessControl");

const clients = new Set();

function removeClient(client, endResponse = false) {
    clients.delete(client);
    if (client.heartbeat) clearInterval(client.heartbeat);
    if (endResponse) {
        try {
            client.res.end();
        } catch {
            // A failed/closed response is already unusable.
        }
    }
}

function isExpired(client) {
    return !Number.isFinite(client.expiresAt) || client.expiresAt <= Date.now();
}

function broadcastReadingSaved(reading) {
    for (const client of clients) {
        try {
            if (isExpired(client)) {
                removeClient(client, true);
                continue;
            }

            const scope = getUserScope(client.user);
            if (scope.error) {
                removeClient(client, true);
                continue;
            }

            const permitted = scope.role === "admin" || (
                (scope.siteIds || []).includes(reading.site_id) &&
                (scope.role !== "operator" || (scope.deviceIds || []).includes(reading.device_id))
            );
            if (!permitted) continue;

            client.res.write(`event: reading\ndata: ${JSON.stringify(reading)}\n\n`);
        } catch {
            removeClient(client, true);
        }
    }
}

function addClient(req, res) {
    const scope = getUserScope(req.user);
    if (scope.error) {
        return res.status(scope.error).json({ success: false, message: "Access is not available for this account." });
    }
    if (!Number.isFinite(req.authExpiresAt) || req.authExpiresAt <= Date.now()) {
        return res.status(401).json({ success: false, message: "Invalid or expired session. Please log in again." });
    }

    res.setHeader("Content-Type", "text/event-stream");
    res.setHeader("Cache-Control", "no-cache, no-transform");
    res.setHeader("Connection", "keep-alive");
    res.setHeader("X-Accel-Buffering", "no");
    res.flushHeaders();

    const client = { res, user: { ...req.user }, expiresAt: req.authExpiresAt, heartbeat: null };
    clients.add(client);
    req.on("close", () => removeClient(client));

    try {
        res.write("event: connected\ndata: {}\n\n");
    } catch {
        removeClient(client, true);
        return;
    }

    client.heartbeat = setInterval(() => {
        try {
            if (isExpired(client) || getUserScope(client.user).error) {
                removeClient(client, true);
                return;
            }
            res.write(": keep-alive\n\n");
        } catch {
            removeClient(client, true);
        }
    }, 15000);
}

function getConnectedClientCount() {
    return clients.size;
}

module.exports = { broadcastReadingSaved, addClient, getConnectedClientCount };
