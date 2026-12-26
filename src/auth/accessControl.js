const db = require("./database");

function publicViewerSiteIds() {
    return (process.env.PUBLIC_VIEWER_SITE_IDS || "")
        .split(",")
        .map(value => value.trim())
        .filter(value => /^[A-Za-z0-9_-]{1,100}$/.test(value));
}

function getUserScope(user) {
    if (!user) return { error: 401 };
    if (user.id !== null && user.id !== undefined) {
        const current = db.prepare("SELECT id, role, is_active FROM users WHERE id = ?").get(user.id);
        if (!current || current.is_active !== 1) return { error: 401 };
        user = { ...user, role: current.role };
    }
    if (user.role === "admin") return { role: "admin", siteIds: null, deviceIds: null };

    if (user.role === "operator") {
        const assignment = db.prepare(`
            SELECT d.id AS device_db_id, d.device_id, s.site_id, s.name AS site_name
            FROM user_devices ud
            JOIN users u ON u.id = ud.user_id
            JOIN devices d ON d.id = ud.device_id
            JOIN sites s ON s.id = d.site_id
            WHERE ud.user_id = ? AND u.is_active = 1
              AND d.is_active = 1 AND s.is_active = 1 AND s.is_deleted = 0
        `).get(user.id);
        if (!assignment) return { error: 403 };
        return {
            role: "operator",
            siteIds: [assignment.site_id],
            deviceIds: [assignment.device_id],
            assignment
        };
    }

    if (user.role === "viewer") {
        const configured = publicViewerSiteIds();
        const active = configured.length
            ? db.prepare(`SELECT site_id FROM sites WHERE is_active = 1 AND is_deleted = 0 AND site_id IN (${configured.map(() => "?").join(",")})`).all(...configured).map(row => row.site_id)
            : [];
        return { role: "viewer", siteIds: active, deviceIds: [], error: active.length ? null : 403 };
    }
    return { error: 403 };
}

function validateSite(siteId) {
    if (typeof siteId !== "string" || !/^[A-Za-z0-9_-]{1,100}$/.test(siteId)) return { error: 400 };
    const site = db.prepare(`
        SELECT s.site_id, d.device_id
        FROM sites s LEFT JOIN devices d ON d.site_id = s.id AND d.is_active = 1
        WHERE s.site_id = ? AND s.is_active = 1 AND s.is_deleted = 0
    `).get(siteId);
    return site ? { site } : { error: 404 };
}

function authorizeSiteRequest(req, res, next, { allowViewer = true } = {}) {
    const scope = getUserScope(req.user);
    if (scope.error) return res.status(scope.error).json({ success: false, message: "Access is not available for this account." });
    if (scope.role === "viewer" && !allowViewer) return res.status(403).json({ success: false, message: "You do not have permission to perform this action." });
    const querySiteId = req.query?.site_id;
    const bodySiteId = req.body?.site_id;
    if (querySiteId !== undefined && bodySiteId !== undefined && querySiteId !== bodySiteId) {
        return res.status(400).json({ success: false, message: "Provide one matching site_id." });
    }
    const requested = querySiteId ?? bodySiteId;
    if (scope.role === "admin") {
        if (requested !== undefined) {
            const checked = validateSite(requested);
            if (checked.error) return res.status(checked.error).json({ success: false, message: "Site is unavailable." });
        }
        req.access = { ...scope, requestedSiteId: requested ?? null };
        return next();
    }
    if (requested !== undefined && !scope.siteIds.includes(requested)) {
        return res.status(403).json({ success: false, message: "Access is not available for this account." });
    }
    req.access = { ...scope, requestedSiteId: requested ?? scope.siteIds[0] };
    next();
}

function requireScopedAccess(options) {
    return (req, res, next) => authorizeSiteRequest(req, res, next, options);
}

module.exports = { getUserScope, validateSite, requireScopedAccess, publicViewerSiteIds };
