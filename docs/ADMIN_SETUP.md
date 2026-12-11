# Administrator Setup & MFA Provisioning

The local Docker Compose setup uses password-only admin sign-in. To require MFA in Docker again, set `ADMIN_MFA_REQUIRED=true` in your local Compose environment and run `docker compose up -d backend`. Admins then use their existing authenticator setup and sign in again. The backend defaults to requiring MFA when the option is unset outside Compose.

## Initial Super Administrator
1. Set `BOOTSTRAP_ADMIN_EMAIL`, `BOOTSTRAP_ADMIN_PASSWORD`, and `BOOTSTRAP_ADMIN_NAME` in `.env` before running the seed script.
2. Run migrations and bootstrap:
   ```bash
   cd backend
   .venv/bin/alembic upgrade head
   .venv/bin/python -m app.db.seed
   ```
3. The command outputs a one-time `totp_secret` and `totp_uri` (`otpauth://...`). Scan or import this secret into your authenticator app (Google Authenticator, 1Password, Authy).
4. Access the protected console at `/admin/login`.

## Adding Additional Administrators
1. Sign in as a `super_admin` at `/admin/login`.
2. Navigate to **Admin Accounts** in the sidebar.
3. Complete the **Re-Authentication** prompt (password + 6-digit TOTP code).
4. Provision the new administrator; share the generated `totp_provisioning_uri` securely out-of-band.
