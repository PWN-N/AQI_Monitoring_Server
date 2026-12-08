const bcrypt = require("bcryptjs");
const db = require("./database");

const VALID_ROLES = ["admin", "operator", "viewer"];

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

// Validate user ID
function getUserId(req) {
    const id = Number(req.params.id);

    if (!Number.isSafeInteger(id) || id <= 0) {
        return null;
    }

    return id;
}

// Return only public user information
function publicUser(user) {
    return {
        id: user.id,
        name: user.name,
        email: user.email,
        role: user.role,
        is_active: Boolean(user.is_active),
        created_at: user.created_at
    };
}

// CREATE USER
async function createUser(req, res) {
    try {
        const { name, email, password, role } = req.body;

        if (
            typeof name !== "string" ||
            typeof email !== "string" ||
            typeof password !== "string" ||
            typeof role !== "string"
        ) {
            return res.status(400).json({
                message: "Name, email, password and role are required."
            });
        }

        const cleanName = name.trim();
        const cleanEmail = email.trim().toLowerCase();

        if (!cleanName || cleanName.length > 100) {
            return res.status(400).json({
                message: "Name must contain 1–100 characters."
            });
        }

        if (!EMAIL_REGEX.test(cleanEmail)) {
            return res.status(400).json({
                message: "Invalid email address."
            });
        }

        if (password.length < 16 || password.length > 72) {
            return res.status(400).json({
                message: "Password must contain 16–72 characters."
            });
        }

        if (!VALID_ROLES.includes(role)) {
            return res.status(400).json({
                message: "Invalid role."
            });
        }

        const existingUser = db.prepare(
            "SELECT id FROM users WHERE email = ?"
        ).get(cleanEmail);

        if (existingUser) {
            return res.status(409).json({
                message: "A user with this email already exists."
            });
        }

        const passwordHash = await bcrypt.hash(password, 12);

        const result = db.prepare(`
            INSERT INTO users (name, email, password_hash, role)
            VALUES (?, ?, ?, ?)
        `).run(cleanName, cleanEmail, passwordHash, role);

        const newUser = db.prepare(`
            SELECT id, name, email, role, is_active, created_at
            FROM users
            WHERE id = ?
        `).get(result.lastInsertRowid);

        return res.status(201).json({
            message: "User created successfully.",
            user: publicUser(newUser)
        });

    } catch (error) {
        if (error.code === "SQLITE_CONSTRAINT_UNIQUE") {
            return res.status(409).json({
                message: "Email address is already registered."
            });
        }

        console.error("Create user error:", error.message);

        return res.status(500).json({
            message: "Unable to create user."
        });
    }
}

// GET ALL USERS
function getAllUsers(req, res) {
    try {
        const users = db.prepare(`
            SELECT id, name, email, role, is_active, created_at
            FROM users
            ORDER BY created_at DESC
        `).all();

        return res.status(200).json({
            count: users.length,
            users: users.map(publicUser)
        });

    } catch (error) {
        console.error("Get users error:", error.message);

        return res.status(500).json({
            message: "Unable to retrieve users."
        });
    }
}

// UPDATE USER ROLE
function updateUserRole(req, res) {
    try {
        const userId = getUserId(req);
        const { role } = req.body;

        if (!userId) {
            return res.status(400).json({
                message: "Invalid user ID."
            });
        }

        if (!VALID_ROLES.includes(role)) {
            return res.status(400).json({
                message: "Invalid role."
            });
        }

        if (Number(req.user.id) === userId) {
            return res.status(403).json({
                message: "You cannot change your own role."
            });
        }

        const update = db.transaction(() => {
            const target = db.prepare(
                "SELECT * FROM users WHERE id = ?"
            ).get(userId);

            if (!target) {
                return { notFound: true };
            }

            if (
                target.role === "admin" &&
                target.is_active === 1 &&
                role !== "admin"
            ) {
                const adminCount = db.prepare(`
                    SELECT COUNT(*) AS count
                    FROM users
                    WHERE role = 'admin' AND is_active = 1
                `).get().count;

                if (adminCount <= 1) {
                    return { lastAdmin: true };
                }
            }

            db.prepare(
                "UPDATE users SET role = ? WHERE id = ?"
            ).run(role, userId);

            return { success: true };
        });

        const result = update();

        if (result.notFound) {
            return res.status(404).json({
                message: "User not found."
            });
        }

        if (result.lastAdmin) {
            return res.status(409).json({
                message: "Cannot remove the last active administrator."
            });
        }

        return res.status(200).json({
            message: "User role updated successfully."
        });

    } catch (error) {
        console.error("Update role error:", error.message);

        return res.status(500).json({
            message: "Unable to update user role."
        });
    }
}

// ACTIVATE / DEACTIVATE USER
function updateUserStatus(req, res) {
    try {
        const userId = getUserId(req);
        const { is_active } = req.body;

        if (!userId) {
            return res.status(400).json({
                message: "Invalid user ID."
            });
        }

        if (typeof is_active !== "boolean") {
            return res.status(400).json({
                message: "is_active must be true or false."
            });
        }

        if (Number(req.user.id) === userId && !is_active) {
            return res.status(403).json({
                message: "You cannot deactivate your own account."
            });
        }

        const update = db.transaction(() => {
            const target = db.prepare(
                "SELECT * FROM users WHERE id = ?"
            ).get(userId);

            if (!target) {
                return { notFound: true };
            }

            if (
                target.role === "admin" &&
                target.is_active === 1 &&
                !is_active
            ) {
                const adminCount = db.prepare(`
                    SELECT COUNT(*) AS count
                    FROM users
                    WHERE role = 'admin' AND is_active = 1
                `).get().count;

                if (adminCount <= 1) {
                    return { lastAdmin: true };
                }
            }

            db.prepare(
                "UPDATE users SET is_active = ? WHERE id = ?"
            ).run(is_active ? 1 : 0, userId);

            return { success: true };
        });

        const result = update();

        if (result.notFound) {
            return res.status(404).json({
                message: "User not found."
            });
        }

        if (result.lastAdmin) {
            return res.status(409).json({
                message: "Cannot deactivate the last active administrator."
            });
        }

        return res.status(200).json({
            message: `User ${is_active ? "activated" : "deactivated"} successfully.`
        });

    } catch (error) {
        console.error("Update status error:", error.message);

        return res.status(500).json({
            message: "Unable to update user status."
        });
    }
}

// DELETE USER
function deleteUser(req, res) {
    try {
        const userId = getUserId(req);

        if (!userId) {
            return res.status(400).json({
                message: "Invalid user ID."
            });
        }

        if (Number(req.user.id) === userId) {
            return res.status(403).json({
                message: "You cannot delete your own account."
            });
        }

        const remove = db.transaction(() => {
            const target = db.prepare(
                "SELECT * FROM users WHERE id = ?"
            ).get(userId);

            if (!target) {
                return { notFound: true };
            }

            if (target.role === "admin" && target.is_active === 1) {
                const adminCount = db.prepare(`
                    SELECT COUNT(*) AS count
                    FROM users
                    WHERE role = 'admin' AND is_active = 1
                `).get().count;

                if (adminCount <= 1) {
                    return { lastAdmin: true };
                }
            }

            db.prepare(
                "DELETE FROM users WHERE id = ?"
            ).run(userId);

            return { success: true };
        });

        const result = remove();

        if (result.notFound) {
            return res.status(404).json({
                message: "User not found."
            });
        }

        if (result.lastAdmin) {
            return res.status(409).json({
                message: "Cannot delete the last active administrator."
            });
        }

        return res.status(200).json({
            message: "User deleted successfully."
        });

    } catch (error) {
        console.error("Delete user error:", error.message);

        return res.status(500).json({
            message: "Unable to delete user."
        });
    }
}

module.exports = {
    createUser,
    getAllUsers,
    updateUserRole,
    updateUserStatus,
    deleteUser
};