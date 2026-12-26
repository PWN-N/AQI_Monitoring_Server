const bcrypt = require("bcryptjs");
const jwt = require("jsonwebtoken");
const db = require("./database");
const { getUserScope } = require("./accessControl");

// Cookie configuration
const COOKIE_NAME = "aqi_token";

const COOKIE_OPTIONS = {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "strict",
    path: "/"
};

// Login controller
async function login(req, res) {
    try {
        const { email, password } = req.body;

        // Validate input
        if (
            typeof email !== "string" ||
            typeof password !== "string" ||
            !email.trim() ||
            !password
        ) {
            return res.status(400).json({
                success: false,
                message: "Email and password are required."
            });
        }

        // Find user in SQLite
        const user = db.prepare(`
            SELECT id, name, email, password_hash, role, is_active
            FROM users
            WHERE email = ?
        `).get(email.trim().toLowerCase());

        // Generic error prevents account enumeration
        if (!user || !user.is_active) {
            return res.status(401).json({
                success: false,
                message: "Invalid email or password."
            });
        }

        // Verify password
        const passwordMatch = await bcrypt.compare(
            password,
            user.password_hash
        );

        if (!passwordMatch) {
            return res.status(401).json({
                success: false,
                message: "Invalid email or password."
            });
        }

        // Ensure JWT secret exists
        if (!process.env.JWT_SECRET) {
            console.error("JWT_SECRET is missing.");

            return res.status(500).json({
                success: false,
                message: "Authentication service is not configured."
            });
        }

        // Generate JWT
        const token = jwt.sign(
            {
                sub: String(user.id)
            },
            process.env.JWT_SECRET,
            {
                expiresIn: "8h",
                issuer: "aqi-monitoring-server",
                audience: "aqi-monitoring-dashboard"
            }
        );

        // Set secure HTTP-only cookie
        res.cookie(COOKIE_NAME, token, {
            ...COOKIE_OPTIONS,
            maxAge: 8 * 60 * 60 * 1000
        });

        return res.status(200).json({
            success: true,
            message: "Login successful.",
            user: {
                id: user.id,
                name: user.name,
                email: user.email,
                role: user.role
            }
        });

    } catch (error) {
        console.error("Login error:", error.message);

        return res.status(500).json({
            success: false,
            message: "An internal server error occurred."
        });
    }
}

// Public viewer session
function createViewerSession(req, res) {
    try {
        if (!process.env.JWT_SECRET) {
            return res.status(500).json({
                success: false,
                message: "Authentication service is not configured."
            });
        }

        const token = jwt.sign(
            {
                sub: "public-viewer",
                role: "viewer",
                sessionType: "public-viewer"
            },
            process.env.JWT_SECRET,
            {
                expiresIn: "8h",
                issuer: "aqi-monitoring-server",
                audience: "aqi-monitoring-dashboard"
            }
        );

        res.cookie(COOKIE_NAME, token, {
            ...COOKIE_OPTIONS,
            maxAge: 8 * 60 * 60 * 1000
        });

        return res.status(200).json({
            success: true,
            message: "Viewer session created.",
            user: {
                id: null,
                name: "Public Viewer",
                email: null,
                role: "viewer"
            }
        });

    } catch (error) {
        console.error("Viewer session error:", error.message);

        return res.status(500).json({
            success: false,
            message: "Unable to create viewer session."
        });
    }
}

// Logout controller
function logout(req, res) {
    res.clearCookie(COOKIE_NAME, COOKIE_OPTIONS);

    return res.status(200).json({
        success: true,
        message: "Logout successful."
    });
}


// Get current authenticated user
function getCurrentUser(req, res) {
    if (!req.user) {
        return res.status(401).json({
            success: false,
            message: "Authentication required."
        });
    }

    const scope = getUserScope(req.user);
    return res.status(200).json({
        success: true,
        user: {
            ...req.user,
            site_id: scope.assignment?.site_id || (scope.siteIds?.length === 1 ? scope.siteIds[0] : null),
            site_name: scope.assignment?.site_name || null,
            site_ids: scope.siteIds || []
        }
    });
}


module.exports = {
    login,
    logout,
    getCurrentUser,
    createViewerSession
};
