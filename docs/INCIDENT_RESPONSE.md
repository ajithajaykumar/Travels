# KGR Travels — Security Monitoring & Incident Response Runbook

## 1. Centralized Logging & Audit Trails
- **Application Security Log (`aurelia.security`):** Structured JSON lines emitted to stdout and `SECURITY_LOG_FILE` (rotated at 5 MB x 5 backups). Every entry redacts `password`, `token`, `secret`, `otp`, `totp`, `cookie`, and `Bearer` headers and includes `X-Request-ID`.
- **Database Audit Table (`audit_logs`):** Stores admin/auth actions (`LOGIN_FAILED_PASSWORD`, `LOGIN_BLOCKED_LOCKED`, `REFRESH_REUSE_DETECTED`, `ADMIN_REAUTH_FAILED`, `BOOKING_EDITED`, `SYSTEM_SETTINGS_UPDATED`, etc.) with actor ID, email, IP, and timestamp.
- **PostgreSQL Engine Logs:** Configured with `log_statement=ddl`, `log_connections=on`, `log_disconnections=on`, and `password_encryption=scram-sha-256`.

## 2. Anomaly Monitoring & Escalation
- Automated `SECURITY_ANOMALY_ALERT` (`WARNING`) events emit when repeated failed logins (`>= 5 / 300s`) or rate-limit blocks (`>= 3 / 300s`) occur from an IP or account.
- **Triage Steps:**
  1. Inspect `backend/logs/security.log` and `audit_logs` for the triggering IP / `user_id` / `request_id`.
  2. If refresh token reuse (`REFRESH_REUSE_DETECTED`) occurs, confirm the entire `token_family` is revoked in `user_sessions` and lock/suspend the impacted user if compromised.
  3. Block abusive IPs at AWS WAF / Security Group / Nginx firewall level.

## 3. Credential Compromise & Key Rotation
1. Rotate `JWT_SECRET_KEY`, `CSRF_SECRET_KEY`, and `MFA_ENCRYPTION_KEY` in AWS Secrets Manager / `.env` (`chmod 600`), then restart `backend`.
2. Re-encrypt MFA secrets if `MFA_ENCRYPTION_KEY` changed, and force admin password resets + TOTP re-enrollment.
3. Revoke all rows in `user_sessions` (`UPDATE user_sessions SET revoked_at = NOW() WHERE revoked_at IS NULL;`).

## 4. Backup & Disaster Recovery Drill
1. Take encrypted backup: `./scripts/backup_db.sh` (AES-256-GCM authenticated encryption `.dump.gz.gcm` using `BACKUP_ENCRYPTION_KEY`).
2. Test non-destructive restore in a temporary DB (`aurelia_restore_verify`), verify row counts, then drop the temporary DB.
