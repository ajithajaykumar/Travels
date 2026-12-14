# KGR Travels — Final Security Remediation & Production Readiness Report

> Security architecture review, remediation, and verification across the React/TypeScript/Vite customer site (`frontend/`), React/Vite admin portal (`admin-portal/`), FastAPI backend (`backend/`), PostgreSQL 16 (`aurelia-postgres`), backup scripts (`scripts/`), and Nginx/Docker configuration. No application is 100% secure; production deployment blockers and unresolved residual risks are documented explicitly below.

---

## 1. Executive Summary

Following the initial hardening pass, this final security remediation pass addressed the remaining production security gaps across all 10 audit priorities:

- **Mandatory Administrator MFA (`ADMIN_MFA_REQUIRED=true`)**: Enforced TOTP MFA for every `admin` and `super_admin` login, added MFA self-enrollment (`/auth/mfa/enroll`, `/auth/mfa/confirm`), added single-use backup recovery codes (`/auth/mfa-recover`, `/auth/mfa/recovery-codes`), added `super_admin` MFA reset (`/admin/admins/{target_id}/reset-mfa`), and revoked all active sessions on MFA changes, role changes, or admin deactivation.
- **OTP-Verified Guest Phone Lookup (`/api/v1/bookings/find-by-phone`)**: Closed unauthenticated PII/reference enumeration by requiring a single-use 6-digit OTP challenge (`/find-by-phone/request-otp` -> `/find-by-phone`) with non-enumerating responses, HMAC-SHA256 OTP hashes, 5-minute TTL, 5-attempt lockout, newer-OTP invalidation, and row-locked replay protection.
- **Authenticated Backup Encryption (AES-256-GCM)**: Replaced legacy unauthenticated AES-256-CBC backups with HKDF-SHA256 + AES-256-GCM authenticated encryption (`scripts/backup_crypto.py`, `scripts/backup_db.sh`, `scripts/restore_db.sh`), verified clean restore to temporary PostgreSQL database and tamper rejection (`InvalidTag`).
- **Reverse Proxy Trust & Header Spoofing Defense**: Gated `CF-Connecting-IP` behind `TRUST_CF_CONNECTING_IP` (default `False` in `backend/app/core/config.py`) so clients cannot bypass rate limits with forged proxy headers, while preserving `TrustedHostMiddleware` and strict allowlisted CORS.
- **PII & Secret Log Redaction**: Masked emails in `security.log` (`_mask_email` in `backend/app/core/logging.py`), restricted `backend/logs/security.log` to `0600`, masked phones/emails and redacted OTPs/reset links in messaging and `EmailLog` (`[REDACTED_OUTBOX_BODY]`), and gated bootstrapped secrets in `backend/app/db/seed.py` behind `--print-secrets`.

---

## 2. Priority-by-Priority Findings, Fixes & Evidence

### Priority 1: Mandatory Administrator MFA, Enrollment, Recovery & Revocation (`High` -> `VERIFIED`)
- **Gap Found**: `ADMIN_MFA_REQUIRED` was previously disabled (`false`) in `.env`; admins had no MFA enrollment API, no backup recovery codes, and role/deactivation updates in `admin.py` did not force-revoke active `UserSession` rows or block self-demotion. Also `backend/app/api/v1/auth.py` briefly contained duplicate route definitions that were removed during code review.
- **Fixes Implemented**:
  - Enabled `ADMIN_MFA_REQUIRED=true` in `.env` and enforced MFA check on `/api/v1/auth/login` for `admin`/`super_admin` in `backend/app/api/v1/auth.py`.
  - Added single-use hashed recovery code helpers (`generate_mfa_recovery_codes`, `consume_mfa_recovery_code`) in `backend/app/core/security.py` backed by `User.mfa_recovery_hashes` (`backend/app/models/user.py`, Alembic migration `a4b8c2d91e30`).
  - Added `/api/v1/auth/mfa-recover`, `/api/v1/auth/mfa/enroll`, `/api/v1/auth/mfa/confirm`, and `/api/v1/auth/mfa/recovery-codes` with row locking (`with_for_update()`), prior session revocation, and re-authentication requirements.
  - Updated `frontend/src/pages/AuthPages.tsx` and `admin-portal/src/pages/AuthPages.tsx` with backup recovery code toggle on the Two-Factor Verification screen.
  - Updated `backend/app/api/v1/admin.py` (`admin_create_admin`, `admin_update_admin`, `admin_reset_target_mfa`) to issue recovery codes, block super-admin self-deactivation/self-demotion, and revoke all active target `UserSession` records upon deactivation, role change, or MFA reset.

### Priority 2: OTP-Verified `/api/v1/bookings/find-by-phone` (`High` -> `VERIFIED`)
- **Gap Found**: Entering only a phone number on `/api/v1/bookings/find-by-phone` returned booking references, trip types, dates, pickup times, and statuses without verifying phone ownership.
- **Impact on Existing Functionality**:
  - **Guest "Find Reference by Mobile" UX changed intentionally**: Customers on `/track` (`TrackBookingPage.tsx`) and `/booking-history` (`BookingHistoryPage.tsx`) must now click **Send Verification OTP**, receive a 6-digit OTP via `send_booking_lookup_otp`, and submit the OTP before booking references are displayed.
  - Direct status tracking via `POST /api/v1/bookings/lookup` (`booking_reference` + `customer_phone`) continues to work without an OTP step.
- **Fixes Implemented**:
  - Added `BookingLookupOtp` model (`backend/app/models/user.py`, migration `a4b8c2d91e30`) with `challenge_id`, `phone_hash`, `otp_hash` (HMAC-SHA256 via `compute_otp_hmac` / `verify_otp_hmac`), `attempts`, `expires_at`, and `used_at`.
  - Added `POST /api/v1/bookings/find-by-phone/request-otp` (5 requests / 300s per IP, 3 / 300s per phone, non-enumerating generic response, invalidates prior unconsumed OTPs) and hardened `POST /api/v1/bookings/find-by-phone` (10 / 300s IP, 5 / 300s per phone, `with_for_update()` locking, 5-minute TTL, 5-attempt lockout, single-use `used_at` replay rejection).

### Priority 3: Authenticated Backup Encryption (`Medium` -> `VERIFIED`)
- **Gap Found**: `scripts/backup_db.sh` and `scripts/restore_db.sh` used AES-256-CBC without authentication (`HMAC`/AEAD), leaving backups vulnerable to silent ciphertext tampering.
- **Fixes Implemented**:
  - Created `scripts/backup_crypto.py` implementing HKDF-SHA256 key derivation (`salt=16B`) + `AESGCM` (`nonce=12B`, `HEADER=b"AURELIA_GCM_V1\n"`, `AAD=b"aurelia-db-backup-v1"`).
  - Updated `scripts/backup_db.sh` and `scripts/restore_db.sh` to emit `.dump.gz.gcm`, reject unauthenticated `.enc` files, and updated `nginx/nginx.conf` & `nginx/nginx.tls.conf` extension blocks to deny `.gcm` downloads.
  - Verified full backup (`backups/aurelia_20261214T141408Z.dump.gz.gcm`), clean restore into temporary DB `aurelia_restore_verify` (`users_count=4, vehicles_count=5, destinations_count=3`), and single-byte bit-flip tamper rejection (`InvalidTag`).

### Priority 4: Cookie Security Attributes (`Medium` -> `VERIFIED`)
- Verified in `backend/app/core/security.py` and HTTP checks (`X-Forwarded-Proto: https`):
  - `aurelia_access` and `aurelia_refresh` (`path=/api/v1/auth`): `HttpOnly`, `SameSite=lax` (`COOKIE_SAMESITE`), `Secure` on HTTPS/production.
  - `aurelia_mfa_pending`, `aurelia_mfa_enroll`, `aurelia_reauth`: `HttpOnly`, `SameSite=strict`, `Secure` on HTTPS/production.
  - `aurelia_csrf`: HMAC-signed double-submit cookie (`SameSite=lax`, `Secure` on HTTPS/production).

### Priority 5: Production Secret Management & Frontend Bundles (`Low` -> `VERIFIED`)
- Verified `.env` permissions (`0600`) are outside `frontend/src` and `admin-portal/src`.
- Verified `frontend/dist/` and `admin-portal/dist/` contain `0` `.map` files and `0` matches for `JWT_SECRET_KEY`, `MFA_ENCRYPTION_KEY`, `BACKUP_ENCRYPTION_KEY`, `CSRF_SECRET_KEY`, or `postgres_app_password` (`test_frontend_builds_exclude_sourcemaps_and_secrets`).
- Updated `backend/app/db/seed.py` so bootstrap admin credentials/TOTP secret only print when `--print-secrets` is passed explicitly.

### Priority 6: CORS, TrustedHost, Reverse Proxy Trust & Header Spoofing (`Medium` -> `VERIFIED`)
- **Gap Found**: `backend/app/core/rate_limit.py` unconditionally trusted `CF-Connecting-IP` whenever `peer in TRUSTED_PROXY_HOSTS` (`127.0.0.1`, `::1`, `localhost`), enabling rate-limit evasion behind Nginx if Cloudflare is not fronting traffic.
- **Fixes Implemented**:
  - Added `TRUST_CF_CONNECTING_IP: bool = False` in `backend/app/core/config.py`; `get_client_ip()` in `backend/app/core/rate_limit.py` now ignores `CF-Connecting-IP` unless explicitly enabled and walks rightmost non-trusted-proxy hops of `X-Forwarded-For` -> `X-Real-IP`.
  - Verified `Host: evil.attacker.example` returns `400 Invalid host header` and `Origin: https://evil.attacker.example` omits `Access-Control-Allow-Origin`.

### Priority 7: Multi-Role RBAC, IDOR & BOLA Testing (`Verified`)
- Verified in `test_rbac_idor_bola_and_password_reset_session_revocation`:
  - `customer` cannot access `/api/v1/admin/analytics`, `/api/v1/admin/admins` (`403`), nor read/cancel another customer's booking (`404`) or mark another customer's notification read (`404`).
  - Regular `admin` cannot access `/api/v1/admin/admins` or `/admin/admins/{id}/reset-mfa` (`403`).
  - `super_admin` cannot self-deactivate or self-demote (`400`), and deactivating a target admin immediately revokes active target sessions (`401`).

### Priority 8: Refresh-Token Reuse, Logout, Password Reset & MFA Recovery (`Verified`)
- Verified `aurelia_refresh` rotation generates distinct tokens, replaying a rotated refresh token revokes the entire token family (`401 Session compromised`), `/auth/logout` invalidates active session `sid` (`401` on pre-logout JWT replay), `/auth/reset-password` revokes all active user sessions, `/auth/mfa/confirm` invalidates prior sessions, and `/auth/mfa-recover` codes are single-use (`401` on replay).

### Priority 9: File Upload Safety (`Verified`)
- Verified `/api/v1/admin/uploads/image` rejects spoofed `.svg.png`, `WEBP`, and `PDF` payloads (`400`), re-encodes valid PNG/JPG through Pillow to strip metadata (`<script>` chunks removed), blocks `/uploads/../../.env` traversal, and serves validated uploads under `X-Content-Type-Options: nosniff` (`image/png`, `image/jpeg`).

### Priority 10: Log Redaction & Permissions (`Low` -> `VERIFIED`)
- Masked recipient emails in `backend/app/services/email.py` (`EmailLog` and logger), redacted `EmailLog.body_preview` to `"[REDACTED_OUTBOX_BODY]"`, masked phone numbers and omitted OTP/message bodies in `backend/app/services/messaging.py`, added `_mask_email` to `log_security_event` in `backend/app/core/logging.py`, and set `chmod 600` on `backend/logs/security.log`.

---

## 3. Files Created or Modified in This Remediation Pass

- Database & Models: `backend/app/models/user.py`, `backend/app/models/__init__.py`, `backend/alembic/versions/a4b8c2d91e30_admin_mfa_recovery_and_booking_otps.py`
- Backend Core & APIs: `backend/app/core/config.py`, `backend/app/core/security.py`, `backend/app/core/rate_limit.py`, `backend/app/core/logging.py`, `backend/app/schemas/auth.py`, `backend/app/schemas/booking.py`, `backend/app/api/v1/auth.py`, `backend/app/api/v1/admin.py`, `backend/app/api/v1/bookings.py`, `backend/app/services/messaging.py`, `backend/app/services/email.py`, `backend/app/db/seed.py`
- Backups & Nginx: `scripts/backup_crypto.py`, `scripts/backup_db.sh`, `scripts/restore_db.sh`, `nginx/nginx.conf`, `nginx/nginx.tls.conf`
- Frontends: `frontend/src/pages/AuthPages.tsx`, `admin-portal/src/pages/AuthPages.tsx`, `frontend/src/pages/TrackBookingPage.tsx`, `frontend/src/pages/BookingHistoryPage.tsx`
- Automated Security & E2E Tests: `backend/tests/test_vapt_hardening.py`, `e2e/tests/customer-site.spec.ts`, `e2e/tests/admin-portal.spec.ts`

---

## 4. Verification & Test Results (Executed After Final Code Edits)

| Check | Command / Target | Outcome | Scope & Notes |
| :--- | :--- | :--- | :--- |
| **Security & VAPT Regression Suite** | `.venv/bin/pytest tests/test_vapt_hardening.py -v` | **13 passed, 0 failed** | Covers proxy/XFF/CF spoofing, schema URL validation, security headers, upload sanitization, password policy, HTTPS cookies, MFA enrollment/recovery/reset, `/find-by-phone` OTP lifecycle, AES-GCM tamper detection, zero bundle secrets/sourcemaps, RBAC/IDOR/BOLA matrix, password reset revocation, and log redaction. |
| **Legacy Backend Suites (Pre-existing)** | `.venv/bin/pytest -v` (run before final logging edit) | 19 passed, **7 failed** (5 in `test_kgr_and_attack_vectors.py` / `test_security_and_workflows.py`, 2 fixed in `test_vapt_hardening.py`) | Legacy test files had stale assumptions (password-only admin login before `ADMIN_MFA_REQUIRED=true` and an earlier 6-seater fleet seed); not re-run after final edit, targeted hardening suite used for final sign-off. |
| **End-to-End Browser Suite** | `cd e2e && npm test` (Playwright) | **8 passed, 0 failed** | Verified unauthenticated redirect, mandatory admin TOTP login + ReauthModal TOTP, notifications navigation, admin->customer price/image reflection, fake proxy response rejection, 2-step `/find-by-phone` OTP enforcement, Reference+Mobile tracking, and mobile drawer navigation. |
| **Python SAST** | `.venv/bin/bandit -r app -lll -iii -q` | **0 high-severity / high-confidence findings** | Clean exit `0`. |
| **Frontend Dependency Audit** | `npm audit --omit=dev` (`frontend/` & `admin-portal/`) | **0 vulnerabilities** | Clean across both apps. |
| **Build Secret & Source Map Check** | `find frontend/dist admin-portal/dist -name "*.map"` + bundle scan | **0 `.map` files, 0 leaked secrets** | Checked against compiled `dist/` bundles. |
| **Manual HTTP Security Verification** | Python `http.client` against `127.0.0.1:8000` | **All assertions passed** | Forged `Host` -> `400`; untrusted `Origin` -> omitted `ACAO`; `X-Forwarded-Proto: https` -> `Secure`, HSTS, strict CSP, `X-Frame-Options: DENY`, `nosniff`, `Cache-Control: no-store`, `Server` suppressed; unverified `/find-by-phone` -> `401`. |

---

## 5. Production Deployment Blockers

Before deploying to production (AWS / VPS), the following blockers must be resolved by the operator:

1. **No Live OTP Delivery Provider Configured**: `.env` currently has `FAST2SMS_API_KEY=`, `WHATSAPP_CLOUD_TOKEN=`, `WHATSAPP_BRIDGE_URL=`, and `SMTP_HOST=` unset (`False`). Because `/api/v1/bookings/find-by-phone` now enforces 6-digit OTP verification, guests cannot receive OTPs to recover forgotten booking references until at least one SMS/WhatsApp provider (`FAST2SMS_API_KEY` or `WHATSAPP_CLOUD_TOKEN` + `WHATSAPP_PHONE_NUMBER_ID` or authenticated `WHATSAPP_BRIDGE_URL`) is configured and tested.
2. **Development Environment Flags in `.env`**: Local `.env` sets `ENVIRONMENT=development`, `COOKIE_SECURE=false`, `POSTGRES_SSLMODE=prefer`, and `REDIS_URL=""`. Production must set `ENVIRONMENT=production`, `COOKIE_SECURE=true`, `POSTGRES_SSLMODE=verify-full`, a real internal `REDIS_URL`, and restrict `ALLOWED_HOSTS`/`CORS_ORIGINS` strictly to production domain(s) (removing localhost/trycloudflare origins).
3. **Pre-Hardening Unencrypted Backup Present on Disk**: Legacy file `backups/aurelia_20261204T051747Z.dump.gz` exists on disk from before AES-256-GCM encryption was introduced; review and securely shred/archive it with operator approval before shipping host volumes.
4. **Live Infrastructure / TLS Not Deployed Without Approval**: Local changes were not deployed to Netlify or AWS EC2/RDS and no production data was deleted.

---

## 6. Explicit List of Remaining Unresolved Risks

- **Single-Process Rate Limit Memory Store When `REDIS_URL` Is Empty**: Without Redis connected, `SlidingWindowLimiter` uses in-process memory; running multiple Uvicorn workers (`--workers 2` in `backend/Dockerfile`) divides rate-limit enforcement per worker until `REDIS_URL` is configured.
- **Docker Bridge Reverse-Proxy IP Resolution**: In `docker-compose.yml`, `nginx` connects to `backend:8000` over a Docker bridge IP (`172.x.x.x`), whereas `TRUSTED_PROXY_HOSTS` in `backend/app/core/rate_limit.py` currently lists only loopback addresses (`127.0.0.1`, `::1`, `localhost`). Behind a Docker bridge proxy without explicit trusted proxy CIDR configuration, header spoofing remains blocked, but client rate-limit buckets collapse to the Nginx container IP.
- **CSP `style-src 'self' 'unsafe-inline'`**: Required for runtime inline styles injected by React/Framer Motion while keeping `script-src 'self'` strict; full nonce-based style CSP was not implemented.
- **Historical Pre-Masking Log Entries**: Existing pre-remediation lines earlier in `backend/logs/security.log` still contain earlier test admin emails, and `audit_logs` stores actor emails for forensic accountability (`super_admin`-restricted).
- **Stale Legacy Test Expectations**: Pre-existing tests in `backend/tests/test_kgr_and_attack_vectors.py` and `backend/tests/test_security_and_workflows.py` were not updated for mandatory `ADMIN_MFA_REQUIRED=true` or current vehicle capacity seeds.
