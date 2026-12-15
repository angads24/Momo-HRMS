# Momo HRMS — Azure Deployment Guide

This guide covers deploying **Momo HRMS** (6 backend microservices, API Gateway, React Web Portal, and Expo Mobile App config) to **Microsoft Azure** using managed, production-ready services.

---

## 1. Recommended Azure Architecture

| Component | Azure Service | Ingress / Access | Port |
| :--- | :--- | :--- | :--- |
| **Web Portal (`frontend/web`)** | **Azure Static Web Apps** (Standard/Free) | Public HTTPS | `443` |
| **API Gateway (`backend/api-gateway`)** | **Azure Container Apps** | External HTTPS (`*.azurecontainerapps.io`) | `8000` |
| **Auth Service (`backend/auth-service`)** | **Azure Container Apps** | Internal (VNet / Env only) | `3001` |
| **Attendance Service (`backend/attendance-service`)** | **Azure Container Apps** | Internal (VNet / Env only) | `3002` |
| **Geofence Service (`backend/geofence-service`)** | **Azure Container Apps** | Internal (VNet / Env only) | `3003` |
| **Employee Service (`backend/employee-service`)** | **Azure Container Apps** | Internal (VNet / Env only) | `3004` |
| **Notification Service (`backend/notification-service`)** | **Azure Container Apps** | Internal (VNet / Env only) | `3005` |
| **Face AI Service (`backend/face-ai-service`)** | **Azure Container Apps** | Internal (VNet / Env only) | `3006` |
| **MySQL Databases (6 schemas)** | **Azure Database for MySQL – Flexible Server** | Private / Firewall | `3306` |
| **Container Images** | **Azure Container Registry (ACR)** | Managed Identity / Pull | — |
| **Secrets (Optional / Recommended)** | **Azure Key Vault** | Managed Identity | — |
| **Mobile App (`frontend/mobile`)** | **Expo EAS Build** | Points to API Gateway HTTPS URL | — |

> [!IMPORTANT]
> Only **API Gateway** (`8000`) and **Azure Static Web Apps** should have external/public ingress. All 6 downstream microservices must use **internal ingress** inside the Azure Container Apps Environment so callers cannot bypass gateway authentication or `x-gateway-secret` verification.

---

## 2. Prerequisites & Repository Notes

### Tools Required
- [Azure CLI (`az`)](https://learn.microsoft.com/en-us/cli/azure/install-azure-cli) (`az extension add --name containerapp`)
- [Azure Static Web Apps CLI (`swa`)](https://azure.github.io/static-web-apps-cli/) or GitHub Actions
- Node.js `24.x` (for `frontend/web` — see `.node-version`: `24.22.1`)

### Important Repo-Specific Notes Before Building
1. **Missing Dockerfiles**: `backend/auth-service`, `backend/attendance-service`, `backend/employee-service`, `backend/geofence-service`, and `backend/face-ai-service` already include a `Dockerfile`. `backend/api-gateway` and `backend/notification-service` do **not** yet have a `Dockerfile` — create them using the templates in Section 4.
2. **Node.js Version in Dockerfiles**: Existing service Dockerfiles use `node:20-alpine`, whereas `package.json` specifies `"engines": { "node": ">=24.0.0" }`. Update `FROM node:20-alpine` to `FROM node:24-alpine` if you want strict parity with `.node-version`.
3. **Face AI Env Var Name**: `backend/api-gateway/src/config/configuration.ts` reads `FACE_SERVICE_URL` (not `FACE_AI_SERVICE_URL`).
4. **Face AI DB Driver**: `backend/face-ai-service` uses SQLAlchemy + PyMySQL, so its `DATABASE_URL` must start with `mysql+pymysql://`, whereas all NestJS Prisma services use `mysql://`.
5. **Disable Dev Auth Flags**: Set `ATTENDANCE_DEV_AUTH=false`, `EMPLOYEE_DEV_AUTH=false`, and `GEOFENCE_DEV_AUTH=false` in production so services enforce `GATEWAY_SHARED_SECRET`.

---

## 3. Provision Core Azure Infrastructure

Set your shell variables first (adjust region and names as needed):

```bash
LOCATION="centralindia"
RG="rg-momo-hrms-prod"
ACR_NAME="acrmomohrmsprod"          # Must be globally unique, alphanumeric only
ENV_NAME="cae-momo-hrms-prod"
MYSQL_SERVER="mysql-momo-hrms-prod" # Must be globally unique
MYSQL_ADMIN="hrmsadmin"
MYSQL_PASS="<STRONG_MYSQL_PASSWORD>"
```

### 3.1 Resource Group & Azure Container Registry

```bash
az login
az group create --name $RG --location $LOCATION

az acr create \
  --resource-group $RG \
  --name $ACR_NAME \
  --sku Basic \
  --admin-enabled true
```

### 3.2 Azure Database for MySQL – Flexible Server

Create one Flexible Server and host the 6 microservice databases on it:

```bash
az mysql flexible-server create \
  --resource-group $RG \
  --name $MYSQL_SERVER \
  --location $LOCATION \
  --admin-user $MYSQL_ADMIN \
  --admin-password "$MYSQL_PASS" \
  --sku-name Standard_B2s \
  --tier Burstable \
  --version 8.0.21 \
  --storage-size 32 \
  --public-access 0.0.0.0
```

> [!NOTE]
> `--public-access 0.0.0.0` enables **"Allow public access from any Azure service within Azure to this server"**. For stricter network isolation, deploy Container Apps into a custom VNet and use Private Access / Private Link for MySQL.

Create the 6 databases:

```bash
for DB in auth_service attendance_service geofence_db employee_db notification_db face_ai_db; do
  az mysql flexible-server db create \
    --resource-group $RG \
    --server-name $MYSQL_SERVER \
    --database-name $DB
done
```

> [!TIP]
> Azure MySQL Flexible Server enforces TLS (`require_secure_transport=ON`) by default. Append `?sslaccept=strict` (or `?ssl=true`) for Prisma `mysql://` URLs if needed, or configure DigiCert Global Root G2 CA if your client requires explicit cert verification. For `face-ai-service` (`mysql+pymysql://`), if TLS is enforced, pass `?ssl_ca=/etc/ssl/certs/ca-certificates.crt` or disable `require_secure_transport` only inside a private VNet.

### 3.3 Azure Container Apps Environment

```bash
az containerapp env create \
  --name $ENV_NAME \
  --resource-group $RG \
  --location $LOCATION
```

---

## 4. Add Missing Dockerfiles & Build All Images in ACR

### 4.1 Create `backend/api-gateway/Dockerfile`

```dockerfile
FROM node:24-alpine AS builder
WORKDIR /app
COPY package*.json ./
RUN npm ci
COPY . .
RUN npm run build

FROM node:24-alpine AS production
WORKDIR /app
ENV NODE_ENV=production
COPY package*.json ./
RUN npm ci --omit=dev
COPY --from=builder /app/dist ./dist
EXPOSE 8000
CMD ["node", "dist/main.js"]
```

### 4.2 Create `backend/notification-service/Dockerfile`

```dockerfile
FROM node:24-alpine AS builder
WORKDIR /app
COPY package*.json ./
COPY prisma ./prisma
RUN npm ci
COPY . .
RUN npx prisma generate
RUN npm run build

FROM node:24-alpine AS production
WORKDIR /app
ENV NODE_ENV=production
COPY package*.json ./
COPY prisma ./prisma
RUN npm ci --omit=dev
RUN npx prisma generate
COPY --from=builder /app/dist ./dist
EXPOSE 3005
CMD ["node", "dist/main.js"]
```

> [!NOTE]
> Verify whether `npm run build` outputs `dist/main.js` or `dist/src/main.js` in each service. If a service compiles to `dist/src/main.js`, update its `CMD` accordingly.

### 4.3 Build & Push All 7 Images via ACR

```bash
for SVC in api-gateway auth-service attendance-service employee-service geofence-service notification-service face-ai-service; do
  az acr build \
    --registry $ACR_NAME \
    --image "hrms/${SVC}:latest" \
    --file "backend/${SVC}/Dockerfile" \
    "backend/${SVC}"
done
```

---

## 5. Run Database Migrations & Initial Seed

Before starting the Container Apps, push/migrate the Prisma schemas and seed initial roles/admin user from a machine (or CI runner) that can reach MySQL (temporarily add your IP to the MySQL firewall if running from local):

```bash
MYSQL_HOST="${MYSQL_SERVER}.mysql.database.azure.com"
BASE_MYSQL="mysql://${MYSQL_ADMIN}:${MYSQL_PASS}@${MYSQL_HOST}:3306"

# Push/deploy schemas for NestJS services
DATABASE_URL="${BASE_MYSQL}/auth_service" npx --prefix backend/auth-service prisma migrate deploy --schema backend/auth-service/prisma/schema.prisma
DATABASE_URL="${BASE_MYSQL}/attendance_service" npx --prefix backend/attendance-service prisma migrate deploy --schema backend/attendance-service/prisma/schema.prisma
DATABASE_URL="${BASE_MYSQL}/geofence_db" npx --prefix backend/geofence-service prisma migrate deploy --schema backend/geofence-service/prisma/schema.prisma
DATABASE_URL="${BASE_MYSQL}/employee_db" npx --prefix backend/employee-service prisma migrate deploy --schema backend/employee-service/prisma/schema.prisma
DATABASE_URL="${BASE_MYSQL}/notification_db" npx --prefix backend/notification-service prisma migrate deploy --schema backend/notification-service/prisma/schema.prisma

# Face AI schema (uses Prisma schema in backend/face-ai-service/prisma/schema.prisma)
DATABASE_URL="${BASE_MYSQL}/face_ai_db" npx --prefix backend/auth-service prisma db push --schema backend/face-ai-service/prisma/schema.prisma --skip-generate

# Seed initial data (run once)
DATABASE_URL="${BASE_MYSQL}/auth_service" npm --prefix backend/auth-service run prisma:seed
DATABASE_URL="${BASE_MYSQL}/employee_db" npm --prefix backend/employee-service run prisma:seed
DATABASE_URL="${BASE_MYSQL}/geofence_db" npm --prefix backend/geofence-service run prisma:seed
DATABASE_URL="${BASE_MYSQL}/notification_db" npm --prefix backend/notification-service run prisma:seed
```

---

## 6. Generate Production Secrets

Generate cryptographically random secrets (at least 32 characters each; `JWT_ACCESS_SECRET` and `JWT_REFRESH_SECRET` **must** be different, otherwise `auth-service/src/config/validate-env.ts` will refuse to start):

```bash
JWT_ACCESS_SECRET=$(openssl rand -hex 32)
JWT_REFRESH_SECRET=$(openssl rand -hex 32)
GATEWAY_SHARED_SECRET=$(openssl rand -hex 32)
FACE_JWT_SECRET=$(openssl rand -hex 32)
```

---

## 7. Deploy Backend Microservices to Azure Container Apps

Retrieve ACR credentials for deployment:

```bash
ACR_SERVER="${ACR_NAME}.azurecr.io"
ACR_USER=$(az acr credential show --name $ACR_NAME --query username -o tsv)
ACR_PASS=$(az acr credential show --name $ACR_NAME --query "passwords[0].value" -o tsv)
```

### 7.1 Deploy Internal Microservices (`--ingress internal`)

Inside the same Container Apps Environment, internal apps are reachable by their app name on port 80/443 via `http://<app-name>` (Container Apps routes `http://<app-name>` to `--target-port`).

1. **Auth Service** (`auth-service`, target port `3001`):
   ```bash
   az containerapp create \
     --name auth-service \
     --resource-group $RG \
     --environment $ENV_NAME \
     --image "${ACR_SERVER}/hrms/auth-service:latest" \
     --registry-server $ACR_SERVER --registry-username $ACR_USER --registry-password "$ACR_PASS" \
     --target-port 3001 --ingress internal \
     --min-replicas 1 --max-replicas 3 \
     --secrets jwt-access="$JWT_ACCESS_SECRET" jwt-refresh="$JWT_REFRESH_SECRET" db-url="${BASE_MYSQL}/auth_service" \
     --env-vars \
       NODE_ENV=production PORT=3001 API_PREFIX=api/v1 \
       ACCESS_TOKEN_EXPIRATION=15m REFRESH_TOKEN_EXPIRATION=7d \
       LOGIN_THROTTLE_TTL=60 LOGIN_THROTTLE_LIMIT=5 \
       CORS_ORIGINS="https://<YOUR_STATIC_WEB_APP_DOMAIN>" \
       JWT_ACCESS_SECRET=secretref:jwt-access \
       JWT_REFRESH_SECRET=secretref:jwt-refresh \
       DATABASE_URL=secretref:db-url
   ```

2. **Geofence Service** (`geofence-service`, target port `3003`):
   ```bash
   az containerapp create \
     --name geofence-service \
     --resource-group $RG \
     --environment $ENV_NAME \
     --image "${ACR_SERVER}/hrms/geofence-service:latest" \
     --registry-server $ACR_SERVER --registry-username $ACR_USER --registry-password "$ACR_PASS" \
     --target-port 3003 --ingress internal \
     --min-replicas 1 --max-replicas 3 \
     --secrets gw-secret="$GATEWAY_SHARED_SECRET" db-url="${BASE_MYSQL}/geofence_db" \
     --env-vars \
       NODE_ENV=production PORT=3003 API_PREFIX=api/v1 \
       GEOFENCE_DEV_AUTH=false \
       GATEWAY_SHARED_SECRET_HEADER=x-gateway-secret \
       GATEWAY_ROLES_HEADER=x-roles \
       GATEWAY_SHARED_SECRET=secretref:gw-secret \
       DATABASE_URL=secretref:db-url
   ```

3. **Employee Service** (`employee-service`, target port `3004`):
   ```bash
   az containerapp create \
     --name employee-service \
     --resource-group $RG \
     --environment $ENV_NAME \
     --image "${ACR_SERVER}/hrms/employee-service:latest" \
     --registry-server $ACR_SERVER --registry-username $ACR_USER --registry-password "$ACR_PASS" \
     --target-port 3004 --ingress internal \
     --min-replicas 1 --max-replicas 3 \
     --secrets gw-secret="$GATEWAY_SHARED_SECRET" db-url="${BASE_MYSQL}/employee_db" \
     --env-vars \
       NODE_ENV=production PORT=3004 API_PREFIX=api/v1 \
       EMPLOYEE_DEV_AUTH=false \
       GATEWAY_SHARED_SECRET_HEADER=x-gateway-secret \
       GATEWAY_ROLES_HEADER=x-roles \
       GATEWAY_SHARED_SECRET=secretref:gw-secret \
       DATABASE_URL=secretref:db-url
   ```

4. **Attendance Service** (`attendance-service`, target port `3002`):
   > [!IMPORTANT]
   > `attendance-service` runs an auto-checkout cron (`AUTO_CHECKOUT_CRON=*/1 * * * *`). Keep `--min-replicas 1 --max-replicas 1` (or implement distributed locking with Azure Cache for Redis) to prevent duplicate cron executions across replicas.

   ```bash
   az containerapp create \
     --name attendance-service \
     --resource-group $RG \
     --environment $ENV_NAME \
     --image "${ACR_SERVER}/hrms/attendance-service:latest" \
     --registry-server $ACR_SERVER --registry-username $ACR_USER --registry-password "$ACR_PASS" \
     --target-port 3002 --ingress internal \
     --min-replicas 1 --max-replicas 1 \
     --secrets gw-secret="$GATEWAY_SHARED_SECRET" db-url="${BASE_MYSQL}/attendance_service" \
     --env-vars \
       NODE_ENV=production PORT=3002 API_PREFIX=api/v1 \
       ATTENDANCE_DEV_AUTH=false \
       GATEWAY_EMPLOYEE_ID_HEADER=x-employee-id \
       GATEWAY_USER_ID_HEADER=x-user-id \
       GATEWAY_ROLES_HEADER=x-roles \
       GATEWAY_SHARED_SECRET_HEADER=x-gateway-secret \
       GEOFENCE_SERVICE_URL="http://geofence-service/api/v1" GEOFENCE_USE_MOCK=false \
       EMPLOYEE_SERVICE_URL="http://employee-service/api/v1" EMPLOYEE_USE_MOCK=false \
       GATEWAY_SHARED_SECRET=secretref:gw-secret \
       DATABASE_URL=secretref:db-url
   ```

5. **Notification Service** (`notification-service`, target port `3005`):
   ```bash
   az containerapp create \
     --name notification-service \
     --resource-group $RG \
     --environment $ENV_NAME \
     --image "${ACR_SERVER}/hrms/notification-service:latest" \
     --registry-server $ACR_SERVER --registry-username $ACR_USER --registry-password "$ACR_PASS" \
     --target-port 3005 --ingress internal \
     --min-replicas 1 --max-replicas 2 \
     --secrets db-url="${BASE_MYSQL}/notification_db" \
     --env-vars \
       NODE_ENV=production PORT=3005 API_PREFIX=api/v1 \
       DATABASE_URL=secretref:db-url
   ```

6. **Face AI Service** (`face-ai-service`, target port `3006`):
   ```bash
   FACE_DB_URL="mysql+pymysql://${MYSQL_ADMIN}:${MYSQL_PASS}@${MYSQL_HOST}:3306/face_ai_db"

   az containerapp create \
     --name face-ai-service \
     --resource-group $RG \
     --environment $ENV_NAME \
     --image "${ACR_SERVER}/hrms/face-ai-service:latest" \
     --registry-server $ACR_SERVER --registry-username $ACR_USER --registry-password "$ACR_PASS" \
     --target-port 3006 --ingress internal \
     --cpu 1.0 --memory 2.0Gi \
     --min-replicas 1 --max-replicas 3 \
     --secrets gw-secret="$GATEWAY_SHARED_SECRET" face-secret="$FACE_JWT_SECRET" db-url="$FACE_DB_URL" \
     --env-vars \
       ENVIRONMENT=production PORT=3006 HOST=0.0.0.0 API_PREFIX=/api/v1 \
       FACE_SIMILARITY_THRESHOLD=0.70 LIVENESS_CONFIDENCE_THRESHOLD=0.80 \
       CHALLENGE_TIMEOUT_SECONDS=30 VERIFICATION_TOKEN_TTL_SECONDS=300 \
       GATEWAY_SHARED_SECRET=secretref:gw-secret \
       FACE_JWT_SECRET=secretref:face-secret \
       DATABASE_URL=secretref:db-url
   ```

### 7.2 Deploy API Gateway (`--ingress external`)

```bash
az containerapp create \
  --name api-gateway \
  --resource-group $RG \
  --environment $ENV_NAME \
  --image "${ACR_SERVER}/hrms/api-gateway:latest" \
  --registry-server $ACR_SERVER --registry-username $ACR_USER --registry-password "$ACR_PASS" \
  --target-port 8000 --ingress external \
  --min-replicas 1 --max-replicas 5 \
  --secrets jwt-access="$JWT_ACCESS_SECRET" gw-secret="$GATEWAY_SHARED_SECRET" \
  --env-vars \
    NODE_ENV=production PORT=8000 \
    CORS_ORIGIN="https://<YOUR_STATIC_WEB_APP_DOMAIN>" \
    AUTH_SERVICE_URL="http://auth-service" \
    ATTENDANCE_SERVICE_URL="http://attendance-service" \
    GEOFENCE_SERVICE_URL="http://geofence-service" \
    EMPLOYEE_SERVICE_URL="http://employee-service" \
    NOTIFICATION_SERVICE_URL="http://notification-service" \
    FACE_SERVICE_URL="http://face-ai-service" \
    JWT_ACCESS_SECRET=secretref:jwt-access \
    GATEWAY_SHARED_SECRET=secretref:gw-secret
```

Fetch the public Gateway URL:

```bash
GATEWAY_FQDN=$(az containerapp show --name api-gateway --resource-group $RG --query properties.configuration.ingress.fqdn -o tsv)
echo "API Gateway URL: https://${GATEWAY_FQDN}"
```

---

## 8. Deploy Web Portal (`frontend/web`) to Azure Static Web Apps

### 8.1 Add SPA Fallback Config (`frontend/web/public/staticwebapp.config.json`)

To match `frontend/web/vercel.json` and ensure React Router routes (`/admin`, `/hr`, `/portal`, `/login`) do not return 404 on refresh, add `frontend/web/public/staticwebapp.config.json`:

```json
{
  "navigationFallback": {
    "rewrite": "/index.html",
    "exclude": ["/assets/*", "/*.ico", "/*.png", "/*.svg"]
  }
}
```

### 8.2 Build & Deploy

```bash
cd frontend/web
npm ci
VITE_GATEWAY_URL="https://${GATEWAY_FQDN}/api/v1" npm run build

# Deploy with Azure Static Web Apps CLI
npx @azure/static-web-apps-cli deploy ./dist \
  --deployment-token "<SWA_DEPLOYMENT_TOKEN>" \
  --env production
```

After deployment, update `CORS_ORIGIN` on `api-gateway` and `CORS_ORIGINS` on `auth-service` with your exact `https://<app>.azurestaticapps.net` (or custom domain) URL.

---

## 9. Configure Mobile App (`frontend/mobile`)

Update the `production` profile in `frontend/mobile/eas.json` to point to the Azure API Gateway HTTPS endpoint:

```json
"production": {
  "android": {
    "buildType": "app-bundle"
  },
  "env": {
    "EXPO_PUBLIC_API_URL": "https://<GATEWAY_FQDN>/api/v1",
    "EXPO_PUBLIC_USE_GATEWAY": "true"
  }
}
```

Then build with EAS:

```bash
cd frontend/mobile
eas build --platform android --profile production
```

---

## 10. Post-Deployment Verification & Production Checklist

1. **Gateway & Downstream Health**:
   ```bash
   curl -s https://${GATEWAY_FQDN}/health
   ```
   Verify all 6 downstream services report healthy.
2. **Checklist**:
   - [ ] `ATTENDANCE_DEV_AUTH`, `EMPLOYEE_DEV_AUTH`, and `GEOFENCE_DEV_AUTH` are all `false`.
   - [ ] `JWT_ACCESS_SECRET`, `JWT_REFRESH_SECRET`, `GATEWAY_SHARED_SECRET`, and `FACE_JWT_SECRET` are unique 32+ byte random secrets stored as Container App secrets (or Key Vault references).
   - [ ] Only `api-gateway` has `--ingress external`; all 6 microservices have `--ingress internal`.
   - [ ] `CORS_ORIGIN` / `CORS_ORIGINS` are locked down to your production Static Web App / custom domain (not `*`).
   - [ ] `BOOTSTRAP_SUPER_ADMIN_*` credentials are rotated or removed after initial admin verification.
   - [ ] Azure MySQL automated backups and geo-redundancy are enabled for production data.
   - [ ] Log Analytics / Application Insights is enabled on the Container Apps Environment for centralized log monitoring.
