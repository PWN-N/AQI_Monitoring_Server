import { useEffect, useState } from "react";

const API_URL = "/api/sites";

export default function SiteManagement({ sites, loading, error, onRefresh, onCreated, onStatusChanged, selectedSiteId, onSelectSite }) {
  const [showForm, setShowForm] = useState(false);
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState("");
  const [message, setMessage] = useState("");
  const [form, setForm] = useState({ site_id: "", name: "", location: "", description: "", cidco_api_url: "", public_site_id: "", cidco_api_key: "" });
  const [credentialSite, setCredentialSite] = useState(null);
  const [credentialStatus, setCredentialStatus] = useState(null);
  const [credentialForm, setCredentialForm] = useState({ cidco_api_url: "", public_site_id: "", cidco_api_key: "" });
  const [credentialSaving, setCredentialSaving] = useState(false);
  const [devicesBySite, setDevicesBySite] = useState({});
  const [devicesLoading, setDevicesLoading] = useState(false);
  const [copiedId, setCopiedId] = useState("");

  useEffect(() => {
    let cancelled = false;
    if (sites.length === 0) {
      setDevicesBySite({});
      setDevicesLoading(false);
      return () => { cancelled = true; };
    }

    setDevicesLoading(true);
    Promise.all(sites.map(async (site) => {
      const response = await fetch(`${API_URL}/${site.id}/devices`, { credentials: "same-origin" });
      const data = await response.json();
      if (!response.ok) throw new Error(data.message || `Unable to retrieve devices for ${site.site_id}.`);
      return [site.id, data.devices || []];
    }))
      .then((entries) => { if (!cancelled) setDevicesBySite(Object.fromEntries(entries)); })
      .catch((err) => { if (!cancelled) setFormError(err.message); })
      .finally(() => { if (!cancelled) setDevicesLoading(false); });

    return () => { cancelled = true; };
  }, [sites]);

  async function copyIdentifier(value) {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedId(value);
      window.setTimeout(() => setCopiedId((current) => current === value ? "" : current), 1400);
    } catch {
      setFormError("Copy failed. Select the ID and copy it manually.");
    }
  }

  function clearSiteForm() {
    setForm({ site_id: "", name: "", location: "", description: "", cidco_api_url: "", public_site_id: "", cidco_api_key: "" });
  }

  async function registerSite(event) {
    event.preventDefault();
    const hasCredentialInput = Boolean(form.cidco_api_key.trim() || form.cidco_api_url.trim() || form.public_site_id.trim());
    if (hasCredentialInput && !(form.cidco_api_key.trim() && form.cidco_api_url.trim() && form.public_site_id.trim())) {
      setFormError("To configure CIDCO now, provide the API URL, Public Site ID, and API key together. You can leave all three blank and configure them later.");
      return;
    }
    setSaving(true);
    setFormError("");
    setMessage("");
    try {
      const response = await fetch(API_URL, {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ site_id: form.site_id, name: form.name, location: form.location, description: form.description }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.message || "Unable to register site.");
      clearSiteForm();
      setShowForm(false);
      let credentialFailure = "";
      if (form.cidco_api_key.trim()) {
        try {
          const credentialResponse = await fetch(`${API_URL}/${data.site.id}/cidco-credentials`, {
            method: "PUT",
            credentials: "same-origin",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ cidco_api_url: form.cidco_api_url, public_site_id: form.public_site_id, cidco_api_key: form.cidco_api_key }),
          });
          const credentialData = await credentialResponse.json();
          if (!credentialResponse.ok) throw new Error(credentialData.message || "Credential save failed.");
        } catch (err) {
          credentialFailure = err.message;
        }
      }
      setMessage(`${data.site.name} (${data.site.site_id}) was registered${form.cidco_api_key.trim() && !credentialFailure ? " and CIDCO credentials were configured" : ""}.`);
      if (credentialFailure) setFormError(`The site was created, but CIDCO credentials were not saved (${credentialFailure}). The site is preserved; configure credentials from its site row.`);
      await onCreated(data.site);
    } catch (err) {
      setFormError(err.message);
    } finally {
      setSaving(false);
    }
  }

  async function openCredentialForm(site) {
    setCredentialSite(site);
    setCredentialStatus(null);
    setCredentialForm({ cidco_api_url: "", public_site_id: "", cidco_api_key: "" });
    setFormError("");
    setMessage("");
    try {
      const response = await fetch(`${API_URL}/${site.id}/cidco-credentials`, { credentials: "same-origin" });
      const data = await response.json();
      if (!response.ok) throw new Error(data.message || "Unable to retrieve credential status.");
      setCredentialStatus(data.credential_status?.configured ? "Configured" : "Not configured");
    } catch (err) {
      setCredentialStatus("Status unavailable");
      setFormError(err.message);
    }
  }

  async function saveCredentials(event) {
    event.preventDefault();
    if (!credentialSite || !credentialForm.cidco_api_key.trim()) {
      setFormError("Enter the per-site CIDCO API key to save credentials.");
      return;
    }
    setCredentialSaving(true);
    setFormError("");
    setMessage("");
    try {
      const response = await fetch(`${API_URL}/${credentialSite.id}/cidco-credentials`, {
        method: "PUT",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(credentialForm),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.message || "Unable to save CIDCO credentials.");
      setCredentialStatus(data.credential_status?.configured ? "Configured" : "Not configured");
      setCredentialForm({ cidco_api_url: "", public_site_id: "", cidco_api_key: "" });
      setMessage(`CIDCO credentials were saved for ${credentialSite.name} (${credentialSite.site_id}).`);
      setCredentialSite(null);
    } catch (err) {
      setFormError(err.message);
    } finally {
      setCredentialSaving(false);
    }
  }

  async function changeStatus(site, isActive) {
    if (!isActive) {
      const confirmed = window.confirm(
        `Deactivate ${site.name} (${site.site_id})?\n\nIt will no longer be active or available for normal dashboard access. Historical readings, CSV files, queues, submission records, and credentials will be preserved.`
      );
      if (!confirmed) return;
    }

    setFormError("");
    setMessage("");
    try {
      const response = await fetch(`${API_URL}/${site.id}/status`, {
        method: "PATCH",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ is_active: isActive }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.message || "Unable to update site status.");
      setMessage(`${site.name} is now ${isActive ? "active" : "inactive"}.`);
      await onStatusChanged(site, isActive);
    } catch (err) {
      setFormError(err.message);
    }
  }

  return (
    <div className="page-content">
      <section className="page-heading">
        <div>
          <p className="page-eyebrow">ADMINISTRATION</p>
          <h1>Site management</h1>
          <p className="page-description">Register construction sites and manage their active status.</p>
        </div>
        <button className="button button-primary" onClick={() => { setShowForm((value) => !value); setFormError(""); }}>
          {showForm ? "Cancel registration" : "Register new site"}
        </button>
      </section>

      {(error || formError) && <div className="error-banner" role="alert">{formError || error}</div>}
      {message && <div className="success-banner" role="status">{message}</div>}

      {showForm && (
        <section className="report-panel site-form-panel">
          <div className="panel-heading">
            <div><h2>Site information</h2><p>New sites are active by default.</p></div>
          </div>
          <form className="site-form" onSubmit={registerSite}>
            <label>Site name<input required maxLength={100} value={form.name} onChange={(event) => setForm({ ...form, name: event.target.value })} /></label>
            <label>Site ID<input required minLength={2} maxLength={50} pattern="[A-Za-z0-9_-]{2,50}" title="Use 2–50 letters, numbers, underscores or hyphens." value={form.site_id} onChange={(event) => setForm({ ...form, site_id: event.target.value })} /></label>
            <label>Location / address<input maxLength={200} value={form.location} onChange={(event) => setForm({ ...form, location: event.target.value })} /></label>
            <label className="site-description-field">Description (optional)<textarea rows="3" maxLength={500} value={form.description} onChange={(event) => setForm({ ...form, description: event.target.value })} /></label>
            <div className="site-form-status"><span>Status</span><strong>Active on registration</strong></div>
            <div className="site-form-section-heading"><h3>CIDCO API Configuration (Optional)</h3><p>You can skip this step and configure CIDCO credentials later.</p><small>Provide the API URL, Public Site ID, and API key together to configure this site now.</small></div>
            <label>CIDCO API URL<input type="url" maxLength={2048} value={form.cidco_api_url} onChange={(event) => setForm({ ...form, cidco_api_url: event.target.value })} /></label>
            <label>Public Site ID<input maxLength={200} value={form.public_site_id} onChange={(event) => setForm({ ...form, public_site_id: event.target.value })} /></label>
            <label className="site-description-field">CIDCO API key (optional)<input type="password" autoComplete="new-password" maxLength={4096} value={form.cidco_api_key} onChange={(event) => setForm({ ...form, cidco_api_key: event.target.value })} /></label>
            <div className="site-form-actions"><button className="button button-primary" disabled={saving}>{saving ? "Registering..." : "Register site"}</button></div>
          </form>
        </section>
      )}

      {credentialSite && (
        <section className="report-panel site-form-panel">
          <div className="panel-heading">
            <div><h2>CIDCO API Configuration (Optional)</h2><p>{credentialSite.name} · <span className="site-id-value">{credentialSite.site_id}</span></p></div>
            <button className="button button-secondary" onClick={() => setCredentialSite(null)}>Close</button>
          </div>
          <div className="credential-status-line">Credential status: <strong>{credentialStatus || "Checking..."}</strong></div>
          <p className="credential-help">Enter all three fields to add or replace this site’s credentials. The existing key is never displayed. Leave this form unused to keep current credentials unchanged.</p>
          <form className="site-form" onSubmit={saveCredentials}>
            <label>CIDCO API URL<input type="url" maxLength={2048} required value={credentialForm.cidco_api_url} onChange={(event) => setCredentialForm({ ...credentialForm, cidco_api_url: event.target.value })} /></label>
            <label>Public Site ID<input maxLength={200} required value={credentialForm.public_site_id} onChange={(event) => setCredentialForm({ ...credentialForm, public_site_id: event.target.value })} /></label>
            <label className="site-description-field">CIDCO API key<input type="password" autoComplete="new-password" maxLength={4096} required value={credentialForm.cidco_api_key} onChange={(event) => setCredentialForm({ ...credentialForm, cidco_api_key: event.target.value })} /></label>
            <div className="site-form-actions"><button className="button button-primary" disabled={credentialSaving}>{credentialSaving ? "Saving..." : "Save per-site credentials"}</button></div>
          </form>
        </section>
      )}

      <section className="report-panel site-list-panel">
        <div className="panel-heading">
          <div><h2>Registered sites</h2><p>Site records and device activity. Inactive site data and credentials are retained.</p></div>
          <button className="button button-secondary" onClick={() => void onRefresh().catch(() => {})} disabled={loading}>{loading ? "Loading..." : "Refresh sites"}</button>
        </div>
        <div className="table-scroll">
          <table className="data-table site-management-table">
            <thead><tr><th>SITE NAME</th><th>SITE ID</th><th>LOCATION</th><th>STATUS</th><th>DEVICE IDs</th><th>DEVICE COUNT</th><th>LAST DEVICE SEEN</th><th>ACTIONS</th></tr></thead>
            <tbody>
              {loading ? <tr><td className="table-message" colSpan="8">Loading sites...</td></tr> : sites.length === 0 ? <tr><td className="table-message" colSpan="8">No sites are registered.</td></tr> : sites.map((site) => {
                const siteDevices = devicesBySite[site.id] || [];
                const latestSeen = siteDevices.map((device) => device.last_seen_at).filter(Boolean).sort().at(-1);
                return (
                <tr key={site.id}>
                  <td><strong>{site.name}</strong>{site.description && <small>{site.description}</small>}</td>
                  <td><span className="copyable-id"><code className="site-id-value" title="Site ID">{site.site_id}</code><button type="button" className="copy-id-button" aria-label={`Copy site ID ${site.site_id}`} title={`Copy ${site.site_id}`} onClick={() => void copyIdentifier(site.site_id)}>{copiedId === site.site_id ? "Copied" : <span aria-hidden="true">▢</span>}</button></span></td>
                  <td>{site.location || "—"}</td>
                  <td><span className={`site-status ${site.is_active ? "active" : "inactive"}`}>{site.is_active ? "Active" : "Inactive"}</span></td>
                  <td>{devicesLoading && !devicesBySite[site.id] ? "Loading devices..." : siteDevices.length === 0 ? "No devices registered" : <ul className="site-device-list">{siteDevices.map((device) => <li key={device.id}><span className="copyable-id"><code className="site-id-value" title="Device ID">{device.device_id}</code><button type="button" className="copy-id-button" aria-label={`Copy device ID ${device.device_id}`} title={`Copy ${device.device_id}`} onClick={() => void copyIdentifier(device.device_id)}>{copiedId === device.device_id ? "Copied" : <span aria-hidden="true">▢</span>}</button></span><span className={`device-status ${device.is_active ? "active" : "inactive"}`}>{device.is_active ? "Active" : "Inactive"}</span></li>)}</ul>}</td>
                  <td>{site.device_count ?? siteDevices.length}</td>
                  <td>{latestSeen ? new Date(latestSeen).toLocaleString() : "—"}</td>
                  <td className="site-row-actions">
                    {site.is_active && <button className="button button-secondary" onClick={() => onSelectSite(site.site_id)}>{selectedSiteId === site.site_id ? "Selected" : "Switch to site"}</button>}
                    <button className="button button-secondary" onClick={() => void openCredentialForm(site)}>Configure CIDCO</button>
                    <button className="button button-secondary" onClick={() => void changeStatus(site, !site.is_active)}>{site.is_active ? "Deactivate" : "Reactivate"}</button>
                  </td>
                </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
