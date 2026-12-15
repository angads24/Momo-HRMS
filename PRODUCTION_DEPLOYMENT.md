# Momo HRMS — Production Deployment

**Document Version:** Production Release  
**System Name:** Momo HRMS (Enterprise Attendance, Biometric Face AI, Geofencing & Leave Management Platform)  
**Target Environment:** Microsoft Azure Virtual Machine (Ubuntu 22.04 / 24.04 LTS) + MySQL 8.0

---

## 1. System Architecture on Azure

In a standard production deployment on Azure, Momo HRMS uses:

- **Azure Linux Virtual Machine (Ubuntu 22.04 / 24.04 LTS):** Hosts Nginx, PM2, API Gateway, 5 Node.js microservices, the Python Face AI service, and static Web frontend assets.
- **Azure Database for MySQL Flexible Server (or self-hosted MySQL 8.0 on VM):** Houses the 6 isolated microservice schemas.
- **Azure Network Security Group (NSG):** Exposes only ports `80` (HTTP), `443` (HTTPS), and `22` (SSH) to the public internet. All internal microservices (ports `3001`–`3006`, `8000`) and MySQL (`3306`) remain securely bound to `localhost` (`127.0.0.1`) or the private virtual network.

```
                        Internet (Clients)
                                │
               ┌────────────────┴────────────────┐
               │                                 │
               ▼                                 ▼
   Web Browser (React 19)            Mobile App (Expo / RN)
               │                                 │
               ▼ HTTPS (Port 443)                ▼ HTTPS (Port 443)
┌─────────────────────────────────────────────────────────────┐
│              Azure Virtual Machine (Ubuntu)                 │
│                                                             │
│  ┌───────────────────────────────────────────────────────┐  │
│  │               Nginx (Reverse Proxy)                   │  │
│  └───────────────┬───────────────────────────────┬───────┘  │
│                  │ /                             │ /api/v1  │
│                  ▼                               ▼          │
│         Static Web Portal                   API Gateway     │
│        (frontend/web/dist)                  (Port 8000)     │
│                                                  │          │
│       ┌──────────────┬──────────────────┬────────┴───────┐  │
│       │              │                  │                │  │
│       ▼              ▼                  ▼                ▼  │
│  Auth Service   Employee Svc    Attendance & Leave   Face AI│
│  (Port 3001)    (Port 3004)        (Port 3002)     (Port 3006)
│       │              │                  │                │  │
│  Geofence Svc   Notification Svc        │                │  │
│  (Port 3003)    (Port 3005)             │                │  │
└───────┼──────────────┼──────────────────┼────────────────┼──┘
        │              │                  │                │
        ▼              ▼                  ▼                ▼
┌─────────────────────────────────────────────────────────────┐
│    Azure Database for MySQL Flexible Server (Port 3306)     │
│  - auth_service     - employee_db     - attendance_service  │
│  - geofence_db      - notification_db - face_ai_db          │
└─────────────────────────────────────────────────────────────┘
```

### Microservices Port & Protocol Allocation

| Service Name | Technology / Framework | Internal Port | Access Scope | DB / Datastore |
| :--- | :--- | :--- | :--- | :--- |
| **Nginx Web Server** | Nginx 1.24+ | `80`, `443` | **Public** | Static files (`frontend/web/dist/`) |
| **API Gateway** | NestJS 10 / Express | `8000` | Localhost only | In-Memory / Redis (optional) |
| **Auth Service** | NestJS 10 + Prisma | `3001` | Localhost only | MySQL (`auth_service`) |
| **Attendance & Leave** | NestJS 10 + Prisma | `3002` | Localhost only | MySQL (`attendance_service`) |
| **Geofence Service** | NestJS 10 + Prisma | `3003` | Localhost only | MySQL (`geofence_db`) |
| **Employee Service** | NestJS 10 + Prisma | `3004` | Localhost only | MySQL (`employee_db`) |
| **Notification Service** | NestJS 10 + Prisma | `3005` | Localhost only | MySQL (`notification_db`) |
| **Face AI Service** | Python 3.12 + FastAPI | `3006` | Localhost only | MySQL (`face_ai_db`) / YuNet + SFace |
| **Web Dev (Local)** | Vite 8 + React 19 | `5173` | Localhost only | N/A (Compiled to `dist/` in prod) |
| **Mobile Metro Dev** | Expo 58 / React Native 0.88 | `8081` | Localhost only | N/A (Compiled to APK/AAB/IPA in prod) |

---

## 2. Required Software & Version Matrix

The deployer must install the following runtimes and packages on the Azure server:

| Software | Required Version | Pinned / Engine Spec | Purpose |
| :--- | :--- | :--- | :--- |
| **Operating System** | Ubuntu 22.04 LTS or 24.04 LTS | Linux x86_64 / arm64 | Host VM OS |
| **Node.js** | `v24.x` (Recommended: `24.22.1`) | `.node-version`, `.nvmrc`, `package.json` `engines: >=24.0.0` | Microservices & Web Frontend Build |
| **npm** | `v10.x` or `v11.x` | Bundled with Node 24 | Package manager |
| **Python** | `3.12.9` (`3.10+` supported) | `.python-version`, `backend/face-ai-service/Dockerfile` | Face AI microservice & OpenCV DNN |
| **pip** | `>= 24.0` | Bundled with Python 3.12 | Python package management |
| **MySQL Server** | `8.0+` (or MariaDB `10.5+`) | Azure Database for MySQL Flexible Server | Persistent transactional relational storage |
| **Process Manager** | **PM2** (`v5.x+`) | Global npm package (`pm2`) | Daemonizing, clustering & auto-restart |
| **Web Server / Proxy** | **Nginx** (`1.18+` or `1.24+`) | `sudo apt install nginx` | TLS termination, static asset serving, reverse proxy |
| **SSL Tool** | **Certbot** (`v2.x+`) | `sudo apt install certbot python3-certbot-nginx` | Automatic Let's Encrypt SSL/TLS certificates |
| **Build Essentials** | `gcc`, `g++`, `make`, `curl`, `git`, `psmisc` | Ubuntu APT packages | Compiling native dependencies |
| **Mobile Tools** | **Expo CLI / EAS CLI** (`15.0+`) | `npm install -g eas-cli` (Local dev/build machine) | Building Android APK/AAB and iOS IPA |

---

## 3. Project Directory Structure

```
├── .node-version                   # Pinned Node.js version (24.22.1)
├── .nvmrc                          # NVM version configuration (24.22.1)
├── .python-version                 # Pinned Python version (3.12.9)
├── README.md                       # General architecture documentation
├── AZURE_DEPLOYMENT.md             # Azure Container Apps deployment guide
├── PROJECT_SPECIFICATION.md        # Full-system technical specification
├── start-backend.sh                # Linux local background startup script
├── start-backend.bat               # Windows CMD startup script
├── start-backend.ps1               # Windows PowerShell startup script
│
├── backend/                        # Backend Microservices Ecosystem
│   ├── api-gateway/                # Reverse proxy gateway (Port 8000)
│   │   ├── package.json
│   │   ├── .env.example
│   │   └── src/                    # Route guards, throttling, proxy rules
│   ├── auth-service/               # Authentication & RBAC (Port 3001)
│   │   ├── package.json
│   │   ├── prisma/schema.prisma    # Auth DB Schema (Users, Roles, Sessions)
│   │   ├── prisma/seed.ts          # Seeds Super Admin & initial roles
│   │   └── scripts/generate-secrets.js
│   ├── attendance-service/         # Attendance & Leave Engine (Port 3002)
│   │   ├── package.json
│   │   ├── prisma/schema.prisma    # Attendance, Leave Policies, Ledger & Year-End
│   │   └── src/
│   │       ├── attendance/         # Punch sessions, pauses, auto-checkout cron
│   │       └── leave/              # Accruals, comp-off, year-end rollover engine
│   ├── geofence-service/           # Polygon Geofencing (Port 3003)
│   │   ├── package.json
│   │   ├── prisma/schema.prisma    # Offices, GeofencePolygons, Vertices
│   │   └── prisma/seed.ts          # Seeds default office polygon
│   ├── employee-service/           # Organization & Directory (Port 3004)
│   │   ├── package.json
│   │   ├── prisma/schema.prisma    # Employees, Departments, Designations
│   │   └── prisma/seed.ts          # Seeds baseline department & employee
│   ├── notification-service/       # In-App & SSE Alert Dispatcher (Port 3005)
│   │   ├── package.json
│   │   ├── prisma/schema.prisma    # Notification DB Schema
│   │   └── prisma/seed.ts          # Seeds notification templates
│   └── face-ai-service/            # Autonomous Facial Verification (Port 3006)
│       ├── requirements.txt        # FastAPI, OpenCV, PyMySQL, SQLAlchemy
│       ├── app/main.py             # YuNet/SFace challenge & embeddings
│       ├── prisma/schema.prisma    # FaceProfile & FaceVerificationLog
│       └── seed.py                 # Face DB seeding script
│
└── frontend/                       # Client Applications
    ├── web/                        # Admin, HR & Employee Portal (React 19 + Vite 8)
    │   ├── package.json
    │   ├── vite.config.ts
    │   ├── vercel.json             # SPA route rewrite fallback
    │   └── src/features/           # attendance (10 reports), employees, geofence, hr, leave, notifications
    └── mobile/                     # React Native 0.88 / Expo 58 Mobile Application
        ├── package.json
        ├── app.json                # Expo mobile application configuration
        ├── eas.json                # EAS Build configuration for APK / AAB / IPA
        └── src/                    # Face AI camera, background GPS telemetry & self-service
```

---

## 4. Azure Infrastructure Setup

### 4.1 Azure Virtual Machine Provisioning

Recommended minimum specifications for running the complete ecosystem (6 Node services, 1 Python service, Nginx, and Web build):

- **Size:** `Standard_B2ms` (2 vCPUs, 8 GB RAM)
- **OS:** Ubuntu Server 24.04 LTS (x64) or Ubuntu 22.04 LTS
- **Disk:** 64 GB – 128 GB Premium SSD (P6/P10 OS Disk)

### 4.2 Azure Network Security Group (NSG) Rules

Configure your Azure Network Security Group with the following inbound rules:

| Priority | Name | Port(s) | Protocol | Source | Destination | Action |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| `100` | `Allow-SSH` | `22` | TCP | Admin IP / Corporate VPN | Any | Allow |
| `110` | `Allow-HTTP` | `80` | TCP | Internet (`*`) | Any | Allow |
| `120` | `Allow-HTTPS` | `443` | TCP | Internet (`*`) | Any | Allow |
| `900` | `Deny-Internal-Ports` | `3001-3006`, `8000`, `3306` | TCP | Internet (`*`) | Any | Deny |

### 4.3 Create the 6 Microservice Databases

Run the following SQL script on MySQL 8.0 to create all 6 isolated microservice databases with UTF-8 character encoding:

```sql
CREATE DATABASE IF NOT EXISTS auth_service CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
CREATE DATABASE IF NOT EXISTS employee_db CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
CREATE DATABASE IF NOT EXISTS attendance_service CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
CREATE DATABASE IF NOT EXISTS geofence_db CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
CREATE DATABASE IF NOT EXISTS notification_db CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
CREATE DATABASE IF NOT EXISTS face_ai_db CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- Grant permissions to your application user (e.g., mamouser)
CREATE USER IF NOT EXISTS 'mamouser'@'%' IDENTIFIED BY '<STRONG_MYSQL_PASSWORD>';
GRANT ALL PRIVILEGES ON auth_service.* TO 'mamouser'@'%';
GRANT ALL PRIVILEGES ON employee_db.* TO 'mamouser'@'%';
GRANT ALL PRIVILEGES ON attendance_service.* TO 'mamouser'@'%';
GRANT ALL PRIVILEGES ON geofence_db.* TO 'mamouser'@'%';
GRANT ALL PRIVILEGES ON notification_db.* TO 'mamouser'@'%';
GRANT ALL PRIVILEGES ON face_ai_db.* TO 'mamouser'@'%';
FLUSH PRIVILEGES;
```

---

## 5. Project Setup & Environment Secrets

> [!IMPORTANT]
> Generate strong, unique cryptographic secrets for `JWT_ACCESS_SECRET`, `JWT_REFRESH_SECRET`, `GATEWAY_SHARED_SECRET`, and `FACE_JWT_SECRET` using `node backend/auth-service/scripts/generate-secrets.js` before deploying to production.

### 5.1 API Gateway (`backend/api-gateway/.env`)

```env
PORT=8000
NODE_ENV=production

# Restrict to your production domain(s) in production
CORS_ORIGIN=https://<YOUR_DOMAIN>

# Downstream internal microservices communicating over localhost
AUTH_SERVICE_URL=http://127.0.0.1:3001
ATTENDANCE_SERVICE_URL=http://127.0.0.1:3002
GEOFENCE_SERVICE_URL=http://127.0.0.1:3003
EMPLOYEE_SERVICE_URL=http://127.0.0.1:3004
NOTIFICATION_SERVICE_URL=http://127.0.0.1:3005
FACE_SERVICE_URL=http://127.0.0.1:3006

JWT_ACCESS_SECRET=<JWT_ACCESS_SECRET>
GATEWAY_SHARED_SECRET=<GATEWAY_SHARED_SECRET>
```

### 5.2 Auth Service (`backend/auth-service/.env`)

```env
PORT=3001
NODE_ENV=production
DATABASE_URL="mysql://mamouser:<STRONG_MYSQL_PASSWORD>@127.0.0.1:3306/auth_service"

JWT_ACCESS_SECRET=<JWT_ACCESS_SECRET>
JWT_REFRESH_SECRET=<JWT_REFRESH_SECRET>
JWT_ACCESS_EXPIRES_IN=15m
JWT_REFRESH_EXPIRES_IN=7d

CORS_ORIGINS=*
GATEWAY_SHARED_SECRET=<GATEWAY_SHARED_SECRET>
```

### 5.3 Attendance & Leave Service (`backend/attendance-service/.env`)

```env
PORT=3002
NODE_ENV=production
API_PREFIX=api/v1
CORS_ORIGINS=*

DATABASE_URL="mysql://mamouser:<STRONG_MYSQL_PASSWORD>@127.0.0.1:3306/attendance_service"

# Critical for Production: Disable Dev Auth bypass
ATTENDANCE_DEV_AUTH=false

GATEWAY_EMPLOYEE_ID_HEADER=x-employee-id
GATEWAY_USER_ID_HEADER=x-user-id
GATEWAY_ROLES_HEADER=x-roles
GATEWAY_SHARED_SECRET=<GATEWAY_SHARED_SECRET>
GATEWAY_SHARED_SECRET_HEADER=x-gateway-secret

# Internal microservice-to-microservice communication on localhost
GEOFENCE_SERVICE_URL=http://127.0.0.1:3003/api/v1
GEOFENCE_USE_MOCK=false
EMPLOYEE_SERVICE_URL=http://127.0.0.1:3004/api/v1
EMPLOYEE_USE_MOCK=false
```

### 5.4 Geofence Service (`backend/geofence-service/.env`)

```env
PORT=3003
NODE_ENV=production
API_PREFIX=api/v1
CORS_ORIGINS=*

DATABASE_URL="mysql://mamouser:<STRONG_MYSQL_PASSWORD>@127.0.0.1:3306/geofence_db"

GEOFENCE_DEV_AUTH=false
GATEWAY_SHARED_SECRET=<GATEWAY_SHARED_SECRET>
GATEWAY_SHARED_SECRET_HEADER=x-gateway-secret
GATEWAY_ROLES_HEADER=x-roles
```

### 5.5 Employee Service (`backend/employee-service/.env`)

```env
PORT=3004
NODE_ENV=production
API_PREFIX=api/v1
CORS_ORIGINS=*

DATABASE_URL="mysql://mamouser:<STRONG_MYSQL_PASSWORD>@127.0.0.1:3306/employee_db"

EMPLOYEE_DEV_AUTH=false
GATEWAY_SHARED_SECRET=<GATEWAY_SHARED_SECRET>
GATEWAY_SHARED_SECRET_HEADER=x-gateway-secret
GATEWAY_ROLES_HEADER=x-roles

SMTP_FROM_EMAIL=<SMTP_FROM_EMAIL>
SMTP_FROM_NAME=Momo HRMS
SMTP_HOST=smtp.gmail.com
SMTP_PORT=587
SMTP_SECURE=false
SMTP_USER=<SMTP_USER>
SMTP_PASSWORD=<SMTP_APP_PASSWORD>
```

### 5.6 Notification Service (`backend/notification-service/.env`)

```env
PORT=3005
NODE_ENV=production
API_PREFIX=api/v1
CORS_ORIGIN=*

DATABASE_URL="mysql://mamouser:<STRONG_MYSQL_PASSWORD>@127.0.0.1:3306/notification_db"
GATEWAY_SHARED_SECRET=<GATEWAY_SHARED_SECRET>
```

### 5.7 Face AI Service (`backend/face-ai-service/.env`)

```env
PORT=3006
HOST=127.0.0.1
ENVIRONMENT=production
API_PREFIX=/api/v1

# Note Python SQLAlchemy connection string format: mysql+pymysql://
DATABASE_URL="mysql+pymysql://mamouser:<STRONG_MYSQL_PASSWORD>@127.0.0.1:3306/face_ai_db"

FACE_SIMILARITY_THRESHOLD=0.60
LIVENESS_CONFIDENCE_THRESHOLD=0.80
CHALLENGE_TIMEOUT_SECONDS=30
VERIFICATION_TOKEN_TTL_SECONDS=300

GATEWAY_SHARED_SECRET=<GATEWAY_SHARED_SECRET>
FACE_JWT_SECRET=<FACE_JWT_SECRET>
```

---

## 6. Database Migration & Seeding

Deploy Prisma schemas and run database seeders to populate initial system roles, default geofences, and administrator accounts.

### Step 6.1: Deploy Schemas to MySQL

```bash
# Auth Service
(cd backend/auth-service && npx prisma db push --accept-data-loss)

# Employee Service
(cd backend/employee-service && npx prisma db push --accept-data-loss)

# Attendance & Leave Service
(cd backend/attendance-service && npx prisma db push --accept-data-loss)

# Geofence Service
(cd backend/geofence-service && npx prisma db push --accept-data-loss)

# Notification Service
(cd backend/notification-service && npx prisma db push --accept-data-loss)

# Face AI Service
(cd backend/face-ai-service && npx prisma db push --accept-data-loss)
```

### Step 6.2: Seed Initial Data

```bash
# 1. Seed Auth Roles & Super Admin
(cd backend/auth-service && npm run prisma:seed)

# 2. Seed Departments, Designations & Baseline Employee
(cd backend/employee-service && npm run prisma:seed)

# 3. Seed Default Office & Geofence Polygon
(cd backend/geofence-service && npm run prisma:seed)

# 4. Seed Notification Templates
(cd backend/notification-service && npm run prisma:seed)

# 5. Seed Face AI Models & Records
(cd backend/face-ai-service && ./venv/bin/python seed.py)
```

---

## 7. Service-by-Service Build & Run Commands

### 7.1 Master One-Command Build Script for Azure

```bash
echo "=== Building All Momo HRMS Services on Azure ==="

# 1. Build all Node.js backend microservices
for s in auth-service employee-service attendance-service geofence-service notification-service api-gateway; do
  echo "--> Building $s..."
  (
    cd "backend/$s"
    npm install --include=dev
    (npx prisma generate 2>/dev/null || true)
    npm run build
    # Handle entrypoint path resolution
    if [ -f "dist/src/main.js" ] && [ ! -f "dist/main.js" ]; then
      cp dist/src/main.js dist/main.js 2>/dev/null || true
    fi
  )
done

# 2. Build Python Face AI Service
echo "--> Setting up Python Face AI virtualenv..."
(
  cd backend/face-ai-service
  python3.12 -m venv venv
  ./venv/bin/pip install --upgrade pip
  ./venv/bin/pip install --no-cache-dir -r requirements.txt
)

# 3. Build Web Frontend Portal
echo "--> Compiling React 19 Web Frontend..."
(
  cd frontend/web
  npm install
  npm run build
)

echo "=== All services built successfully! ==="
```

### 7.2 Individual Service Reference

| Service | Directory | Port | Build Commands | Production Run Command |
| :--- | :--- | :--- | :--- | :--- |
| **API Gateway** | `backend/api-gateway` | `8000` | `npm install && npm run build` | `npm run start:prod` |
| **Auth Service** | `backend/auth-service` | `3001` | `npm install && npx prisma generate && npm run build` | `npm run start` |
| **Attendance & Leave** | `backend/attendance-service` | `3002` | `npm install && npx prisma generate && npm run build` | `npm run start` |
| **Geofence Service** | `backend/geofence-service` | `3003` | `npm install && npx prisma generate && npm run build` | `npm run start` |
| **Employee Service** | `backend/employee-service` | `3004` | `npm install && npx prisma generate && npm run build` | `npm run start` |
| **Notification Service** | `backend/notification-service` | `3005` | `npm install && npx prisma generate && npm run build` | `npm run start` |
| **Face AI Service** | `backend/face-ai-service` | `3006` | `python3.12 -m venv venv && ./venv/bin/pip install -r requirements.txt` | `./venv/bin/uvicorn app.main:app --host 127.0.0.1 --port 3006 --workers 2` |
| **Web Portal** | `frontend/web` | `443` (Nginx) | `npm install && npm run build` | Served statically from `frontend/web/dist/` |
| **Mobile App** | `frontend/mobile` | N/A | `eas build --platform android --profile production` | Distributed via APK / Play Store / App Store |

---

## 8. Process Management (PM2) & Nginx Reverse Proxy

### 8.1 Launching All Services with PM2

```bash
pm2 start backend/auth-service/dist/main.js --name hrms-auth
pm2 start backend/employee-service/dist/main.js --name hrms-employee
pm2 start backend/geofence-service/dist/main.js --name hrms-geofence
pm2 start backend/attendance-service/dist/main.js --name hrms-attendance
pm2 start backend/notification-service/dist/main.js --name hrms-notification
pm2 start backend/api-gateway/dist/main.js --name hrms-gateway
pm2 start "backend/face-ai-service/venv/bin/uvicorn app.main:app --host 127.0.0.1 --port 3006 --workers 2" --name hrms-face-ai --cwd backend/face-ai-service

pm2 save
pm2 startup
```

### 8.2 Nginx Site Configuration (`/etc/nginx/sites-available/momo-hrms`)

```nginx
server {
    listen 80;
    server_name <YOUR_DOMAIN>;

    root /var/www/momo-hrms/frontend/web/dist;
    index index.html;

    # API Gateway Reverse Proxy (REST + SSE)
    location /api/v1 {
        proxy_pass http://127.0.0.1:8000;
        proxy_http_version 1.1;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_buffering off;
        proxy_read_timeout 3600s;
    }

    # React SPA Fallback
    location / {
        try_files $uri $uri/ /index.html;
    }
}
```

Enable the site and provision automatic Let's Encrypt TLS certificates:

```bash
sudo ln -s /etc/nginx/sites-available/momo-hrms /etc/nginx/sites-enabled/
sudo nginx -t && sudo systemctl reload nginx
sudo certbot --nginx -d <YOUR_DOMAIN>
```
