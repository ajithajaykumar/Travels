# AURELIA MOTORCADE — Luxury Chauffeur & Grand Touring Platform

Production-ready full-stack luxury chauffeur reservation platform featuring an obsidian-and-gold editorial public site, client portal, and MFA-protected 14-module executive administration console.

## Architecture
- **Frontend**: React 19, TypeScript, Vite, Tailwind CSS, Framer Motion, GSAP, Lenis, self-hosted typography (`@fontsource`)
- **Backend**: Python 3.12, FastAPI, SQLAlchemy 2.0 (asyncpg), Alembic, Pydantic v2, Argon2id, PyOTP MFA
- **Database**: PostgreSQL 16 (with least-privilege `aurelia_app` runtime role separate from `aurelia_owner` migration role)

## Local Development Setup

### 1. Start PostgreSQL 16
```bash
cp .env.example .env
# Populate secrets in .env (see docs/DEPLOYMENT.md)
docker compose up -d postgres
```

### 2. Backend Setup & Seed
```bash
cd backend
python3 -m venv .venv
.venv/bin/pip install -r requirements.txt
.venv/bin/alembic upgrade head
.venv/bin/python -m app.db.seed
.venv/bin/uvicorn app.main:app --host 127.0.0.1 --port 8000 --reload
```

### 3. Frontend Setup
```bash
cd frontend
npm install
npm run dev
```
Visit `http://localhost:5173`.

For a local preview with disposable bookings, set `DEMO_BOOKING_PHONE_LOOKUP=true` in the backend environment. It enables phone-only Booking History on loopback connections in development. The public site uses the mobile number with a saved booking reference or an authorized account.

To let the booking form's location buttons fill in an address, set `GEOAPIFY_API_KEY` in the backend `.env` and restart the API. The key is available from [Geoapify MyProjects](https://myprojects.geoapify.com/). The backend sends coordinates only when a customer uses a location button. Customers can type an address or landmark whenever the lookup is unavailable.

## Verification & Security Tests
```bash
cd backend
.venv/bin/pytest -v tests/test_security_and_workflows.py
.venv/bin/bandit -r app -ll -ii

cd ../frontend
npm audit
npm run build
```

See [docs/SECURITY_REPORT.md](docs/SECURITY_REPORT.md), [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md), and [docs/ADMIN_SETUP.md](docs/ADMIN_SETUP.md).

The live server (AWS Lightsail, no Docker): its setup, installed software, GoDaddy domain, deploys and updates are described in [docs/SERVER_SETUP_LIGHTSAIL.md](docs/SERVER_SETUP_LIGHTSAIL.md).
