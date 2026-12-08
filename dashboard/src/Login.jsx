import { useState } from "react";
import CustomSelect from "./CustomSelect";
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
            "Content-Type": "application/json",
          },
          credentials: "same-origin",
          ...(isViewer
            ? {}
            : {
                body: JSON.stringify({ email, password }),
              }),
        }
      );

      const data = await response.json();

      if (!response.ok) {
        throw new Error(
          data.message || "Could not sign in. Please try again."
        );
      }

      if (!data.user) {
        throw new Error("The server did not return user information.");
      }

      onLogin(data.user);
    } catch (err) {
      setError(err.message || "Could not sign in. Please try again.");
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
        <div className="login-brand">
          <div className="login-brand-mark">A</div>

          <div>
            <strong>Air Quality</strong>
            <span>Monitoring Portal</span>
          </div>
        </div>

        <div className="login-heading">
          <p>SECURE ACCESS</p>
          <h1>Welcome back</h1>
          <span>Select your access role to continue.</span>
        </div>

        <form onSubmit={handleSubmit}>
          <div className="login-field">
            <label htmlFor="role">SELECT ROLE</label>

            <CustomSelect
              id="role"
              value={role}
              onChange={handleRoleChange}
              disabled={loading}
              options={[
                { value: "admin", label: "Admin" },
                { value: "operator", label: "Operator" },
                { value: "viewer", label: "Viewer" },
              ]}
            />
          </div>

          {role !== "viewer" && (
            <>
              <div className="login-field">
                <label htmlFor="email">EMAIL ADDRESS</label>

                <input
                  id="email"
                  type="email"
                  value={email}
                  onChange={(event) => setEmail(event.target.value)}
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
                  onChange={(event) => setPassword(event.target.value)}
                  placeholder="Enter your password"
                  autoComplete="current-password"
                  required
                />
              </div>
            </>
          )}

          {role === "viewer" && (
            <div className="viewer-notice">
              <strong>Public Viewer Access</strong>
              <span>
                You can view sensor readings, daily reports and CIDCO
                submission status. Editing and submission permissions
                are disabled.
              </span>
            </div>
          )}

          {error && (
            <div className="login-error" role="alert">
              {error}
            </div>
          )}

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

        <div className="login-footer">
          {role === "viewer"
            ? "Read-only public access"
            : "Authorized personnel only"}
        </div>
      </div>
    </div>
  );
}