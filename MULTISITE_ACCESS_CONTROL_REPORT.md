# Final Security Audit — Multi-Site AQI Platform

## Scope and constraints

Reviewed the implementation on branch `newUpdate`. Used only temporary SQLite, queue, status, and CSV fixtures, actual HTTP requests to a localhost Express test server, fake MQTT, and mocked `axios.post` responses. No real CIDCO endpoint or MQTT broker was contacted. The production database, scheduler, retry worker, EC2, and `main` were not used or modified. No commit was made.

## Initial worktree record

- Branch: `newUpdate`.
- Initial tracked diff: 18 files, 952 insertions and 742 deletions (`git diff --stat`).
- Initial tracked modified files: `dashboard/src/App.jsx`, `dashboard/src/userManagement.jsx`, `package.json`, `src/auth/authController.js`, `src/auth/authMiddleware.js`, `src/auth/database.js`, `src/auth/userRoutes.js`, `src/csvStorage.js`, `src/csvSubmissionService.js`, `src/deduplication.js`, `src/devices/deviceController.js`, `src/governmentApi.js`, `src/liveUpdates.js`, `src/mqttClient.js`, `src/server.js`, `src/sites/siteRoutes.js`, `src/submissionQueue.js`, and `src/validation.js`.
- Initial untracked files: this report; `src/auth/accessControl.js`; `src/auth/assignmentController.js`; `src/devices/deviceRoutes.js`; `src/sites/siteCredentialController.js`; `src/sites/siteCredentialService.js`; `src/utils/`; and `test/`.
- Existing uncommitted work was preserved. Audit changes in this pass are limited to SSE/auth hardening, retry and regression tests, a test-only retry delay, and frontend hook dependency cleanup.

## Source review

Read the complete requested security-critical modules and their imported implementation modules, including auth/access control, assignment and user management, server/router wiring, SSE, CSV persistence and submission, queue and retry worker, scheduler, site/device/credential controllers, MQTT, validation, deduplication, government API, dashboard, tests, and package manifests. Also reviewed the site controller and migration/schema files.

The centralized access checks resolve roles and assignments from SQLite, require active accounts/sites/devices for operator scope, validate requested site IDs, reject conflicting query/body site IDs, and parameterize values. Admin global access is limited to intended admin routes and global report/CIDCO operations. Viewer scope comes only from valid configured IDs joined against active sites; empty or invalid configuration returns no access. User/site/device management routes are administrator-only. Assignment writes are transactional, allow one device per operator and shared devices, and removal deletes only the link row.

## Confirmed issues fixed

1. **SSE sessions could outlive their JWT.** Authentication verified JWT validity when the stream opened but the stream did not retain the token expiry. `src/auth/authMiddleware.js` now rejects signed tokens without a numeric expiry and attaches the expiration time to the request. `src/liveUpdates.js` closes expired clients during broadcasts and at heartbeat checks, re-resolves current account/role/assignment scope, and closes clients on authorization exceptions or write failures. Regression coverage includes expired and no-expiry JWTs, assignment changes, role/user/site/device deactivation, disconnect, write failure isolation, and client-count cleanup.
2. **`/api/auth/me` could report a configured but inactive viewer site.** `src/auth/authController.js` now derives viewer site metadata only from the active, resolved scope returned by the central authorization helper. A viewer configured only for an inactive site now receives `site_id: null` and `site_ids: []`.
3. **Three React hook dependency warnings were confirmed and fixed.** Fetch functions in `dashboard/src/App.jsx` now use `useCallback` with role/site dependencies; effects reference those callbacks. The production build and lint both pass with no warnings.

No further cross-site authorization bypass was confirmed in the reviewed route tree. Database reads and writes use bound parameters. Credential status responses expose configured state only; credential values and encrypted fields are not returned. Errors and logs reviewed do not print password, JWT, cookie, or API-key values.

## Integration and regression results

`npm test` completed with **8 tests passed, 0 failed**. The suite used an ephemeral loopback HTTP server and temporary fixture paths. It did not run the server as a production process.

| Area | Actual result |
| --- | --- |
| HTTP access control | Passed. Admin accessed both sites; Operator A read only its assigned device/site; cross-site report, CSV, and CIDCO requests were denied; unassigned Operator B received 403 on protected data; inactive user received 401; inactive assigned device/site scope returned 403. Admin user creation, assignment, reassignment, and removal passed; removing the assignment preserved the user. Non-admin assignment and global queue-stat requests were denied. |
| Public viewer configuration | Passed. Unset, empty, invalid, and inactive-only configuration denied viewer data access. One active configured site and multiple active configured sites were readable only within configured scope. Viewer admin/user endpoints, CSV export, queue statistics, and CIDCO operations were denied. `/api/auth/me` did not advertise inactive configured sites. |
| SSE | Passed. Two simultaneous HTTP streams verified Admin delivery across both sites and Operator A delivery only for its current assignment. Reassignment updated the existing stream scope. User, device, and site deactivation invalidated operator streams; role change invalidated an admin stream. Expired, invalid, and no-expiry sessions were rejected/closed. Disconnected and write-failing clients were removed; a healthy client continued receiving data; client count returned to baseline. |
| CIDCO site filtering and state | Passed with mocked outbound HTTP. Admin all-site and selected-site submissions and Operator A assigned-site submission reached only allowed mock payloads. Operator cross-site submission made no outbound call. Missing credentials returned unsuccessful results. Submitted duplicates were skipped, `unknown` and max-attempt records were not resent, HTTP 2xx rejection failed, and concurrent submission was rejected while the first request was held. Credential status response contained no key or encrypted fields. |
| CIDCO retry/backoff | Passed with mocked HTTP errors and zero wait in `NODE_ENV=test`. HTTP 500, 502, and 503 were retried and a later success completed on attempt 4. A continuing 503 stopped at 5 attempts. HTTP 400 stopped at one attempt. Timeout and connection reset were recorded as `unknown` after one call to avoid possible duplicate submission. A successful reading was not sent again. No CIDCO API was contacted. |
| MQTT ingestion | Passed with fake client. `mqtts://` configuration was used, subscription was `airquality/+/sensors` with configured QoS 1, valid registered Site B data persisted to its site CSV and queue, and `last_seen_at` updated. Topic/payload site mismatch, unregistered device, and duplicate reading were rejected. No real broker connection was made. |
| CSV persistence/retention | Passed against temporary paths. Per-site reading files stayed separate; expired data was removed and current data retained. Legacy CSV migration preserved the backup. A pre-existing legacy backup was not overwritten; migration stopped and left the source file in place. |
| Authentication | Passed. Admin login against the fixture DB and authenticated `/api/auth/me` returned 200. Expired/invalid JWT cases returned 401. |
| Frontend | Production build passed. Lint exited 0 with no warnings after dependency fixes. Source-level checks covered admin controls, operator assignment UI, site metadata, and role-gated export/submission controls. Backend HTTP tests confirmed authorization even when routes are called directly. No browser automation was available/configured, so visual browser smoke testing remains unverified. |
| Backend syntax | Passed. `node --check` ran over `src/*.js`, auth/device/site/utils modules, and `test/*.js`. |

Commands run:

- `npm test` — 8/8 passing.
- Backend `node --check` loop — exit 0.
- `cd dashboard && npm run build` — exit 0.
- `cd dashboard && npm run lint` — exit 0, no warnings.
- `git -c core.whitespace=cr-at-eol diff --check` — exit 0.

## Additional source audit notes

- Server import for tests does not start MQTT, CIDCO scheduler, or retry worker. Production startup still initializes the CSV store, queue, and submission status and starts MQTT/scheduler only under `require.main === module`.
- MQTT configuration requires `mqtts://`; topic/payload site equality and active registered site/device checks occur before persistence. Existing SHA-256 fingerprint deduplication, per-site daily CSV storage, 100-file/100-day retention, and queue persistence remain in place.
- CIDCO credentials use AES-256-GCM storage and are decrypted only for the internal submission call. Government API logs status only, not credentials or request headers. `submitDailyCsv` filters readings before outbound work, uses each reading’s site's credentials, and prevents concurrent calls in this process.
- The legacy `src/retryWorker.js` is not started or routed from the server and was not executed. It is source-reviewed only; it is a separate queue worker, not the tested per-reading CIDCO submission retry loop. The scheduler was source-reviewed but not fired because starting it was prohibited.
- Files tracked with CRLF in the index retain CRLF in the worktree; LF files retain LF. No repository-wide line-ending conversion was performed. Plain `git diff --check` treats the repository's CRLF additions as trailing whitespace in this checkout; the CRLF-aware check above passes.

## Remaining unverified items and deployment blockers

- Browser-level interaction and visual behavior were not tested; only source, build, lint, and backend HTTP behavior were checked.
- The real MQTT broker, CIDCO service, production DB/schema contents, scheduled run, and retry worker were intentionally not exercised. Before deployment, verify environment-specific schema and credentials through the approved operational process, and confirm `PUBLIC_VIEWER_SITE_IDS` is explicitly configured if public read access is intended.
- Production operator accounts need active assignments to active devices/sites before they can access data. Viewer access remains denied when no valid active site IDs are configured.
- The isolated CIDCO submission service retry loop is tested; the separate legacy retry worker remains inactive and must not be enabled without a separate site-scope and per-site credential review.

No deployment, commit, `main` modification, production database operation, real government submission, or real broker connection occurred.
