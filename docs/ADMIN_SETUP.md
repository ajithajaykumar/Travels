# Administrator Setup

Administrator authentication uses email and password (`ADMIN_MFA_REQUIRED=false`).

## Initial Super Administrator
1. Set `BOOTSTRAP_ADMIN_EMAIL`, `BOOTSTRAP_ADMIN_PASSWORD`, and `BOOTSTRAP_ADMIN_NAME` in `.env` before running the seed script.
2. Run migrations and bootstrap:
   ```bash
   cd backend
   .venv/bin/alembic upgrade head
   .venv/bin/python -m app.db.seed
   ```
3. Access the protected console at `/admin/login` with your administrator email and password.

## Adding Additional Administrators
1. Sign in as a `super_admin` at `/admin/login`.
2. Navigate to **Admin Accounts** in the sidebar.
3. Complete the **Re-Authentication** prompt (admin password).
4. Create the new administrator account with email and strong password.
