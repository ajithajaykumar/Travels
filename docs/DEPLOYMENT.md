# KGR Travels — Production & AWS Deployment Guide

## 1. Prerequisites
- Docker & Docker Compose v2 (or Python 3.12+, Node 22+, PostgreSQL 16+, Redis 7+)
- HTTPS termination via AWS ALB / CloudFront or standalone Nginx (`nginx/nginx.tls.conf`)

## 2. Environment Configuration (`.env` / AWS Secrets Manager)
1. Never commit `.env` (tracked in `.gitignore`). Set `chmod 600 .env`.
2. Generate high-entropy secrets:
   - `openssl rand -hex 32` → `JWT_SECRET_KEY`, `CSRF_SECRET_KEY`, `BACKUP_ENCRYPTION_KEY`
   - `python3 -c "import secrets, base64; print(base64.urlsafe_b64encode(secrets.token_bytes(32)).decode())"` → `MFA_ENCRYPTION_KEY`
3. Production / AWS settings:
   - `ENVIRONMENT=production`
   - `DEBUG=false`
   - `COOKIE_SECURE=true`
   - `ADMIN_AUTH_REQUIRED=true`
   - `ADMIN_MFA_REQUIRED=false` (password-only admin login per operator configuration)
   - `POSTGRES_SSLMODE=verify-full` (with AWS RDS CA bundle) or `require`
   - `CORS_ORIGINS=https://your-domain.com`
   - `ALLOWED_HOSTS=your-domain.com,api.your-domain.com`
   - `FRONTEND_URL=https://your-domain.com`
   - `REDIS_URL=redis://...` for distributed rate limiting across workers/containers
   - `SECURITY_LOG_FILE=/var/log/aurelia/security.log`

## 3. Launch Docker Stack
```bash
docker compose up -d --build
docker compose exec backend alembic upgrade head
```

## 4. Encrypted Database Backup & Restore
- Create encrypted backup: `./scripts/backup_db.sh` (requires `BACKUP_ENCRYPTION_KEY` in `.env`, produces authenticated AES-256-GCM `backups/aurelia_<timestamp>.dump.gz.gcm` mode `600`).
- Restore backup: `./scripts/restore_db.sh backups/<filename>.dump.gz.gcm [target-db]`
- Scheduled cron example (`chmod 700 backups/`): `0 2 * * * /path/to/scripts/backup_db.sh >> /var/log/aurelia/backup.log 2>&1`
