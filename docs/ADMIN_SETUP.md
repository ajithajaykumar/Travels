# Administrator Setup & MFA Provisioning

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
