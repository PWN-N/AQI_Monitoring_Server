
import { useEffect, useMemo, useState } from "react";
import Login from "./Login";
import UserManagement from "./userManagement";
import CustomSelect from "./CustomSelect";
import "./App.css";

function Icon({ name, size = 18 }) {
  const paths = {
    grid: (
      <>
        <rect x="3" y="3" width="7" height="7" />
        <rect x="14" y="3" width="7" height="7" />
        <rect x="3" y="14" width="7" height="7" />
        <rect x="14" y="14" width="7" height="7" />
      </>
    ),
    search: (
      <>
        <circle cx="11" cy="11" r="7" />
        <path d="m20 20-4-4" />
      </>
    ),
    bell: (
      <>
        <path d="M18 8a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9" />
        <path d="M10 21h4" />
      </>
    ),
    download: (
      <>
        <path d="M12 3v12" />
        <path d="m7 10 5 5 5-5" />
        <path d="M5 20h14" />
      </>
    ),
    refresh: (
      <>
        <path d="M20 7v5h-5" />
        <path d="M4 17v-5h5" />
        <path d="M5.5 9a7 7 0 0 1 12-2L20 12" />
        <path d="M18.5 15a7 7 0 0 1-12 2L4 12" />
      </>
    ),
    calendar: (
      <>
        <rect x="3" y="5" width="18" height="16" rx="1" />
        <path d="M16 3v4M8 3v4M3 10h18" />
      </>
    ),
    file: (
      <>
        <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
        <path d="M14 2v6h6M8 13h8M8 17h8" />
      </>
    ),
    chevron: <path d="m9 18 6-6-6-6" />,
    activity: <path d="M3 12h4l3-9 4 18 3-9h4" />,
    upload: (
      <>
        <path d="M12 16V4" />
        <path d="m7 9 5-5 5 5" />
        <path d="M4 20h16" />
      </>
    ),
    logout: (
      <>
        <path d="M10 17l5-5-5-5" />
        <path d="M15 12H3" />
        <path d="M12 3h6a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2h-6" />
      </>
    ),
    users: (
      <>
        <path d="M16 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2" />
        <circle cx="10" cy="7" r="4" />
        <path d="M20 21v-2a4 4 0 0 0-3-3.87M16 3.13a4 4 0 0 1 0 7.75" />
      </>
    ),
  };

  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.7"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {paths[name]}
    </svg>
  );
}

function Dashboard({ user, onLogout }) {
  const [activePage, setActivePage] = useState("reports");

  const [dates, setDates] = useState([]);
  const [selectedDate, setSelectedDate] = useState("");
  const [readings, setReadings] = useState([]);
  const [search, setSearch] = useState("");

  const [loading, setLoading] = useState(true);
  const [submissionLoading, setSubmissionLoading] = useState(false);
  const [statusLoading, setStatusLoading] = useState(true);
  const [logoutLoading, setLogoutLoading] = useState(false);

  const [error, setError] = useState("");
  const [submissionMessage, setSubmissionMessage] = useState("");
  const [submissionError, setSubmissionError] = useState("");

  const [submissionStats, setSubmissionStats] = useState({
    submitted: 0,
    failed: 0,
    processing: 0,
    unknown: 0,
  });

  const [submissionRecords, setSubmissionRecords] = useState([]);

  const [notificationOpen, setNotificationOpen] = useState(false);
  const [profileOpen, setProfileOpen] = useState(false);

  const canManageSubmissions =
    user.role === "admin" || user.role === "operator";

  const canExportCSV =
    user.role === "admin" || user.role === "operator";

  async function fetchDates() {
    try {
      const response = await fetch("/api/reports/dates", {
        credentials: "same-origin",
      });

      if (!response.ok) {
        throw new Error("Could not retrieve report dates.");
      }

      const data = await response.json();
      const availableDates = data.dates || [];

      setDates(availableDates);

      setSelectedDate((current) => {
        if (current && availableDates.includes(current)) {
          return current;
        }

        return availableDates.at(-1) || "";
      });

      setError("");
    } catch (err) {
      setError(err.message);
    }
  }

  async function fetchReadings(date, { silent = false } = {}) {
    if (!date) return;

    try {
      // Silent background updates keep the existing table visible.
      if (!silent) setLoading(true);
      if (!silent) setError("");

      const response = await fetch(
        `/api/readings/daily?date=${encodeURIComponent(date)}`,
        { credentials: "same-origin" }
      );

      if (!response.ok) {
        throw new Error("Could not retrieve sensor readings.");
      }

      const data = await response.json();
      setReadings(data.readings || []);

      if (silent) setError("");
    } catch (err) {
      // Preserve existing readings if a background request fails.
      if (!silent) {
        setReadings([]);
        setError(err.message);
      } else {
        console.error("Background readings update failed:", err);
      }
    } finally {
      if (!silent) setLoading(false);
    }
  }

  async function fetchSubmissionStatus(date) {
    if (!date) return;

    try {
      setStatusLoading(true);
      setSubmissionError("");

      const [statsResponse, statusResponse] = await Promise.all([
        fetch(`/api/cidco/stats?date=${encodeURIComponent(date)}`, {
          credentials: "same-origin",
        }),
        fetch(`/api/cidco/status?date=${encodeURIComponent(date)}`, {
          credentials: "same-origin",
        }),
      ]);

      if (!statsResponse.ok || !statusResponse.ok) {
        throw new Error("Could not retrieve CIDCO submission status.");
      }

      const statsData = await statsResponse.json();
      const statusData = await statusResponse.json();

      setSubmissionStats(statsData.stats || {});
      setSubmissionRecords(statusData.records || []);
    } catch (err) {
      setSubmissionError(err.message);
    } finally {
      setStatusLoading(false);
    }
  }

  async function refreshDashboard() {
    setLoading(true);
    setStatusLoading(true);

    await fetchDates();

    if (selectedDate) {
      await Promise.all([
        fetchReadings(selectedDate),
        fetchSubmissionStatus(selectedDate),
      ]);
    }
  }

  async function handleManualSubmission() {
    if (!selectedDate || submissionLoading || !canManageSubmissions) {
      return;
    }

    const confirmed = window.confirm(
      `Submit all eligible readings for ${formatDate(selectedDate)} to CIDCO?`
    );

    if (!confirmed) return;

    try {
      setSubmissionLoading(true);
      setSubmissionMessage("");
      setSubmissionError("");

      const response = await fetch("/api/cidco/submit", {
        method: "POST",
        credentials: "same-origin",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          date: selectedDate,
        }),
      });

      const data = await response.json();

      if (!response.ok || !data.success) {
        throw new Error(data.message || "CIDCO submission failed.");
      }

      setSubmissionMessage(
        `Submission completed. ${data.results?.submitted || 0} readings submitted.`
      );

      await fetchSubmissionStatus(selectedDate);
    } catch (err) {
      setSubmissionError(err.message);
    } finally {
      setSubmissionLoading(false);
    }
  }

  // Initial report dates.
  useEffect(() => {
    void Promise.resolve().then(() => fetchDates());
  }, []);

  // Fetch readings and CIDCO status when selected date changes.
  useEffect(() => {
    if (!selectedDate) return;

    void Promise.resolve().then(() => {
      fetchReadings(selectedDate);
      fetchSubmissionStatus(selectedDate);
    });
  }, [selectedDate]);

  // ======================================
  // LIVE SENSOR UPDATES USING SSE
  // ======================================

  useEffect(() => {
    const eventSource = new EventSource("/api/readings/stream");

    // Connection established.
    eventSource.addEventListener("connected", () => {
      console.log("Live sensor stream connected.");
    });

    // New sensor reading saved by MQTT.
    eventSource.addEventListener("reading", (event) => {
      try {
        const readingEvent = JSON.parse(event.data);

        console.log("New sensor reading received:", readingEvent);

        // Always refresh the currently selected report silently.
        // Do not depend on event date format matching selectedDate.
        if (selectedDate) {
          fetchReadings(selectedDate, { silent: true });
        }

        // Refresh available report dates when a new date may have arrived.
        if (readingEvent.date && readingEvent.date !== selectedDate) {
          fetchDates();
        }
      } catch (err) {
        console.error("Invalid live sensor update:", err);
      }
    });

    // EventSource automatically attempts to reconnect.
    eventSource.onerror = () => {
      console.warn(
        "Live sensor stream disconnected. Browser will attempt to reconnect."
      );
    };

    // Close the connection when the dashboard unmounts
    // or when the selected date changes.
    return () => {
      eventSource.close();
      console.log("Live sensor stream closed.");
    };
  }, [selectedDate]);

  const filteredReadings = useMemo(() => {
    const query = search.trim().toLowerCase();

    if (!query) return readings;

    return readings.filter((reading) =>
      [
        reading.device_id,
        reading.site_id,
        reading.timestamp,
        reading.aqi,
        reading.pm25,
        reading.pm10,
        reading.temperature,
        reading.humidity,
      ]
        .join(" ")
        .toLowerCase()
        .includes(query)
    );
  }, [readings, search]);

  const submittedCount = submissionStats.submitted || 0;
  const failedCount = submissionStats.failed || 0;
  const processingCount = submissionStats.processing || 0;
  const unknownCount = submissionStats.unknown || 0;

  const pendingCount = Math.max(
    readings.length -
      submittedCount -
      failedCount -
      processingCount -
      unknownCount,
    0
  );

  function downloadCSV() {
    if (!selectedDate || !canExportCSV) return;

    window.location.href =
      `/api/readings/export?date=${encodeURIComponent(selectedDate)}`;
  }

  function formatDate(date) {
    if (!date) return "—";

    return new Date(`${date}T00:00:00`).toLocaleDateString("en-IN", {
      day: "2-digit",
      month: "short",
      year: "numeric",
    });
  }

  function formatTime(timestamp) {
    if (!timestamp) return "—";

    return new Date(timestamp).toLocaleTimeString("en-IN", {
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    });
  }

  function getStatus(reading) {
    return (
      submissionRecords.find(
        (record) =>
          record.timestamp === reading.timestamp &&
          record.deviceId === reading.device_id
      )?.status || "pending"
    );
  }

  function getStatusClass(status) {
    return `status-badge status-${status}`;
  }

  async function handleLogout() {
    if (logoutLoading) return;

    try {
      setLogoutLoading(true);

      const response = await fetch("/api/auth/logout", {
        method: "POST",
        credentials: "same-origin",
      });

      if (!response.ok) {
        throw new Error("Could not log out. Please try again.");
      }

      await onLogout();
    } catch (err) {
      setSubmissionError(err.message);
    } finally {
      setLogoutLoading(false);
    }
  }

  return (
    <div className="app-layout">
      <aside className="sidebar">
        <div className="brand">
          <div className="brand-mark">
            <img src="/logo.png" alt="Air Quality Logo" />
          </div>
          <div className="brand-name">
            <strong>Air Quality</strong>
            <span>Monitoring Portal</span>
          </div>
        </div>

        <div className="sidebar-label">WORKSPACE</div>

        <nav className="sidebar-nav">
          <button
            type="button"
            className={`nav-link ${
              activePage === "reports" ? "active" : ""
            }`}
            onClick={() => setActivePage("reports")}
          >
            <Icon name="grid" />
            <span>Daily reports</span>
          </button>

          <button
            type="button"
            className={`nav-link ${
              activePage === "cidco" ? "active" : ""
            }`}
            onClick={() => setActivePage("cidco")}
          >
            <Icon name="upload" />
            <span>CIDCO submissions</span>
          </button>

          {user.role === "admin" && (
            <button
              type="button"
              className={`nav-link ${
                activePage === "users" ? "active" : ""
              }`}
              onClick={() => setActivePage("users")}
            >
              <Icon name="users" />
              <span>User management</span>
            </button>
          )}
        </nav>

        <div className="sidebar-bottom">
          <div className="connection-indicator">
            <span className="connection-dot" />

            <div>
              <strong>Monitoring site</strong>
              <span>SITE001</span>
            </div>
          </div>

          <div className="sidebar-version">
            AIR QUALITY SYSTEM
            <br />
            REPORT MANAGEMENT
          </div>
        </div>
      </aside>

      <main className="main-area">
        <header className="topbar">
          <div className="topbar-left">
            <span className="topbar-context">Workspace</span>
            <Icon name="chevron" size={14} />
            <span className="topbar-current">
              {activePage === "users"
                ? "User management"
                : activePage === "cidco"
                  ? "CIDCO submissions"
                  : "Daily reports"}
            </span>
          </div>

          <div className="topbar-actions">
            <div className="topbar-menu">
              <button
                className="icon-button"
                aria-label="Notifications"
                onClick={() => {
                  setNotificationOpen(!notificationOpen);
                  setProfileOpen(false);
                }}
              >
                <Icon name="bell" />
              </button>

              {notificationOpen && (
                <div className="popover">
                  <strong>Notifications</strong>
                  <p>No new notifications.</p>
                </div>
              )}
            </div>

            <div className="topbar-menu">
              <button
                className="profile-button"
                onClick={() => {
                  setProfileOpen(!profileOpen);
                  setNotificationOpen(false);
                }}
              >
                <span className="avatar">
                  {(user.name || user.email || "U")
                    .charAt(0)
                    .toUpperCase()}
                </span>

                <span className="profile-name">
                  {user.name || "Public Viewer"}
                </span>
              </button>

              {profileOpen && (
                <div className="popover profile-popover">
                  <strong>{user.name || "Public Viewer"}</strong>

                  {user.email && <p>{user.email}</p>}

                  <p className="user-role">
                    {user.role === "viewer"
                      ? "PUBLIC VIEWER"
                      : user.role?.toUpperCase()}
                  </p>

                  <button
                    className="button button-secondary logout-button"
                    onClick={handleLogout}
                    disabled={logoutLoading}
                  >
                    <Icon name="logout" size={15} />
                    {logoutLoading
                      ? "Signing out..."
                      : user.role === "viewer"
                        ? "Exit viewer session"
                        : "Sign out"}
                  </button>
                </div>
              )}
            </div>
          </div>
        </header>

        {activePage === "users" && user.role === "admin" ? (
          <UserManagement currentUser={user} />
        ) : activePage === "cidco" ? (
          <div className="page-content">
            <section className="page-heading">
              <div>
                <p className="page-eyebrow">GOVERNMENT INTEGRATION</p>
                <h1>CIDCO submissions</h1>
                <p className="page-description">
                  Track daily report submission progress.
                </p>
              </div>

              <button
                className="button button-secondary"
                onClick={refreshDashboard}
              >
                <Icon name="refresh" size={15} />
                Refresh
              </button>
            </section>

            <section className="report-panel cidco-panel">
              <div className="panel-heading">
                <div>
                  <h2>Submission management</h2>
                  <p>Submission status for the selected report date.</p>
                </div>

                <button
                  className="button button-secondary"
                  onClick={() => fetchSubmissionStatus(selectedDate)}
                  disabled={!selectedDate || statusLoading}
                >
                  <Icon name="refresh" size={15} />
                  {statusLoading ? "Refreshing..." : "Refresh status"}
                </button>
              </div>

              <div className="table-toolbar">
                <div className="date-control">
                  <label htmlFor="cidco-report-date">REPORT DATE</label>

                  <CustomSelect
                    id="cidco-report-date"
                    value={selectedDate}
                    onChange={(event) =>
                      setSelectedDate(event.target.value)
                    }
                    placeholder="Select a date"
                    options={dates.map((date) => ({
                      value: date,
                      label: formatDate(date),
                    }))}
                  />
                </div>
              </div>

              <div className="cidco-summary-grid">
                <article className="cidco-stat">
                  <span>Submitted</span>
                  <strong>{submittedCount}</strong>
                </article>

                <article className="cidco-stat">
                  <span>Pending</span>
                  <strong>{pendingCount}</strong>
                </article>

                <article className="cidco-stat">
                  <span>Failed</span>
                  <strong>{failedCount}</strong>
                </article>

                <article className="cidco-stat">
                  <span>Unknown</span>
                  <strong>{unknownCount}</strong>
                </article>
              </div>

              <div className="cidco-action-row">
                <div>
                  <strong>
                    Selected report: {formatDate(selectedDate)}
                  </strong>

                  <p>
                    View the submission status of readings for the selected date.
                  </p>
                </div>

                {canManageSubmissions && (
                  <button
                    className="button button-primary"
                    onClick={handleManualSubmission}
                    disabled={
                      !selectedDate ||
                      submissionLoading ||
                      readings.length === 0
                    }
                  >
                    <Icon name="upload" size={15} />

                    {submissionLoading
                      ? "Submitting..."
                      : "Submit to CIDCO"}
                  </button>
                )}
              </div>

              {submissionMessage && (
                <div className="success-banner" role="status">
                  {submissionMessage}
                </div>
              )}

              {submissionError && (
                <div className="error-banner" role="alert">
                  {submissionError}
                </div>
              )}

              <div className="submission-table-heading">
                <div>
                  <h3>Submission records</h3>
                  <p>Individual reading submission status.</p>
                </div>

                <span>{submissionRecords.length} records tracked</span>
              </div>

              <div className="table-scroll">
                <table className="data-table">
                  <thead>
                    <tr>
                      <th>DEVICE ID</th>
                      <th>TIMESTAMP</th>
                      <th>ATTEMPTS</th>
                      <th>STATUS</th>
                    </tr>
                  </thead>

                  <tbody>
                    {statusLoading ? (
                      <tr>
                        <td colSpan="4" className="table-message">
                          Loading submission records...
                        </td>
                      </tr>
                    ) : submissionRecords.length === 0 ? (
                      <tr>
                        <td colSpan="4" className="table-message">
                          No submission records available for this date.
                        </td>
                      </tr>
                    ) : (
                      submissionRecords.map((record) => (
                        <tr key={record.readingId}>
                          <td>{record.deviceId || "—"}</td>

                          <td className="timestamp-cell">
                            {record.timestamp
                              ? formatTime(record.timestamp)
                              : "—"}
                          </td>

                          <td>{record.attempts || 0}</td>

                          <td>
                            <span className={getStatusClass(record.status)}>
                              {record.status}
                            </span>
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </section>
          </div>
        ) : (
          <div className="page-content" id="reports">
            <section className="page-heading">
              <div>
                <p className="page-eyebrow">REPORT MANAGEMENT</p>

                <h1>Daily reports</h1>

                <p className="page-description">
                  View recorded sensor measurements and CIDCO submission status.
                </p>
              </div>

              <button
                className="button button-secondary"
                onClick={refreshDashboard}
              >
                <Icon name="refresh" size={15} />
                Refresh
              </button>
            </section>

            <section className="summary-grid">
              <article className="summary-card">
                <div className="summary-label">
                  <span>Available reports</span>
                  <Icon name="file" size={17} />
                </div>

                <strong className="summary-value">{dates.length}</strong>

                <span className="summary-caption">Daily CSV files</span>
              </article>

              <article className="summary-card">
                <div className="summary-label">
                  <span>Selected date</span>
                  <Icon name="calendar" size={17} />
                </div>

                <strong className="summary-value date-summary">
                  {formatDate(selectedDate)}
                </strong>

                <span className="summary-caption">
                  Currently selected report
                </span>
              </article>

              <article className="summary-card">
                <div className="summary-label">
                  <span>Total readings</span>
                  <Icon name="activity" size={17} />
                </div>

                <strong className="summary-value">
                  {readings.length.toLocaleString("en-IN")}
                </strong>

                <span className="summary-caption">
                  Measurements for selected date
                </span>
              </article>
            </section>

            <section className="report-panel">
              <div className="panel-heading">
                <div>
                  <h2>Sensor readings</h2>
                  <p>Recorded measurements for the selected date.</p>
                </div>

                {canExportCSV && (
                  <button
                    className="button button-primary"
                    onClick={downloadCSV}
                    disabled={!selectedDate}
                  >
                    <Icon name="download" size={15} />
                    Export CSV
                  </button>
                )}
              </div>

              <div className="table-toolbar">
                <div className="date-control">
                  <label htmlFor="report-date">REPORT DATE</label>

                  <CustomSelect
                    id="report-date"
                    value={selectedDate}
                    onChange={(event) =>
                      setSelectedDate(event.target.value)
                    }
                    placeholder="Select a date"
                    options={dates.map((date) => ({
                      value: date,
                      label: formatDate(date),
                    }))}
                  />
                </div>

                <div className="search-control">
                  <Icon name="search" size={16} />

                  <input
                    type="search"
                    placeholder="Search readings..."
                    value={search}
                    onChange={(event) => setSearch(event.target.value)}
                    aria-label="Search sensor readings"
                  />
                </div>
              </div>

              {error && (
                <div className="error-banner" role="alert">
                  {error}
                </div>
              )}

              <div className="table-scroll">
                <table className="data-table">
                  <thead>
                    <tr>
                      <th>TIME</th>
                      <th>DEVICE ID</th>
                      <th>AQI</th>
                      <th>PM2.5</th>
                      <th>PM10</th>
                      <th>TEMPERATURE</th>
                      <th>HUMIDITY</th>
                      <th>CIDCO STATUS</th>
                    </tr>
                  </thead>

                  <tbody>
                    {loading ? (
                      <tr>
                        <td colSpan="8" className="table-message">
                          Loading readings...
                        </td>
                      </tr>
                    ) : filteredReadings.length === 0 ? (
                      <tr>
                        <td colSpan="8" className="table-message">
                          {readings.length === 0
                            ? "No readings available for this date."
                            : "No matching readings found."}
                        </td>
                      </tr>
                    ) : (
                      filteredReadings.map((reading, index) => {
                        const status = getStatus(reading);

                        return (
                          <tr
                            key={`${reading.device_id || "device"}-${reading.timestamp || index}`}
                          >
                            <td className="timestamp-cell">
                              {formatTime(reading.timestamp)}
                            </td>

                            <td>{reading.device_id}</td>

                            <td className="numeric-cell">{reading.aqi}</td>

                            <td className="numeric-cell">{reading.pm25}</td>

                            <td className="numeric-cell">{reading.pm10}</td>

                            <td>{reading.temperature} °C</td>

                            <td>{reading.humidity} %</td>

                            <td>
                              <span className={getStatusClass(status)}>
                                {status}
                              </span>
                            </td>
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>
              </div>

              <div className="table-footer">
                <span>
                  {filteredReadings.length} of {readings.length} readings
                </span>

                <span>All times displayed in local time</span>
              </div>
            </section>

            <footer className="page-footer">
              <span>
                © {new Date().getFullYear()} Mark Enterprises All rights reserved.
              </span>

              <span>Air Quality Monitoring System</span>
            </footer>
          </div>
        )}
      </main>
    </div>
  );
}

// ======================================
// MAIN APPLICATION
// ======================================

export default function App() {
  const [user, setUser] = useState(null);
  const [checkingSession, setCheckingSession] = useState(true);

  useEffect(() => {
    let isMounted = true;

    async function checkSession() {
      try {
        const response = await fetch("/api/auth/me", {
          credentials: "same-origin",
        });

        if (!response.ok) {
          if (isMounted) {
            setUser(null);
          }
          return;
        }

        const data = await response.json();

        if (isMounted) {
          setUser(data.user || null);
        }
      } catch (error) {
        console.error("Session verification failed:", error);

        if (isMounted) {
          setUser(null);
        }
      } finally {
        if (isMounted) {
          setCheckingSession(false);
        }
      }
    }

    checkSession();

    return () => {
      isMounted = false;
    };
  }, []);

  async function handleLogout() {
    setUser(null);
  }

  if (checkingSession) {
    return (
      <div className="session-loading">
        Checking session...
      </div>
    );
  }

  if (!user) {
    return <Login onLogin={setUser} />;
  }

  return (
    <Dashboard
      user={user}
      onLogout={handleLogout}
    />
  );
}