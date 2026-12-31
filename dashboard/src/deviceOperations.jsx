import { useCallback, useEffect, useMemo, useState } from "react";
import "./deviceOperations.css";

const dateFormatter = new Intl.DateTimeFormat(undefined, {
  dateStyle: "medium",
  timeStyle: "short",
});

function formatDate(value) {
  if (!value) return "—";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "—" : dateFormatter.format(date);
}

function formatMetric(value) {
  return Number.isFinite(Number(value)) ? Number(value).toFixed(2) : "—";
}

function Badge({ tone = "neutral", children }) {
  return <span className={`ops-badge ops-badge-${tone}`}>{children}</span>;
}

function stateTone(state) {
  if (["online", "success", "applied", "completed", "approved"].includes(state)) return "good";
  if (["offline", "failed", "rejected", "rolled_back", "stopped"].includes(state)) return "bad";
  if (["published", "running", "in_progress"].includes(state)) return "active";
  if (["pending_approval", "pending", "queued", "calculated"].includes(state)) return "warning";
  return "neutral";
}

function labelState(state) {
  const labels = { pending_approval: "Ready for Approval", running: "In Progress", rolled_back: "Rolled Back" };
  return labels[state] || String(state || "unknown").replaceAll("_", " ");
}

function Metric({ label, value, detail, tone = "" }) {
  return (
    <article className={`ops-metric ${tone ? `ops-metric-${tone}` : ""}`}>
      <span className="ops-metric-label">{label}</span>
      <strong className="ops-metric-value">{value}</strong>
      {detail && <span className="ops-metric-detail">{detail}</span>}
    </article>
  );
}

function SectionHeading({ id, eyebrow, title, description, trailing }) {
  return (
    <div className="ops-section-heading">
      <div>
        {eyebrow && <p className="ops-eyebrow">{eyebrow}</p>}
        <h2 id={id}>{title}</h2>
        {description && <p className="ops-section-description">{description}</p>}
      </div>
      {trailing}
    </div>
  );
}

function DeviceOperations({ user, siteId }) {
  const [statuses, setStatuses] = useState([]);
  const [allTargets, setAllTargets] = useState([]);
  const [calibrations, setCalibrations] = useState([]);
  const [firmware, setFirmware] = useState([]);
  const [deployments, setDeployments] = useState([]);
  const [targetId, setTargetId] = useState("");
  const [referenceId, setReferenceId] = useState("");
  const [startTime, setStartTime] = useState("");
  const [endTime, setEndTime] = useState("");
  const [settling, setSettling] = useState("");
  const [version, setVersion] = useState("");
  const [selectedFile, setSelectedFile] = useState(null);
  const [selectedFirmware, setSelectedFirmware] = useState("");
  const [selectedDevice, setSelectedDevice] = useState("");
  const [selectedSite, setSelectedSite] = useState("");
  const [rolloutScope, setRolloutScope] = useState("device");
  const [confirmBroader, setConfirmBroader] = useState(false);
  const [search, setSearch] = useState("");
  const [connectionFilter, setConnectionFilter] = useState("all");
  const [siteFilter, setSiteFilter] = useState("all");
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [calculationLoading, setCalculationLoading] = useState(false);
  const [uploadLoading, setUploadLoading] = useState(false);
  const [deploymentLoading, setDeploymentLoading] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [calculationError, setCalculationError] = useState("");

  const query = siteId && siteId !== "ALL" ? `?site_id=${encodeURIComponent(siteId)}` : "";
  const refresh = useCallback(async () => {
    setError("");
    setRefreshing(true);
    try {
      const [s, c, f, d, fleetResponse] = await Promise.all([
        fetch(`/api/devices/status${query}`, { credentials: "same-origin" }),
        fetch(`/api/calibration${query}`, { credentials: "same-origin" }),
        fetch("/api/ota/firmware", { credentials: "same-origin" }),
        fetch("/api/ota/deployments", { credentials: "same-origin" }),
        user.role === "admin" && query ? fetch("/api/devices/status", { credentials: "same-origin" }) : Promise.resolve(null),
      ]);
      const [sd, cd, fd, dd] = await Promise.all([s.json(), c.json(), f.json(), d.json()]);
      const fleetData = fleetResponse ? await fleetResponse.json() : sd;
      for (const [response, data] of [[s, sd], [c, cd], [f, fd], [d, dd], ...(fleetResponse ? [[fleetResponse, fleetData]] : [])]) {
        if (!response.ok) throw new Error(data.message || "Unable to load device operations.");
      }
      setStatuses(sd.statuses || []);
      setAllTargets(fleetData.statuses || sd.statuses || []);
      setCalibrations(cd.calibrations || []);
      setFirmware(fd.firmware || []);
      setDeployments(dd.deployments || []);
      setTargetId((current) => current || sd.statuses?.[0]?.device_id || "");
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [query, user.role]);

  useEffect(() => {
    void Promise.resolve().then(refresh);
    const timer = window.setInterval(() => { void refresh(); }, 30_000);
    return () => window.clearInterval(timer);
  }, [refresh]);

  const targets = useMemo(
    () => statuses.filter((item) => !siteId || siteId === "ALL" || item.site_id === siteId),
    [siteId, statuses],
  );
  const sites = useMemo(
    () => [...new Set(targets.map((item) => item.site_id))].sort(),
    [targets],
  );
  const filteredStatuses = useMemo(() => {
    const needle = search.trim().toLowerCase();
    return statuses.filter((item) => {
      const matchesSearch = !needle || item.device_id.toLowerCase().includes(needle) || item.site_id.toLowerCase().includes(needle);
      const matchesConnection = connectionFilter === "all" || (connectionFilter === "online" ? item.online : !item.online);
      const matchesSite = siteFilter === "all" || item.site_id === siteFilter;
      return matchesSearch && matchesConnection && matchesSite;
    });
  }, [connectionFilter, search, siteFilter, statuses]);

  const pendingUpdates = deployments.reduce((count, deployment) => count + deployment.devices.filter((device) => ["queued", "published"].includes(device.state)).length, 0);
  const deviceCounts = {
    total: statuses.length,
    online: statuses.filter((item) => item.online).length,
    offline: statuses.filter((item) => !item.online).length,
  };
  const selectedBuild = firmware.find((item) => String(item.id) === selectedFirmware);
  const effectiveSelectedSite = sites.includes(selectedSite) ? selectedSite : (siteId && siteId !== "ALL" ? siteId : "");
  const rolloutTargets = rolloutScope === "global"
    ? (user.role === "admin" ? allTargets : targets)
    : rolloutScope === "site"
      ? targets.filter((item) => item.site_id === effectiveSelectedSite)
      : targets.filter((item) => item.device_id === selectedDevice);

  const request = async (url, options) => {
    setError("");
    setMessage("");
    const response = await fetch(url, { credentials: "same-origin", ...options });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) {
      const requestError = new Error(data.message || "Request failed.");
      requestError.status = response.status;
      throw requestError;
    }
    await refresh();
    return data;
  };

  const calculate = async (event) => {
    event.preventDefault();
    setCalculationError("");
    if (new Date(startTime) >= new Date(endTime)) {
      setCalculationError("Choose an end time later than the start time.");
      return;
    }
    setCalculationLoading(true);
    try {
      const result = await request("/api/calibration/calculate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          target_site_id: targets.find((item) => item.device_id === targetId)?.site_id || siteId,
          target_device_id: targetId,
          reference_device_id: referenceId,
          start_time: new Date(startTime).toISOString(),
          end_time: new Date(endTime).toISOString(),
          settling_minutes: Number(settling),
        }),
      });
      setMessage(`Calibration ${result.calibration.id} calculated. Review the result before administrator approval and publishing.`);
    } catch (err) {
      if (err.status === 422) setCalculationError(`Insufficient data: ${err.message}`);
      else setError(err.message);
    } finally {
      setCalculationLoading(false);
    }
  };

  const upload = async (event) => {
    event.preventDefault();
    const form = event.currentTarget;
    if (!selectedFile) {
      setError("Choose a firmware binary.");
      return;
    }
    setUploadLoading(true);
    try {
      await request("/api/ota/firmware", {
        method: "POST",
        headers: { "Content-Type": "application/octet-stream", "X-Firmware-Version": version },
        body: selectedFile,
      });
      setMessage(`Firmware ${version} uploaded successfully.`);
      setVersion("");
      setSelectedFile(null);
      form.reset();
    } catch (err) {
      setError(err.message);
    } finally {
      setUploadLoading(false);
    }
  };

  const deploy = async (event) => {
    event.preventDefault();
    if (rolloutScope !== "device" && !confirmBroader) {
      setError("Confirm the broader staged rollout before continuing.");
      return;
    }
    if (!window.confirm(`Start ${rolloutScope} rollout of ${selectedBuild?.version || "the selected firmware"} to ${rolloutTargets.length} device${rolloutTargets.length === 1 ? "" : "s"}?`)) return;
    setDeploymentLoading(true);
    try {
      const target = targets.find((item) => item.device_id === selectedDevice);
      const payload = { firmware_id: Number(selectedFirmware) };
      if (rolloutScope === "device") payload.device_id = selectedDevice;
      if (rolloutScope === "site") payload.site_id = effectiveSelectedSite || target?.site_id;
      if (rolloutScope === "global") payload.scope = "global";
      if (rolloutScope !== "device") payload.confirm_broader_scope = confirmBroader;
      await request("/api/ota/deploy", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      setMessage("Staged rollout started.");
    } catch (err) {
      setError(err.message);
    } finally {
      setDeploymentLoading(false);
    }
  };

  const performCalibrationAction = async (calibration, action) => {
    if (action === "publish" && !window.confirm(`Publish calibration configuration for ${calibration.target_device_id}?`)) return;
    const reason = action === "reject" ? window.prompt("Reason for rejection?") : null;
    if (action === "reject" && reason === null) return;
    try {
      await request(`/api/calibration/${calibration.id}/${action}`, {
        method: "POST",
        ...(action === "reject" ? { headers: { "Content-Type": "application/json" }, body: JSON.stringify({ reason }) } : {}),
      });
      setMessage(`Calibration ${calibration.id} ${action === "approve" ? "approved" : action === "publish" ? "published" : "rejected"}.`);
    } catch (err) {
      setError(err.message);
    }
  };

  return (
    <div className="page-content device-operations-page">
      <section className="page-heading ops-page-heading">
        <div>
          <p className="page-eyebrow">DEVICE OPERATIONS</p>
          <h1>AQI Device Management</h1>
          <p className="page-description">Monitor device health, review calibration runs, and manage staged firmware rollouts.</p>
        </div>
        <button className="button button-secondary ops-refresh" onClick={() => void refresh()} disabled={refreshing}>
          {refreshing ? "Refreshing…" : "Refresh"}
        </button>
      </section>

      {error && <div className="ops-alert ops-alert-error" role="alert">{error}</div>}
      {message && <div className="ops-alert ops-alert-success" role="status">{message}</div>}

      <section className="ops-summary-grid" aria-label="Device summary">
        <Metric label="Total Devices" value={loading ? "—" : deviceCounts.total} detail="Registered in this view" />
        <Metric label="Online Devices" value={loading ? "—" : deviceCounts.online} detail="Communication within 30 minutes" tone="good" />
        <Metric label="Offline Devices" value={loading ? "—" : deviceCounts.offline} detail="No recent communication" tone="bad" />
        <Metric label="Pending Updates" value={loading ? "—" : pendingUpdates} detail="Queued or awaiting device acknowledgement" tone="warning" />
      </section>

      <section className="ops-panel" aria-labelledby="ops-devices-title">
        <SectionHeading
          id="ops-devices-title"
          eyebrow="FLEET STATUS"
          title="Device Monitoring"
          description="Monitor connectivity, firmware versions, and calibration status. A sensor reading or device status received within 30 minutes counts as active communication."
          trailing={<span className="ops-record-count">{filteredStatuses.length} device{filteredStatuses.length === 1 ? "" : "s"}</span>}
        />
        <div className="ops-toolbar">
          <label className="ops-search-field">
            <span>Search devices</span>
            <input type="search" value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search device or site" />
          </label>
          <label>
            <span>Connection</span>
            <select value={connectionFilter} onChange={(event) => setConnectionFilter(event.target.value)}>
              <option value="all">All connections</option><option value="online">Online</option><option value="offline">Offline</option>
            </select>
          </label>
          <label>
            <span>Site</span>
            <select value={siteFilter} onChange={(event) => setSiteFilter(event.target.value)}>
              <option value="all">All sites</option>{sites.map((site) => <option key={site} value={site}>{site}</option>)}
            </select>
          </label>
        </div>
        {loading ? <div className="ops-empty-state" role="status">Loading device status…</div> : statuses.length === 0 ? (
          <div className="ops-empty-state"><strong>No devices to display</strong><span>Devices will appear here when they are registered and available in this site scope.</span></div>
        ) : filteredStatuses.length === 0 ? (
          <div className="ops-empty-state"><strong>No matching devices</strong><span>Try changing your search or filters.</span></div>
        ) : (
          <>
            <div className="ops-table-wrap">
              <table className="ops-table ops-device-table">
                <thead><tr><th>Device ID</th><th>Site</th><th>Connection</th><th>Last Communication</th><th>Firmware Version</th><th>Calibration Version</th></tr></thead>
                <tbody>{filteredStatuses.map((item) => (
                  <tr key={item.device_id}>
                    <td>
                      <span className="ops-device-id" title={item.device_id}>{item.device_id}</span>
                      <details className="ops-device-details">
                        <summary>Status details</summary>
                        <dl>
                          <dt>Sensor</dt><dd>{JSON.stringify(item.sensor_health ?? "—")}</dd>
                          <dt>SD card</dt><dd>{JSON.stringify(item.sd_card_health ?? "—")}</dd>
                          <dt>Last sensor reading</dt><dd>{formatDate(item.last_reading_at)}</dd>
                          <dt>Last device status</dt><dd>{formatDate(item.last_status_at)}</dd>
                          <dt>Calibration result</dt><dd>{JSON.stringify(item.calibration_result ?? "—")}</dd>
                          <dt>OTA result</dt><dd>{JSON.stringify(item.ota_result ?? "—")}</dd>
                        </dl>
                      </details>
                    </td>
                    <td>{item.site_id}</td>
                    <td><Badge tone={item.online ? "good" : "bad"}>{item.online ? "Online" : "Offline"}</Badge></td>
                    <td>{formatDate(item.last_communication_at ?? item.received_at)}</td>
                    <td>{item.firmware_version || "—"}</td>
                    <td>{item.calibration_version ?? "—"}</td>
                  </tr>
                ))}</tbody>
              </table>
            </div>
            <div className="ops-device-cards">
              {filteredStatuses.map((item) => (
                <article className="ops-device-card" key={item.device_id}>
                  <div className="ops-device-card-heading"><div><span className="ops-card-label">Device ID</span><strong title={item.device_id}>{item.device_id}</strong></div><Badge tone={item.online ? "good" : "bad"}>{item.online ? "Online" : "Offline"}</Badge></div>
                  <dl><dt>Site</dt><dd>{item.site_id}</dd><dt>Last communication</dt><dd>{formatDate(item.last_communication_at ?? item.received_at)}</dd><dt>Last sensor reading</dt><dd>{formatDate(item.last_reading_at)}</dd><dt>Last device status</dt><dd>{formatDate(item.last_status_at)}</dd><dt>Firmware</dt><dd>{item.firmware_version || "—"}</dd><dt>Calibration</dt><dd>{item.calibration_version ?? "—"}</dd><dt>Sensor health</dt><dd>{JSON.stringify(item.sensor_health ?? "—")}</dd><dt>SD card</dt><dd>{JSON.stringify(item.sd_card_health ?? "—")}</dd><dt>Calibration result</dt><dd>{JSON.stringify(item.calibration_result ?? "—")}</dd><dt>OTA result</dt><dd>{JSON.stringify(item.ota_result ?? "—")}</dd></dl>
                </article>
              ))}
            </div>
          </>
        )}
      </section>

      <section className="ops-panel" aria-labelledby="ops-calibration-title">
        <SectionHeading id="ops-calibration-title" eyebrow="SENSOR ACCURACY" title="Remote Calibration" description="Calculate offsets using a shared reference device. Review results before administrator approval and publishing." />
        <form className="ops-form" onSubmit={calculate}>
          <label><span>Target Device <b aria-hidden="true">*</b></span><select required value={targetId} onChange={(event) => setTargetId(event.target.value)}><option value="">Select target device</option>{targets.map((item) => <option key={item.device_id} value={item.device_id}>{item.device_id} · {item.site_id}</option>)}</select></label>
          <label><span>Shared Reference Device <b aria-hidden="true">*</b></span><input required value={referenceId} onChange={(event) => setReferenceId(event.target.value)} placeholder="Enter reference device ID" /></label>
          <label><span>Start Date and Time <b aria-hidden="true">*</b></span><input required type="datetime-local" value={startTime} onChange={(event) => setStartTime(event.target.value)} /></label>
          <label><span>End Date and Time <b aria-hidden="true">*</b></span><input required type="datetime-local" value={endTime} onChange={(event) => setEndTime(event.target.value)} aria-invalid={Boolean(calculationError)} aria-describedby={calculationError ? "calculation-form-error" : undefined} /></label>
          <label><span>Settling Minutes <b aria-hidden="true">*</b></span><input required type="number" min="0" max="1440" step="1" value={settling} onChange={(event) => setSettling(event.target.value)} placeholder="0" /></label>
          <div className="ops-form-action"><button className="button button-primary" disabled={calculationLoading || loading || targets.length === 0}>{calculationLoading ? "Calculating…" : "Calculate calibration"}</button></div>
          {calculationError && <p className="ops-field-error" id="calculation-form-error" role="alert">{calculationError}</p>}
        </form>
        <div className="ops-subsection-heading"><div><h3>Calibration Results</h3><p>Calculations remain pending until an administrator approves them.</p></div></div>
        {calibrations.length === 0 ? <div className="ops-inline-empty">No calibration runs yet.</div> : (
          <div className="ops-calibration-list">
            {calibrations.map((item) => (
              <article className="ops-calibration-card" key={item.id}>
                <div className="ops-calibration-heading">
                  <div><span className="ops-card-label">Run #{item.id}</span><h3>{item.target_device_id}</h3><p>{formatDate(item.start_time)} – {formatDate(item.end_time)} · {item.matched_minutes} matched minutes</p></div>
                  <div className="ops-badge-group"><Badge tone={stateTone(item.state)}>{labelState(item.state)}</Badge>{item.warnings?.length > 0 && <Badge tone="warning">Warning</Badge>}</div>
                </div>
                <div className="ops-calibration-metrics">
                  <Metric label="PM2.5 Reference Average" value={formatMetric(item.reference_pm25_average)} />
                  <Metric label="PM2.5 Device Raw Average" value={formatMetric(item.site_pm25_raw_average)} />
                  <Metric label="PM2.5 Offset" value={formatMetric(item.pm25_offset)} tone="accent" />
                  <Metric label="PM10 Reference Average" value={formatMetric(item.reference_pm10_average)} />
                  <Metric label="PM10 Device Raw Average" value={formatMetric(item.site_pm10_raw_average)} />
                  <Metric label="PM10 Offset" value={formatMetric(item.pm10_offset)} tone="accent" />
                </div>
                <div className="ops-calibration-foot">
                  <div><span className="ops-card-label">Variation</span><p>PM2.5 {formatMetric(item.pm25_variation)} · PM10 {formatMetric(item.pm10_variation)}</p></div>
                  <div><span className="ops-card-label">Settling period</span><p>{item.settling_minutes} minutes</p></div>
                  {item.state === "published" && <div className="ops-ack-state"><strong>Published</strong><span>Waiting for device acknowledgement</span></div>}
                  {item.warnings?.length > 0 && <div className="ops-warning-box"><strong>Review warnings</strong><ul>{item.warnings.map((warning, index) => <li key={`${item.id}-${index}`}>{warning}</li>)}</ul></div>}
                  {item.rejection_reason && <div className="ops-warning-box"><strong>Rejection reason</strong><p>{item.rejection_reason}</p></div>}
                  <div className="ops-calibration-actions">
                    {user.role === "admin" && item.state === "pending_approval" && <button className="button button-secondary" onClick={() => void performCalibrationAction(item, "approve")}>Approve</button>}
                    {user.role === "admin" && ["pending_approval", "approved"].includes(item.state) && <button className="button button-secondary" onClick={() => void performCalibrationAction(item, "reject")}>Reject</button>}
                    {user.role === "admin" && item.state === "approved" && <button className="button button-primary" onClick={() => void performCalibrationAction(item, "publish")}>Publish configuration</button>}
                  </div>
                </div>
              </article>
            ))}
          </div>
        )}
      </section>

      <section className="ops-panel" aria-labelledby="ops-firmware-title">
        <SectionHeading id="ops-firmware-title" eyebrow="FIRMWARE LIFECYCLE" title="OTA Firmware Management" description="Upload immutable firmware builds and stage updates with device acknowledgement." />
        {user.role === "admin" && (
          <div className="ops-upload-card">
            <div className="ops-subsection-heading"><div><h3>Upload Firmware</h3><p>Firmware is checksummed and stored in the configured S3 bucket.</p></div></div>
            <form className="ops-form ops-upload-form" onSubmit={upload}>
              <label><span>Firmware Version <b aria-hidden="true">*</b></span><input required value={version} onChange={(event) => setVersion(event.target.value)} placeholder="e.g. 1.2.0" /></label>
              <label className="ops-file-field"><span>Firmware Binary <b aria-hidden="true">*</b></span><input required name="binary" type="file" accept=".bin,application/octet-stream" onChange={(event) => setSelectedFile(event.target.files[0] || null)} /><small>{selectedFile ? `${selectedFile.name} · ${(selectedFile.size / 1024 / 1024).toFixed(2)} MB` : "Choose a .bin firmware file"}</small></label>
              <div className="ops-form-action"><button className="button button-primary" disabled={uploadLoading}>{uploadLoading ? "Uploading…" : "Upload firmware"}</button></div>
            </form>
          </div>
        )}

        <div className="ops-subsection-heading"><div><h3>Staged Rollout</h3><p>Broader rollouts advance only after each device reports a verified success.</p></div></div>
        <form className="ops-form ops-rollout-form" onSubmit={deploy}>
          <label><span>Firmware Version <b aria-hidden="true">*</b></span><select required value={selectedFirmware} onChange={(event) => setSelectedFirmware(event.target.value)}><option value="">Select firmware</option>{firmware.map((item) => <option key={item.id} value={item.id}>{item.version} · SHA-256 {item.sha256}</option>)}</select></label>
          <label><span>Rollout Scope <b aria-hidden="true">*</b></span><select value={rolloutScope} onChange={(event) => { setRolloutScope(event.target.value); setConfirmBroader(false); }}><option value="device">One Device</option>{user.role === "admin" && <><option value="site">One Site</option><option value="global">All Devices</option></>}</select></label>
          {rolloutScope === "device" && <label><span>Device <b aria-hidden="true">*</b></span><select required value={selectedDevice} onChange={(event) => setSelectedDevice(event.target.value)}><option value="">Select device</option>{targets.map((item) => <option key={item.device_id} value={item.device_id}>{item.device_id} · {item.site_id}</option>)}</select></label>}
          {rolloutScope === "site" && <label><span>Site <b aria-hidden="true">*</b></span><select required value={effectiveSelectedSite} onChange={(event) => setSelectedSite(event.target.value)}><option value="">Select site</option>{sites.map((site) => <option key={site} value={site}>{site}</option>)}</select></label>}
          {rolloutScope !== "device" && user.role === "admin" && <label className="ops-confirm-field"><span>Rollout confirmation</span><span className="ops-checkbox-label"><input type="checkbox" checked={confirmBroader} onChange={(event) => setConfirmBroader(event.target.checked)} />I confirm this broader staged rollout</span></label>}
          {rolloutScope === "site" && effectiveSelectedSite && <p className="ops-target-count">{rolloutTargets.length} active device{rolloutTargets.length === 1 ? "" : "s"} in this site</p>}
          {rolloutScope === "global" && <p className="ops-target-count">{rolloutTargets.length} active device{rolloutTargets.length === 1 ? "" : "s"} across the available sites</p>}
          <div className="ops-form-action ops-rollout-action"><button className="button button-primary" disabled={deploymentLoading || !selectedFirmware || rolloutTargets.length === 0}>{deploymentLoading ? "Starting rollout…" : "Start staged rollout"}</button></div>
        </form>
      </section>

      <section className="ops-panel" aria-labelledby="ops-rollouts-title">
        <SectionHeading id="ops-rollouts-title" eyebrow="DEPLOYMENT HISTORY" title="Rollout History" description="Track per-device progress and acknowledgement state for each rollout." />
        {deployments.length === 0 ? <div className="ops-empty-state"><strong>No rollouts yet</strong><span>Started firmware rollouts will appear here.</span></div> : (
          <>
            <div className="ops-table-wrap ops-rollout-table-wrap">
              <table className="ops-table ops-rollout-table">
                <thead><tr><th>Rollout ID</th><th>Firmware Version</th><th>Scope</th><th>State</th><th>Device Progress</th><th>Started At</th></tr></thead>
                <tbody>{deployments.map((deployment) => {
                  const build = firmware.find((item) => item.id === deployment.firmware_id);
                  const complete = deployment.devices.filter((item) => ["success", "failed", "rolled_back", "skipped"].includes(item.state)).length;
                  const progress = deployment.devices.length ? Math.round((complete / deployment.devices.length) * 100) : 0;
                  return <tr key={deployment.id}>
                    <td data-label="Rollout ID">#{deployment.id}</td><td data-label="Firmware Version">{build?.version || deployment.devices[0]?.expected_version || "—"}</td>
                    <td data-label="Scope">{labelState(deployment.scope)}</td><td data-label="State"><Badge tone={stateTone(deployment.state)}>{labelState(deployment.state)}</Badge></td>
                    <td data-label="Device Progress"><div className="ops-progress-copy">{complete} of {deployment.devices.length} complete</div><div className="ops-progress-track" role="progressbar" aria-label={`Rollout ${deployment.id} progress`} aria-valuemin="0" aria-valuemax="100" aria-valuenow={progress}><span style={{ width: `${progress}%` }} /></div><details className="ops-progress-details"><summary>Device details</summary><ul>{deployment.devices.map((device) => <li key={device.device_id}><span title={device.device_id}>{device.device_id}</span><Badge tone={stateTone(device.state)}>{labelState(device.state)}</Badge>{device.last_error && <small>{device.last_error}</small>}</li>)}</ul></details></td>
                    <td data-label="Started At">{formatDate(deployment.created_at)}</td>
                  </tr>;
                })}</tbody>
              </table>
            </div>
            <div className="ops-rollout-cards">{deployments.map((deployment) => {
              const build = firmware.find((item) => item.id === deployment.firmware_id);
              const complete = deployment.devices.filter((item) => ["success", "failed", "rolled_back", "skipped"].includes(item.state)).length;
              const progress = deployment.devices.length ? Math.round((complete / deployment.devices.length) * 100) : 0;
              return <article className="ops-rollout-card" key={deployment.id}>
                <div className="ops-rollout-card-heading"><strong>Rollout #{deployment.id}</strong><Badge tone={stateTone(deployment.state)}>{labelState(deployment.state)}</Badge></div>
                <dl><dt>Firmware</dt><dd>{build?.version || deployment.devices[0]?.expected_version || "—"}</dd><dt>Scope</dt><dd>{labelState(deployment.scope)}</dd><dt>Started</dt><dd>{formatDate(deployment.created_at)}</dd></dl>
                <div className="ops-progress-copy">{complete} of {deployment.devices.length} complete</div><div className="ops-progress-track" role="progressbar" aria-label={`Rollout ${deployment.id} progress`} aria-valuemin="0" aria-valuemax="100" aria-valuenow={progress}><span style={{ width: `${progress}%` }} /></div>
                <ul className="ops-rollout-device-list">{deployment.devices.map((device) => <li key={device.device_id}><span title={device.device_id}>{device.device_id}</span><Badge tone={stateTone(device.state)}>{labelState(device.state)}</Badge>{device.last_error && <small>{device.last_error}</small>}</li>)}</ul>
              </article>;
            })}</div>
          </>
        )}
      </section>
    </div>
  );
}

export default DeviceOperations;
