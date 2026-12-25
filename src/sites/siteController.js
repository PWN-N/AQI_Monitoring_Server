
const db = require("../auth/database");

// Validate internal numeric database ID.
function getSiteId(req) {
    const id = Number(req.params.id);

    if (!Number.isSafeInteger(id) || id <= 0) {
        return null;
    }

    return id;
}

// Validate public site identifier.
function isValidSiteCode(siteId) {
    return (
        typeof siteId === "string" &&
        /^[A-Za-z0-9_-]{2,50}$/.test(siteId)
    );
}

// Public site response.
function publicSite(site) {
    return {
        id: site.id,
        site_id: site.site_id,
        name: site.name,
        location: site.location,
        is_active: Boolean(site.is_active),
        device: site.device_id
            ? {
                id: site.device_id,
                device_id: site.device_code,
                is_active: Boolean(site.device_is_active),
                last_seen_at: site.last_seen_at
            }
            : null,
        created_at: site.created_at,
        updated_at: site.updated_at
    };
}

// CREATE SITE
function createSite(req, res) {
    try {
        const { site_id, name, location = null } = req.body;

        if (
            typeof site_id !== "string" ||
            typeof name !== "string"
        ) {
            return res.status(400).json({
                success: false,
                message: "site_id and name are required."
            });
        }

        const cleanSiteId = site_id.trim();
        const cleanName = name.trim();

        const cleanLocation =
            typeof location === "string"
                ? location.trim()
                : null;

        if (!isValidSiteCode(cleanSiteId)) {
            return res.status(400).json({
                success: false,
                message: "Site ID must contain 2–50 letters, numbers, underscores or hyphens."
            });
        }

        if (!cleanName || cleanName.length > 100) {
            return res.status(400).json({
                success: false,
                message: "Site name must contain 1–100 characters."
            });
        }

        if (
            cleanLocation !== null &&
            cleanLocation.length > 200
        ) {
            return res.status(400).json({
                success: false,
                message: "Location cannot exceed 200 characters."
            });
        }

        const create = db.transaction(() => {
            const result = db.prepare(`
                INSERT INTO sites (site_id, name, location)
                VALUES (?, ?, ?)
            `).run(cleanSiteId, cleanName, cleanLocation);

            const siteDbId = Number(result.lastInsertRowid);

            // Create independent default settings for this site.
            db.prepare(`
                INSERT INTO site_settings (site_id)
                VALUES (?)
            `).run(siteDbId);

            return db.prepare(`
                SELECT *
                FROM sites
                WHERE id = ?
            `).get(siteDbId);
        });

        const site = create();

        return res.status(201).json({
            success: true,
            message: "Site created successfully.",
            site: publicSite(site)
        });

    } catch (error) {
        if (error.code === "SQLITE_CONSTRAINT_UNIQUE") {
            return res.status(409).json({
                success: false,
                message: "This site ID already exists."
            });
        }

        console.error("Create site error:", error.message);

        return res.status(500).json({
            success: false,
            message: "Unable to create site."
        });
    }
}

// GET ALL SITES
function getAllSites(req, res) {
    try {
        const sites = db.prepare(`
            SELECT
                s.*,
                d.id AS device_id,
                d.device_id AS device_code,
                d.is_active AS device_is_active,
                d.last_seen_at
            FROM sites s
            LEFT JOIN devices d
                ON d.site_id = s.id
            ORDER BY s.created_at DESC
        `).all();

        return res.status(200).json({
            success: true,
            count: sites.length,
            sites: sites.map(publicSite)
        });

    } catch (error) {
        console.error("Get sites error:", error.message);

        return res.status(500).json({
            success: false,
            message: "Unable to retrieve sites."
        });
    }
}

// GET ONE SITE
function getSiteById(req, res) {
    try {
        const id = getSiteId(req);

        if (!id) {
            return res.status(400).json({
                success: false,
                message: "Invalid site ID."
            });
        }

        const site = db.prepare(`
            SELECT
                s.*,
                d.id AS device_id,
                d.device_id AS device_code,
                d.is_active AS device_is_active,
                d.last_seen_at
            FROM sites s
            LEFT JOIN devices d
                ON d.site_id = s.id
            WHERE s.id = ?
        `).get(id);

        if (!site) {
            return res.status(404).json({
                success: false,
                message: "Site not found."
            });
        }

        return res.status(200).json({
            success: true,
            site: publicSite(site)
        });

    } catch (error) {
        console.error("Get site error:", error.message);

        return res.status(500).json({
            success: false,
            message: "Unable to retrieve site."
        });
    }
}

// UPDATE SITE INFORMATION
function updateSite(req, res) {
    try {
        const id = getSiteId(req);

        if (!id) {
            return res.status(400).json({
                success: false,
                message: "Invalid site ID."
            });
        }

        const { name, location } = req.body;

        if (name === undefined && location === undefined) {
            return res.status(400).json({
                success: false,
                message: "Provide name or location to update."
            });
        }

        if (
            name !== undefined &&
            (
                typeof name !== "string" ||
                !name.trim() ||
                name.trim().length > 100
            )
        ) {
            return res.status(400).json({
                success: false,
                message: "Site name must contain 1–100 characters."
            });
        }

        if (
            location !== undefined &&
            location !== null &&
            (
                typeof location !== "string" ||
                location.trim().length > 200
            )
        ) {
            return res.status(400).json({
                success: false,
                message: "Location must be a string of at most 200 characters."
            });
        }

        const existing = db.prepare(`
            SELECT id FROM sites WHERE id = ?
        `).get(id);

        if (!existing) {
            return res.status(404).json({
                success: false,
                message: "Site not found."
            });
        }

        db.prepare(`
            UPDATE sites
            SET
                name = COALESCE(?, name),
                location = CASE
                    WHEN ? = 1 THEN ?
                    ELSE location
                END,
                updated_at = CURRENT_TIMESTAMP
            WHERE id = ?
        `).run(
            name !== undefined ? name.trim() : null,
            location !== undefined ? 1 : 0,
            typeof location === "string" ? location.trim() : null,
            id
        );

        const site = db.prepare(`
            SELECT * FROM sites WHERE id = ?
        `).get(id);

        return res.status(200).json({
            success: true,
            message: "Site updated successfully.",
            site: publicSite(site)
        });

    } catch (error) {
        console.error("Update site error:", error.message);

        return res.status(500).json({
            success: false,
            message: "Unable to update site."
        });
    }
}

// ACTIVATE / DEACTIVATE SITE
function updateSiteStatus(req, res) {
    try {
        const id = getSiteId(req);
        const { is_active } = req.body;

        if (!id) {
            return res.status(400).json({
                success: false,
                message: "Invalid site ID."
            });
        }

        if (typeof is_active !== "boolean") {
            return res.status(400).json({
                success: false,
                message: "is_active must be true or false."
            });
        }

        const site = db.prepare(`
            SELECT id FROM sites WHERE id = ?
        `).get(id);

        if (!site) {
            return res.status(404).json({
                success: false,
                message: "Site not found."
            });
        }

        db.prepare(`
            UPDATE sites
            SET is_active = ?,
                updated_at = CURRENT_TIMESTAMP
            WHERE id = ?
        `).run(is_active ? 1 : 0, id);

        return res.status(200).json({
            success: true,
            message: `Site ${is_active ? "activated" : "deactivated"} successfully.`
        });

    } catch (error) {
        console.error("Update site status error:", error.message);

        return res.status(500).json({
            success: false,
            message: "Unable to update site status."
        });
    }
}

module.exports = {
    createSite,
    getAllSites,
    getSiteById,
    updateSite,
    updateSiteStatus
};
