
const clients = new Set();

// Send an event to all connected dashboard clients.
function broadcastReadingSaved(reading) {
    const payload = `event: reading\ndata: ${JSON.stringify(reading)}\n\n`;

    for (const client of clients) {
        try {
            client.write(payload);
        } catch (error) {
            clients.delete(client);
        }
    }
}

// Register a dashboard SSE connection.
function addClient(req, res) {
    res.setHeader("Content-Type", "text/event-stream");
    res.setHeader("Cache-Control", "no-cache, no-transform");
    res.setHeader("Connection", "keep-alive");
    res.setHeader("X-Accel-Buffering", "no");

    res.flushHeaders();

    clients.add(res);

    // Confirm the connection.
    res.write("event: connected\ndata: {}\n\n");

    req.on("close", () => {
        clients.delete(res);
    });
}

module.exports = {
    broadcastReadingSaved,
    addClient
};
