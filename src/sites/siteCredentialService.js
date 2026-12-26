
const db = require("../auth/database");

const {
    encryptApiKey,
    decryptApiKey
} = require("../utils/cidcoEncryption");

// Store or update credentials for one site.
function saveSiteCredentials(siteDbId, credentials) {
    const { cidco_api_url, cidco_api_key, public_site_id } =
        credentials;

    const encrypted = encryptApiKey(cidco_api_key);

    db.prepare(`
        INSERT INTO site_credentials (
            site_id,
            cidco_api_url,
            public_site_id,
            cidco_api_key_encrypted,
            cidco_api_key_iv,
            cidco_api_key_auth_tag
        )
        VALUES (?, ?, ?, ?, ?, ?)
        ON CONFLICT(site_id) DO UPDATE SET
            cidco_api_url = excluded.cidco_api_url,
            public_site_id = excluded.public_site_id,
            cidco_api_key_encrypted = excluded.cidco_api_key_encrypted,
            cidco_api_key_iv = excluded.cidco_api_key_iv,
            cidco_api_key_auth_tag = excluded.cidco_api_key_auth_tag,
            updated_at = CURRENT_TIMESTAMP
    `).run(
        siteDbId,
        cidco_api_url.trim(),
        public_site_id.trim(),
        encrypted.encrypted,
        encrypted.iv,
        encrypted.authTag
    );
}

// Return only whether credentials are configured.
// Never return the API key or encrypted values.
function getSiteCredentialStatus(siteDbId) {
    const row = db.prepare(`
        SELECT
            cidco_api_url,
            public_site_id,
            cidco_api_key_encrypted
        FROM site_credentials
        WHERE site_id = ?
    `).get(siteDbId);

    return {
        configured: Boolean(
            row?.cidco_api_url &&
            row?.public_site_id &&
            row?.cidco_api_key_encrypted
        )
    };
}

// Internal use only: retrieve and decrypt credentials.
function getDecryptedSiteCredentials(siteCode) {
    const row = db.prepare(`
        SELECT
            sc.cidco_api_url,
            sc.public_site_id,
            sc.cidco_api_key_encrypted,
            sc.cidco_api_key_iv,
            sc.cidco_api_key_auth_tag
        FROM site_credentials sc
        INNER JOIN sites s ON s.id = sc.site_id
        WHERE s.site_id = ?
          AND s.is_active = 1
          AND s.is_deleted = 0
    `).get(siteCode);

    if (!row || !row.cidco_api_key_encrypted) {
        return null;
    }

    return {
        cidco_api_url: row.cidco_api_url,
        public_site_id: row.public_site_id,
        cidco_api_key: decryptApiKey(
            row.cidco_api_key_encrypted,
            row.cidco_api_key_iv,
            row.cidco_api_key_auth_tag
        )
    };
}

module.exports = {
    saveSiteCredentials,
    getSiteCredentialStatus,
    getDecryptedSiteCredentials
};
