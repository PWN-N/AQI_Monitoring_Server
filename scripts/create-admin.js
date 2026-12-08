const readline = require("readline");
const bcrypt = require("bcryptjs");
const db = require("../src/auth/database");

const rl = readline.createInterface({
    input: process.stdin,
    output: process.stdout
});

function ask(question) {
    return new Promise((resolve) => {
        rl.question(question, resolve);
    });
}

// Read password without displaying it in the terminal.
function askHidden(question) {
    return new Promise((resolve, reject) => {
        if (!process.stdin.isTTY) {
            return reject(new Error("Run this script in a terminal."));
        }

        process.stdout.write(question);

        let password = "";

        process.stdin.setRawMode(true);
        process.stdin.resume();
        process.stdin.setEncoding("utf8");

        function onData(char) {
            if (char === "\u0003") {
                process.stdin.setRawMode(false);
                process.stdin.removeListener("data", onData);
                reject(new Error("Cancelled."));
                return;
            }

            if (char === "\r" || char === "\n") {
                process.stdin.setRawMode(false);
                process.stdin.removeListener("data", onData);
                process.stdout.write("\n");
                resolve(password);
                return;
            }

            if (char === "\u007f" || char === "\b") {
                password = password.slice(0, -1);
                return;
            }

            if (char >= " ") {
                password += char;
            }
        }

        process.stdin.on("data", onData);
    });
}

async function createAdmin() {
    try {
        // Only allow this script to create the first administrator.
        const existingAdmin = db.prepare(
            "SELECT id FROM users WHERE role = 'admin' LIMIT 1"
        ).get();

        if (existingAdmin) {
            throw new Error(
                "An administrator already exists. Bootstrap cancelled."
            );
        }

        const name = (await ask("Administrator name: ")).trim();
        const email = (await ask("Administrator email: "))
            .trim()
            .toLowerCase();

        if (!name) {
            throw new Error("Name is required.");
        }

        if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
            throw new Error("Enter a valid email address.");
        }

        const password = await askHidden("Password (minimum 16 characters): ");
        const confirmation = await askHidden("Confirm password: ");

        if (password.length < 16) {
            throw new Error("Password must contain at least 16 characters.");
        }

        if (password !== confirmation) {
            throw new Error("Passwords do not match.");
        }

        const passwordHash = await bcrypt.hash(password, 12);

        const insertAdmin = db.prepare(`
            INSERT INTO users (name, email, password_hash, role)
            VALUES (?, ?, ?, 'admin')
        `);

        const result = db.transaction(() => {
            const adminExists = db.prepare(
                "SELECT id FROM users WHERE role = 'admin' LIMIT 1"
            ).get();

            if (adminExists) {
                throw new Error("An administrator already exists.");
            }

            return insertAdmin.run(name, email, passwordHash);
        })();

        console.log("\nAdministrator created successfully.");
        console.log("User ID:", result.lastInsertRowid);
        console.log("Email:", email);
        console.log("Role: admin");
        console.log("Password: not displayed or stored in plaintext.");
    } finally {
        rl.close();
        db.close();
    }
}

createAdmin().catch((error) => {
    console.error("\nError:", error.message);
    process.exitCode = 1;
});