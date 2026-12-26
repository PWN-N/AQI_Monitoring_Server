
const crypto = require("crypto");

function getEncryptionKey() {
    const value = process.env.CIDCO_ENCRYPTION_KEY;

    if (!value || !/^[a-fA-F0-9]{64}$/.test(value)) {
        throw new Error(
            "CIDCO encryption key is missing or invalid."
        );
    }

    return Buffer.from(value, "hex");
}

function encryptApiKey(apiKey) {
    if (typeof apiKey !== "string" || !apiKey.trim()) {
        throw new Error("A valid CIDCO API key is required.");
    }

    const key = getEncryptionKey();
    const iv = crypto.randomBytes(12);

    const cipher = crypto.createCipheriv(
        "aes-256-gcm",
        key,
        iv
    );

    const encrypted = Buffer.concat([
        cipher.update(apiKey.trim(), "utf8"),
        cipher.final()
    ]);

    const authTag = cipher.getAuthTag();

    return {
        encrypted: encrypted.toString("base64"),
        iv: iv.toString("base64"),
        authTag: authTag.toString("base64")
    };
}

function decryptApiKey(encrypted, iv, authTag) {
    try {
        const key = getEncryptionKey();

        const decipher = crypto.createDecipheriv(
            "aes-256-gcm",
            key,
            Buffer.from(iv, "base64")
        );

        decipher.setAuthTag(
            Buffer.from(authTag, "base64")
        );

        const decrypted = Buffer.concat([
            decipher.update(
                Buffer.from(encrypted, "base64")
            ),
            decipher.final()
        ]);

        return decrypted.toString("utf8");
    } catch {
        throw new Error(
            "Unable to decrypt CIDCO credentials. Check the encryption key and stored data."
        );
    }
}

module.exports = {
    encryptApiKey,
    decryptApiKey
};
