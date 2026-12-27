
import { useEffect, useState } from "react";

const API_URL = "/api/sites";

const DEFAULT_FORM = {
  site_id: "",
  name: "",
  location: "",
  description: "",
  device_id: "",
  government_authority: "CIDCO",
  cidco_api_url: "",
  public_site_id: "",
  cidco_api_key: ""
};

function SiteActionIcon({ name, size = 15 }) {
  const paths = {
    arrow: <path d="M5 12h14m-6-6 6 6-6 6" />,
    settings: (
      <>
        <path d="M12 8.25a3.75 3.75 0 1 0 0 7.5 3.75 3.75 0 0 0 0-7.5Z" />
        <path d="M12 2v2m0 16v2M4.93 4.93l1.42 1.42m11.3 11.3 1.42 1.42M2 12h2m16 0h2M4.93 19.07l-1.42-1.42m11.3-11.3-1.42-1.42" />
      </>
    ),
    delete: (
      <path d="M3 6h18M8 6V4h8v2m3 0-1 14H6L5 6m4 4v6m6-6v6" />
    )
  };
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      {paths[name]}
    </svg>
  );
}

export default function SiteManagement({
  sites,
  loading,
  error,
  onRefresh,
  onCreated,
  onDeleted,
  selectedSiteId,
  onSelectSite
}) {
  const [showForm, setShowForm] = useState(false);
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState("");
  const [message, setMessage] = useState("");

  const [form, setForm] = useState({ ...DEFAULT_FORM });

  const [credentialSite, setCredentialSite] = useState(null);
  const [credentialStatus, setCredentialStatus] = useState(null);
  const [credentialForm, setCredentialForm] = useState({
    cidco_api_url: "",
    public_site_id: "",
    cidco_api_key: ""
  });

  const [credentialSaving, setCredentialSaving] = useState(false);
  const [devicesBySite, setDevicesBySite] = useState({});

  useEffect(() => {
    let cancelled = false;

    if (sites.length === 0) {
      return () => {
        cancelled = true;
      };
    }

    void Promise.all(
      sites.map(async (site) => {
        const response = await fetch(
          `${API_URL}/${site.id}/devices`,
          { credentials: "same-origin" }
        );

        const data = await response.json();

        if (!response.ok) {
          throw new Error(
            data.message ||
            `Unable to retrieve devices for ${site.site_id}.`
          );
        }

        return [site.id, data.devices || []];
      })
    )
      .then((entries) => {
        if (!cancelled) {
          setDevicesBySite(Object.fromEntries(entries));
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setFormError(err.message);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [sites]);

  function clearSiteForm() {
    setForm({ ...DEFAULT_FORM });
  }

  async function registerSite(event) {
    event.preventDefault();

    const cleanDeviceId = form.device_id.trim();
    if (cleanDeviceId && !/^[A-Za-z0-9_-]{2,64}$/.test(cleanDeviceId)) {
      setFormError(
        "Device ID must contain 2–64 letters, numbers, underscores or hyphens."
      );
      return;
    }

    const isCidco = form.government_authority === "CIDCO";

    const hasCredentialInput = isCidco && Boolean(
      form.cidco_api_key.trim() ||
      form.cidco_api_url.trim() ||
      form.public_site_id.trim()
    );

    if (
      hasCredentialInput &&
      !(
        form.cidco_api_key.trim() &&
        form.cidco_api_url.trim() &&
        form.public_site_id.trim()
      )
    ) {
      setFormError(
        "To configure CIDCO now, provide the API URL, Public Site ID, and API key together. You can leave all three blank and configure them later."
      );
      return;
    }

    setSaving(true);
    setFormError("");
    setMessage("");

    try {
      const response = await fetch(API_URL, {
        method: "POST",
        credentials: "same-origin",
        headers: {
          "Content-Type": "application/json"
        },
        body: JSON.stringify({
          site_id: form.site_id,
          name: form.name,
          location: form.location,
          description: form.description,
          government_authority: form.government_authority,
          ...(cleanDeviceId ? { device_id: cleanDeviceId } : {})
        })
      });

      const data = await response.json();

      if (!response.ok) {
        throw new Error(data.message || "Unable to register site.");
      }

      clearSiteForm();
      setShowForm(false);

      let credentialFailure = "";

      if (hasCredentialInput) {
        try {
          const credentialResponse = await fetch(
            `${API_URL}/${data.site.id}/cidco-credentials`,
            {
              method: "PUT",
              credentials: "same-origin",
              headers: {
                "Content-Type": "application/json"
              },
              body: JSON.stringify({
                cidco_api_url: form.cidco_api_url,
                public_site_id: form.public_site_id,
                cidco_api_key: form.cidco_api_key
              })
            }
          );

          const credentialData = await credentialResponse.json();

          if (!credentialResponse.ok) {
            throw new Error(
              credentialData.message || "Credential save failed."
            );
          }
        } catch (err) {
          credentialFailure = err.message;
        }
      }

      const authority = data.site.government_authority || form.government_authority;

      setMessage(
        `${data.site.name} (${data.site.site_id}) was registered with ${authority}.` +
        (data.site.device?.device_id
          ? ` Device ${data.site.device.device_id} was registered and associated with this site.`
          : "") +
        (
          hasCredentialInput && !credentialFailure
            ? " CIDCO credentials were configured."
            : ""
        )
      );

      if (credentialFailure) {
        setFormError(
          `The site was created, but CIDCO credentials were not saved (${credentialFailure}). The site is preserved; configure credentials from its site row.`
        );
      }

      if (authority === "NMMC") {
        setMessage(
          `${data.site.name} (${data.site.site_id}) was registered with NMMC. NMMC API configuration will be available after its integration is implemented.`
        );
      }

      await onCreated(data.site);

    } catch (err) {
      setFormError(err.message);
    } finally {
      setSaving(false);
    }
  }

  async function openCredentialForm(site) {
    if ((site.government_authority || "CIDCO") !== "CIDCO") {
      setFormError(
        "CIDCO credentials cannot be configured for an NMMC site."
      );
      return;
    }

    setCredentialSite(site);
    setCredentialStatus(null);

    setCredentialForm({
      cidco_api_url: "",
      public_site_id: "",
      cidco_api_key: ""
    });

    setFormError("");
    setMessage("");

    try {
      const response = await fetch(
        `${API_URL}/${site.id}/cidco-credentials`,
        { credentials: "same-origin" }
      );

      const data = await response.json();

      if (!response.ok) {
        throw new Error(
          data.message || "Unable to retrieve credential status."
        );
      }

      setCredentialStatus(
        data.credential_status?.configured
          ? "Configured"
          : "Not configured"
      );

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
      const response = await fetch(
        `${API_URL}/${credentialSite.id}/cidco-credentials`,
        {
          method: "PUT",
          credentials: "same-origin",
          headers: {
            "Content-Type": "application/json"
          },
          body: JSON.stringify(credentialForm)
        }
      );

      const data = await response.json();

      if (!response.ok) {
        throw new Error(
          data.message || "Unable to save CIDCO credentials."
        );
      }

      setCredentialStatus(
        data.credential_status?.configured
          ? "Configured"
          : "Not configured"
      );

      setCredentialForm({
        cidco_api_url: "",
        public_site_id: "",
        cidco_api_key: ""
      });

      setMessage(
        `CIDCO credentials were saved for ${credentialSite.name} (${credentialSite.site_id}).`
      );

      setCredentialSite(null);

    } catch (err) {
      setFormError(err.message);
    } finally {
      setCredentialSaving(false);
    }
  }

  async function permanentlyDeleteSite(site) {
    const confirmed = window.confirm(
      `Permanently delete this site?\n\nThis action cannot be undone. The site, its registered devices, associated sensor readings, and site-specific configuration will be permanently deleted.\n\n${site.name} (${site.site_id})`
    );
    if (!confirmed) return;

    setFormError("");
    setMessage("");
    try {
      const response = await fetch(`${API_URL}/${site.id}`, {
        method: "DELETE",
        credentials: "same-origin"
      });
      const data = await response.json();
      if (!response.ok) {
        throw new Error(data.message || "Unable to delete site.");
      }
      setMessage(`${site.name} (${site.site_id}) was permanently deleted.`);
      setDevicesBySite(current => {
        const next = { ...current };
        delete next[site.id];
        return next;
      });
      await onDeleted(site);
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
          <p className="page-description">
            Register construction sites, manage devices, and configure their
            government authority.
          </p>
        </div>

        <button
          className="button button-primary"
          onClick={() => {
            setShowForm((value) => !value);
            setFormError("");
          }}
        >
          {showForm ? "Cancel registration" : "Register new site"}
        </button>
      </section>

      {(error || formError) && (
        <div className="error-banner" role="alert">
          {formError || error}
        </div>
      )}

      {message && (
        <div className="success-banner" role="status">
          {message}
        </div>
      )}

      {showForm && (
        <section className="report-panel site-form-panel">

          <div className="panel-heading">
            <div>
              <h2>Site information</h2>
              <p>New sites are active by default.</p>
            </div>
          </div>

          <form className="site-form" onSubmit={registerSite}>

            <label>
              Site name
              <input
                required
                maxLength={100}
                value={form.name}
                onChange={(event) =>
                  setForm({
                    ...form,
                    name: event.target.value
                  })
                }
              />
            </label>

            <label>
              Site ID
              <input
                required
                minLength={2}
                maxLength={50}
                pattern="[A-Za-z0-9_-]{2,50}"
                title="Use 2–50 letters, numbers, underscores or hyphens."
                value={form.site_id}
                onChange={(event) =>
                  setForm({
                    ...form,
                    site_id: event.target.value
                  })
                }
              />
            </label>

            <label>
              Device ID (optional)
              <input
                minLength={2}
                maxLength={64}
                pattern="[A-Za-z0-9_-]{2,64}"
                title="Use the exact device_id configured in the ESP32 firmware: 2–64 letters, numbers, underscores or hyphens."
                placeholder="Enter the ESP32 firmware device_id"
                value={form.device_id}
                onChange={(event) =>
                  setForm({ ...form, device_id: event.target.value })
                }
              />
              <small>
                Use the exact <code>device_id</code> configured in firmware.
                {" "}Publish to{" "}
                <code>airquality/{form.site_id || "SITE_ID"}/sensors</code>.
              </small>
            </label>

            <label>
              Location / address
              <input
                maxLength={200}
                value={form.location}
                onChange={(event) =>
                  setForm({
                    ...form,
                    location: event.target.value
                  })
                }
              />
            </label>

            <label className="site-description-field">
              Description (optional)
              <textarea
                rows="3"
                maxLength={500}
                value={form.description}
                onChange={(event) =>
                  setForm({
                    ...form,
                    description: event.target.value
                  })
                }
              />
            </label>

            <label>
              Government authority
              <select
                required
                value={form.government_authority}
                onChange={(event) =>
                  setForm({
                    ...form,
                    government_authority: event.target.value
                  })
                }
              >
                <option value="CIDCO">CIDCO</option>
                <option value="NMMC">NMMC</option>
              </select>
            </label>

            <div className="site-form-status">
              <span>Status</span>
              <strong>Active on registration</strong>
            </div>

            {form.government_authority === "CIDCO" && (
              <>
                <div className="site-form-section-heading">
                  <h3>CIDCO API Configuration (Optional)</h3>
                  <p>
                    You can skip this step and configure CIDCO
                    credentials later.
                  </p>
                  <small>
                    Provide the API URL, Public Site ID, and API key
                    together to configure this site now.
                  </small>
                </div>

                <label>
                  CIDCO API URL
                  <input
                    type="url"
                    maxLength={2048}
                    placeholder="https://api.example.gov/endpoint"
                    value={form.cidco_api_url}
                    onChange={(event) =>
                      setForm({
                        ...form,
                        cidco_api_url: event.target.value
                      })
                    }
                  />
                </label>

                <label>
                  Public Site ID
                  <input
                    maxLength={200}
                    placeholder="Enter public site ID"
                    value={form.public_site_id}
                    onChange={(event) =>
                      setForm({
                        ...form,
                        public_site_id: event.target.value
                      })
                    }
                  />
                </label>

                <label className="site-description-field">
                  CIDCO API key (optional)
                  <input
                    type="password"
                    autoComplete="new-password"
                    maxLength={4096}
                    placeholder="Enter to add credentials"
                    value={form.cidco_api_key}
                    onChange={(event) =>
                      setForm({
                        ...form,
                        cidco_api_key: event.target.value
                      })
                    }
                  />
                </label>
              </>
            )}

            {form.government_authority === "NMMC" && (
              <div className="site-form-section-heading">
                <h3>NMMC Integration</h3>
                <p>
                  NMMC has been selected for this site.
                  API configuration will be added after the official
                  NMMC API requirements are implemented.
                </p>
              </div>
            )}

            <div className="site-form-actions">
              <button
                className="button button-primary"
                disabled={saving}
              >
                {saving ? "Registering..." : "Register site"}
              </button>
            </div>

          </form>
        </section>
      )}

      {credentialSite && (
        <section className="report-panel site-form-panel">

          <div className="panel-heading">
            <div>
              <h2>CIDCO API Configuration (Optional)</h2>
              <p>
                {credentialSite.name} ·{" "}
                <span className="site-id-value">
                  {credentialSite.site_id}
                </span>
              </p>
            </div>

            <button
              className="button button-secondary"
              onClick={() => setCredentialSite(null)}
            >
              Close
            </button>
          </div>

          <div className="credential-status-line">
            Credential status:{" "}
            <strong>{credentialStatus || "Checking..."}</strong>
          </div>

          <p className="credential-help">
            Enter all three fields to add or replace this site’s
            credentials. The existing key is never displayed.
            Leave this form unused to keep current credentials unchanged.
          </p>

          <form className="site-form" onSubmit={saveCredentials}>

            <label>
              CIDCO API URL
              <input
                type="url"
                maxLength={2048}
                required
                placeholder="https://api.example.gov/endpoint"
                value={credentialForm.cidco_api_url}
                onChange={(event) =>
                  setCredentialForm({
                    ...credentialForm,
                    cidco_api_url: event.target.value
                  })
                }
              />
            </label>

            <label>
              Public Site ID
              <input
                maxLength={200}
                required
                placeholder="Enter public site ID"
                value={credentialForm.public_site_id}
                onChange={(event) =>
                  setCredentialForm({
                    ...credentialForm,
                    public_site_id: event.target.value
                  })
                }
              />
            </label>

            <label className="site-description-field">
              CIDCO API key
              <input
                type="password"
                autoComplete="new-password"
                maxLength={4096}
                required
                placeholder="Enter to add or replace credentials"
                value={credentialForm.cidco_api_key}
                onChange={(event) =>
                  setCredentialForm({
                    ...credentialForm,
                    cidco_api_key: event.target.value
                  })
                }
              />
            </label>

            <div className="site-form-actions">
              <button
                className="button button-primary"
                disabled={credentialSaving}
              >
                {credentialSaving
                  ? "Saving..."
                  : "Save per-site credentials"}
              </button>
            </div>

          </form>
        </section>
      )}

      <section className="report-panel site-list-panel">

        <div className="panel-heading">
          <div>
            <h2>Registered sites</h2>
            <p>Site records and registered device activity.</p>
          </div>

          <button
            className="button button-secondary"
            onClick={() => void onRefresh().catch(() => {})}
            disabled={loading}
          >
            {loading ? "Loading..." : "Refresh sites"}
          </button>
        </div>

        <div className="table-scroll">
          <table className="data-table site-management-table">

            <thead>
              <tr>
                <th>SITE NAME</th>
                <th>SITE ID</th>
                <th>LOCATION</th>
                <th>AUTHORITY</th>
                <th>DEVICE IDs</th>
                <th>LAST DEVICE SEEN</th>
                <th>ACTIONS</th>
              </tr>
            </thead>

            <tbody>

              {loading ? (
                <tr>
                  <td className="table-message" colSpan="7">
                    Loading sites...
                  </td>
                </tr>
              ) : sites.length === 0 ? (
                <tr>
                  <td className="table-message" colSpan="7">
                    No sites are registered.
                  </td>
                </tr>
              ) : (
                sites.map((site) => {
                  const siteDevices = devicesBySite[site.id] || [];

                  const latestSeen = siteDevices
                    .map((device) => device.last_seen_at)
                    .filter(Boolean)
                    .sort()
                    .at(-1);

                  const authority =
                    site.government_authority || "CIDCO";

                  return (
                    <tr key={site.id}>

                      <td>
                        <strong>{site.name}</strong>
                        {site.description && (
                          <small>{site.description}</small>
                        )}
                      </td>

                      <td>
                        <span className="site-id-value">
                          {site.site_id}
                        </span>
                      </td>

                      <td>{site.location || "—"}</td>

                      <td>
                        <strong>{authority}</strong>
                      </td>

                      <td className="site-device-cell">
                        {!Object.hasOwn(devicesBySite, site.id) ? (
                          "Loading devices..."
                        ) : siteDevices.length === 0 ? (
                          "No devices registered"
                        ) : (
                          <ul className="site-device-list">
                            {siteDevices.map((device) => (
                              <li key={device.id}>
                                <span className="site-id-value">
                                  {device.device_id}
                                </span>
                                <small>Site: {site.site_id}</small>

                                <span
                                  className={`device-status ${
                                    device.is_active
                                      ? "active"
                                      : "inactive"
                                  }`}
                                >
                                  {device.is_active
                                    ? "Active"
                                    : "Inactive"}
                                </span>
                              </li>
                            ))}
                          </ul>
                        )}
                      </td>

                      <td>
                        {latestSeen
                          ? new Date(latestSeen).toLocaleString()
                          : "—"}
                      </td>

                      <td className="site-row-actions">
                        <div className="site-actions">
                          {site.is_active && !site.is_deleted && (
                            <button
                              type="button"
                              className="site-action-button site-action-primary"
                              disabled={selectedSiteId === site.site_id}
                              onClick={(event) => {
                                event.stopPropagation();
                                onSelectSite(site.site_id);
                              }}
                            >
                              <SiteActionIcon name="arrow" />
                              {selectedSiteId === site.site_id ? "Selected" : "Switch to site"}
                            </button>
                          )}

                          {authority === "CIDCO" && site.is_active && !site.is_deleted ? (
                            <button
                              type="button"
                              className="site-action-button site-action-secondary"
                              onClick={(event) => {
                                event.stopPropagation();
                                void openCredentialForm(site);
                              }}
                            >
                              <SiteActionIcon name="settings" />
                              Configure CIDCO
                            </button>
                          ) : authority === "NMMC" && site.is_active && !site.is_deleted ? (
                            <span className="site-action-pending">NMMC setup pending</span>
                          ) : null}

                          <button
                            type="button"
                            className="site-action-button site-action-delete"
                            onClick={(event) => {
                              event.stopPropagation();
                              void permanentlyDeleteSite(site);
                            }}
                          >
                            <SiteActionIcon name="delete" />
                            Delete Site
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
      </section>

    </div>
  );
}
