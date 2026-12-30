import { useCallback, useEffect, useMemo, useState } from "react";

function DeviceOperations({ user, siteId }) {
  const [statuses, setStatuses] = useState([]);
  const [calibrations, setCalibrations] = useState([]);
  const [firmware, setFirmware] = useState([]);
  const [deployments, setDeployments] = useState([]);
  const [targetId, setTargetId] = useState("");
  const [referenceId, setReferenceId] = useState("");
  const [startTime, setStartTime] = useState("");
  const [endTime, setEndTime] = useState("");
  const [settling, setSettling] = useState("");
  const [version, setVersion] = useState("");
  const [selectedFirmware, setSelectedFirmware] = useState("");
  const [selectedDevice, setSelectedDevice] = useState("");
  const [rolloutScope, setRolloutScope] = useState("device");
  const [confirmBroader, setConfirmBroader] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");

  const query = siteId && siteId !== "ALL" ? `?site_id=${encodeURIComponent(siteId)}` : "";
  const refresh = useCallback(async () => {
    setError("");
    try {
      const [s, c, f, d] = await Promise.all([
        fetch(`/api/devices/status${query}`, { credentials: "same-origin" }),
        fetch(`/api/calibration${query}`, { credentials: "same-origin" }),
        fetch("/api/ota/firmware", { credentials: "same-origin" }),
        fetch("/api/ota/deployments", { credentials: "same-origin" }),
      ]);
      const [sd, cd, fd, dd] = await Promise.all([s.json(), c.json(), f.json(), d.json()]);
      for (const [response, data] of [[s, sd], [c, cd], [f, fd], [d, dd]]) if (!response.ok) throw new Error(data.message || "Unable to load device operations.");
      setStatuses(sd.statuses || []); setCalibrations(cd.calibrations || []); setFirmware(fd.firmware || []); setDeployments(dd.deployments || []);
      setTargetId((current) => current || sd.statuses?.[0]?.device_id || "");
    } catch (err) { setError(err.message); }
  }, [query]);
  useEffect(() => {
    void Promise.resolve().then(refresh);
    const timer = window.setInterval(() => { void refresh(); }, 30_000);
    return () => window.clearInterval(timer);
  }, [refresh]);
  const targets = useMemo(() => statuses.filter((item) => !siteId || siteId === "ALL" || item.site_id === siteId), [siteId, statuses]);
  const request = async (url, options) => {
    setError(""); setMessage("");
    const response = await fetch(url, { credentials: "same-origin", ...options });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.message || "Request failed.");
    setMessage(data.message || "Saved."); await refresh(); return data;
  };
  const calculate = async (event) => {
    event.preventDefault();
    try {
      const result = await request("/api/calibration/calculate", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ target_site_id: targets.find((item) => item.device_id === targetId)?.site_id || siteId, target_device_id: targetId, reference_device_id: referenceId, start_time: new Date(startTime).toISOString(), end_time: new Date(endTime).toISOString(), settling_minutes: Number(settling) }) });
      setMessage(`Calibration ${result.calibration.id} calculated. Review warnings and approve it before publishing.`);
    } catch (err) { setError(err.message); }
  };
  const upload = async (event) => {
    event.preventDefault();
    const file = event.currentTarget.elements.binary.files[0];
    if (!file) return setError("Choose a firmware binary.");
    try { await request("/api/ota/firmware", { method: "POST", headers: { "Content-Type": "application/octet-stream", "X-Firmware-Version": version }, body: file }); }
    catch (err) { setError(err.message); }
  };
  const deploy = async (event) => {
    event.preventDefault();
    try {
      const target = targets.find((item) => item.device_id === selectedDevice);
      const payload = { firmware_id: Number(selectedFirmware) };
      if (rolloutScope === "device") payload.device_id = selectedDevice;
      if (rolloutScope === "site") payload.site_id = siteId && siteId !== "ALL" ? siteId : target?.site_id;
      if (rolloutScope === "global") payload.scope = "global";
      if (rolloutScope !== "device") payload.confirm_broader_scope = confirmBroader;
      await request("/api/ota/deploy", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload) });
    }
    catch (err) { setError(err.message); }
  };

  return <div className="page-content">
    <section className="page-heading"><div><p className="page-eyebrow">DEVICE OPERATIONS</p><h1>Device monitoring</h1><p className="page-description">Health, calibration approvals and staged firmware updates.</p></div><button className="button button-secondary" onClick={() => void refresh()}>Refresh</button></section>
    {error && <div className="error-banner" role="alert">{error}</div>}{message && <div className="success-banner" role="status">{message}</div>}
    <section className="report-panel"><div className="panel-heading"><div><h2>Device status</h2><p>Offline means no status message was received for 30 minutes.</p></div></div><div className="table-wrap"><table><thead><tr><th>Device</th><th>Site</th><th>Connection</th><th>Last seen</th><th>Firmware</th><th>Calibration</th><th>Sensor</th><th>SD card</th><th>Last calibration</th><th>Last OTA</th></tr></thead><tbody>{statuses.map((item) => <tr key={item.device_id}><td>{item.device_id}</td><td>{item.site_id}</td><td>{item.online ? "Online" : "Offline"}</td><td>{item.status_timestamp}</td><td>{item.firmware_version}</td><td>{item.calibration_version ?? "—"}</td><td>{JSON.stringify(item.sensor_health ?? "—")}</td><td>{JSON.stringify(item.sd_card_health ?? "—")}</td><td>{JSON.stringify(item.calibration_result ?? "—")}</td><td>{JSON.stringify(item.ota_result ?? "—")}</td></tr>)}</tbody></table></div></section>
    <section className="report-panel"><div className="panel-heading"><div><h2>Remote calibration</h2><p>Calculation creates a pending approval. Only an administrator can approve and publish.</p></div></div><form className="operations-form" onSubmit={calculate}><label>Target device<select required value={targetId} onChange={(e) => setTargetId(e.target.value)}>{targets.map((item) => <option key={item.device_id} value={item.device_id}>{item.device_id} · {item.site_id}</option>)}</select></label><label>Shared reference device<input required value={referenceId} onChange={(e) => setReferenceId(e.target.value)} placeholder="Reference device ID" /></label><label>Start<input type="datetime-local" required value={startTime} onChange={(e) => setStartTime(e.target.value)} /></label><label>End<input type="datetime-local" required value={endTime} onChange={(e) => setEndTime(e.target.value)} /></label><label>Settling minutes<input type="number" min="0" required value={settling} onChange={(e) => setSettling(e.target.value)} /></label><button className="button button-primary">Calculate</button></form><div className="table-wrap"><table><thead><tr><th>Run</th><th>Period</th><th>Matched minutes</th><th>PM2.5 averages / offset</th><th>PM10 averages / offset</th><th>Variation</th><th>Warnings / state</th><th>Actions</th></tr></thead><tbody>{calibrations.map((item) => <tr key={item.id}><td>#{item.id}<br />{item.target_device_id}</td><td>{item.start_time}<br />to {item.end_time}<br />settling {item.settling_minutes}m</td><td>{item.matched_minutes}</td><td>{item.reference_pm25_average.toFixed(2)} / {item.site_pm25_raw_average.toFixed(2)} / {item.pm25_offset.toFixed(2)}</td><td>{item.reference_pm10_average.toFixed(2)} / {item.site_pm10_raw_average.toFixed(2)} / {item.pm10_offset.toFixed(2)}</td><td>PM2.5 {item.pm25_variation.toFixed(2)}<br />PM10 {item.pm10_variation.toFixed(2)}</td><td>{item.warnings?.join(" ")}<br /><strong>{item.state}</strong>{item.rejection_reason && <><br />{item.rejection_reason}</>}</td><td>{user.role === "admin" && item.state === "pending_approval" && <button className="button button-secondary" onClick={() => request(`/api/calibration/${item.id}/approve`, { method: "POST" }).catch((err) => setError(err.message))}>Approve</button>}{user.role === "admin" && ["pending_approval", "approved"].includes(item.state) && <button className="button button-secondary" onClick={() => { const reason = window.prompt("Reason for rejection?"); if (reason !== null) request(`/api/calibration/${item.id}/reject`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ reason }) }).catch((err) => setError(err.message)); }}>Reject</button>}{user.role === "admin" && item.state === "approved" && <button className="button button-primary" onClick={() => request(`/api/calibration/${item.id}/publish`, { method: "POST" }).catch((err) => setError(err.message))}>Publish</button>}</td></tr>)}</tbody></table></div></section>
    <section className="report-panel"><div className="panel-heading"><div><h2>OTA firmware</h2><p>Each rollout publishes to one device at a time and advances after a verified success.</p></div></div>{user.role === "admin" && <form className="operations-form" onSubmit={upload}><label>Version<input required value={version} onChange={(e) => setVersion(e.target.value)} /></label><label>Firmware binary<input required name="binary" type="file" accept=".bin,application/octet-stream" /></label><button className="button button-secondary">Upload firmware</button></form>}<form className="operations-form" onSubmit={deploy}><label>Firmware<select required value={selectedFirmware} onChange={(e) => setSelectedFirmware(e.target.value)}><option value="">Select version</option>{firmware.map((item) => <option key={item.id} value={item.id}>{item.version} · SHA-256 {item.sha256}</option>)}</select></label><label>Rollout scope<select value={rolloutScope} onChange={(e) => { setRolloutScope(e.target.value); setConfirmBroader(false); }}><option value="device">One device</option>{user.role === "admin" && <><option value="site">One site, staged</option><option value="global">All sites, staged</option></>}</select></label>{rolloutScope !== "global" && <label>Device / site<select required value={selectedDevice} onChange={(e) => setSelectedDevice(e.target.value)}><option value="">Select device</option>{targets.map((item) => <option key={item.device_id} value={item.device_id}>{item.device_id} · {item.site_id}</option>)}</select></label>}{rolloutScope !== "device" && user.role === "admin" && <label><input type="checkbox" checked={confirmBroader} onChange={(e) => setConfirmBroader(e.target.checked)} />Confirm staged broader rollout</label>}<button className="button button-primary">Start staged rollout</button></form><div className="table-wrap"><table><thead><tr><th>Rollout</th><th>Scope / state</th><th>Device progress</th></tr></thead><tbody>{deployments.map((item) => <tr key={item.id}><td>#{item.id}</td><td>{item.scope} / {item.state}</td><td>{item.devices.map((device) => `${device.device_id}: ${device.state}${device.last_error ? ` (${device.last_error})` : ""}`).join(" · ")}</td></tr>)}</tbody></table></div></section>
  </div>;
}

export default DeviceOperations;
