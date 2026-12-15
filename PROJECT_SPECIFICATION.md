# Momo HRMS — Complete System Architecture & Technical Specification

**Document Version:** Technical Release  
**System Name:** Momo HRMS (Enterprise Attendance, Biometric Face AI, Geofencing & Leave Management Platform)  
**Architecture Pattern:** Polyglot Microservices + Unified API Gateway + Web & Mobile Clients  
**Target Environments:** Microsoft Azure (Single VM `Standard_B2ms` or Managed Container Apps + Flexible MySQL)

---

## 1. Executive Summary

**Momo HRMS** is an enterprise-grade Human Resource and Real-Time Biometric Attendance Management System designed for organizations requiring verifiable on-site presence, automated attendance accounting, structured leave governance, and multi-role operational visibility.

The platform comprises:

- **1 Unified API Gateway (Node.js / NestJS):** Central ingress (`:8000`) handling JWT validation, rate limiting, CORS, and signed internal request forwarding (`x-gateway-secret`).
- **5 Domain Microservices (Node.js / NestJS + Prisma ORM):** Authentication & RBAC (`:3001`), Attendance & Leave Engine (`:3002`), Geofence Tracking (`:3003`), Employee & Organization Records (`:3004`), and In-App / SSE Notification Service (`:3005`).
- **1 Biometric Neural Engine (Python 3.11 / FastAPI / OpenCV):** CPU-optimized face detection (YuNet), 128D recognition (SFace), and dynamic challenge-response anti-spoofing liveness verification (`:3006`).
- **1 Relational Database Engine (MySQL 8.0 InnoDB):** Isolated logical schemas per microservice for clean bounded-context data ownership.
- **1 Web Administrative & Self-Service Portal (React 19 / TypeScript / Vite / Material UI):** Role-based workspaces for Super Admins, HR Administrators, and Employees, including an interactive Geofence Polygon Studio and 10 operational/compliance reports.
- **1 Cross-Platform Mobile Application (React Native / Expo 58):** Autonomous Face AI camera scanner, background GPS geofence telemetry, attendance & leave self-service, and real-time notifications on Android and iOS.

> [!NOTE]
> The entire backend stack, Face AI engine, MySQL 8.0 database, and Nginx reverse proxy can run either on a **single `Standard_B2ms` (2 vCPU / 8 GB RAM) Azure VM** for 25–150+ employees, or scale out to **Azure Container Apps + Azure Database for MySQL Flexible Server + Azure Static Web Apps**.

---

## 2. End-to-End System Architecture & Request Flow

```
+------------------------------------------------------------------------------------+
|                              CLIENT APPLICATIONS                                   |
|  [ Web Portal: React 19 + MUI (SPA) ]     [ Mobile App: React Native Expo 58 ]     |
+-----------------------------------+-----------------------------------+------------+
                                    |                                   |
                                    +-----------------+-----------------+
                                                      | HTTPS (443) / REST & SSE
                                                      v
+------------------------------------------------------------------------------------+
|                        INGRESS & REVERSE PROXY LAYER                               |
|  NGINX Reverse Proxy + Let's Encrypt TLS 1.3 (SPA Hosting + SSL Termination)       |
+-----------------------------------------------------+------------------------------+
                                                      | http://localhost:8000
                                                      v
+------------------------------------------------------------------------------------+
|                         API GATEWAY (:8000) [NestJS]                               |
|  JWT Verification | @nestjs/throttler Rate Limiting | CORS | x-gateway-secret      |
+------+---------------+---------------+---------------+---------------+-------------+
       |               |               |               |               |
       v               v               v               v               v
+-------------+ +-------------+ +-------------+ +-------------+ +-------------+
| Auth        | | Attendance  | | Geofence    | | Employee    | | Notification|
| Service     | | & Leave     | | Service     | | Service     | | Service     |
| (:3001)     | | (:3002)     | | (:3003)     | | (:3004)     | | (:3005)     |
| NestJS      | | NestJS      | | NestJS      | | NestJS      | | NestJS      |
+------+------+ +------+------+ +------+------+ +------+------+ +------+------+
       |               |               |               |               |
       |               |               |               |               |  +-------------+
       +---------------+---------------+---------------+---------------+->| Face AI     |
                                       |                                  | Engine      |
                                       |                                  | (:3006)     |
                                       |                                  | FastAPI/DNN |
                                       |                                  +------+------+
                                       |                                         |
                                       v (Optional Cache Layer: REDIS_ENABLED)   |
                        +-----------------------------+                          |
                        | Redis 7 In-Memory (~40 MB)  |                          |
                        | Locks, Polygons, Embeddings |                          |
                        +--------------+--------------+                          |
                                       |                                         |
                                       v (SQL Transactions)                      |
+------------------------------------------------------------------------------------+
|                    MYSQL 8.0 RELATIONAL DATABASE (:3306, InnoDB)                   |
|  auth_service | attendance_service | geofence_db | employee_db | notification_db   |
|                                      face_ai_db                                    |
+------------------------------------------------------------------------------------+
```

---

## 3. Microservices & Subsystem Specification

### 3.1 Service Matrix

| Service / Subsystem | Directory | Technology Stack | Port | Database Schema | Core Responsibilities |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **API Gateway** | `backend/api-gateway` | Node.js / NestJS 10 | `8000` | Stateless (or Redis) | Unified routing, JWT verification, rate limiting, CORS, `x-gateway-secret` header injection |
| **Auth Service** | `backend/auth-service` | NestJS + Prisma | `3001` | `auth_service` | User credentials, JWT issuance/refresh, RBAC roles & permissions, session revocation |
| **Attendance & Leave** | `backend/attendance-service` | NestJS + Prisma | `3002` | `attendance_service` | Punch sessions, breaks/pauses, exceptions, auto-checkout, leave policies, accruals & year-end |
| **Geofence Service** | `backend/geofence-service` | NestJS + Prisma | `3003` | `geofence_db` | Office branches, multi-vertex geofence polygons, ray-casting containment verification |
| **Employee Service** | `backend/employee-service` | NestJS + Prisma | `3004` | `employee_db` | Employee directory, departments, designations, multi-office branch assignments |
| **Notification Service** | `backend/notification-service` | NestJS + Prisma | `3005` | `notification_db` | In-app notifications, SSE live streams, read/dismissal state tracking |
| **Face AI Engine** | `backend/face-ai-service` | Python 3.11 / FastAPI | `3006` | `face_ai_db` | YuNet face detection, SFace 128D embeddings, dynamic liveness challenges, audit logs |

### 3.2 Resource Footprint (Single-VM Baseline)

| Service / Subsystem | Base RAM | Peak RAM (Burst) | Typical CPU Usage |
| :--- | :--- | :--- | :--- |
| API Gateway (`:8000`) | ~90 MB | ~140 MB | 2–5% |
| Auth Service (`:3001`) | ~100 MB | ~130 MB | 1–3% |
| Attendance & Leave (`:3002`) | ~110 MB | ~160 MB | 3–8% (higher at shift start/end) |
| Geofence Service (`:3003`) | ~90 MB | ~120 MB | 2–4% (spatial ray-casting math) |
| Employee Service (`:3004`) | ~110 MB | ~150 MB | 1–3% |
| Notification Service (`:3005`) | ~90 MB | ~130 MB | 1–4% (SSE connections) |
| Face AI Engine (`:3006`) | ~280 MB | ~450 MB | 15–30% (~50ms per scan) |
| MySQL 8.0 Engine (`:3306`) | ~700 MB | ~1,200 MB | 5–15% |
| Nginx + Linux OS | ~530 MB | ~760 MB | 1–3% |
| **TOTALS** | **~2.1–2.3 GB** | **~3.3–3.5 GB** | **Comfortably fits in 8 GB RAM** |

---

## 4. Biometric Face AI & Liveness Engine (`face-ai-service`)

The Face AI Engine provides contactless biometric identity verification without requiring GPU hardware, running CPU-optimized OpenCV DNN models inside a Python FastAPI service (`uvicorn`).

### 4.1 Core Pipeline

1. **Dynamic Liveness Challenge (`GET /api/v1/face/challenge`):** Issues randomized challenge prompts (e.g., blink, smile, head turn) to defeat static photo and video replay spoofing.
2. **Face Detection (YuNet):** Locates facial bounding boxes and 5-point landmarks in the captured frame.
3. **Feature Extraction & Matching (SFace):** Generates an encrypted **128-dimensional float embedding** during enrollment (`FaceProfile`) and computes cosine/L2 similarity against stored templates during verification.
4. **Verification Audit (`FaceVerificationLog`):** Persists every verification attempt with confidence score, challenge outcome, and timestamp for security auditing.

### 4.2 Key Python Dependencies

- `fastapi >= 0.115.0`, `uvicorn[standard] >= 0.34.0`
- `opencv-python-headless >= 4.11.0.86`, `numpy >= 2.2.5`, `scipy >= 1.15.3`, `pillow >= 11.2.1`
- `sqlalchemy >= 2.0.40`, `pymysql >= 1.1.1`, `cryptography >= 44.0.3`

---

## 5. GPS Geofencing & Location Telemetry (`geofence-service`)

Momo HRMS enforces physical presence using custom multi-vertex **Geofence Polygons** rather than simplistic circular radius checks, accurately modeling irregular office campuses and buildings.

### 5.1 Spatial Architecture

- **Data Model:** Each `Office` owns one or more `GeofencePolygon` definitions composed of ordered `GeofenceVertex` `(latitude, longitude)` coordinates.
- **Verification (`POST /api/v1/geofence/verify`):** Executes a point-in-polygon **ray-casting containment algorithm** to determine whether an employee's GPS coordinates fall inside their assigned office boundary.
- **Mobile Background Telemetry:** The React Native app uses `expo-location` and `expo-task-manager` (`backgroundLocationTask.ts`) to periodically verify boundary containment during active shifts.

### 5.2 Polling Interval & Capacity Trade-offs (30 Employees, 8-Hour Shift)

| Metric | 30s Interval | 60s Interval (Recommended) | 120s Interval (Ultra-Low) |
| :--- | :--- | :--- | :--- |
| **Total Requests / Hour** | 3,600 req/hr | 1,800 req/hr (50% reduction) | 900 req/hr (75% reduction) |
| **Daily API Calls** | 28,800 calls/day | 14,400 calls/day | 7,200 calls/day |
| **Mobile Battery Drain / Shift** | 3–5% | 1.5–2.5% | < 1.5% |
| **Exit Detection Latency** | ~30–45 sec | ~60 sec | ~120 sec |
| **VM Scalability (`Standard_B2ms`)** | ~80 employees | ~160 employees | ~300 employees |

---

## 6. Attendance, Regularization & Leave Management (`attendance-service`)

The Attendance Service (`:3002`) manages the complete daily workforce lifecycle and enterprise leave accounting.

### 6.1 Attendance & Session Lifecycle

- **Sessions & Events:** Tracks daily check-in/check-out (`AttendanceSession`) and granular state transitions (`AttendanceEvent`).
- **Breaks & Pauses:** Supports mid-shift breaks via `AttendancePause`, isolating productive work duration from paused time.
- **Concurrency Safety:** Uses `EmployeeAttendanceLock` (and optional Redis `SET NX` locks) to prevent duplicate check-in records from double-taps or poor mobile connectivity.
- **Auto-Checkout & Midnight Reset:** Automated scheduler handles missed check-outs at shift/day boundaries, while the mobile timer resets cleanly at midnight.
- **Regularization & Exceptions:** Employees can submit `AttendanceException` requests (missed punch, late arrival justification, geofence drift) for HR/Admin approval.

### 6.2 Leave, Comp-Off & Year-End Engine

- **Versioned Leave Policies:** `LeavePolicy`, `LeavePolicyVersion`, and `LeavePolicyAuditLog` ensure historical policy changes never corrupt past ledger calculations.
- **Ledger-Based Balances:** `LeaveBalance` and `LeaveLedgerTransaction` maintain an immutable audit trail of accruals, deductions, adjustments, and carry-forwards.
- **Automated Monthly Accruals:** `MonthlyAccrualJobRun` tracks scheduled monthly credit runs.
- **Compensatory Off (Comp-Off):** `CompOffGrantRequest` and `CompOffCredit` manage earned compensatory leave for holiday/weekend work.
- **Holiday & Year-End Processing:** `PublicHoliday`, `LeaveYearConfig`, `EmployeeEncashmentRate`, `LeaveYearEndRun`, and `LeaveYearEndTransaction` automate annual leave carry-forward and encashment rollovers.

---

## 7. Database Architecture & Schema Isolation (MySQL 8.0)

Momo HRMS follows the **Database-per-Service** pattern on a single MySQL 8.0 (InnoDB) instance (`:3306`). No microservice directly queries another service's tables.

| Service | Schema Name | Prisma Models |
| :--- | :--- | :--- |
| **Auth Service** | `auth_service` | `User`, `Role`, `Permission`, `UserRole`, `RolePermission`, `RefreshTokenSession` |
| **Attendance Service** | `attendance_service` | `AttendanceSession`, `AttendancePause`, `AttendanceEvent`, `AttendanceException`, `EmployeeAttendanceLock`, `LeavePolicy`, `LeavePolicyVersion`, `LeavePolicyAuditLog`, `LeaveBalance`, `LeaveRequest`, `LeaveLedgerTransaction`, `MonthlyAccrualJobRun`, `CompOffGrantRequest`, `CompOffCredit`, `PublicHoliday`, `LeaveYearConfig`, `EmployeeEncashmentRate`, `LeaveYearEndRun`, `LeaveYearEndTransaction` |
| **Geofence Service** | `geofence_db` | `Office`, `GeofencePolygon`, `GeofenceVertex` |
| **Employee Service** | `employee_db` | `Department`, `Designation`, `Employee`, `EmployeeOfficeAssignment` |
| **Notification Service** | `notification_db` | `Notification`, `NotificationDismissal`, `NotificationRead` |
| **Face AI Service** | `face_ai_db` | `FaceProfile`, `FaceVerificationLog` |

> [!TIP]
> NestJS services connect via Prisma (`mysql://`), while `face-ai-service` uses SQLAlchemy + PyMySQL (`mysql+pymysql://`). In Azure Database for MySQL Flexible Server, TLS (`require_secure_transport=ON`) is enforced by default.

---

## 8. Client Applications

### 8.1 Web Administrative & Self-Service Portal (`frontend/web`)

Built with **React 19.2**, **TypeScript 6**, **Vite 8.3**, **Material UI 9.4**, **React Hook Form + Zod**, and **Axios**:

- **Admin Workspace (`/admin`):** Live attendance monitoring, manual overrides, interactive canvas **Geofence Polygon Studio**, employee & HR provisioning, exception/leave approvals, and security audit logs.
- **HR Workspace (`/hr`):** Focused employee directory management, office geofence assignments, leave policy administration, and exception review.
- **Employee Self-Service Portal (`/portal`):** Live shift duration timer, today's punch card, assigned office polygon status, Face AI enrollment status, attendance history, and attendance regularization requests.
- **Operational & Compliance Reporting Suite (`features/attendance/components/`):**
  1. `DailyAttendanceReport` — Daily present/absent/status breakdown.
  2. `MonthlyAttendanceReport` — Monthly attendance matrix and totals.
  3. `LateArrivalReport` — Shift-start punctuality tracking.
  4. `EarlyCheckoutReport` — Early departure tracking.
  5. `AutoCheckoutReport` — System-triggered auto-checkout audit.
  6. `PausedTimeReport` — Break and pause duration analysis.
  7. `GeofenceViolationReport` — Out-of-boundary location events.
  8. `LocationActivityReport` — Granular employee GPS telemetry log.
  9. `LeaveSummaryReport` — Department and employee leave utilization.
  10. `DeactivatedEmployeesReport` — Historical records for offboarded staff.

### 8.2 Mobile Application (`frontend/mobile`)

Built with **React Native 0.88**, **Expo 58**, **React Native Paper 5.15**, and **React Navigation 7**:

- **Role-Based Dashboards:** Dedicated `AdminHomeScreen`, `HrHomeScreen`, and `EmployeeHomeScreen`.
- **Autonomous Face AI Scanner (`FaceCameraModal`, `FaceRegistrationScreen`):** Uses `expo-camera` and `expo-image-manipulator` to capture frames automatically upon liveness challenge completion.
- **Background Geofencing (`backgroundLocationTask.ts`):** Uses `expo-location` and `expo-task-manager` for continuous shift boundary monitoring.
- **Self-Service & HR Comms:** `MyAttendanceScreen`, `AttendanceHistoryScreen`, `LeaveManagementScreen`, `MsgToHrScreen`, `NotificationsScreen`, `ProfileCompletionScreen`, and `ResetPasswordScreen`.
- **Secure Storage:** JWT tokens persisted via `expo-secure-store`.

---

## 9. Security, Authentication & Access Control

- **JWT + Refresh Token Rotation:** Short-lived access tokens paired with revocable `RefreshTokenSession` records in `auth_service`.
- **Role-Based Access Control (RBAC):** Granular `Role` and `Permission` mappings (`Super Admin`, `HR Administrator`, `Employee`) enforced at the gateway and service layers.
- **Internal Service Isolation:** Only the API Gateway (`:8000`) and Web Portal (`:443`) are exposed externally. All 6 downstream services (`:3001`–`:3006`) validate the `x-gateway-secret` header (`GATEWAY_SHARED_SECRET`).
- **Production Hardening:** Dev-auth bypass flags (`ATTENDANCE_DEV_AUTH`, `EMPLOYEE_DEV_AUTH`, `GEOFENCE_DEV_AUTH`) must be set to `false` in production.
- **Rate Limiting & TLS:** `@nestjs/throttler` protects authentication and API endpoints; Nginx / Azure ingress terminates TLS 1.3.

---

## 10. Infrastructure, Deployment & Scalability

### 10.1 Deployment Topologies

| Topology | Best For | Components |
| :--- | :--- | :--- |
| **Single Azure VM (`Standard_B2ms`)** | 25–150 employees, lowest cost & operational simplicity | 2 vCPU, 8 GB RAM, 64–128 GB Premium SSD (P6/P10), Ubuntu 22.04/24.04 LTS, Docker Compose + Nginx + Let's Encrypt |
| **Azure Managed Cloud (PaaS)** | Zero-OS maintenance, auto-scaling, enterprise SLA | Azure Container Apps (internal env for `:3001`–`:3006`, external for `:8000`), Azure Static Web Apps (`frontend/web`), Azure Database for MySQL Flexible Server, Azure Container Registry (ACR), Expo EAS Build (`frontend/mobile`) |

### 10.2 Redis 7 Caching Readiness (`REDIS_ENABLED`)

Momo HRMS is pre-architected to drop in a **Redis 7 (`redis:7-alpine`, ~40 MB RAM)** layer without refactoring core services:

- **Geofence Polygons:** Caches office vertices (`geofence:office:{code}:poly`), cutting geofence latency from ~25ms to ~1ms.
- **Attendance Locks:** Atomic `SET lock:attendance:{empId} NX EX 5` prevents race conditions before touching MySQL.
- **Face Embeddings:** Caches 128D float templates in RAM (~15 KB for 30 users), cutting matching latency from ~45ms to ~15ms.
- **Rate Limiting & Active Sessions:** Persists `@nestjs/throttler` counters and `attendance:active:{empId}` state across restarts, scaling a single `Standard_B2ms` VM to **500+ active employees**.

### 10.3 Storage Sizing (Single-VM 2-Year Projection)

- **Ubuntu OS + System Packages:** 8.0 GB
- **Docker Images & Node/Python Runtimes:** 12.0 GB
- **MySQL 8.0 Databases (25–30 employees × 2 yrs):** 2.5 GB
- **Face Biometric Templates (128D) + Audit Snaps:** ~8.05 GB
- **System Swap (4.0 GB) + Logrotated Logs (4.0 GB):** 8.0 GB
- **Free Operating Buffer / Temp Files:** 25.45 GB
- **Total Recommended Allocation:** **64 GB – 128 GB Premium SSD (P6/P10)**
