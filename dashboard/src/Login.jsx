import { useState } from "react";
import "./Login.css";

export default function Login({ onLogin }) {
    const [role, setRole] = useState("admin");
    const [email, setEmail] = useState("");
    const [password, setPassword] = useState("");
    const [loading, setLoading] = useState(false);
    const [error, setError] = useState("");

    async function handleSubmit(event) {
        event.preventDefault();

        setError("");
        setLoading(true);

        try {
            const isViewer = role === "viewer";

            const response = await fetch(
                isViewer ? "/api/auth/viewer" : "/api/auth/login",
                {
                    method: "POST",
                    headers: {
                        "Content-Type": "application/json"
                    },
                    credentials: "same-origin",
                    ...(isViewer
                        ? {}
                        : {
                            body: JSON.stringify({ email, password })
                        })
                }
            );

            const data = await response.json();

            if (!response.ok) {
                throw new Error(
                    data.message ||
                    (isViewer
                        ? "Unable to start viewer session."
                        : "Login failed.")
                );
            }

            if (!data.user) {
                throw new Error("Invalid server response. User information missing.");
            }

            onLogin(data.user);

        } catch (err) {
            setError(err.message);
        } finally {
            setLoading(false);
        }
    }

    function handleRoleChange(event) {
        setRole(event.target.value);
        setEmail("");
        setPassword("");
        setError("");
    }

    return (
        <div className="login-page">
            <div className="login-card">

                {/* Brand */}
                <div className="login-brand">
                    <div className="login-brand-mark">A</div>

                    <div>
                        <strong>Air Quality</strong>
                        <span>Monitoring Portal</span>
                    </div>
                </div>

                {/* Heading */}
                <div className="login-heading">
                    <p>SECURE ACCESS</p>
                    <h1>Welcome back</h1>
                    <span>
                        Select your access role to continue.
                    </span>
                </div>

                <form onSubmit={handleSubmit}>

                    {/* Role Selection */}
                    <div className="login-field">
                        <label htmlFor="role">SELECT ROLE</label>

                        <select
                            id="role"
                            value={role}
                            onChange={handleRoleChange}
                            disabled={loading}
                            required
                        >
                            <option value="admin">Admin</option>
                            <option value="operator">Operator</option>
                            <option value="viewer">Viewer</option>
                        </select>
                    </div>

                    {/* Email and Password - Admin / Operator only */}
                    {role !== "viewer" && (
                        <>
                            <div className="login-field">
                                <label htmlFor="email">EMAIL ADDRESS</label>

                                <input
                                    id="email"
                                    type="email"
                                    value={email}
                                    onChange={(e) => setEmail(e.target.value)}
                                    placeholder="Enter your email"
                                    autoComplete="username"
                                    required
                                />
                            </div>

                            <div className="login-field">
                                <label htmlFor="password">PASSWORD</label>

                                <input
                                    id="password"
                                    type="password"
                                    value={password}
                                    onChange={(e) => setPassword(e.target.value)}
                                    placeholder="Enter your password"
                                    autoComplete="current-password"
                                    required
                                />
                            </div>
                        </>
                    )}

                    {/* Viewer Information */}
                    {role === "viewer" && (
                        <div className="viewer-notice">
                            <strong>Public Viewer Access</strong>
                            <span>
                                You can view sensor readings, daily reports
                                and CIDCO submission status. Editing and
                                submission permissions are disabled.
                            </span>
                        </div>
                    )}

                    {/* Error */}
                    {error && (
                        <div className="login-error" role="alert">
                            {error}
                        </div>
                    )}

                    {/* Submit */}
                    <button
                        type="submit"
                        className="login-submit"
                        disabled={loading}
                    >
                        {loading
                            ? "Please wait..."
                            : role === "viewer"
                                ? "Continue as Viewer"
                                : "Sign in"}
                    </button>

                </form>

                {/* Footer */}
                <div className="login-footer">
                    {role === "viewer"
                        ? "Read-only public access"
                        : "Authorized personnel only"}
                </div>

            </div>
        </div>
    );
}