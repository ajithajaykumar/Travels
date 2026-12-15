import { expect, test } from '@playwright/test';
import { CUSTOMER_URL, tomorrowIST } from './helpers';

test.describe('Customer Website (http://127.0.0.1:5173)', () => {
  test('TC-C1: Homepage renders hero, fleet cards, vehicle modal, and routes without login links', async ({ page, context }) => {
    const pageErrors: string[] = [];
    page.on('pageerror', (err) => pageErrors.push(err.message));

    await context.grantPermissions(['geolocation'], { origin: CUSTOMER_URL });
    await context.setGeolocation({ latitude: 10.7905, longitude: 78.7047 });
    await page.route('https://nominatim.openstreetmap.org/**', (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ display_name: 'Chathiram Bus Stand, Tiruchirappalli, Tamil Nadu, India' }),
      }),
    );

    await page.goto(CUSTOMER_URL, { waitUntil: 'domcontentloaded' });

    await expect(page.locator('#home-headline')).toContainText('KGR Travels');
    await expect(page.locator('#fleet')).toContainText('Well-Maintained AC & Non-AC Cars');

    const detailsButtons = page.locator('#fleet button', { hasText: 'Details' });
    await expect(detailsButtons.first()).toBeVisible();
    await detailsButtons.first().click();

    const dialog = page.locator('dialog[open]');
    await expect(dialog).toBeVisible();
    await dialog.getByRole('button', { name: 'Close vehicle details' }).click();
    await expect(dialog).toHaveCount(0);

    await expect(page.locator('#all-routes')).toBeVisible();
    await expect(page.locator('#all-routes')).toContainText('Trichy → Madurai & Rameswaram');
    await expect(page.getByText('Senthil Kumar')).toBeVisible();
    await expect(page.getByText('Divya Ramesh')).toBeVisible();
    await expect(page.getByText('Prakash Raj')).toBeVisible();
    await expect(page.getByRole('link', { name: 'Login' })).toHaveCount(0);
    await expect(page.getByRole('link', { name: 'Customer Login' })).toHaveCount(0);

    // Both From and To location buttons are clickable and populate addresses
    await page.getByRole('button', { name: 'Use current location', exact: true }).click();
    await expect(page.getByLabel('Pickup location')).toHaveValue(/Chathiram Bus Stand/);
    await page.getByRole('button', { name: 'Use current drop-off location', exact: true }).click();
    await expect(page.getByLabel('Destination')).toHaveValue(/Chathiram Bus Stand/);

    expect(pageErrors).toEqual([]);
  });

  test('TC-C2: Guest booking shows success popup only (no details), and tracking requires matching reference + mobile', async ({ page }) => {
    const uniqueEmail = `e2e.guest.${Date.now()}@example.com`;
    const customerMobile = '9876543210';
    await page.goto(CUSTOMER_URL, { waitUntil: 'domcontentloaded' });
    await page.locator('#fleet button', { hasText: 'Details' }).first().waitFor();

    await page.getByLabel('Pickup location').fill('Chathiram Bus Stand, Trichy');
    await page.getByLabel('Destination').fill('Trichy → Madurai & Rameswaram');
    await page.getByLabel('Pickup date').fill(tomorrowIST());
    const timeInput = page.getByLabel('Pickup time (IST)');
    await timeInput.fill('10:30');
    await timeInput.press('Tab');
    await page.getByRole('button', { name: 'Check Fare' }).click();
    await expect(page.getByRole('heading', { name: 'Car and Fare' })).toBeVisible();

    // Browser Back should return to Step 1 (Trip Details) without leaving /
    await page.goBack();
    await expect(page).toHaveURL(new RegExp(`^${CUSTOMER_URL}/$`));
    await expect(page.getByLabel('Pickup location')).toHaveValue('Chathiram Bus Stand, Trichy');

    // Re-advance and complete booking
    await page.getByRole('button', { name: 'Check Fare' }).click();
    await expect(page.getByRole('heading', { name: 'Car and Fare' })).toBeVisible();
    await page.locator('#reserve').getByRole('combobox', { name: 'Car', exact: true }).selectOption({ index: 1 });
    await page.getByLabel('AC preference').selectOption('AC');
    await page.getByRole('button', { name: 'Review trip' }).click();

    await expect(page.getByRole('heading', { name: 'Request a Cab' })).toBeVisible();
    await page.getByLabel('Name').fill('E2E Guest Rider');
    await page.getByLabel('Mobile number').fill(customerMobile);
    await page.locator('#reserve').getByLabel('Email').fill(uniqueEmail);

    const reqPromise = page.waitForResponse(
      (res) => res.url().includes('/api/v1/bookings/request') && res.request().method() === 'POST'
    );
    await page.getByRole('button', { name: 'Send cab request' }).click();
    const receipt = (await (await reqPromise).json()) as { booking_reference: string };
    const ref = receipt.booking_reference;
    expect(ref).toMatch(/^(KGR|AUR)-[A-Z0-9-]+$/);

    // Only success popup appears without showing booking details or reference ID
    const popup = page.getByRole('dialog');
    await expect(popup).toBeVisible();
    await expect(popup).toContainText('Booking sent to KGR Travels successfully');
    await expect(popup).not.toContainText(ref);

    // The popup sends the guest to My Bookings, where this browser keeps the reference
    // (the mobile OTP route needs an SMS/WhatsApp provider, which may not be set up).
    await popup.getByRole('link', { name: 'My Bookings' }).click();
    await expect(page).toHaveURL(/\/booking-history$/);
    await expect(page.locator('section[aria-labelledby="saved-bookings"]')).toContainText(ref);

    await page.goto(`${CUSTOMER_URL}/track`, { waitUntil: 'domcontentloaded' });

    // Entering registered mobile number starts OTP ownership verification and must NOT reveal Reference ID without valid OTP
    await page.getByLabel('Registered Mobile Number').fill(customerMobile);
    await page.getByRole('button', { name: 'Send Verification OTP' }).click();
    await expect(page.getByLabel('6-Digit OTP')).toBeVisible();
    await expect(page.getByText(ref)).toHaveCount(0);

    await page.getByLabel('6-Digit OTP').fill('000000');
    await page.getByRole('button', { name: 'Verify OTP & Show Reference ID' }).click();
    await expect(page.getByText('Invalid or expired verification code.')).toBeVisible();
    await expect(page.getByText(ref)).toHaveCount(0);

    // Wrong mobile number must NOT reveal booking details
    await page.getByLabel('Booking Reference').fill(ref);
    await page.getByLabel('Mobile Number', { exact: true }).fill('9999900000');
    await page.getByRole('button', { name: 'Check Status' }).click();
    await expect(page.getByText('No matching reservation found.')).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Booking details' })).toHaveCount(0);

    // Correct reference + mobile number reveals booking info and tracking status
    await page.getByLabel('Mobile Number', { exact: true }).fill(customerMobile);
    await page.getByRole('button', { name: 'Check Status' }).click();
    await expect(page.getByRole('heading', { name: 'Booking details' })).toBeVisible();
    await expect(page.locator('strong', { hasText: ref })).toBeVisible();
    await expect(page.getByText('Pending Confirmation').last()).toBeVisible();
  });

  test('TC-C3: Track booking shows error for unknown booking reference', async ({ page }) => {
    await page.goto(`${CUSTOMER_URL}/track`, { waitUntil: 'domcontentloaded' });
    await page.getByLabel('Booking Reference').fill('KGR-20260101NOTFND');
    await page.getByLabel('Mobile Number', { exact: true }).fill('9876500000');
    await page.getByRole('button', { name: 'Check Status' }).click();

    await expect(page.getByText('No matching reservation found.')).toBeVisible();
  });

  test('TC-C6: Booking from a car card keeps moving forward through all steps', async ({ page }) => {
    // Regression: after "Book" on a car card, Check Fare used to bounce the visitor back to step 1.
    await page.goto(CUSTOMER_URL, { waitUntil: 'domcontentloaded' });
    const firstCar = page.locator('#fleet article').first();
    const carName = (await firstCar.locator('h3').first().innerText()).trim();
    await firstCar.getByRole('button', { name: 'Book' }).click();

    await page.getByLabel('Pickup location').fill('Chathiram Bus Stand, Trichy');
    await page.getByLabel('Destination').fill('Trichy → Madurai & Rameswaram');
    await page.getByLabel('Pickup date').fill(tomorrowIST());
    const timeInput = page.getByLabel('Pickup time (IST)');
    await timeInput.fill('10:30');
    await timeInput.press('Tab');
    await page.getByRole('button', { name: 'Check Fare' }).click();

    await expect(page.getByRole('heading', { name: 'Car and Fare' })).toBeVisible();
    const carSelect = page.locator('#reserve').getByRole('combobox', { name: 'Car', exact: true });
    await expect(carSelect.locator('option:checked')).toContainText(carName);
    await page.getByRole('button', { name: 'Review trip' }).click();
    await expect(page.getByRole('heading', { name: 'Request a Cab' })).toBeVisible();
    await expect(page.getByLabel('Mobile number')).toBeVisible();
  });

  test('TC-C7: Booking form refuses a too-short mobile number with a clear message', async ({ page }) => {
    await page.goto(CUSTOMER_URL, { waitUntil: 'domcontentloaded' });
    await page.getByLabel('Pickup location').fill('Chathiram Bus Stand, Trichy');
    await page.getByLabel('Destination').fill('Trichy → Madurai & Rameswaram');
    await page.getByLabel('Pickup date').fill(tomorrowIST());
    const timeInput = page.getByLabel('Pickup time (IST)');
    await timeInput.fill('10:30');
    await timeInput.press('Tab');
    await page.getByRole('button', { name: 'Check Fare' }).click();
    await page.locator('#reserve').getByRole('combobox', { name: 'Car', exact: true }).selectOption({ index: 1 });
    await page.getByRole('button', { name: 'Review trip' }).click();
    await page.getByLabel('Name').fill('Short Number');
    await page.getByLabel('Mobile number').fill('98765');
    await page.locator('#reserve').getByLabel('Email').fill('short.number@example.com');
    await page.getByRole('button', { name: 'Send cab request' }).click();
    await expect(page.getByRole('alert')).toContainText('valid 10-digit mobile number');
  });

  test('TC-C4: Customer login/register/dashboard routes are removed and redirect to home', async ({ page }) => {
    for (const path of ['/login', '/register', '/dashboard']) {
      await page.goto(`${CUSTOMER_URL}${path}`, { waitUntil: 'domcontentloaded' });
      await expect(page).toHaveURL(new RegExp(`^${CUSTOMER_URL}/?$`));
    }
  });

  test('TC-C5: Mobile hamburger menu scrolls to Cars, Routes, Contact and navigates back from Booking History', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(CUSTOMER_URL, { waitUntil: 'domcontentloaded' });
    await expect(page.getByRole('heading', { name: /Well-Maintained AC & Non-AC Cars/i })).toBeVisible();
    // Wait for the car and route cards: when they arrive they push later sections ~3000px down,
    // which would move a section the menu is already scrolling to.
    await page.locator('#fleet button', { hasText: 'Details' }).first().waitFor();
    await page.locator('#all-routes h4').first().waitFor();

    const openDrawer = async () => {
      await page.getByRole('button', { name: 'Open navigation menu' }).click();
    };

    const expectSectionInViewport = async (selector: string, maxY = 320) => {
      await expect
        .poll(async () => {
          const box = await page.locator(selector).boundingBox();
          return box ? box.y : 9999;
        }, { timeout: 5000 })
        .toBeLessThan(maxY);
      const box = await page.locator(selector).boundingBox();
      expect(box).not.toBeNull();
      expect(box!.y).toBeGreaterThanOrEqual(-50);
    };

    await openDrawer();
    await page.getByRole('button', { name: 'Cars', exact: true }).click();
    await expectSectionInViewport('#fleet');

    await openDrawer();
    await page.getByRole('button', { name: 'Routes', exact: true }).click();
    await expectSectionInViewport('#all-routes');

    await openDrawer();
    await page.getByRole('button', { name: 'Contact', exact: true }).click();
    await expectSectionInViewport('#contact', 700);

    await openDrawer();
    await page.getByRole('button', { name: 'Booking History', exact: true }).click();
    await expect(page).toHaveURL(/\/booking-history$/);

    // Cross-page mobile drawer click: Booking History -> Cars must return to / and scroll to #fleet
    await openDrawer();
    await page.getByRole('button', { name: 'Cars', exact: true }).click();
    await expect(page).toHaveURL(new RegExp(`^${CUSTOMER_URL}/(#fleet)?$`));
    await expectSectionInViewport('#fleet');
  });
});
