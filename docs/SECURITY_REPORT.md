# Aurelia Motorcade — Security Architecture & Verification Report

> Security is implemented in defense-in-depth layers aligned with OWASP Top 10 and OWASP ASVS. No software system is 100% unhackable; residual operational risks and ongoing controls are documented below.

## 1. Implemented Security Controls

| Domain | Control Implemented |
| :--- | :--- |
| **Password Storage** | Argon2id (`time_cost=3`, `memory_cost=65536`, `parallelism=4`) via `argon2-cffi`. Automatic rehash check on login. |
| **Session & Token Hygiene** | Short-lived JWT access token (15m) + opaque 256-bit rotating refresh token (SHA-256 hashed in `user_sessions`) stored exclusively in `HttpOnly`, `SameSite=Lax` cookies. Zero auth tokens stored in `localStorage`. |
| **Refresh Reuse Detection** | Presenting a previously rotated refresh token revokes the entire `token_family` immediately and logs `REFRESH_REUSE_DETECTED`. |
| **CSRF Protection** | HMAC-signed `aurelia_csrf` cookie paired with required `X-CSRF-Token` header verified via `hmac.compare_digest` on all state-changing routes (`POST`, `PUT`, `PATCH`, `DELETE`). |
| **Admin MFA & Re-Auth** | Mandatory TOTP MFA (`pyotp`, Fernet-encrypted secrets at rest, timestep replay guard). Sensitive operations (pricing rules, system settings, admin provisioning) require fresh password + TOTP re-authentication (`REAUTH_REQUIRED`). |
| **Authorization (RBAC & IDOR)** | Server-side role verification from PostgreSQL on every request. Customer booking endpoints filter strictly by `Booking.customer_id == current_user.id`. |
| **Input & Business Integrity** | All request schemas inherit `StrictSchema` (`extra="forbid"`) preventing mass assignment. Booking prices, references, and status transitions are computed/enforced exclusively on the server. |
| **File Upload Defense** | MIME allowlist + Pillow image decode/verification + re-encoding to WebP (strips EXIF & polyglot payloads) + 5 MB cap + UUID filenames + `Path.resolve()` containment check. |
| **Database Hardening** | Parameterized SQLAlchemy ORM queries exclusively. Separate `aurelia_owner` (migrations) and `aurelia_app` (least-privilege DML-only runtime role). |
| **HTTP & Browser Hardening** | Strict CSP (`script-src 'self'`, `object-src 'none'`, `frame-ancestors 'none'`), `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy`, explicit CORS origin allowlist. |

---

## 2. Executed Security Tests & Findings Log

All automated tests executed against the live FastAPI application and PostgreSQL 16 database on `2026-12-04`.

| Test / Scan | Scope | Outcome | Evidence |
| :--- | :--- | :--- | :--- |
| `pytest tests/test_security_and_workflows.py` | Security headers, CORS, CSRF, mass assignment, privilege escalation, SQLi, XSS handling, IDOR/BOLA, price tampering, admin MFA, re-auth, file upload polyglot/traversal, refresh token rotation & reuse detection, brute-force rate limiting | **6 / 6 PASSED** | `6 passed in 6.26s` |
| `bandit -r app -ll -ii` | Python SAST across 3,525 LOC in `backend/app` | **0 High / 0 Medium** | `No issues identified` (6 Low informational metrics) |
| `npm audit` | Frontend dependency tree (146 packages) | **0 Vulnerabilities** | `found 0 vulnerabilities` |
| Responsive Chrome Headless Verification | Layout overflow, image integrity, JS runtime exceptions across `320px–1920px` and routes `/`, `/track`, `/login`, `/register`, `/admin/login` | **PASS** | `overflow=false`, `brokenImages=0`, `0` runtime exceptions |

### Identified Issues During Pre-Release Verification & Remediation

1. **Finding ID**: `SEC-001` — **Unquoted Env Value in Shell Backup Script**
   - **Affected Component**: `scripts/backup_db.sh`, `scripts/restore_db.sh`, `.env.example`
   - **Severity**: Low
   - **Evidence**: `source .env` failed when `BOOTSTRAP_ADMIN_NAME` contained an unquoted space (`Director: command not found`).
   - **Impact**: Scheduled backups could fail to authenticate to PostgreSQL.
   - **Remediation**: Quoted `BOOTSTRAP_ADMIN_NAME` in `.env` and `.env.example`, wrapped `.env` loading in `set -a ... set +a`, and verified live `pg_dump` + `pg_restore` into `aurelia_restore_test`.
   - **Retest Result**: **Resolved & Verified** (`vehicles=4, destinations=3, admins=1` restored cleanly).

2. **Finding ID**: `OPS-001` — **Vite Preview Proxy Parity**
   - **Affected Component**: `frontend/vite.config.ts`
   - **Severity**: Informational
   - **Evidence**: Initial `vite preview` verification showed `ECONNREFUSED` when `/api` proxy was only declared under `server` and not `preview`.
   - **Remediation**: Added matching `preview.proxy` rules for `/api` and `/uploads` (production Docker uses Nginx reverse proxy).
   - **Retest Result**: **Resolved & Verified** (`POST /api/v1/bookings/quote` returned `200 OK`).

---

## 3. Residual Risks & Operational Recommendations

- **TLS Termination**: In production, place Nginx behind a TLS-terminating load balancer / Let's Encrypt certificate and set `COOKIE_SECURE=true` and `ENVIRONMENT=production` in `.env` so `HSTS` and `Secure` cookie flags are active.
- **External DAST**: Before public internet exposure, run OWASP ZAP / Nuclei against the staging HTTPS URL in addition to the CI SAST/unit security suite.
- **SMTP Integration**: Configure `SMTP_HOST`, `SMTP_USER`, and `SMTP_PASSWORD` in production so verification and password reset emails are delivered externally rather than recorded solely in `email_logs`.
- **Backup Encryption**: Encrypt `.dump.gz` archives at rest (e.g., `gpg` or KMS-encrypted object storage) before transferring off-host.
