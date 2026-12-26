const jwt = require("jsonwebtoken");
const db = require("./database");

const COOKIE_NAME = "aqi_token";

// Verify user authentication
function authenticateUser(req, res, next) {
    try {
        const token = req.cookies?.[COOKIE_NAME];

        // Check whether token exists
        if (!token) {
            return res.status(401).json({
                success: false,
                message: "Authentication required. Please log in."
            });
        }

        // Verify JWT
        const decoded = jwt.verify(
            token,
            process.env.JWT_SECRET,
            {
                issuer: "aqi-monitoring-server",
                audience: "aqi-monitoring-dashboard"
            }
        );

        if (!Number.isFinite(decoded.exp)) {
            res.clearCookie(COOKIE_NAME, {
                httpOnly: true,
                secure: process.env.NODE_ENV === "production",
                sameSite: "strict",
                path: "/"
            });
            return res.status(401).json({
                success: false,
                message: "Session expiration is invalid. Please log in again."
            });
        }

        req.authExpiresAt = decoded.exp * 1000;

        // Handle signed public viewer sessions
if (
    decoded.sub === "public-viewer" &&
    decoded.role === "viewer" &&
    decoded.sessionType === "public-viewer"
) {
    req.user = {
        id: null,
        name: "Public Viewer",
        email: null,
        role: "viewer"
    };

    return next();
}

        // Retrieve latest user information from database
        const user = db.prepare(`
            SELECT id, name, email, role, is_active
            FROM users
            WHERE id = ?
        `).get(Number(decoded.sub));

        // Check account status
        if (!user || user.is_active !== 1) {
            res.clearCookie(COOKIE_NAME, {
                httpOnly: true,
                secure: process.env.NODE_ENV === "production",
                sameSite: "strict",
                path: "/"
            });

            return res.status(401).json({
                success: false,
                message: "Account is unavailable. Please contact administrator."
            });
        }

        // Attach user to request
        req.user = {
            id: user.id,
            name: user.name,
            email: user.email,
            role: user.role
        };

        next();

    } catch (error) {

        if (error.name === "TokenExpiredError" ||
            error.name === "JsonWebTokenError" ||
            error.name === "NotBeforeError") {

            res.clearCookie(COOKIE_NAME, {
                httpOnly: true,
                secure: process.env.NODE_ENV === "production",
                sameSite: "strict",
                path: "/"
            });

            return res.status(401).json({
                success: false,
                message: "Invalid or expired session. Please log in again."
            });
        }

        console.error("Authentication error:", error.message);

        return res.status(500).json({
            success: false,
            message: "Authentication service error."
        });
    }
}


// Role-based authorization
function authorizeRoles(...allowedRoles) {
    return (req, res, next) => {

        if (!req.user) {
            return res.status(401).json({
                success: false,
                message: "Authentication required."
            });
        }

        if (!allowedRoles.includes(req.user.role)) {
            return res.status(403).json({
                success: false,
                message: "You do not have permission to perform this action."
            });
        }

        next();
    };
}


module.exports = {
    authenticateUser,
    authorizeRoles
};
