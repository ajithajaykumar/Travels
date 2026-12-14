import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { expect, test } from '@playwright/test';
import {
  ADMIN_URL,
  CUSTOMER_URL,
  createGuestBooking,
} from './helpers';

function runBackendPy(script: string, args: string[] = []): string {
  const backendDir = path.resolve(__dirname, '../../backend');
  const pythonBin = path.join(backendDir, '.venv/bin/python');
  return execFileSync(pythonBin, ['-c', script, ...args], {
    cwd: backendDir,
    encoding: 'utf-8',
  }).trim();
}

function createTempAdmin(): { email: string; password: string; secret: string } {
  const email = `e2e-admin-${Date.now()}@example.com`;
  const password = 'E2eSuper!Admin2026#';
  const py = [
    'import asyncio, json, pyotp, sys',
    'from app.db.session import AsyncSessionLocal',
    'from app.models import User',
    'from app.core.security import encrypt_mfa_secret, generate_totp_secret, hash_password',
    'async def main():',
    '    secret = generate_totp_secret()',
    '    async with AsyncSessionLocal() as db:',
    '        db.add(User(',
    '            email=sys.argv[1].lower(),',
    '            full_name="E2E Super Admin",',
    '            phone="9876598888",',
    '            password_hash=hash_password(sys.argv[2]),',
    '            role="super_admin",',
    '            is_active=True,',
    '            email_verified=True,',
    '            mfa_enabled=True,',
    '            mfa_secret_encrypted=encrypt_mfa_secret(secret),',
    '        ))',
    '        await db.commit()',
    '    print(json.dumps({"secret": secret, "totp": pyotp.TOTP(secret).now()}))',
    'asyncio.run(main())',
  ].join('\n');
  const out = JSON.parse(runBackendPy(py, [email, password])) as { secret: string };
  return { email, password, secret: out.secret };
}

function getTotpFromSecret(secret: string): string {
  return runBackendPy('import pyotp, sys; print(pyotp.TOTP(sys.argv[1]).now())', [secret]);
}

function cleanupTempAdmin(email: string): void {
  const py = [
    'import asyncio, sys',
    'from sqlalchemy import delete, select',
    'from app.db.session import AsyncSessionLocal',
    'from app.models import AuditLog, User, UserSession',
    'async def main():',
    '    async with AsyncSessionLocal() as db:',
    '        u = await db.scalar(select(User).where(User.email == sys.argv[1].lower()))',
    '        if u:',
    '            await db.execute(delete(UserSession).where(UserSession.user_id == u.id))',
    '            await db.execute(delete(AuditLog).where(AuditLog.actor_id == u.id))',
    '            await db.execute(delete(AuditLog).where(AuditLog.resource_id == str(u.id)))',
    '            await db.execute(delete(User).where(User.id == u.id))',
    '            await db.commit()',
    'asyncio.run(main())',
  ].join('\n');
  runBackendPy(py, [email]);
}

test.describe('Admin Portal (http://127.0.0.1:5174) & Cross-Site E2E', () => {
  test('TC-A1: Unauthenticated admin access redirects to login and rejects invalid credentials', async ({ page }) => {
    await page.goto(`${ADMIN_URL}/admin`, { waitUntil: 'domcontentloaded' });
    await expect(page).toHaveURL(/\/admin\/login$/);
    await expect(page.getByRole('heading', { name: 'Admin Login' })).toBeVisible();

    await page.getByLabel('Admin Email').fill('wrong.admin@example.com');
    await page.getByLabel('Password').fill('WrongPass123!');
    await page.getByRole('button', { name: 'Sign in' }).click();

    await expect(page.getByText('Invalid email or password.')).toBeVisible();
  });

  test('TC-A2: Cross-site E2E — Top-right notifications, no audit logs, browser Back navigation, admin-to-user reflection, and booking lifecycle', async ({ browser }) => {
    test.setTimeout(120_000);
    const customerContext = await browser.newContext();
    const adminContext = await browser.newContext();
    const customerPage = await customerContext.newPage();
    const adminPage = await adminContext.newPage();
    const pageErrors: string[] = [];
    adminPage.on('pageerror', (err) => pageErrors.push(err.message));

    let originalRoutePrice: string | null = null;
    const tempAdmin = createTempAdmin();
    try {
      const uniqueEmail = `e2e.flow.${Date.now()}@example.com`;
      const bookingRef = await createGuestBooking(customerPage, {
        name: 'E2E Flow Rider',
        phone: '9876543211',
        email: uniqueEmail,
      });

      // Admin logs into :5174 with mandatory MFA verification
      const loginTotp = getTotpFromSecret(tempAdmin.secret);
      await adminPage.goto(`${ADMIN_URL}/admin/login`, { waitUntil: 'domcontentloaded' });
      await adminPage.getByLabel('Admin Email').fill(tempAdmin.email);
      await adminPage.getByLabel('Password').fill(tempAdmin.password);
      await adminPage.getByRole('button', { name: 'Sign in' }).click();

      await expect(adminPage.getByRole('heading', { name: 'Two-Factor Verification' })).toBeVisible();
      await adminPage.getByLabel('Authenticator code').fill(loginTotp);
      await adminPage.getByRole('button', { name: 'Verify & Open Admin' }).click();

      await expect(adminPage).toHaveURL(/\/admin$/);
      await expect(adminPage.getByRole('heading', { name: 'Command Center' })).toBeVisible();

      // Verify Audit Logs and Alerts sidebar items are removed
      const sidebar = adminPage.locator('aside').first();
      await expect(sidebar.getByRole('button', { name: 'Audit Logs' })).toHaveCount(0);
      await expect(sidebar.getByRole('button', { name: 'Alerts' })).toHaveCount(0);

      // Verify top-right Notification bell icon opens popover and clicking notification opens that booking in Bookings tab
      const bellBtn = adminPage.getByRole('button', { name: 'Notifications' });
      await expect(bellBtn).toBeVisible();
      await bellBtn.click();
      const notifPanel = adminPage.getByRole('region', { name: 'Notifications panel' });
      await expect(notifPanel).toBeVisible();
      await expect(notifPanel).toContainText(bookingRef);
      await notifPanel.getByText(bookingRef).first().click();
      await expect(notifPanel).toHaveCount(0);
      await expect(adminPage).toHaveURL(/\/admin\/bookings$/);
      await expect(adminPage.locator('div.rounded-2xl', { hasText: bookingRef }).first()).toBeVisible();
      await adminPage.goBack();
      await expect(adminPage).toHaveURL(/\/admin$/);

      // Navigate to Settings and verify ReauthModal prompts password + TOTP cleanly on Save Settings
      await sidebar.getByRole('button', { name: 'Settings' }).click();
      await expect(adminPage).toHaveURL(/\/admin\/settings$/);
      await adminPage.getByRole('button', { name: 'Save Settings' }).click();
      await expect(adminPage.getByRole('heading', { name: 'Confirm Administrator Identity' })).toBeVisible();
      await adminPage.getByPlaceholder('Admin Password').fill(tempAdmin.password);
      await adminPage.getByPlaceholder('6-Digit MFA Code (only if MFA enabled)').fill(getTotpFromSecret(tempAdmin.secret));
      await adminPage.getByRole('button', { name: 'Authorize' }).click();
      await expect(adminPage.getByText('System settings saved.')).toBeVisible();
      await adminPage.goBack();
      await expect(adminPage).toHaveURL(/\/admin$/);

      // Navigate across pages and verify Browser Back returns to previous admin page
      await sidebar.getByRole('button', { name: 'Cars & Per-Km' }).click();
      await expect(adminPage).toHaveURL(/\/admin\/vehicles$/);
      await expect(adminPage.locator('header h1')).toHaveText('Cars & Per-Km');

      await sidebar.getByRole('button', { name: 'Drivers' }).click();
      await expect(adminPage).toHaveURL(/\/admin\/drivers$/);
      await expect(adminPage.locator('header h1')).toHaveText('Drivers');

      await adminPage.goBack();
      await expect(adminPage).toHaveURL(/\/admin\/vehicles$/);
      await expect(adminPage.locator('header h1')).toHaveText('Cars & Per-Km');

      await adminPage.goBack();
      await expect(adminPage).toHaveURL(/\/admin$/);
      await expect(adminPage.locator('header h1')).toHaveText('Command Center');

      // Test Admin -> User Website reflection (update route starting fare and verify on :5173)
      await sidebar.getByRole('button', { name: 'Routes & Distance' }).click();
      await expect(adminPage).toHaveURL(/\/admin\/destinations$/);
      const routeCard = adminPage
        .locator('div.rounded-2xl')
        .filter({ has: adminPage.locator('h3', { hasText: 'Trichy → Madurai & Rameswaram' }) })
        .first();
      await expect(routeCard).toBeVisible();
      const priceText = await routeCard.getByText(/Starts ₹/).innerText();
      const match = priceText.match(/Starts ₹([\d.]+)/);
      originalRoutePrice = match ? match[1] : '2400.00';

      // Verify Add New Route exposes Route Image URL and Photo Upload
      await adminPage.getByRole('button', { name: 'Add New Route' }).click();
      await expect(adminPage.getByPlaceholder('/images/...')).toBeVisible();
      await expect(adminPage.locator('form input[type="file"]').first()).toBeAttached();
      await adminPage.getByRole('button', { name: 'Hide Form' }).click();

      await routeCard.getByRole('button', { name: 'Edit Distance' }).click();
      const routeImageInput = routeCard.locator('form input').nth(3);
      const originalRouteImage = await routeImageInput.inputValue();
      await routeImageInput.fill('/images/car-hyundai-aura.webp');
      const fareInput = routeCard.locator('form input').last();
      await fareInput.fill('2550');
      await routeCard.getByRole('button', { name: 'Save Distance' }).click();
      await expect(routeCard).toContainText('Starts ₹2550');

      await customerPage.goto(CUSTOMER_URL, { waitUntil: 'domcontentloaded' });
      await expect(customerPage.locator('#all-routes')).toContainText('₹2,550');
      await expect(customerPage.locator('#all-routes img[src="/images/car-hyundai-aura.webp"]')).toBeVisible();

      // Restore original route fare and image
      await routeCard.getByRole('button', { name: 'Edit Distance' }).click();
      await routeCard.locator('form input').nth(3).fill(originalRouteImage);
      await routeCard.locator('form input').last().fill(originalRoutePrice);
      await routeCard.getByRole('button', { name: 'Save Distance' }).click();
      await expect(routeCard).toContainText(`Starts ₹${originalRoutePrice}`);
      originalRoutePrice = null;

      // Test Bookings search, confirm, and assign driver
      await sidebar.getByRole('button', { name: /Bookings/ }).click();
      await expect(adminPage).toHaveURL(/\/admin\/bookings$/);

      await adminPage.getByLabel('Search bookings').fill(bookingRef);
      await adminPage.getByRole('button', { name: 'Search', exact: true }).click();

      const bookingCard = adminPage.locator('div.rounded-2xl', { hasText: bookingRef }).first();
      await expect(bookingCard).toBeVisible();
      await expect(bookingCard.getByText('Pending Confirmation')).toBeVisible();
      await expect(bookingCard.getByRole('link', { name: 'WhatsApp Customer' })).toHaveCount(0);

      await bookingCard.getByRole('button', { name: 'Confirm', exact: true }).click();
      await expect(bookingCard.getByText('Confirmed', { exact: true })).toBeVisible();

      const driverSelect = bookingCard.locator('select');
      await driverSelect.selectOption({ index: 1 });
      await bookingCard.getByRole('button', { name: 'Assign Driver' }).click();
      await expect(bookingCard.getByText('Driver Assigned')).toBeVisible();

      // Sign out and verify admin route is protected again
      await adminPage.getByRole('button', { name: 'Sign out' }).click();
      await expect(adminPage).toHaveURL(/\/admin\/login$/);
      expect(pageErrors).toEqual([]);

      // Customer tracks the booking on :5173 using reference ID + mobile number and sees Driver Assigned + timeline
      await customerPage.goto(
        `${CUSTOMER_URL}/track?ref=${encodeURIComponent(bookingRef)}&phone=${encodeURIComponent('9876543211')}`,
        { waitUntil: 'domcontentloaded' }
      );
      await expect(customerPage.getByRole('heading', { name: 'Booking details' })).toBeVisible();
      await expect(customerPage.getByText('Driver Assigned')).toBeVisible();
      await expect(customerPage.getByRole('link', { name: '+91 93853 94338', exact: true })).toBeVisible();
      await expect(customerPage.getByText('Trip Timeline')).toBeVisible();
    } finally {
      if (originalRoutePrice) {
        try {
          const routeCard = adminPage
            .locator('div.rounded-2xl')
            .filter({ has: adminPage.locator('h3', { hasText: 'Trichy → Madurai & Rameswaram' }) })
            .first();
          await routeCard.getByRole('button', { name: 'Edit Distance' }).click();
          await routeCard.locator('form input').last().fill(originalRoutePrice);
          await routeCard.getByRole('button', { name: 'Save Distance' }).click();
        } catch {
          // Best-effort cleanup
        }
      }
      await customerContext.close();
      await adminContext.close();
      try {
        cleanupTempAdmin(tempAdmin.email);
      } catch {
        // Best-effort cleanup
      }
    }
  });

  test('TC-A3: Forged /auth/login JSON response in proxy cannot open admin dashboard without server session', async ({ page }) => {
    const forgedEmail = 'forged.admin@example.com';
    await page.route('**/api/v1/auth/login', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          user: {
            id: '00000000-0000-0000-0000-000000000001',
            email: forgedEmail,
            full_name: 'Forged Admin',
            phone: null,
            role: 'super_admin',
            is_active: true,
            email_verified: true,
            mfa_enabled: false,
            last_login_at: null,
            created_at: new Date().toISOString(),
          },
          mfa_required: false,
          message: 'OK',
          csrf_token: 'forged.token',
        }),
      });
    });

    await page.goto(`${ADMIN_URL}/admin/login`, { waitUntil: 'domcontentloaded' });
    await page.getByLabel('Admin Email').fill(forgedEmail);
    await page.getByLabel('Password').fill('FakeWrongPassword123!');
    await page.getByRole('button', { name: 'Sign in' }).click();

    await expect(page).toHaveURL(/\/admin\/login$/);
    await expect(page.getByRole('heading', { name: 'Command Center' })).toHaveCount(0);
    await expect(page.getByRole('heading', { name: 'Admin Login' })).toBeVisible();

    // Direct navigation to /admin/content without server session also routes back to /admin/login without rendering shell
    await page.goto(`${ADMIN_URL}/admin/content`, { waitUntil: 'domcontentloaded' });
    await expect(page).toHaveURL(/\/admin\/login$/);
    await expect(page.getByText('Site Content')).toHaveCount(0);
  });
});
