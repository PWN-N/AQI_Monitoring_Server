# 🌍 AQI Monitoring System

**An IoT-based Air Quality Monitoring System with MQTT communication, automated CSV storage, a React dashboard, and CIDCO API integration.**

[![Node.js](https://img.shields.io/badge/Node.js-22-339933?logo=node.js&logoColor=white)](https://nodejs.org/)
[![React](https://img.shields.io/badge/React-19-61DAFB?logo=react&logoColor=black)](https://react.dev/)
[![Docker](https://img.shields.io/badge/Docker-Containerized-2496ED?logo=docker&logoColor=white)](https://www.docker.com/)
[![Jenkins](https://img.shields.io/badge/CI-Jenkins-D24939?logo=jenkins&logoColor=white)](https://www.jenkins.io/)
[![MQTT](https://img.shields.io/badge/Protocol-MQTT-660066)](https://mqtt.org/)
[![License](https://img.shields.io/badge/License-ISC-blue.svg)](LICENSE)

---

## 📌 Overview

The **AQI Monitoring System** is an IoT-based application designed to collect, process, store, monitor, and submit air-quality readings from connected sensor devices.

The system uses MQTT communication to receive sensor readings from ESP32-based devices through an MQTT broker. A Node.js backend processes incoming messages and stores readings in date-wise CSV files.

A React-based dashboard provides an interface to:

- View historical air-quality readings.
- Select reports by date.
- Monitor CIDCO submission status.
- Download daily CSV reports.
- Manually submit eligible readings to the CIDCO API.
- Review submission statistics.

The backend also supports scheduled daily submissions to the CIDCO API.

The application is containerized using Docker, while Jenkins automates Docker image building and publishing to Docker Hub.

## 🎯 Project Objectives

- Establish reliable communication between IoT sensor devices and the backend.
- Receive sensor readings using MQTT over TLS.
- Store readings in structured daily CSV files.
- Maintain historical readings with a defined retention policy.
- Prevent duplicate sensor readings.
- Maintain submission records and retry failed CIDCO submissions.
- Provide a dashboard for monitoring and report management.
- Automate Docker image builds and publishing through Jenkins.

---

## 🏗️ System Architecture

```mermaid
flowchart TD
    A[ESP32 Sensor Devices] -->|MQTT over TLS| B[EMQX Cloud Broker]

    B -->|MQTT Subscription| C[Node.js Backend]

    C --> D[Reading Processing]
    D --> E[Duplicate Detection]
    E --> F[Daily CSV Storage]

    C --> G[Submission Queue]
    F --> H[CIDCO Submission Service]

    H -->|HTTPS JSON Requests| I[CIDCO API]

    C --> J[Express REST API]

    J --> K[React Dashboard]

    K --> L[Daily Reports]
    K --> M[Submission Status]
    K --> N[Manual Submission]

    O[Jenkins CI Pipeline] --> P[Docker Image Build]
    P --> Q[Docker Hub]
```

### System Workflow

1. ESP32 devices collect air-quality measurements.
2. Sensor devices publish readings to an MQTT topic.
3. EMQX Cloud receives the MQTT messages.
4. The Node.js backend subscribes to the configured MQTT topic.
5. Incoming JSON messages are parsed.
6. A fingerprint is generated to identify duplicate readings.
7. Non-duplicate readings are stored in daily CSV files.
8. Readings are added to the local submission queue.
9. The dashboard retrieves readings and submission information through REST APIs.
10. Daily reports can be submitted manually or through the scheduled CIDCO submission service.
11. Jenkins builds and publishes updated backend and frontend Docker images.

---

## 🧰 Technology Stack

| Component | Technology | Purpose |
|---|---|---|
| Backend | Node.js | Server-side application |
| Backend Framework | Express.js | REST API development |
| Frontend | React.js | Monitoring dashboard |
| Frontend Build Tool | Vite | Development and production builds |
| Messaging Protocol | MQTT | Sensor-to-server communication |
| MQTT Broker | EMQX Cloud | MQTT message distribution |
| Data Storage | CSV | Daily sensor readings |
| Local State Storage | JSON | Queue, deduplication and submission status |
| Government Integration | CIDCO API | Air-quality data submission |
| HTTP Client | Axios | External API communication |
| Scheduling | node-cron | Daily automated submission |
| Containerization | Docker | Application containerization |
| Web Server | Nginx | Frontend production hosting and API proxy |
| CI/CD | Jenkins | Automated Docker image build and publishing |
| Image Registry | Docker Hub | Container image storage |
| Deployment Target | AWS Lightsail (planned) | Production hosting |

---

## 📁 Project Structure

```text
AQI_Monitoring_Server/
│
├── src/
│   ├── server.js
│   ├── mqttClient.js
│   ├── validation.js
│   ├── csvStorage.js
│   ├── governmentApi.js
│   ├── submissionQueue.js
│   ├── retryWorker.js
│   ├── deduplication.js
│   ├── csvSubmissionService.js
│   └── cidcoScheduler.js
│
├── dashboard/
│   ├── public/
│   ├── src/
│   │   ├── App.jsx
│   │   ├── App.css
│   │   ├── index.css
│   │   └── main.jsx
│   │
│   ├── Dockerfile
│   ├── nginx.conf
│   ├── package.json
│   └── package-lock.json
│
├── data/
│   ├── readings/
│   ├── submission_queue.json
│   ├── submission_status.json
│   └── processed_readings.json
│
├── Dockerfile
├── Jenkinsfile
├── Makefile
├── .dockerignore
├── .gitignore
├── package.json
└── package-lock.json
```

### Important Backend Modules

| Module | Responsibility |
|---|---|
| `server.js` | Starts the Express server, initializes storage and starts MQTT and CIDCO scheduling. |
| `mqttClient.js` | Connects to EMQX Cloud, subscribes to MQTT topics and processes incoming readings. |
| `validation.js` | Contains sensor-data validation logic. |
| `csvStorage.js` | Creates daily CSV files, saves readings, retrieves reports and enforces retention. |
| `deduplication.js` | Generates and maintains fingerprints to identify previously processed readings. |
| `submissionQueue.js` | Maintains a persistent JSON queue of readings. |
| `retryWorker.js` | Contains queue-processing and retry logic for government API submissions. |
| `governmentApi.js` | Converts a sensor reading into a CIDCO JSON payload and sends the API request. |
| `csvSubmissionService.js` | Processes daily CSV readings, tracks submission status and handles retries. |
| `cidcoScheduler.js` | Schedules automatic daily CIDCO submissions. |

---

## 📡 MQTT Communication

The system uses MQTT to receive sensor readings from connected devices.

### Broker Configuration

The backend connects to an MQTT broker using:

- MQTT over TLS.
- Username and password authentication.
- Configurable topic subscription.
- Configurable Quality of Service (QoS).
- Automatic reconnection.

### Default MQTT Topic

```text
airquality/+/sensors
```

The `+` wildcard allows the backend to subscribe to sensor topics for multiple sites.

Example:

```text
airquality/SITE001/sensors
airquality/SITE002/sensors
airquality/SITE003/sensors
```

### Example MQTT Payload

```json
{
  "site_id": "SITE001",
  "device_id": "DEVICE001",
  "timestamp": "2026-11-29T10:30:00+05:30",
  "aqi": 85,
  "pm25": 32.5,
  "pm10": 55.2,
  "temperature": 29.5,
  "humidity": 65.0
}
```

The payload illustrates the fields used by the backend's storage and CIDCO integration logic.

New firmware may additionally send integer `pm25_raw`, `pm10_raw` and
`calibration_version` fields. The raw values are stored separately from the
firmware-corrected `pm25` and `pm10` values; the server does not recalibrate
incoming readings. SQLite enforces uniqueness for `(device_id, timestamp)`.
The timestamp remains the device-provided timestamp, including late readings.
New rows are stored in SQLite for calibration queries and mirrored to the
existing site/day CSV files for reporting and CIDCO submission.

---

## Remote Device Operations

The operations dashboard reuses the existing login cookie, site scoping and
admin/operator roles. Status and operation state are stored in the existing
`auth.sqlite` database and survive container restarts through the `aqi-data`
volume.

### MQTT topics

| Direction | Topic | QoS | Retained |
|---|---|---:|---:|
| Device to server | `airquality/{SITE_ID}/sensors` | configured `MQTT_QOS` | device choice |
| Device to server | `airquality/{SITE_ID}/devices/{DEVICE_ID}/status` | 1 | no |
| Server to device | `airquality/{SITE_ID}/devices/{DEVICE_ID}/config` | 1 | yes |
| Server to device | `airquality/{SITE_ID}/devices/{DEVICE_ID}/ota` | 1 | yes |

Sensor readings retain the existing required `site_id`, `device_id`, `timestamp`,
`pm25` and `pm10` fields. Optional `pm25_raw`, `pm10_raw`, and
`calibration_version` fields must be whole numbers when present. `SITE`,
`LONGITUDE`, `LATITUDE`, `aqi`, `temperature` and `humidity` remain nullable.
Null coordinates stay null.

### Device status contract

The repository did not contain `message-for-aws-handler.pdf` or another
firmware integration contract when this feature was implemented. Status parsing
is isolated in `src/devices/deviceStatusAdapter.js`. Its provisional mapping
expects `site_id` (string), `device_id` (string), `timestamp` (date string),
`firmware_version` (string), `calibration_version` (integer),
`calibration_requested_version` (integer), `calibration_result`, `ota_result`,
`sensor_health`, and `sd_card_health`. The last four values accept strings or
objects and are retained as JSON. Confirm exact field names, casing, allowed
values, and timestamp semantics with the firmware team before deployment.
`calibration_result` should identify `applied` or `rejected` for the matching
`calibration_requested_version`. OTA acknowledgement must identify `success`,
`failed`, or `rolled_back`; success is accepted only when
`firmware_version` matches the rollout target. Connectivity uses the server
receive time of the latest valid sensor reading or valid device status message,
with a 30-minute online window. `last_reading_at`, `last_status_at`, and
`last_communication_at` are stored separately; the compatibility
`last_seen_at` field tracks last communication. Firmware and calibration
versions remain empty until a valid status payload reports them. This
repository contains the status subscription and parser but no ESP32 firmware
source, so it cannot establish whether deployed firmware publishes status
messages.

### Calibration workflow

An authorized user selects a target device, the shared reference device, a
start/end time, and settling minutes. The service drops the initial settling
period, rounds timestamps down to UTC minutes, averages readings within each
minute, and matches only minutes present for both devices. It averages those
matched minute values. Offsets are reference corrected average minus target raw
average. Variation is sample standard deviation (`n - 1`) of the matched
minute-by-minute offsets. Results under `CALIBRATION_MIN_MATCHED_MINUTES` and
variation above `CALIBRATION_MAX_VARIATION` produce warnings. A calculation
creates `pending_approval`; it never publishes automatically. Only an admin
can approve and publish. Slopes remain 1.0 and offsets must be within -200 to
200.

Configuration payload:

```json
{
  "device_id": "DEVICE_001",
  "site_id": "SITE_001",
  "config_version": 2,
  "pm25_slope": 1.0,
  "pm25_offset": -8.0,
  "pm10_slope": 1.0,
  "pm10_offset": -5.0
}
```

The configuration is persisted pending before publish. Version allocation is
serialized and increments beyond the last reported and queued version. MQTT
PUBACK means only `published`; status must report the matching requested
version as applied or rejected before the run is finalized.

### Firmware and OTA workflow

Set `AWS_REGION`, `AWS_S3_BUCKET`, and optionally `AWS_S3_FIRMWARE_PREFIX`.
Grant the backend execution role `s3:PutObject` and `s3:GetObject` for the
firmware prefix. The AWS SDK uses the standard credential chain; no AWS keys
belong in `.env` or source. Upload a binary as
`POST /api/ota/firmware` with `Content-Type: application/octet-stream` and
`X-Firmware-Version: 1.2.0`. Each upload receives a unique immutable S3 object
key and a SHA-256 computed from the uploaded bytes. Presigned HTTPS URL expiry
is controlled by `OTA_URL_EXPIRY_SECONDS` (3600–604800 seconds); offline
devices must fetch within that lifetime. The backend republishes a fresh
retained URL at 75% of the expiry window and after MQTT reconnects. If the
backend and broker are both unavailable beyond the URL lifetime, inspect the
device result and restart that device's deployment to generate a fresh URL.

OTA payload:

```json
{
  "device_id": "DEVICE_001",
  "site_id": "SITE_001",
  "version": "1.2.0",
  "url": "https://example.com/aqi_firmware.bin",
  "sha256": "64-character-SHA256-checksum"
}
```

Deployments default to one device. Site/global rollouts require admin access
and explicit confirmation, and publish to one device at a time. The next device
starts only after verified success. Failure, rollback, or a mismatched reported
firmware version stops the rollout and records an administrator alert in logs.

### API endpoints

| Method | Endpoint | Access |
|---|---|---|
| GET | `/api/devices/status` | authenticated, site scoped |
| GET | `/api/devices/:deviceId/status` | authenticated, site scoped |
| POST | `/api/calibration/calculate` | authenticated admin/operator, target scoped |
| GET | `/api/calibration` and `/api/calibration/:id` | authenticated, site scoped |
| POST | `/api/calibration/:id/approve` | admin |
| POST | `/api/calibration/:id/reject` | admin |
| POST | `/api/calibration/:id/publish` | admin, approved run only |
| GET | `/api/calibration/:id/history` | authenticated, site scoped |
| POST | `/api/ota/firmware` | admin |
| GET | `/api/ota/firmware` | authenticated |
| POST | `/api/ota/deploy` | authenticated; admin confirmation for site/global |
| GET | `/api/ota/deployments` and `/api/ota/deployments/:id` | authenticated, site scoped |

### Migrations, tests and deployment

The backend applies idempotent `CREATE TABLE IF NOT EXISTS` setup when it
opens the existing SQLite database. The explicit migration scripts are
`scripts/migrations/005_reading_history.js`, `006_device_status.js`,
`007_calibration_ota.js`, and `008_device_communication.js`; run `npm run migrate` for an explicit migration
pass. Existing CSV data and Docker volume contents are preserved. Historical
CSV rows remain reportable; only new rows have raw fields in SQLite unless
historical data is imported separately.

Run `npm test`, `npm run build` in `dashboard`, and `docker compose build` in
the deployment environment. For ESP32/EMQX integration, first publish a
reading with null coordinates and raw fields, replay it and a late timestamp,
then publish status messages and verify online/offline transitions. Approve a
calibration in the dashboard and verify that the config topic is retained and
QoS 1; confirm applied/rejected status behavior. Finally upload a test firmware
to a non-production S3 bucket and test one device before any broader staged
rollout.

The MQTT connection remains centralized in `src/mqttClient.js`; HTTP actions
and MQTT callbacks share the calibration/OTA services. The MQTT integration
owner should confirm broker ACL permissions for the status subscription and
retained config/OTA publications. The firmware team must confirm the status
field contract above before enabling the workflow in production.

---

## 💾 Data Storage and Retention

The application uses CSV files for sensor readings and JSON files for operational state.

### Daily CSV Storage

Each calendar day has a separate CSV file.

Example:

```text
data/
└── readings/
    ├── 2026-11-27.csv
    ├── 2026-11-28.csv
    └── 2026-11-29.csv
```

### CSV Structure

Each daily CSV contains the following columns:

| Field | Description |
|---|---|
| `site_id` | Monitoring site identifier |
| `device_id` | Sensor device identifier |
| `timestamp` | Sensor reading timestamp |
| `aqi` | Air Quality Index |
| `pm25` | PM2.5 concentration |
| `pm10` | PM10 concentration |
| `temperature` | Temperature measurement |
| `humidity` | Relative humidity |
| `received_at` | Server-side receiving timestamp |

### Retention Policy

The CSV storage module implements the following limits:

- Maximum CSV files: **100**
- Retention window: **100 days**
- Old files outside the retention window are deleted.
- If the file-count limit is exceeded, the oldest CSV files are deleted first.

All daily file naming and retention calculations use the `Asia/Kolkata` timezone.

### JSON State Files

| File | Purpose |
|---|---|
| `processed_readings.json` | Stores fingerprints of processed readings. |
| `submission_queue.json` | Stores queued sensor readings and their processing states. |
| `submission_status.json` | Stores CIDCO submission results and related metadata. |

**Important:** These files contain operational state. Persistent storage must be configured when deploying with Docker. Removing the associated Docker volume can permanently delete this data.

---

## 🔄 CIDCO API Integration

The backend integrates with the CIDCO API to submit air-quality readings.

The submission service reads the selected day's CSV file and sends individual readings as JSON requests.

### Submission Methods

**1. Manual Submission**

An authorized operator can select a report date from the dashboard and initiate submission.

**2. Scheduled Submission**

The `cidcoScheduler.js` module supports automatic daily submissions using `node-cron`.

The scheduler uses Indian Standard Time:

```text
Timezone: Asia/Kolkata
Default execution time: 00:15 IST
```

Automatic submissions are controlled by environment variables.

### CIDCO JSON Payload

Example:

```json
{
  "publicSiteId": "YOUR_PUBLIC_SITE_ID",
  "readingDateTime": "2026-11-29T10:30:00+05:30",
  "aqi": 85,
  "pm25": 32.5,
  "pm10": 55.2,
  "temperature": 29.5,
  "humidity": 65.0
}
```

### API Request Configuration

The backend sends:

```text
Method: POST
Content-Type: application/json
Header: X-API-KEY
```

The actual CIDCO API URL and credentials must be supplied through environment variables.

### Submission Status Tracking

The submission service maintains individual reading statuses.

| Status | Meaning |
|---|---|
| `processing` | Reading submission is in progress. |
| `submitted` | CIDCO confirmed successful submission. |
| `failed` | Submission failed. |
| `unknown` | The outcome could not be confirmed. |

The submission service implements:

- Duplicate submission prevention for previously submitted readings.
- Retry handling.
- Exponential retry delays.
- A maximum of five attempts per reading.
- Recovery handling for interrupted submissions.
- Submission statistics.

The separate `retryWorker.js` module also contains persistent queue-processing logic.

---

## 📊 Dashboard

The project includes a React-based dashboard built with Vite.

The dashboard communicates with the backend through REST API endpoints.

### Dashboard Capabilities

- View available daily reports.
- Select a specific reporting date.
- View sensor readings.
- Search and filter displayed readings.
- Download daily CSV reports.
- View CIDCO submission statistics.
- Monitor individual submission statuses.
- Manually initiate daily CIDCO submissions.
- Refresh dashboard information.

### Dashboard Architecture

```text
React Dashboard
      |
      | HTTP Requests
      v
Nginx Reverse Proxy
      |
      | /api/*
      v
Node.js Express Backend
      |
      v
CSV / JSON Storage
```

Nginx serves the production React build and forwards `/api/` requests to the backend service.

---

## 🔌 REST API Reference

The backend exposes the following endpoints.

| Method | Endpoint | Description |
|---|---|---|
| GET | `/health` | Checks backend health. |
| POST | `/api/readings/test` | Tests sensor-data validation and CSV storage. |
| GET | `/api/queue/stats` | Retrieves submission queue statistics. |
| GET | `/api/reports/dates` | Retrieves available report dates. |
| GET | `/api/readings/daily?date=YYYY-MM-DD` | Retrieves readings for a particular date. |
| GET | `/api/readings/export?date=YYYY-MM-DD` | Downloads the daily CSV report. |
| POST | `/api/cidco/submit` | Manually submits a daily report to CIDCO. |
| GET | `/api/cidco/stats?date=YYYY-MM-DD` | Retrieves CIDCO submission statistics. |
| GET | `/api/cidco/status?date=YYYY-MM-DD` | Retrieves individual submission records. |

### Example: Health Check

```http
GET /health
```

Response:

```json
{
  "status": "ok",
  "service": "air-quality-server",
  "timestamp": "2026-11-29T10:30:00.000Z"
}
```

### Example: Retrieve Available Dates

```http
GET /api/reports/dates
```

### Example: Retrieve Daily Readings

```http
GET /api/readings/daily?date=2026-11-29
```

### Example: Download Daily CSV

```http
GET /api/readings/export?date=2026-11-29
```

### Example: Manually Submit a Report

```http
POST /api/cidco/submit
Content-Type: application/json
```

Request body:

```json
{
  "date": "2026-11-29"
}
```

---

## ⚙️ Environment Configuration

`.env.example` lists the backend variables without credentials. For local development, copy it to `.env` and fill in local values. Production uses the existing `.env` in `/home/ubuntu/aqi-deployment`; do not replace it with a development file.

Required backend values are `JWT_SECRET`, `CIDCO_ENCRYPTION_KEY`, `MQTT_URL`, `MQTT_USERNAME`, and `MQTT_PASSWORD`. `CIDCO_ENCRYPTION_KEY` must be 64 hexadecimal characters and must remain the same key used to encrypt the existing per-site CIDCO credentials. CIDCO API URLs, public site IDs, and API keys are configured per site in the authenticated dashboard and stored encrypted; there are no global `GOV_API_*` settings.

Compose sets `NODE_ENV=production` and `PORT=3000`. The `AQI_DATA_DIR`, `AQI_DATABASE_PATH`, and `AQI_READINGS_DIR` paths must remain under `/app/data`, which is backed by the persistent `aqi-data` Docker volume. `MQTT_TOPIC` defaults to `airquality/+/sensors`. `PUBLIC_VIEWER_SITE_IDS`, `ALLOWED_ORIGINS`, and automatic CIDCO scheduler settings are optional.

Never commit `.env` files, broker credentials, JWT secrets, encryption keys, API keys, database files, or sensor readings.

---

## 🚀 Local Development Setup

### Prerequisites

Install the following:

- Node.js 22 or compatible version.
- npm.
- Git.
- An accessible MQTT broker.
- Valid MQTT credentials.

### 1. Clone the Repository

```bash
git clone https://github.com/PWN-N/AQI_Monitoring_Server.git

cd AQI_Monitoring_Server
```

### 2. Install Backend Dependencies

```bash
npm install
```

### 3. Configure Environment Variables

Create the `.env` file in the project root and configure the MQTT and CIDCO credentials.

### 4. Start the Backend

```bash
npm run dev
```

The backend runs on:

```text
http://localhost:3000
```

Verify the health endpoint:

```text
http://localhost:3000/health
```

### 5. Install Frontend Dependencies

Open another terminal:

```bash
cd dashboard

npm install
```

### 6. Start the Dashboard

```bash
npm run dev
```

The Vite development server runs on:

```text
http://localhost:5173
```

The development proxy forwards `/api` requests to the backend at `http://localhost:3000`.

---

## 🐳 Docker

The project contains separate Dockerfiles for the backend and frontend.

### Backend Image

Build:

```bash
docker build -t aqi-backend:v1 -f Dockerfile .
```

Run:

```bash
docker run -d \
  --name aqi-backend \
  --env-file .env \
  -p 3000:3000 \
  -v aqi-data:/app/data \
  aqi-backend:v1
```

### Frontend Image

Build:

```bash
docker build -t aqi-frontend:v1 -f dashboard/Dockerfile ./dashboard
```

The frontend image uses a multi-stage build:

1. Node.js builds the React application.
2. Nginx serves the generated production files.

The Nginx configuration expects the backend service to be reachable using the hostname `backend` on the container network. Run the containers on a shared Docker network with that alias or use a Docker Compose configuration that defines the backend service with that name.

**Note:** The current repository does not contain a `docker-compose.yml`. The Makefile includes Compose commands, so a Compose configuration must be added before using `make up`, `make down`, `make ps`, or `make logs`.

---

## 🔁 CI Pipeline — Jenkins

The project uses Jenkins to automate Docker image building and publishing.

The pipeline is defined in:

```text
Jenkinsfile
```

### Current CI Workflow

```mermaid
flowchart TD
    A[Developer Pushes Code] --> B[GitHub Repository]
    B --> C[Jenkins Checkout]
    C --> D[Build Backend Image]
    D --> E[Build Frontend Image]
    E --> F[Docker Hub Login]
    F --> G[Push Backend Image]
    G --> H[Push Frontend Image]
    H --> I[Docker Logout]
```

### Pipeline Stages

| Stage | Responsibility |
|---|---|
| Checkout | Retrieves the latest source code from GitHub. |
| Build | Builds backend and frontend Docker images. |
| Push | Authenticates with Docker Hub and pushes both images. |

### Docker Hub Images

Backend:

```text
pwnnanaware/aqi-backend
```

Frontend:

```text
pwnnanaware/aqi-frontend
```

Jenkins uses the build number as the image tag.

Example:

```text
pwnnanaware/aqi-backend:6
pwnnanaware/aqi-frontend:6
```

### Pull Published Images

```bash
docker pull pwnnanaware/aqi-backend:6

docker pull pwnnanaware/aqi-frontend:6
```

Replace `6` with the required Jenkins build number.

### Jenkins Credentials

Create a Jenkins credential with the ID:

```text
dockerhub-credentials
```

The pipeline uses username/password credentials for Docker Hub authentication. Use a Docker Hub access token as the password.

### Current CI/CD Status

| Capability | Status |
|---|---|
| GitHub checkout | Implemented |
| Backend Docker build | Implemented |
| Frontend Docker build | Implemented |
| Docker Hub authentication | Implemented |
| Docker Hub image publishing | Implemented |
| Automated test execution | Currently disabled |
| AWS automatic deployment | Not yet implemented |

**Important:** The current Jenkins pipeline performs CI and Docker image publishing. Continuous deployment to AWS Lightsail is a planned next step, not part of the current pipeline.

---

## ☁️ Planned Production Deployment

The intended production deployment target is AWS Lightsail.

The planned deployment workflow is:

```mermaid
flowchart TD
    A[Developer Pushes Code] --> B[GitHub]
    B --> C[Jenkins CI Pipeline]
    C --> D[Build Docker Images]
    D --> E[Push Images to Docker Hub]
    E --> F[AWS Lightsail]
    F --> G[Pull Updated Images]
    G --> H[Restart Containers]
    H --> I[Updated AQI Application]
```

The production deployment should include:

- Docker-based application hosting.
- Persistent storage for CSV and JSON data.
- Secure environment-variable management.
- HTTPS configuration.
- Firewall restrictions.
- Restricted server and dashboard access.
- Container restart policies.
- Monitoring and backup procedures.

---

## 🔐 Security Considerations

Before production deployment:

- Keep `.env` out of version control.
- Store API keys and broker credentials securely.
- Use MQTT over TLS.
- Restrict direct access to the backend port.
- Protect the dashboard and API using an appropriate authentication or access-control layer.
- Restrict SSH access to approved administrators.
- Configure AWS firewall rules.
- Use HTTPS for external dashboard access.
- Back up persistent CSV and JSON data.
- Avoid exposing internal service ports publicly.

**Note:** The current application code does not implement user authentication or role-based access control. These protections must be added before exposing the dashboard or API to client users.

---

## 🧪 Testing and Verification

The current Jenkins test stage is disabled, and the backend package currently contains a placeholder test command.

Basic manual checks include:

### Backend Health

```bash
curl http://localhost:3000/health
```

### Available Report Dates

```bash
curl http://localhost:3000/api/reports/dates
```

### Queue Statistics

```bash
curl http://localhost:3000/api/queue/stats
```

### Daily Reading Retrieval

```bash
curl "http://localhost:3000/api/readings/daily?date=2026-11-29"
```

Automated unit, integration, MQTT, and CIDCO API tests should be added as the project matures.

---

## 🛠️ Makefile Commands

The repository includes a Makefile for common Docker operations.

| Command | Purpose |
|---|---|
| `make help` | Displays available commands. |
| `make login` | Logs in to Docker Hub. |
| `make build` | Builds both Docker images. |
| `make build-backend` | Builds the backend image. |
| `make build-frontend` | Builds the frontend image. |
| `make push` | Tags and pushes images to Docker Hub. |
| `make pull` | Pulls published images. |
| `make up` | Starts services using Docker Compose. |
| `make down` | Stops Compose services. |
| `make ps` | Displays Compose service status. |
| `make logs` | Follows Compose logs. |
| `make clean` | Removes unused Docker images. |

The Compose commands require a valid `docker-compose.yml`, which is not currently present in the repository.

---

## 🗺️ Future Improvements

The following improvements can strengthen the project for production use:

### Backend
- Complete sensor-data validation and integrate it into MQTT message processing.
- Add structured application logging.
- Add API authentication and authorization.
- Improve persistent queue processing and recovery.
- Add monitoring and alerting for MQTT disconnections.
- Add automated backend tests.

### Data Management
- Improve data backup and recovery.
- Add CSV integrity checks.
- Monitor storage usage.
- Consider a database if reporting and query requirements grow.

### Dashboard
- Add authentication and role-based permissions.
- Improve real-time status updates.
- Add AQI trend visualizations.
- Add export history and audit logs.

### DevOps and Infrastructure
- Enable automated test execution in Jenkins.
- Implement continuous deployment to AWS Lightsail.
- Add HTTPS and domain configuration.
- Add container health monitoring.
- Implement automated backups.
- Introduce deployment rollback support.
- Add infrastructure and deployment documentation.

## 📄 License

This project currently specifies the ISC license in its backend `package.json`.

For formal distribution, include a root-level `LICENSE` file containing the applicable license text.

---

<p align="center">
  <strong>Building reliable IoT infrastructure for air-quality monitoring.</strong>
</p>


