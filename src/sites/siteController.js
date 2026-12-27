
const db = require("../auth/database");
const { normalizeDeviceId, registerDeviceForSite } = require("../devices/deviceService");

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

// Validate government authority.
function normalizeAuthority(authority) {
    if (typeof authority !== "string") {
        return null;
    }

    const normalized = authority.trim().toUpperCase();

    return ["CIDCO", "NMMC"].includes(normalized)
        ? normalized
        : null;
}

// Public site response.
function publicSite(site) {
    return {
        id: site.id,
        site_id: site.site_id,
        name: site.name,
        location: site.location,
        description: site.description || null,
        government_authority: site.government_authority || "CIDCO",
        is_active: Boolean(site.is_active),
        is_deleted: Boolean(site.is_deleted),
        device_count: site.device_count ?? (site.device_id ? 1 : 0),
        last_device_seen_at: site.last_device_seen_at || null,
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
        const {
            site_id,
            name,
            location = null,
            description = null,
            government_authority = "CIDCO",
            device_id
        } = req.body || {};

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

        const cleanDescription =
            typeof description === "string"
                ? description.trim()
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
            location !== null &&
            typeof location !== "string"
        ) {
            return res.status(400).json({
                success: false,
                message: "Location must be a string."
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

        if (description !== null && typeof description !== "string") {
            return res.status(400).json({
                success: false,
                message: "Description must be a string."
            });
        }

        if (
            cleanDescription !== null &&
            cleanDescription.length > 500
        ) {
            return res.status(400).json({
                success: false,
                message: "Description cannot exceed 500 characters."
            });
        }

        const cleanAuthority = normalizeAuthority(government_authority);

        if (!cleanAuthority) {
            return res.status(400).json({
                success: false,
                message: "Government authority must be CIDCO or NMMC."
            });
        }

        const deviceWasProvided = device_id !== undefined && device_id !== null && device_id !== "";
        const cleanDeviceId = deviceWasProvided ? normalizeDeviceId(device_id) : null;
        if (deviceWasProvided && !cleanDeviceId) {
            return res.status(400).json({
                success: false,
                message: "Device ID must contain 2–64 letters, numbers, underscores or hyphens."
            });
        }

        const create = db.transaction(() => {
            const result = db.prepare(`
                INSERT INTO sites (
                    site_id,
                    name,
                    location,
                    description,
                    government_authority
                )
                VALUES (?, ?, ?, ?, ?)
            `).run(
                cleanSiteId,
                cleanName,
                cleanLocation,
                cleanDescription,
                cleanAuthority
            );

            const siteDbId = Number(result.lastInsertRowid);

            // Create independent default settings for this site.
            db.prepare(`
                INSERT INTO site_settings (site_id)
                VALUES (?)
            `).run(siteDbId);

            if (cleanDeviceId) registerDeviceForSite(siteDbId, cleanDeviceId);

            return db.prepare(`
                SELECT s.*,
                    (SELECT COUNT(*) FROM devices d WHERE d.site_id = s.id) AS device_count,
                    (SELECT MAX(d.last_seen_at) FROM devices d WHERE d.site_id = s.id) AS last_device_seen_at,
                    (SELECT d.id FROM devices d WHERE d.site_id = s.id ORDER BY d.id LIMIT 1) AS device_id,
                    (SELECT d.device_id FROM devices d WHERE d.site_id = s.id ORDER BY d.id LIMIT 1) AS device_code,
                    (SELECT d.is_active FROM devices d WHERE d.site_id = s.id ORDER BY d.id LIMIT 1) AS device_is_active,
                    (SELECT d.last_seen_at FROM devices d WHERE d.site_id = s.id ORDER BY d.id LIMIT 1) AS last_seen_at
                FROM sites s WHERE s.id = ?
            `).get(siteDbId);
        });

        const site = create();

        return res.status(201).json({
            success: true,
            message: "Site created successfully.",
            site: publicSite(site)
        });

    } catch (error) {
        if (error.code === "DEVICE_INVALID") {
            return res.status(400).json({ success: false, message: error.message });
        }
        if (error.code === "DEVICE_DUPLICATE" || (error.code === "SQLITE_CONSTRAINT_UNIQUE" && error.message?.includes("devices.device_id"))) {
            return res.status(409).json({ success: false, message: "This device ID is already registered." });
        }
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
                (SELECT COUNT(*) FROM devices d WHERE d.site_id = s.id) AS device_count,
                (SELECT MAX(d.last_seen_at) FROM devices d WHERE d.site_id = s.id) AS last_device_seen_at,
                (SELECT d.id FROM devices d WHERE d.site_id = s.id ORDER BY d.id LIMIT 1) AS device_id,
                (SELECT d.device_id FROM devices d WHERE d.site_id = s.id ORDER BY d.id LIMIT 1) AS device_code,
                (SELECT d.is_active FROM devices d WHERE d.site_id = s.id ORDER BY d.id LIMIT 1) AS device_is_active,
                (SELECT d.last_seen_at FROM devices d WHERE d.site_id = s.id ORDER BY d.id LIMIT 1) AS last_seen_at
            FROM sites s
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
                (SELECT COUNT(*) FROM devices d WHERE d.site_id = s.id) AS device_count,
                (SELECT MAX(d.last_seen_at) FROM devices d WHERE d.site_id = s.id) AS last_device_seen_at,
                (SELECT d.id FROM devices d WHERE d.site_id = s.id ORDER BY d.id LIMIT 1) AS device_id,
                (SELECT d.device_id FROM devices d WHERE d.site_id = s.id ORDER BY d.id LIMIT 1) AS device_code,
                (SELECT d.is_active FROM devices d WHERE d.site_id = s.id ORDER BY d.id LIMIT 1) AS device_is_active,
                (SELECT d.last_seen_at FROM devices d WHERE d.site_id = s.id ORDER BY d.id LIMIT 1) AS last_seen_at
            FROM sites s
            WHERE s.id = ? AND s.is_deleted = 0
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

        const {
            name,
            location,
            description,
            government_authority
        } = req.body || {};

        if (
            name === undefined &&
            location === undefined &&
            description === undefined &&
            government_authority === undefined
        ) {
            return res.status(400).json({
                success: false,
                message: "Provide at least one field to update."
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

        if (
            description !== undefined &&
            description !== null &&
            (
                typeof description !== "string" ||
                description.trim().length > 500
            )
        ) {
            return res.status(400).json({
                success: false,
                message: "Description must be a string of at most 500 characters."
            });
        }

        let cleanAuthority = null;

        if (government_authority !== undefined) {
            cleanAuthority = normalizeAuthority(government_authority);

            if (!cleanAuthority) {
                return res.status(400).json({
                    success: false,
                    message: "Government authority must be CIDCO or NMMC."
                });
            }
        }

        const existing = db.prepare(`
            SELECT id
            FROM sites
            WHERE id = ? AND is_deleted = 0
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
                description = CASE
                    WHEN ? = 1 THEN ?
                    ELSE description
                END,
                government_authority = COALESCE(?, government_authority),
                updated_at = CURRENT_TIMESTAMP
            WHERE id = ?
        `).run(
            name !== undefined ? name.trim() : null,
            location !== undefined ? 1 : 0,
            typeof location === "string" ? location.trim() : null,
            description !== undefined ? 1 : 0,
            typeof description === "string" ? description.trim() : null,
            cleanAuthority,
            id
        );

        const site = db.prepare(`
            SELECT *
            FROM sites
            WHERE id = ?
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
        const { is_active } = req.body || {};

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
            SELECT id, is_active, is_deleted
            FROM sites
            WHERE id = ?
        `).get(id);

        if (!site) {
            return res.status(404).json({
                success: false,
                message: "Site not found."
            });
        }

        if (site.is_deleted) {
            return res.status(409).json({
                success: false,
                message: "Archived sites cannot be activated or deactivated."
            });
        }

        if (site.is_active === 1 && !is_active) {
            const activeSiteCount = db.prepare(`
                SELECT COUNT(*) AS count
                FROM sites
                WHERE is_active = 1
            `).get().count;

            if (activeSiteCount <= 1) {
                return res.status(409).json({
                    success: false,
                    message: "The last active site cannot be deactivated."
                });
            }
        }

        db.prepare(`
            UPDATE sites
            SET
                is_active = ?,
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

// ARCHIVE SITE WITHOUT REMOVING HISTORICAL DATA
function deleteSite(req, res) {
    try {
        const id = getSiteId(req);

        if (!id) {
            return res.status(400).json({
                success: false,
                message: "Invalid site ID."
            });
        }

        const site = db.prepare(`
            SELECT id, site_id, name, is_deleted
            FROM sites
            WHERE id = ?
        `).get(id);

        if (!site) {
            return res.status(404).json({
                success: false,
                message: "Site not found."
            });
        }

        if (site.is_deleted) {
            return res.status(409).json({
                success: false,
                message: "Site is already archived."
            });
        }

        db.prepare(`
            UPDATE sites
            SET
                is_deleted = 1,
                is_active = 0,
                updated_at = CURRENT_TIMESTAMP
            WHERE id = ? AND is_deleted = 0
        `).run(id);

        return res.status(200).json({
            success: true,
            message: `Site ${site.name} (${site.site_id}) was archived. Historical data and credentials were preserved.`,
            site: {
                id: site.id,
                site_id: site.site_id,
                is_deleted: true
            }
        });

    } catch (error) {
        console.error("Archive site error:", error.message);

        return res.status(500).json({
            success: false,
            message: "Unable to archive site."
        });
    }
}

module.exports = {
    createSite,
    getAllSites,
    getSiteById,
    updateSite,
    updateSiteStatus,
    deleteSite
};
