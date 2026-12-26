import { useEffect, useState } from "react";

const API_URL = "/api/users";

export default function UserManagement({ currentUser }) {
  const [users, setUsers] = useState([]);
  const [devices, setDevices] = useState([]);
  const [assignments, setAssignments] = useState({});
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);

  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");

  const [showForm, setShowForm] = useState(false);

  const [form, setForm] = useState({
    name: "",
    email: "",
    password: "",
    role: "viewer",
  });

  // Fetch all users
  async function fetchUsers() {
    try {
      setLoading(true);
      setError("");

      const response = await fetch(API_URL, {
        credentials: "same-origin",
      });

      const data = await response.json();

      if (!response.ok) {
        throw new Error(data.message || "Unable to retrieve users.");
      }

      setUsers(data.users || []);
      const [sitesResponse, ...assignmentResponses] = await Promise.all([
        fetch("/api/sites", { credentials: "same-origin" }),
        ...(data.users || []).filter((item) => item.role === "operator").map((item) =>
          fetch(`${API_URL}/${item.id}/device-assignment`, { credentials: "same-origin" })
        ),
      ]);
      const sitesData = await sitesResponse.json();
      const activeSites = (sitesData.sites || []).filter((site) => site.is_active);
      const deviceResponses = await Promise.all(activeSites.map((site) =>
        fetch(`/api/sites/${site.id}/devices`, { credentials: "same-origin" })
      ));
      const deviceLists = await Promise.all(deviceResponses.map((response) => response.json()));
      setDevices(activeSites.flatMap((site, index) =>
        (deviceLists[index].devices || [])
          .filter((device) => device.is_active)
          .map((device) => ({ id: device.id, device_id: device.device_id, site_id: site.site_id, site_name: site.name }))
      ));
      const operators = (data.users || []).filter((item) => item.role === "operator");
      const resolved = await Promise.all(assignmentResponses.map((response) => response.json()));
      setAssignments(Object.fromEntries(operators.map((item, index) => [item.id, resolved[index].assignment])));
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }

  async function saveAssignment(userId, deviceId) {
    const url = `${API_URL}/${userId}/device-assignment`;
    const response = deviceId
      ? await fetch(url, { method: "POST", credentials: "same-origin", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ device_id: Number(deviceId) }) })
      : await fetch(url, { method: "DELETE", credentials: "same-origin" });
    const data = await response.json();
    if (!response.ok) {
      setError(data.message || "Unable to update assignment.");
      return;
    }
    setAssignments((previous) => ({ ...previous, [userId]: deviceId ? data.assignment : null }));
    setSuccess(deviceId ? "Device assignment saved." : "Device assignment removed.");
  }

  useEffect(() => {
    void Promise.resolve().then(() => fetchUsers());
  }, []);

  // Create user
  async function handleCreateUser(event) {
    event.preventDefault();

    try {
      setSaving(true);
      setError("");
      setSuccess("");

      const response = await fetch(API_URL, {
        method: "POST",
        credentials: "same-origin",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify(form),
      });

      const data = await response.json();

      if (!response.ok) {
        throw new Error(data.message || "Unable to create user.");
      }

      setSuccess("User created successfully.");

      setForm({
        name: "",
        email: "",
        password: "",
        role: "viewer",
      });

      setShowForm(false);

      await fetchUsers();
    } catch (err) {
      setError(err.message);
    } finally {
      setSaving(false);
    }
  }

  // Update user role
  async function handleRoleChange(userId, role) {
    try {
      setError("");
      setSuccess("");

      const response = await fetch(`${API_URL}/${userId}/role`, {
        method: "PATCH",
        credentials: "same-origin",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ role }),
      });

      const data = await response.json();

      if (!response.ok) {
        throw new Error(data.message || "Unable to update role.");
      }

      setSuccess("User role updated successfully.");

      await fetchUsers();
    } catch (err) {
      setError(err.message);
      await fetchUsers();
    }
  }

  // Activate / deactivate user
  async function handleStatusChange(user) {
    const action = user.is_active ? "deactivate" : "activate";

    const confirmed = window.confirm(
      `Are you sure you want to ${action} ${user.name}?`
    );

    if (!confirmed) return;

    try {
      setError("");
      setSuccess("");

      const response = await fetch(`${API_URL}/${user.id}/status`, {
        method: "PATCH",
        credentials: "same-origin",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          is_active: !user.is_active,
        }),
      });

      const data = await response.json();

      if (!response.ok) {
        throw new Error(data.message || "Unable to update account status.");
      }

      setSuccess(data.message);

      await fetchUsers();
    } catch (err) {
      setError(err.message);
      await fetchUsers();
    }
  }

  // Delete user
  async function handleDeleteUser(user) {
    if (user.id === currentUser.id) {
      setError("You cannot delete your own account.");
      return;
    }

    const confirmed = window.confirm(
      `Permanently delete ${user.name}? This action cannot be undone.`
    );

    if (!confirmed) return;

    try {
      setError("");
      setSuccess("");

      const response = await fetch(`${API_URL}/${user.id}`, {
        method: "DELETE",
        credentials: "same-origin",
      });

      const data = await response.json();

      if (!response.ok) {
        throw new Error(data.message || "Unable to delete user.");
      }

      setSuccess("User deleted successfully.");

      await fetchUsers();
    } catch (err) {
      setError(err.message);
    }
  }

  const activeUsers = users.filter((user) => user.is_active).length;
  const inactiveUsers = users.length - activeUsers;

  return (
    <div className="page-content user-management">

      {/* Page heading */}

      <section className="page-heading">
        <div>
          <p className="page-eyebrow">ADMINISTRATION</p>

          <h1>User management</h1>

          <p className="page-description">
            Create accounts and manage access to the monitoring portal.
          </p>
        </div>

        <button
          className="button button-primary"
          onClick={() => {
            setShowForm(!showForm);
            setError("");
          }}
        >
          {showForm ? "Close form" : "+ Add user"}
        </button>
      </section>

      {/* Summary cards */}

      <section className="summary-grid">
        <article className="summary-card">
          <div className="summary-label">
            <span>Total users</span>
          </div>

          <strong className="summary-value">{users.length}</strong>

          <span className="summary-caption">Registered accounts</span>
        </article>

        <article className="summary-card">
          <div className="summary-label">
            <span>Active users</span>
          </div>

          <strong className="summary-value">{activeUsers}</strong>

          <span className="summary-caption">Accounts with access</span>
        </article>

        <article className="summary-card">
          <div className="summary-label">
            <span>Inactive users</span>
          </div>

          <strong className="summary-value">{inactiveUsers}</strong>

          <span className="summary-caption">Disabled accounts</span>
        </article>
      </section>

      {/* Alerts */}

      {error && (
        <div className="error-banner" role="alert">
          {error}
        </div>
      )}

      {success && (
        <div className="success-banner" role="status">
          {success}
        </div>
      )}

      {/* Create user form */}

      {showForm && (
        <section className="report-panel user-form-panel">

          <div className="panel-heading">
            <div>
              <h2>Create new account</h2>
              <p>Only administrators can create accounts.</p>
            </div>
          </div>

          <form onSubmit={handleCreateUser} className="user-form">

            <div className="user-form-grid">

              <div className="user-form-field">
                <label htmlFor="user-name">FULL NAME</label>

                <input
                  id="user-name"
                  type="text"
                  placeholder="Enter full name"
                  value={form.name}
                  maxLength={100}
                  onChange={(event) =>
                    setForm({ ...form, name: event.target.value })
                  }
                  required
                />
              </div>

              <div className="user-form-field">
                <label htmlFor="user-email">EMAIL ADDRESS</label>

                <input
                  id="user-email"
                  type="email"
                  placeholder="Enter email address"
                  value={form.email}
                  onChange={(event) =>
                    setForm({ ...form, email: event.target.value })
                  }
                  required
                />
              </div>

              <div className="user-form-field">
                <label htmlFor="user-password">PASSWORD</label>

                <input
                  id="user-password"
                  type="password"
                  placeholder="Minimum 16 characters"
                  value={form.password}
                  minLength={16}
                  maxLength={72}
                  onChange={(event) =>
                    setForm({ ...form, password: event.target.value })
                  }
                  required
                />

                <small>Password must contain 16–72 characters.</small>
              </div>

              <div className="user-form-field">
                <label htmlFor="user-role">USER ROLE</label>

                <select
                  id="user-role"
                  value={form.role}
                  onChange={(event) =>
                    setForm({ ...form, role: event.target.value })
                  }
                >
                  <option value="viewer">Viewer</option>
                  <option value="operator">Operator</option>
                  <option value="admin">Administrator</option>
                </select>
              </div>

            </div>

            <div className="user-form-actions">
              <button
                type="button"
                className="button button-secondary"
                onClick={() => setShowForm(false)}
              >
                Cancel
              </button>

              <button
                type="submit"
                className="button button-primary"
                disabled={saving}
              >
                {saving ? "Creating..." : "Create account"}
              </button>
            </div>

          </form>
        </section>
      )}

      {/* User list */}

      <section className="report-panel">

        <div className="panel-heading">
          <div>
            <h2>Registered users</h2>
            <p>Manage accounts and their permissions.</p>
          </div>

          <button
            className="button button-secondary"
            onClick={fetchUsers}
            disabled={loading}
          >
            {loading ? "Refreshing..." : "Refresh"}
          </button>
        </div>

        <div className="table-scroll">
          <table className="data-table">

            <thead>
              <tr>
                <th>NAME</th>
                <th>EMAIL</th>
                <th>ROLE</th>
                <th>DEVICE ASSIGNMENT</th>
                <th>STATUS</th>
                <th>CREATED</th>
                <th>ACTIONS</th>
              </tr>
            </thead>

            <tbody>

              {loading ? (
                <tr>
                    <td colSpan="7" className="table-message">
                    Loading users...
                  </td>
                </tr>
              ) : users.length === 0 ? (
                <tr>
                    <td colSpan="7" className="table-message">
                    No users found.
                  </td>
                </tr>
              ) : (
                users.map((user) => {
                  const isCurrentUser = user.id === currentUser.id;

                  return (
                    <tr key={user.id}>

                      <td>{user.name}</td>

                      <td>{user.email}</td>

                      <td>
                        <select
                          className="user-role-select"
                          value={user.role}
                          disabled={isCurrentUser}
                          onChange={(event) =>
                            handleRoleChange(user.id, event.target.value)
                          }
                        >
                          <option value="admin">Admin</option>
                          <option value="operator">Operator</option>
                          <option value="viewer">Viewer</option>
                        </select>
                      </td>

                      <td>
                        {user.role === "operator" ? (
                          <select
                            value={assignments[user.id]?.device_db_id || ""}
                            onChange={(event) => saveAssignment(user.id, event.target.value)}
                          >
                            <option value="">Unassigned</option>
                            {devices.map((device) => (
                              <option key={device.id} value={device.id}>
                                {device.site_name} ({device.site_id}) · {device.device_id}
                              </option>
                            ))}
                          </select>
                        ) : "—"}
                      </td>

                      <td>
                        <span
                          className={`user-status ${
                            user.is_active ? "active" : "inactive"
                          }`}
                        >
                          {user.is_active ? "Active" : "Inactive"}
                        </span>
                      </td>

                      <td>
                        {user.created_at
                          ? new Date(user.created_at).toLocaleDateString(
                              "en-IN"
                            )
                          : "—"}
                      </td>

                      <td>
                        <div className="user-actions">

                          <button
                            className="button button-secondary"
                            disabled={isCurrentUser}
                            onClick={() => handleStatusChange(user)}
                          >
                            {user.is_active ? "Deactivate" : "Activate"}
                          </button>

                          <button
                            className="button user-delete-button"
                            disabled={isCurrentUser}
                            onClick={() => handleDeleteUser(user)}
                          >
                            Delete
                          </button>

                        </div>
                      </td>

                    </tr>
                  );
                })
              )}

            </tbody>
          </table>
        </div>

        <div className="table-footer">
          <span>{users.length} registered accounts</span>
          <span>Administrator access only</span>
        </div>

      </section>

    </div>
  );
}
