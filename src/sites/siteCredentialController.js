
const db = require("../auth/database");

const {
    saveSiteCredentials,
    getSiteCredentialStatus
} = require("./siteCredentialService");

function getSiteId(req) {
    const id = Number(req.params.id);

    return Number.isSafeInteger(id) && id > 0 ? id : null;
}

function validateCredentials(body) {
    const {
        cidco_api_url,
        cidco_api_key,
        public_site_id
    } = body;

    if (
        typeof cidco_api_url !== "string" ||
        typeof cidco_api_key !== "string" ||
        typeof public_site_id !== "string"
    ) {
        return "CIDCO API URL, API key and Public Site ID are required.";
    }

    if (
        !cidco_api_url.trim() ||
        !cidco_api_key.trim() ||
        !public_site_id.trim()
    ) {
        return "All CIDCO credential fields must be non-empty.";
    }

    if (
        cidco_api_url.length > 2048 ||
        cidco_api_key.length > 4096 ||
        public_site_id.length > 200
    ) {
        return "One or more CIDCO credential fields are too long.";
    }

    try {
        const url = new URL(cidco_api_url.trim());

        if (url.protocol !== "https:") {
            return "CIDCO API URL must use HTTPS.";
        }
    } catch {
        return "Provide a valid CIDCO API URL.";
    }

    return null;
}

function updateSiteCredentials(req, res) {
    try {
        const siteDbId = getSiteId(req);

        if (!siteDbId) {
            return res.status(400).json({
                success: false,
                message: "Invalid site ID."
            });
        }

        const site = db.prepare(`
            SELECT id, site_id
            FROM sites
            WHERE id = ? AND is_deleted = 0
        `).get(siteDbId);

        if (!site) {
            return res.status(404).json({
                success: false,
                message: "Site not found."
            });
        }

        const validationError = validateCredentials(req.body || {});

        if (validationError) {
            return res.status(400).json({
                success: false,
                message: validationError
            });
        }

        saveSiteCredentials(siteDbId, req.body);

        return res.status(200).json({
            success: true,
            message: "CIDCO credentials saved successfully.",
            site_id: site.site_id,
            credential_status: {
                configured: true
            }
        });
    } catch (error) {
        // Do not log request bodies or credential values.
        console.error(
            "CIDCO credential update failed:",
            error.message
        );

        return res.status(500).json({
            success: false,
            message: "Unable to save CIDCO credentials."
        });
    }
}

function getSiteCredentialsStatus(req, res) {
    try {
        const siteDbId = getSiteId(req);

        if (!siteDbId) {
            return res.status(400).json({
                success: false,
                message: "Invalid site ID."
            });
        }

        const site = db.prepare(`
            SELECT id, site_id
            FROM sites
            WHERE id = ? AND is_deleted = 0
        `).get(siteDbId);

        if (!site) {
            return res.status(404).json({
                success: false,
                message: "Site not found."
            });
        }

        return res.status(200).json({
            success: true,
            site_id: site.site_id,
            credential_status:
                getSiteCredentialStatus(siteDbId)
        });
    } catch (error) {
        console.error(
            "CIDCO credential status error:",
            error.message
        );

        return res.status(500).json({
            success: false,
            message: "Unable to retrieve credential status."
        });
    }
}

module.exports = {
    updateSiteCredentials,
    getSiteCredentialsStatus
};
