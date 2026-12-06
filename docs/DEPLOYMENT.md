# Aurelia Motorcade — Production Deployment Guide

## 1. Prerequisites
- Docker & Docker Compose v2 (or Python 3.12+, Node 22+, PostgreSQL 16+)
- TLS reverse proxy (Nginx / Caddy / Cloud Load Balancer) terminating HTTPS

## 2. Environment Configuration
1. Copy `.env.example` to `.env` and set permissions `chmod 600 .env`.
2. Generate cryptographic secrets:
   ```bash
   openssl rand -hex 32   # JWT_SECRET_KEY
   openssl rand -hex 32   # CSRF_SECRET_KEY
   python3 -c "import secrets, base64; print(base64.urlsafe_b64encode(secrets.token_bytes(32)).decode())"  # MFA_ENCRYPTION_KEY
   ```
3. Set production values:
   - `ENVIRONMENT=production`
   - `COOKIE_SECURE=true`
   - `CORS_ORIGINS=https://your-domain.com`
   - `FRONTEND_URL=https://your-domain.com`
   - Strong distinct passwords for `POSTGRES_OWNER_PASSWORD` and `POSTGRES_APP_PASSWORD`.

## 3. Launch Stack
```bash
docker compose up -d --build
docker compose exec backend alembic upgrade head
docker compose exec backend python -m app.db.seed
```

## 4. Database Backup & Restore
- Create compressed backup: `./scripts/backup_db.sh`
- Restore backup: `./scripts/restore_db.sh backups/<filename>.dump.gz`
