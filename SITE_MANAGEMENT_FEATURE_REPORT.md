# Site Management and Site Switching Feature Report

## Summary

Implemented on `newUpdate` without deploying, committing, pushing, changing `main`, or touching a production database. Site management uses the current admin-only APIs and the existing `sites.is_active` soft-status field. Site changes preserve site records and all associated historical data.

The dashboard now starts admins in an **All Sites · Global overview** and provides an active-site selector. Selecting a registered site filters report dates, readings, CSV exports, CIDCO status/statistics, and manual CIDCO submission to that site. A site switch clears readings, dates, submission data, search, and messages immediately. Request results are checked against the currently selected site before updating the page, so a late response from the previous site cannot repopulate the new view. An active site with no reports shows an empty state instead of remaining on a loading indicator.

## Files changed for this feature

- `dashboard/src/App.jsx` — admin site selector, selected-site indicator, site-filtered dashboard requests, selected-site CSV/CIDCO actions, site page navigation, switching state reset and stale-response guard.
- `dashboard/src/App.css` — selector, selected-site indicator, registration form, site status and site table styles, responsive layouts.
- `dashboard/src/siteManagement.jsx` — new admin page for listing sites, registration, site selection, deactivation and reactivation.
- `dashboard/src/siteManagement.jsx` — also sequences optional per-site CIDCO credential setup after site creation and supports later configuration by status-only lookup.
- `src/sites/siteController.js` — validates and persists site description, returns device count, prevents deactivation of the last active site, and safely handles missing request bodies.
- `scripts/migrations/001_multisite.js` — includes the optional description column for fresh schema creation.
- `scripts/migrations/002_site_description.js` — idempotent additive migration for existing site tables.
- `scripts/migrations/003_multiple_devices_per_site.js` — removes the old unique constraint on `devices.site_id` with a temporary SQLite rebuild, preserving device rows and assignment references.
- `src/devices/deviceController.js` — allows another unique device ID to be registered under a site; existing admin-only site device listing returns the records tied to that site.
- `dashboard/src/userManagement.jsx` — reads every active device through the existing per-site device API when building operator assignment choices.
- `src/csvSubmissionService.js` — filters inactive-site readings before the CIDCO submission loop, including scheduler/global submissions.
- `test/access-control.integration.test.js` — registration, duplicate/invalid input, site switching API scope, deactivation/reactivation, historical preservation, inactive MQTT and CIDCO protections, and frontend wiring coverage.

## Site management behavior

The existing admin-only site endpoints remain in use:

- `POST /api/sites` registers an active site. It validates the site ID, name, location, and optional description. Site ID uniqueness is enforced by the database. CIDCO credentials are not required.
- `GET /api/sites` returns site details and device activity for the management page. Inactive sites remain visible there for reactivation; the dashboard selector only lists active sites.
- `PATCH /api/sites/:id/status` deactivates or reactivates a site. Deactivation is soft and reversible. It preserves site/device/assignment/credential database rows and does not delete readings, CSVs, queue items, backups, or submission records. The last active site cannot be deactivated.

Deactivation removes the site from the active-site selector. Normal selected-site access is rejected by centralized access checks. Assigned operators lose access, MQTT validation rejects readings for the inactive site, existing SSE streams are closed on the next broadcast or heartbeat scope check, and explicit CIDCO requests for the site are rejected. Global CIDCO submissions now skip readings for inactive sites before outbound requests. Reactivating the site restores site-level access subject to the existing active device and operator-assignment checks.

The management page displays name, site ID, location, active status, all device IDs for the site, device count, each device's active state, and the latest available device-seen timestamp. It loads device details from `GET /api/sites/:id/devices`, which remains behind the existing administrator-only site router. The table shows “No devices registered” for empty sites. Device IDs are grouped beneath their site, each ID has a copy action, and the table scrolls horizontally on narrow screens. Site and device IDs use readable monospace styling with light neutral backgrounds in light mode and dark neutral backgrounds with light text in dark mode.

The deactivation confirmation names the site and explains that normal access ends while historical data and credentials remain preserved. Site and device responses do not include sensor API key hashes or CIDCO credentials.

The table uses separate **SITE NAME**, **SITE ID**, **LOCATION**, **STATUS**, **DEVICES**, **LAST DEVICE SEEN**, and **ACTIONS** columns. The full site ID uses a monospace style and remains on one line; the table scrolls horizontally on narrow screens.

## Optional per-site CIDCO configuration

The registration form now has separate **Site Information** and **CIDCO API Configuration (Optional)** sections. It can register without credential fields. If CIDCO setup is requested during registration, the existing per-site API requires the URL, Public Site ID, and API key together. The frontend first calls `POST /api/sites`, then calls the existing `PUT /api/sites/:id/cidco-credentials` for the returned database site ID. It does not call the credential API when the API key is blank, so a blank field cannot replace existing credentials.

If the second request fails, the registered site is retained and the UI explicitly reports that site creation succeeded but credential saving failed. The site row offers **Configure CIDCO** for later setup. Its status lookup uses the existing `GET /api/sites/:id/cidco-credentials`, which returns only configured/not configured state; the stored key is never fetched into frontend state. The later configuration form requires all three per-site values to save or replace credentials. Existing encryption and storage services are unchanged.

## Registration fixture result

Using the temporary SQLite integration fixture, the suite registered:

- Site ID: `SITE_FEATURE_TEST_001`
- Name: `Feature Testing Site`

Admin registration returned 201 and created it active with the optional description. It appeared in the admin site list. A site-filtered dashboard request returned zero readings for the new site before any fixture reading was inserted. The test then added a temporary reading, queue item, submission status, and encrypted site credentials; after deactivation, it verified those records and the CSV reading still existed. The site disappeared from active access, then was reactivated successfully. This site was created only in the temporary database and was not inserted into a development or production database.

A second temporary site was registered without credentials, then configured through the existing per-site credential endpoint. The test confirmed its encrypted key decrypted only under that site ID. An invalid credential request after site creation returned 400 while the site remained registered, modeling the partial-failure path. Existing Site A encrypted credential columns remained unchanged when the site registration omitted credentials. Credential responses contained configured status but no key.

The temporary site was given two distinct devices. `GET /api/sites/:id/devices` returned both IDs under that site; Site B's endpoint returned only its own device, and a no-device site returned an empty array. Returned device records contained active status and last-seen data when available, with no API key hash. Frontend source checks verify the separate Site ID column and exact `site.site_id` / `device.device_id` clipboard values; actual clipboard UX was not browser-tested.

Unauthorized operator registration and status changes returned 403. Duplicate site ID returned 409. Invalid ID and blank name returned 400. The last active site's deactivation returned 409.

## Authorization and regression verification

The test suite made actual HTTP requests to a localhost Express app. It verified admin site registration, listing, switching to an empty site, inactive-site access rejection, operator loss of access after site deactivation, viewer scope behavior, SSE invalidation, MQTT rejection of an inactive site's reading, and CIDCO denial for an inactive selected site. It also verified that an admin global CIDCO submission did not send the inactive site's reading to the mocked outbound function.

`npm test` completed with **10 tests passed, 0 failed**. No real CIDCO request or MQTT broker connection was made.

The HTTP suite verified non-admin credential status/configuration requests return 403, site registration without credentials, sequential per-site credential setup, failed credential save with site preservation, and the no-overwrite behavior for omitted credentials. It also verified multiple device registration/listing, site/device association, no-device output, and credential-field omission. Source checks verified the separate ID columns, copy calls, and optional credential request branch. Browser-level clipboard interaction was not run because browser automation is not configured.

Other checks:

- Backend `node --check` across source, migrations, and tests: passed.
- `cd dashboard && npm run build`: passed.
- `cd dashboard && npm run lint`: passed with no warnings.
- Description migration smoke test: passed against a temporary legacy-shaped SQLite database; the new column was added and verified.
- CRLF-aware `git diff --check`: passed.

The UI selection wiring was covered by source assertions and a successful production build. No browser automation is configured, so in-browser visual and interaction testing was not run. The server-side site-specific requests and authorization were exercised through HTTP integration tests.

## Remaining deployment step

An existing database needs both additive migrations before using site descriptions and multiple devices per site. Run them in order:

```bash
node scripts/migrations/002_site_description.js
node scripts/migrations/003_multiple_devices_per_site.js
```

Both migrations were tested only against temporary databases; they were not run against a real database. Migration 003 rebuilds the device table while preserving device rows and operator assignment foreign keys. Existing per-site CIDCO credential behavior is unchanged. The legacy retry worker remains disabled.
