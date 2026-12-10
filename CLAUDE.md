# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project

Full-stack luxury chauffeur / car-rental booking platform. One FastAPI backend serves three surfaces: a public marketing + booking site, a customer portal, and an MFA-protected admin operations console.

> **Naming:** the product is **KGR Travels** everywhere user-facing (`APP_NAME`, README, docs, UI). Internal identifiers still use the legacy `aurelia_` prefix — DB roles (`aurelia_owner`, `aurelia_app`), the database (`aurelia_db`), cookie names (`aurelia_access`, `aurelia_refresh`, `aurelia_csrf`, …), the API service string (`aurelia-api`), loggers (`aurelia.*`), and Docker container/volume names. These are not brand text; leave them unless a rename is explicitly requested (it touches the live DB roles, active session cookies, `docker-compose.yml`, `scripts/`, and `frontend/src/lib/api.ts` together).

## Repository layout

- `backend/` — FastAPI + SQLAlchemy 2.0 async API (the whole domain lives here).
- `frontend/` — React 19 + Vite SPA; the entire front-end. `src/App.tsx` serves the public site, the customer portal, and the admin console (mounted at the `/admin` route, lazy-loaded). See "Frontend structure" below.
- `nginx/`, `scripts/`, `docs/`, `docker-compose.yml` — deployment and ops.

## Commands

This is a Windows (win32) machine; the shell is PowerShell. The README's commands use POSIX venv paths (`.venv/bin/...`) — on Windows use `.venv\Scripts\...`.

### Backend (`cd backend`)
```powershell
python -m venv .venv
.venv\Scripts\pip install -r requirements.txt
.venv\Scripts\alembic upgrade head          # migrations (run as DB owner role)
.venv\Scripts\python -m app.db.seed          # seed reference data + bootstrap admin
.venv\Scripts\uvicorn app.main:app --host 127.0.0.1 --port 8000 --reload
```
Tests and security scan:
```powershell
.venv\Scripts\pytest -v tests\test_security_and_workflows.py
.venv\Scripts\pytest tests\test_security_and_workflows.py::test_security_headers_and_cors   # single test
.venv\Scripts\bandit -r app -ll -ii
```
Pytest config is in `backend/pyproject.toml` (`asyncio_mode = "auto"`, `pythonpath = ["."]`). **Tests run against the live configured database via an in-process ASGI client (`httpx.ASGITransport`), not an isolated test DB** — Postgres must be running and migrated, and the test fixtures call `rate_limiter.reset()` / `engine.dispose()` between tests. There is a second suite, `tests/test_kgr_and_attack_vectors.py`.

### Frontend (`cd frontend`)
```powershell
npm install
npm run dev        # Vite dev server on 127.0.0.1:5173, proxies /api and /uploads to :8000
npm run build      # tsc -b && vite build
```
The admin console is the `/admin` route of this same SPA (http://127.0.0.1:5173/admin), lazy-loaded — there is no separate admin build or app.

### Database (Docker)
```powershell
docker compose up -d postgres
```
Postgres listens on host port **5433** by default (`POSTGRES_PORT`), not 5432. `scripts/init-db.sh` runs on first container init and creates the least-privilege app role (see below).

## Architecture — things that span multiple files

### Two-role database separation (important, easy to get wrong)
Migrations and runtime use **different Postgres roles and drivers**, resolved in `app/core/config.py`:
- **`aurelia_owner`** (psycopg2, sync) — owns tables, runs Alembic. `alembic/env.py` uses `settings.sync_migration_url`.
- **`aurelia_app`** (asyncpg, async) — runtime role with only `SELECT/INSERT/UPDATE/DELETE`, no DDL. `app/db/session.py` uses `settings.async_database_url`.

So the app **cannot create or alter tables** — all schema changes must go through an Alembic migration run as the owner. `scripts/init-db.sh` + `docker-compose.yml` set up this privilege split.

### Request pipeline (`app/main.py`)
Every `/api/**` request passes through, in order: `SecurityHeadersMiddleware` (CSP, HSTS, etc.), `RequestSizeAndRateMiddleware` (payload cap — 1 MiB, 6 MiB for image uploads — plus per-IP rate limit), then CORS. All five routers are mounted under `/api/v1` with a **global `require_csrf` dependency**, so every mutating request (POST/PUT/PATCH/DELETE) must send a matching `X-CSRF-Token` header + `aurelia_csrf` cookie. `/uploads/{filename}` is served by the app itself and only matches the strict `^[a-f0-9]{32}\.webp$` pattern.

### Auth model (`app/api/v1/auth.py`, `app/core/security.py`, `app/api/deps.py`)
- **Cookie-based JWT**, not bearer tokens. Access + refresh tokens are httpOnly cookies (`aurelia_access`, `aurelia_refresh`); the CSRF token is a readable cookie. The frontend `src/lib/api.ts` reads the CSRF cookie, attaches the header, and transparently retries once via `/auth/refresh` on a 401.
- **Refresh rotation with reuse detection**: sessions are grouped by `token_family` (`UserSession` model); refresh tokens are stored hashed.
- **Admin MFA is mandatory**: admins/super-admins cannot complete `/auth/login` directly — they get an `mfa_pending` cookie and must call `/auth/mfa-verify` (TOTP via PyOTP; secret stored Fernet-encrypted with `MFA_ENCRYPTION_KEY`). The resulting access token carries `mfa_verified`, which `require_admin` enforces.
- **Sensitive admin actions** additionally require a short-lived re-auth token via `/auth/admin-reauth` → enforced by `require_admin_reauth` (frontend `components/admin/ReauthModal.tsx`).
- **Dev backdoor flag**: when `ADMIN_AUTH_REQUIRED=false`, `_resolve_direct_admin` in `deps.py` grants admin access by picking the first active super-admin **with no authentication at all**. This must stay `true` in any shared/production environment (tests force it `true` via `conftest.py`).

### Dependency ladder (`app/api/deps.py`)
`get_optional_user` → `get_current_user` → `require_customer` → `require_admin` (needs `mfa_verified`) → `require_super_admin` / `require_admin_reauth`. Use these as FastAPI dependencies to gate endpoints rather than re-checking roles inline.

### Pricing is authoritative server-side (`app/services/pricing.py`)
Quotes are **always** recomputed from DB rates in `compute_authoritative_quote` using the vehicle, `PricingRule`, and `Destination` — never trusted from the client. The same module holds `ALLOWED_STATUS_TRANSITIONS`, the booking status state machine (pending → confirmed → assigned → in_progress → completed, with cancel/reject branches); enforce transitions through it.

### Rate limiting (`app/core/rate_limit.py`)
Single `rate_limiter` singleton, sliding-window. Uses Redis when `REDIS_URL` is set, otherwise an in-memory per-process dict (fine for one worker; **not shared across the 2 uvicorn workers** in the Docker `CMD`, so Redis is needed for correct limits in production).

### Models (`app/models/`)
`user.py` (User, UserSession, VerificationToken), `fleet.py` (Vehicle, Driver, Destination, PricingRule), `booking.py` (Booking, BookingStatusHistory, Review), `ops.py` (SiteSetting, Notification, AuditLog, EmailLog). All are re-exported from `app/models/__init__.py` — import from there. Admin actions are recorded via `app/services/audit.py` (`log_audit`), and audit entries are committed even on failed-login paths.

## Frontend structure

Single SPA. `src/App.tsx` is the one entry (`src/main.tsx` renders it directly): it serves the public marketing/booking site and customer portal with the shared `Navbar` + `SmoothScroll` chrome, and mounts the admin console at the `/admin` route (`src/pages/AdminDashboard.tsx`, lazy-loaded so the admin bundle isn't shipped to public visitors). The public chrome is suppressed when `location.pathname` starts with `/admin`. Mounting admin into the app is **not** a security boundary — every `/api/v1/admin/*` call is gated server-side (see the auth model and `ADMIN_AUTH_REQUIRED`). The admin console itself has no login UI; it relies on that backend flag.

Frontend state is carried by two context providers wrapping every route: `AuthContext` (session/user) and `SiteDataContext` (bootstrap data from `/api/v1/public/bootstrap`). All API calls go through `src/lib/api.ts` (`apiRequest`), which handles CSRF and the refresh retry — don't call `fetch` directly.

## Deployment notes

- Frontend deploys to Netlify; `netlify.toml` (root and `frontend/`) rewrites `/api/*` and `/uploads/*` to the backend origin and falls all other paths back to `index.html` (so the client-side `/admin` route resolves). That origin is currently a hardcoded `*.trycloudflare.com` tunnel URL in the redirects — update it when the backend moves.
- Backend `Dockerfile` runs uvicorn with `--workers 2` as a non-root `aurelia` user; uploads persist to the `/app/uploads` volume.
- README references `.env.example`, but no example/`.gitignore` file is checked in. Required secrets (see `app/core/config.py`): `JWT_SECRET_KEY`, `MFA_ENCRYPTION_KEY` (a Fernet key), `CSRF_SECRET_KEY`, the `POSTGRES_*` passwords, and the `BOOTSTRAP_ADMIN_*` values for seeding the first super-admin. Full procedure in `docs/DEPLOYMENT.md` and `docs/ADMIN_SETUP.md`.
