
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Login from "./Login";
import UserManagement from "./userManagement";
import SiteManagement from "./siteManagement";
import DeviceOperations from "./deviceOperations";
import CustomSelect from "./CustomSelect";
import {
  ADDITIONAL_READING_COLUMNS,
  DEFAULT_ADDITIONAL_COLUMNS,
  MAIN_READING_COLUMNS,
  READING_DETAIL_GROUPS,
  filterReadings,
  findSubmissionRecord,
  formatReadingValue,
} from "./readingPresentation";
import "./App.css";

function ReadingDetails({ reading, submission }) {
  const groups = READING_DETAIL_GROUPS.map((group) => ({
    ...group,
    fields: group.fields.filter(([, key, source]) => {
      if (source === "submission") return submission && Object.hasOwn(submission, key);
      return Object.hasOwn(reading, key);
    }),
  })).filter((group) => group.fields.length > 0);

  return (
    <details className="reading-details">
      <summary>View details</summary>
      <div className="reading-details-groups">
        {groups.map((group) => (
          <section className="reading-details-group" key={group.title}>
            <h3>{group.title}</h3>
            <dl>
              {group.fields.map(([label, key, source]) => {
                const value = source === "submission" ? submission[key] : reading[key];
                return <div key={key}><dt>{label}</dt><dd>{formatReadingValue(key, value)}</dd></div>;
              })}
            </dl>
          </section>
        ))}
      </div>
    </details>
  );
}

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
  const [viewSiteId, setViewSiteId] = useState(user.role === "admin" ? "ALL" : user.site_id || user.site_ids?.[0] || "");
  const siteContextRef = useRef(viewSiteId);
  const [sites, setSites] = useState([]);
  const [sitesLoading, setSitesLoading] = useState(user.role === "admin");
  const [sitesError, setSitesError] = useState("");

  const [dates, setDates] = useState([]);
  const [selectedDate, setSelectedDate] = useState("");
  const [readings, setReadings] = useState([]);
  const [search, setSearch] = useState("");
  const [siteFilter, setSiteFilter] = useState("all");
  const [minimumAqi, setMinimumAqi] = useState("");
  const [maximumAqi, setMaximumAqi] = useState("");
  const [submissionFilter, setSubmissionFilter] = useState("all");
  const [visibleAdditionalColumns, setVisibleAdditionalColumns] = useState(DEFAULT_ADDITIONAL_COLUMNS);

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

  const selectedSite = sites.find((site) => site.site_id === viewSiteId);
  const activeSites = sites.filter((site) => site.is_active && !site.is_deleted);

  const refreshSites = useCallback(async () => {
    try {
      setSitesLoading(true);
      setSitesError("");
      const response = await fetch("/api/sites", { credentials: "same-origin" });
      const data = await response.json();
      if (!response.ok) throw new Error(data.message || "Could not retrieve sites.");
      setSites(data.sites || []);
      return data.sites || [];
    } catch (err) {
      setSitesError(err.message);
      throw err;
    } finally {
      setSitesLoading(false);
    }
  }, []);

  const switchSite = useCallback((siteId) => {
    if (siteId === viewSiteId) return;
    siteContextRef.current = siteId;
    setViewSiteId(siteId);
    setDates([]);
    setSelectedDate("");
    setReadings([]);
    setSubmissionRecords([]);
    setSubmissionStats({ submitted: 0, failed: 0, processing: 0, unknown: 0 });
    setSearch("");
    setSiteFilter("all");
    setMinimumAqi("");
    setMaximumAqi("");
    setSubmissionFilter("all");
    setError("");
    setSubmissionError("");
    setSubmissionMessage("");
    setLoading(true);
    setStatusLoading(true);
  }, [viewSiteId]);

  const handleSiteCreated = useCallback(async (site) => {
    await refreshSites();
    switchSite(site.site_id);
  }, [refreshSites, switchSite]);

  const handleSiteDeleted = useCallback(async (site) => {
    const updatedSites = await refreshSites();
    if (site.site_id === siteContextRef.current) {
      const nextSite = updatedSites.find((candidate) => candidate.is_active && !candidate.is_deleted);
      switchSite(nextSite?.site_id || "NONE");
    }
  }, [refreshSites, switchSite]);

  useEffect(() => {
    if (user.role === "admin") void Promise.resolve().then(() => refreshSites()).catch(() => {});
  }, [refreshSites, user.role]);

  const fetchDates = useCallback(async () => {
    const requestedSite = viewSiteId;
    if (requestedSite === "NONE") {
      setDates([]);
      setSelectedDate("");
      setReadings([]);
      setSubmissionRecords([]);
      setLoading(false);
      setStatusLoading(false);
      return;
    }
    try {
      const siteQuery = requestedSite && requestedSite !== "ALL" ? `?site_id=${encodeURIComponent(requestedSite)}` : "";
      const response = await fetch(`/api/reports/dates${siteQuery}`, {
        credentials: "same-origin",
      });

      if (!response.ok) {
        throw new Error("Could not retrieve report dates.");
      }

      const data = await response.json();
      if (siteContextRef.current !== requestedSite) return;
      const availableDates = data.dates || [];

      setDates(availableDates);
      if (availableDates.length === 0) {
        setReadings([]);
        setSubmissionRecords([]);
        setSubmissionStats({ submitted: 0, failed: 0, processing: 0, unknown: 0 });
        setLoading(false);
        setStatusLoading(false);
      }

      setSelectedDate((current) => {
        if (current && availableDates.includes(current)) {
          return current;
        }

        return availableDates.at(-1) || "";
      });

      setError("");
    } catch (err) {
      if (siteContextRef.current === requestedSite) {
        setDates([]);
        setReadings([]);
        setSubmissionRecords([]);
        setError(err.message);
        setLoading(false);
        setStatusLoading(false);
      }
    }
  }, [viewSiteId]);

  const fetchReadings = useCallback(async (date, { silent = false } = {}) => {
    if (!date) return;
    const requestedSite = viewSiteId;

    try {
      // Silent background updates keep the existing table visible.
      if (!silent) setLoading(true);
      if (!silent) setError("");

      const response = await fetch(
        `/api/readings/daily?date=${encodeURIComponent(date)}${requestedSite && requestedSite !== "ALL" && requestedSite !== "NONE" ? `&site_id=${encodeURIComponent(requestedSite)}` : ""}`,
        { credentials: "same-origin" }
      );

      const data = await response.json().catch(() => ({}));
      if (!response.ok) {
        const message = data.message ||
          `Could not retrieve sensor readings (HTTP ${response.status}).`;
        console.error("Daily readings request failed:", {
          status: response.status,
          date,
          siteId: requestedSite,
          message
        });
        throw new Error(message);
      }

      if (siteContextRef.current !== requestedSite) return;
      setReadings(data.readings || []);

      if (silent) setError("");
    } catch (err) {
      if (siteContextRef.current !== requestedSite) return;
      // Preserve existing readings if a background request fails.
      if (!silent) {
        setReadings([]);
        setError(err.message);
      } else {
        console.error("Background readings update failed:", err);
      }
    } finally {
      if (!silent && siteContextRef.current === requestedSite) setLoading(false);
    }
  }, [viewSiteId]);

  const fetchSubmissionStatus = useCallback(async (date) => {
    if (!date) return;
    const requestedSite = viewSiteId;

    try {
      setStatusLoading(true);
      setSubmissionError("");

      const [statsResponse, statusResponse] = await Promise.all([
        fetch(`/api/cidco/stats?date=${encodeURIComponent(date)}${requestedSite && requestedSite !== "ALL" && requestedSite !== "NONE" ? `&site_id=${encodeURIComponent(requestedSite)}` : ""}`, {
          credentials: "same-origin",
        }),
        fetch(`/api/cidco/status?date=${encodeURIComponent(date)}${requestedSite && requestedSite !== "ALL" && requestedSite !== "NONE" ? `&site_id=${encodeURIComponent(requestedSite)}` : ""}`, {
          credentials: "same-origin",
        }),
      ]);

      if (!statsResponse.ok || !statusResponse.ok) {
        throw new Error("Could not retrieve CIDCO submission status.");
      }

      const statsData = await statsResponse.json();
      const statusData = await statusResponse.json();
      if (siteContextRef.current !== requestedSite) return;

      setSubmissionStats(statsData.stats || {});
      setSubmissionRecords(statusData.records || []);
    } catch (err) {
      if (siteContextRef.current === requestedSite) {
        setSubmissionStats({ submitted: 0, failed: 0, processing: 0, unknown: 0 });
        setSubmissionRecords([]);
        setSubmissionError(err.message);
      }
    } finally {
      if (siteContextRef.current === requestedSite) setStatusLoading(false);
    }
  }, [viewSiteId]);

  const refreshDashboard = useCallback(async () => {
    setLoading(true);
    setStatusLoading(true);

    await fetchDates();

    if (selectedDate) {
      await Promise.all([
        fetchReadings(selectedDate),
        fetchSubmissionStatus(selectedDate),
      ]);
    }
  }, [fetchDates, fetchReadings, fetchSubmissionStatus, selectedDate]);

  async function handleManualSubmission() {
    if (!selectedDate || submissionLoading || !canManageSubmissions) {
      return;
    }

    const targetLabel = user.role === "admin" && selectedSite
      ? `${selectedSite.name} (${selectedSite.site_id})`
      : viewSiteId === "ALL" ? "all sites" : user.site_name || "your assigned site";
    const confirmed = window.confirm(
      `Submit all eligible readings for ${formatDate(selectedDate)} from ${targetLabel} to CIDCO?`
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
          ...(user.role === "admin" && viewSiteId !== "ALL" && viewSiteId !== "NONE" ? { site_id: viewSiteId } : {}),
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
  }, [fetchDates]);

  // Fetch readings and CIDCO status when selected date changes.
  useEffect(() => {
    if (!selectedDate) return;

    void Promise.resolve().then(() => {
      fetchReadings(selectedDate);
      fetchSubmissionStatus(selectedDate);
    });
  }, [fetchReadings, fetchSubmissionStatus, selectedDate]);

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
  }, [fetchDates, fetchReadings, selectedDate]);

  const filteredReadings = useMemo(() => {
    return filterReadings(readings, {
      search,
      siteId: siteFilter,
      minAqi: minimumAqi,
      maxAqi: maximumAqi,
      submissionStatus: submissionFilter,
      submissionRecords,
    });
  }, [readings, search, siteFilter, minimumAqi, maximumAqi, submissionFilter, submissionRecords]);

  const readingSites = useMemo(
    () => [...new Set(readings.map((reading) => reading.site_id).filter(Boolean))].sort(),
    [readings],
  );
  const availableSubmissionStatuses = useMemo(
    () => [...new Set(["pending", ...submissionRecords.map((record) => record.status).filter(Boolean)])].sort(),
    [submissionRecords],
  );
  const visibleReadingColumns = useMemo(() => [
    ...MAIN_READING_COLUMNS,
    ...ADDITIONAL_READING_COLUMNS.filter((column) => visibleAdditionalColumns.includes(column.key)),
  ], [visibleAdditionalColumns]);

  function setAllReadingColumns() {
    setVisibleAdditionalColumns(ADDITIONAL_READING_COLUMNS.map((column) => column.key));
  }

  function resetReadingColumns() {
    setVisibleAdditionalColumns(DEFAULT_ADDITIONAL_COLUMNS);
  }

  const submittedCount = submissionStats.submitted || 0;
  const failedCount = submissionStats.failed || 0;
  const processingCount = submissionStats.processing || 0;
  const unknownCount = submissionStats.unknown || 0;
  const configurationPendingCount = submissionStats.configurationPending || 0;

  const pendingCount = Math.max(
      readings.length -
      submittedCount -
      failedCount -
      processingCount -
      unknownCount - configurationPendingCount,
    0
  );

  function downloadCSV() {
    if (!selectedDate || !canExportCSV) return;

    window.location.href =
      `/api/readings/export?date=${encodeURIComponent(selectedDate)}${viewSiteId !== "ALL" && viewSiteId !== "NONE" ? `&site_id=${encodeURIComponent(viewSiteId)}` : ""}`;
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
    return findSubmissionRecord(reading, submissionRecords)?.status || "pending";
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
          <div className="brand-mark">A</div>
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
            className={`nav-link ${activePage === "devices" ? "active" : ""}`}
            onClick={() => setActivePage("devices")}
          >
            <Icon name="activity" />
            <span>Device operations</span>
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
              className={`nav-link ${activePage === "sites" ? "active" : ""}`}
              onClick={() => setActivePage("sites")}
            >
              <Icon name="grid" />
              <span>Site management</span>
            </button>
          )}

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
              <strong>{user.role === "admin" ? (selectedSite?.name || (viewSiteId === "NONE" ? "No active sites" : "All monitoring sites")) : user.site_name || "Monitoring site"}</strong>
              <span>{user.role === "admin" ? (selectedSite?.site_id || (viewSiteId === "ALL" ? "Global overview" : "No active site selected")) : user.site_id || "No site assigned"}</span>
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
                : activePage === "sites"
                  ? "Site management"
                  : activePage === "cidco"
                    ? "CIDCO submissions"
                    : activePage === "devices"
                      ? "Device operations"
                    : "Daily reports"}
            </span>
          </div>

          <div className="topbar-actions">
            {user.role === "admin" && (
              <div className="site-switcher">
                <label htmlFor="admin-site-switcher">VIEWING SITE</label>
                <select id="admin-site-switcher" value={viewSiteId} onChange={(event) => switchSite(event.target.value)} disabled={sitesLoading}>
                  <option value="ALL">All Sites · Global overview</option>
                  {activeSites.map((site) => <option key={site.id} value={site.site_id}>{site.name} · {site.site_id}</option>)}
                  {viewSiteId === "NONE" && <option value="NONE">No active sites</option>}
                </select>
              </div>
            )}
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

        {activePage === "sites" && user.role === "admin" ? (
          <SiteManagement
            sites={sites}
            loading={sitesLoading}
            error={sitesError}
            onRefresh={refreshSites}
            onCreated={handleSiteCreated}
            onDeleted={handleSiteDeleted}
            selectedSiteId={viewSiteId}
            onSelectSite={(siteId) => { switchSite(siteId); setActivePage("reports"); }}
          />
        ) : activePage === "users" && user.role === "admin" ? (
          <UserManagement currentUser={user} />
        ) : activePage === "devices" ? (
          <DeviceOperations user={user} siteId={viewSiteId} />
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

              <div className="selected-site-banner" role="status">
                {viewSiteId === "ALL" ? "Global overview · all sites" : selectedSite ? `${selectedSite.name} · ${selectedSite.site_id}` : user.site_name || user.site_id || "Selected site"}
              </div>

              <div className="table-toolbar">
                {user.role === "viewer" && user.site_ids?.length > 1 && (
                  <div className="date-control">
                    <label htmlFor="viewer-site">SITE</label>
                    <select id="viewer-site" value={viewSiteId} onChange={(event) => switchSite(event.target.value)}>
                      {user.site_ids.map((siteId) => <option key={siteId} value={siteId}>{siteId}</option>)}
                    </select>
                  </div>
                )}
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

                {configurationPendingCount > 0 && (
                  <article className="cidco-stat">
                    <span>Configuration Pending</span>
                    <strong>{configurationPendingCount}</strong>
                  </article>
                )}

                <article className="cidco-stat">
                  <span>Failed</span>
                  <strong>{failedCount}</strong>
                </article>

                <article className="cidco-stat">
                  <span>Unknown</span>
                  <strong>{unknownCount}</strong>
                </article>
              </div>

              {configurationPendingCount > 0 && (
                <p className="credential-help" role="status">
                  NMMC readings are awaiting official API documentation. They have not been submitted and will not be retried automatically.
                </p>
              )}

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

              <div className="selected-site-banner" role="status">
                {viewSiteId === "ALL" ? "Global overview · all sites" : selectedSite ? `${selectedSite.name} · ${selectedSite.site_id}` : viewSiteId === "NONE" ? "No active site is available" : user.site_name || user.site_id || "Selected site"}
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

              <div className="reading-filter-toolbar">
                <label className="reading-filter-field">
                  <span>Site ID</span>
                  <select value={siteFilter} onChange={(event) => setSiteFilter(event.target.value)}>
                    <option value="all">All sites in report</option>
                    {readingSites.map((site) => <option key={site} value={site}>{site}</option>)}
                  </select>
                </label>
                <label className="reading-filter-field">
                  <span>Minimum AQI</span>
                  <input type="number" min="0" max="500" step="1" value={minimumAqi} onChange={(event) => setMinimumAqi(event.target.value)} placeholder="No minimum" />
                </label>
                <label className="reading-filter-field">
                  <span>Maximum AQI</span>
                  <input type="number" min="0" max="500" step="1" value={maximumAqi} onChange={(event) => setMaximumAqi(event.target.value)} placeholder="No maximum" />
                </label>
                <label className="reading-filter-field">
                  <span>CIDCO Status</span>
                  <select value={submissionFilter} onChange={(event) => setSubmissionFilter(event.target.value)}>
                    <option value="all">All statuses</option>
                    {availableSubmissionStatuses.map((status) => <option key={status} value={status}>{status.replaceAll("_", " ")}</option>)}
                  </select>
                </label>
                <details className="reading-column-picker">
                  <summary>Columns ({visibleReadingColumns.length} visible)</summary>
                  <div className="reading-column-menu">
                    <div className="reading-column-actions">
                      <button type="button" onClick={setAllReadingColumns}>Show All Columns</button>
                      <button type="button" onClick={resetReadingColumns}>Reset</button>
                    </div>
                    {ADDITIONAL_READING_COLUMNS.map((column) => (
                      <label key={column.key}>
                        <input
                          type="checkbox"
                          checked={visibleAdditionalColumns.includes(column.key)}
                          onChange={(event) => setVisibleAdditionalColumns((current) => event.target.checked
                            ? [...current, column.key]
                            : current.filter((key) => key !== column.key))}
                        />
                        {column.label}
                      </label>
                    ))}
                  </div>
                </details>
              </div>

              {error && (
                <div className="error-banner" role="alert">
                  {error}
                </div>
              )}

              <div className="table-scroll readings-table-scroll">
                <table className="data-table readings-data-table">
                  <thead>
                    <tr>
                      {visibleReadingColumns.map((column) => <th key={column.key} scope="col">{column.label}</th>)}
                      <th scope="col">Details</th>
                    </tr>
                  </thead>

                  <tbody>
                    {loading ? (
                      <tr>
                        <td colSpan={visibleReadingColumns.length + 1} className="table-message">
                          Loading readings...
                        </td>
                      </tr>
                    ) : filteredReadings.length === 0 ? (
                      <tr>
                        <td colSpan={visibleReadingColumns.length + 1} className="table-message">
                          {readings.length === 0
                            ? "No readings available for this date."
                            : "No matching readings found."}
                        </td>
                      </tr>
                    ) : (
                      filteredReadings.map((reading, index) => {
                        const status = getStatus(reading);
                        const submission = findSubmissionRecord(reading, submissionRecords);

                        return (
                          <tr
                            key={`${reading.device_id || "device"}-${reading.timestamp || index}`}
                          >
                            {visibleReadingColumns.map((column) => (
                              <td key={column.key} className={column.key === "timestamp" ? "timestamp-cell" : ["aqi", "pm25", "pm10", "pm25_raw", "pm10_raw", "LATITUDE", "LONGITUDE", "calibration_version"].includes(column.key) ? "numeric-cell" : undefined} title={column.key === "timestamp" || column.key === "received_at" ? reading[column.key] || "" : undefined}>
                                {column.key === "cidco_status"
                                  ? <span className={getStatusClass(status)}>{status}</span>
                                  : formatReadingValue(column.key, reading[column.key])}
                              </td>
                            ))}
                            <td><ReadingDetails reading={reading} submission={submission} /></td>
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>
              </div>

              <div className="readings-card-list">
                {filteredReadings.map((reading, index) => {
                  const status = getStatus(reading);
                  const submission = findSubmissionRecord(reading, submissionRecords);
                  return (
                    <article className="reading-card" key={`mobile-${reading.device_id || "device"}-${reading.timestamp || index}`}>
                      <div className="reading-card-heading">
                        <div><span className="reading-card-label">Device</span><strong title={reading.device_id}>{formatReadingValue("device_id", reading.device_id)}</strong></div>
                        <span className={getStatusClass(status)}>{status}</span>
                      </div>
                      <p className="reading-card-time"><strong>Sensor timestamp</strong>{formatReadingValue("timestamp", reading.timestamp)}</p>
                      <dl className="reading-card-metrics">
                        {["site_id", "aqi", "pm25", "pm10", "temperature", "humidity"].map((key) => {
                          const label = MAIN_READING_COLUMNS.find((column) => column.key === key)?.label || key;
                          return <div key={key}><dt>{label}</dt><dd>{formatReadingValue(key, reading[key])}</dd></div>;
                        })}
                      </dl>
                      <ReadingDetails reading={reading} submission={submission} />
                    </article>
                  );
                })}
              </div>
              {(loading || filteredReadings.length === 0) && (
                <div className="readings-mobile-message">
                  {loading ? "Loading readings…" : readings.length === 0 ? "No readings available for this date." : "No matching readings found."}
                </div>
              )}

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
