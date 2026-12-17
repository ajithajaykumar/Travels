import { expect, test } from '@playwright/test';
import { CUSTOMER_URL, tomorrowIST } from './helpers';

test.describe('Customer Website (http://127.0.0.1:5173)', () => {
  test('TC-C1: Homepage renders hero, fleet cards, vehicle modal, and routes without login links', async ({ page }) => {
    const pageErrors: string[] = [];
    page.on('pageerror', (err) => pageErrors.push(err.message));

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

    expect(pageErrors).toEqual([]);
  });

  test('The location buttons fill an editable address and preserve it if lookup fails', async ({ page, context }) => {
    const coordinates = { latitude: 10.7905, longitude: 78.7047 };
    const address = 'Srirangam, Tiruchirappalli';
    let lookupAvailable = true;
    await context.grantPermissions(['geolocation'], { origin: CUSTOMER_URL });
    await context.setGeolocation(coordinates);
    await page.route('**/api/v1/public/reverse-geocode', (route) => {
      expect(route.request().method()).toBe('POST');
      expect(route.request().postDataJSON()).toEqual(coordinates);
      return lookupAvailable
        ? route.fulfill({ json: { address } })
        : route.fulfill({ status: 503, json: { detail: 'Address lookup is unavailable.' } });
    });

    await page.goto(CUSTOMER_URL, { waitUntil: 'domcontentloaded' });
    const pickup = page.getByLabel('Pickup location');
    const destination = page.getByLabel('Destination');
    await page.getByRole('button', { name: 'Use current location', exact: true }).click();
    await expect(pickup).toHaveValue(address);
    await expect(page.getByRole('link', { name: 'Geoapify' })).toBeVisible();
    await pickup.fill(`${address}, main entrance`);
    const locateDestination = page.getByRole('button', { name: 'Use current drop-off location', exact: true });
    await locateDestination.click();
    await expect(destination).toHaveValue(address);
    await expect(pickup).toHaveValue(`${address}, main entrance`);

    lookupAvailable = false;
    await locateDestination.click();
    await expect(page.getByRole('alert')).toContainText('Address lookup is temporarily unavailable.');
    await expect(page.getByRole('alert')).toContainText('enter your destination address or landmark.');
    await expect(destination).toHaveValue(address);
  });

  test('Destination suggestions list individual places and show car rates for an unpriced stop', async ({ page }) => {
    await page.route('**/api/v1/public/bootstrap', async (route) => {
      const response = await route.fetch();
      const bootstrap = await response.json();
      const [first, second] = bootstrap.vehicles.filter((vehicle: { is_available: boolean; passenger_capacity: number }) =>
        vehicle.is_available && vehicle.passenger_capacity >= 2);
      first.per_km_rate = '20.00';
      first.ac_surcharge_per_km = '10.00';
      second.per_km_rate = '13.00';
      second.ac_surcharge_per_km = null;
      await route.fulfill({ response, json: bootstrap });
    });
    await page.route('**/api/v1/bookings/request', (route) => route.fulfill({
      status: 201,
      json: { booking_reference: 'KGR-E2EQUOTE00000000000000' },
    }));
    await page.goto(CUSTOMER_URL, { waitUntil: 'domcontentloaded' });

    const options = () => page.locator('#cab-destination-presets option').evaluateAll(
      (items) => items.map((item) => item.getAttribute('value')),
    );
    await expect.poll(options).toEqual(expect.arrayContaining(['Madurai', 'Rameswaram', 'Tirunelveli']));
    expect((await options()).filter((value) => value && /→|&|\s+to\s+/i.test(value))).toEqual([]);
    await expect(page.locator('#all-routes')).toContainText('Trichy → Madurai & Rameswaram');

    await page.getByLabel('Pickup location').fill('Chathiram Bus Stand, Trichy');
    await page.getByLabel('Destination').fill('Rameswaram');
    await page.getByLabel('Pickup date').fill(tomorrowIST());
    const timeInput = page.getByLabel('Pickup time (IST)');
    await timeInput.fill('10:30');
    await timeInput.press('Tab');
    await page.getByRole('button', { name: 'Check Fare' }).click();
    const booking = page.locator('#reserve');
    const car = booking.getByRole('combobox', { name: 'Car', exact: true });
    const cabin = booking.getByLabel('AC preference');
    await expect(booking.getByText('Outstation rate')).toHaveCount(0);
    await car.selectOption({ index: 1 });
    await expect(booking.getByText('₹30 / km', { exact: true })).toBeVisible();
    await cabin.selectOption('Non-AC');
    await expect(booking.getByText('₹20 / km', { exact: true })).toBeVisible();
    await expect(booking.getByText('₹30 / km', { exact: true })).toHaveCount(0);
    await cabin.selectOption('AC');
    await expect(booking.getByText('₹30 / km', { exact: true })).toBeVisible();
    await expect(booking.getByText('Fare to be confirmed')).toBeVisible();
    await car.selectOption({ index: 2 });
    await expect(booking.getByText('₹13 / km', { exact: true })).toBeVisible();
    await expect(booking.getByText('₹30 / km', { exact: true })).toHaveCount(0);

    await booking.getByRole('button', { name: 'Review trip' }).click();
    await expect(booking.getByText('₹13 / km', { exact: true })).toBeVisible();
    await booking.getByLabel('Name').fill('Test Guest');
    await booking.getByLabel('Mobile number').fill('9876543210');
    await booking.getByLabel('Email').fill('guest@example.com');
    const cabRequest = page.waitForRequest('**/api/v1/bookings/request');
    await booking.getByRole('button', { name: 'Request a quote' }).click();
    expect((await cabRequest).postDataJSON()).toMatchObject({ destination: 'Rameswaram', destination_id: null });
    await expect(page.getByRole('dialog')).toContainText('Booking sent to KGR Travels successfully');
  });

  test('The standard fare loads and carries through to trip review', async ({ page }) => {
    let releaseQuote!: () => void;
    const quoteDelay = new Promise<void>((resolve) => { releaseQuote = resolve; });
    await page.route('**/api/v1/bookings/quote', async (route) => {
      await quoteDelay;
      const withAC = route.request().postDataJSON().cabin_preference === 'AC';
      await route.fulfill({ json: {
        quoted_price: withAC ? '2310.00' : '2000.00',
        currency: 'INR',
        ac_surcharge: withAC ? '310.00' : '0',
        standard_route: true,
      } });
    });

    try {
      await page.goto(CUSTOMER_URL, { waitUntil: 'domcontentloaded' });
      await page.getByLabel('Pickup location').fill('Chathiram Bus Stand, Trichy');
      await page.getByLabel('Destination').fill('Trichy → Madurai & Rameswaram');
      await page.getByLabel('Pickup date').fill(tomorrowIST());
      const timeInput = page.getByLabel('Pickup time (IST)');
      await timeInput.fill('10:30');
      await timeInput.press('Tab');
      await page.getByRole('button', { name: 'Check Fare' }).click();
      await page.locator('#reserve').getByRole('combobox', { name: 'Car', exact: true }).selectOption({ index: 1 });
      await expect(page.getByText('Checking estimate…')).toBeVisible();
    } finally {
      releaseQuote();
    }
    const booking = page.locator('#reserve');
    const acSurcharge = booking.getByText('AC surcharge included');
    await expect(booking.getByText('Outstation rate')).toBeVisible();
    await expect(booking.getByText('Estimated fare', { exact: true })).toBeVisible();
    await expect(booking.getByText('₹2,310', { exact: true })).toBeVisible();
    await expect(booking.getByText('₹2,000', { exact: true })).toBeVisible();
    await expect(booking.getByText('₹310', { exact: true })).toBeVisible();
    await expect(acSurcharge).toBeVisible();
    await expect(page.getByText('Based on the standard route.')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Show route map' })).toHaveCount(0);
    await page.getByLabel('AC preference').selectOption('Non-AC');
    await expect(booking.getByText('₹2,000', { exact: true })).toBeVisible();
    await expect(acSurcharge).toHaveCount(0);
    await page.getByLabel('AC preference').selectOption('AC');
    await page.getByRole('button', { name: 'Review trip' }).click();
    await expect(page.getByRole('heading', { name: 'Request a Cab' })).toBeVisible();
    await expect(booking.getByText('₹2,310', { exact: true })).toBeVisible();
    await expect(acSurcharge).toBeVisible();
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

    // The popup sends the guest to My Bookings, where this browser keeps the reference.
    await popup.getByRole('link', { name: 'My Bookings' }).click();
    await expect(page).toHaveURL(/\/booking-history$/);
    await expect(page.locator('section[aria-labelledby="saved-bookings"]')).toContainText(ref);

    await page.getByLabel('Mobile Number', { exact: true }).fill(customerMobile);
    await page.getByRole('button', { name: 'Find bookings' }).click();
    await expect(page.getByRole('list', { name: 'Matching bookings' })).toContainText(ref);
    await expect(page.getByLabel('6-Digit OTP')).toHaveCount(0);

    await page.goto(`${CUSTOMER_URL}/track`, { waitUntil: 'domcontentloaded' });
    // Tracking checks the reference and the mobile number together.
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
