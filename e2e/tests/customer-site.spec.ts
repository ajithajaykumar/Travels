import { expect, test } from '@playwright/test';
import { CUSTOMER_URL, tomorrowIST } from './helpers';

test.describe('Customer Website (http://127.0.0.1:5173)', () => {
  test('TC-C1: Homepage renders hero, fleet cards, vehicle modal, and routes without login links', async ({ page, context }) => {
    const pageErrors: string[] = [];
    page.on('pageerror', (err) => pageErrors.push(err.message));

    await context.grantPermissions(['geolocation'], { origin: CUSTOMER_URL });
    await context.setGeolocation({ latitude: 10.7905, longitude: 78.7047 });
    await page.route('**/api/v1/public/bootstrap', async (route) => {
      const response = await route.fetch();
      await route.fulfill({ response, json: { ...await response.json(), location_search_available: true } });
    });
    await page.route('**/api/v1/public/locations/reverse', (route) => route.fulfill({
      json: { label: 'Chathiram Bus Stand, Tiruchirappalli, Tamil Nadu, India', latitude: 10.79, longitude: 78.7 },
    }));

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

  test('Destination suggestions list individual places and quote a single stop', async ({ page }) => {
    await page.route('**/api/v1/bookings/quote', (route) => route.fulfill({
      json: { quoted_price: '2310.00', currency: 'INR', ac_surcharge: '0', standard_route: false, route: null },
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
    const quoteRequest = page.waitForRequest('**/api/v1/bookings/quote');
    await page.locator('#reserve').getByRole('combobox', { name: 'Car', exact: true }).selectOption({ index: 1 });
    const quote = (await quoteRequest).postDataJSON();
    expect(quote.destination).toBe('Rameswaram');
    expect(quote.destination_id).toBeUndefined();
  });

  test('Address search supplies route points and the Leaflet preview opens on demand', async ({ page }) => {
    await page.route('**/api/v1/public/bootstrap', async (route) => {
      const response = await route.fetch();
      await route.fulfill({ response, json: { ...await response.json(), location_search_available: true } });
    });
    const place = { label: 'Meenakshi Temple, Madurai', latitude: 9.9197, longitude: 78.1194 };
    await page.route('**/api/v1/public/locations/search', (route) => route.fulfill({ json: [place] }));
    await page.route('https://tile.openstreetmap.org/**', (route) => route.fulfill({
      contentType: 'image/gif',
      body: Buffer.from('R0lGODlhAQABAIAAAP///wAAACH5BAEAAAAALAAAAAABAAEAAAICRAEAOw==', 'base64'),
    }));
    await page.route('**/api/v1/bookings/quote', (route) => {
      expect(route.request().postDataJSON().destination_coordinates).toEqual({ latitude: place.latitude, longitude: place.longitude });
      return route.fulfill({ json: {
        quoted_price: '2310.00', currency: 'INR', standard_route: false,
        route: { distance_km: 139.6, duration_minutes: 163, coordinates: [[78.69304, 10.83119], [78.1194, 9.9197]] },
      } });
    });

    await page.goto(CUSTOMER_URL, { waitUntil: 'domcontentloaded' });
    await page.getByLabel('Pickup location').fill('Chathiram Bus Stand, Trichy');
    await page.getByLabel('Destination').fill('Meenakshi Temple');
    await page.getByRole('button', { name: 'Find drop-off address' }).click();
    await page.getByRole('button', { name: place.label }).click();
    await page.getByLabel('Pickup date').fill(tomorrowIST());
    const timeInput = page.getByLabel('Pickup time (IST)');
    await timeInput.fill('10:30');
    await timeInput.press('Tab');
    await page.getByRole('button', { name: 'Check Fare' }).click();
    await page.locator('#reserve').getByRole('combobox', { name: 'Car', exact: true }).selectOption({ index: 1 });

    const routeSummary = '139.6 km driving · About 2 hr 43 min';
    await expect(page.getByText(routeSummary)).toBeVisible();
    const map = page.getByRole('region', { name: 'Estimated driving route map' });
    await expect(map).toHaveCount(0);
    await page.getByRole('button', { name: 'Show route map' }).click();
    const summary = page.getByRole('region', { name: 'Journey summary' });
    await expect(summary.getByText('139.6 km', { exact: true })).toBeVisible();
    await expect(summary.getByText('2 hr 43 min', { exact: true })).toBeVisible();
    await expect(summary.getByText('Chathiram Bus Stand, Trichy', { exact: true })).toBeVisible();
    await expect(summary.getByText(place.label, { exact: true })).toBeVisible();
    await expect(map).toBeVisible();
    await expect(map.locator('path[stroke="#1d4ed8"]')).toHaveAttribute('stroke-width', '5.5');
    await expect(map.locator('.leaflet-tile-loaded').first()).toBeVisible();
    await expect(map.getByRole('link', { name: 'OpenStreetMap contributors' })).toBeVisible();

    const initialHeight = await map.evaluate((element) => element.clientHeight);
    const viewport = page.viewportSize();
    expect(initialHeight).toBe((viewport?.width ?? 0) >= 768 ? 320 : 260);
    const pickupMarker = map.getByRole('button', { name: 'Pickup marker' });
    const destinationMarker = map.getByRole('button', { name: 'Destination marker' });
    const markerSeparation = () => map.evaluate((element) => {
      const pickup = element.querySelector('.route-map-pin-pickup');
      const destination = element.querySelector('.route-map-pin-destination');
      if (!pickup || !destination) return 0;
      const start = pickup.getBoundingClientRect();
      const finish = destination.getBoundingClientRect();
      return Math.hypot(start.x - finish.x, start.y - finish.y);
    });
    const initialSeparation = await markerSeparation();
    expect(initialSeparation).toBeGreaterThan(0);
    await page.getByRole('button', { name: 'Zoom in', exact: true }).click();
    await expect.poll(markerSeparation).toBeGreaterThan(initialSeparation);
    await page.getByRole('button', { name: 'Zoom out', exact: true }).click();
    await expect.poll(markerSeparation).toBeCloseTo(initialSeparation, 0);
    await page.getByRole('button', { name: 'Zoom in', exact: true }).click();
    await expect.poll(markerSeparation).toBeGreaterThan(initialSeparation);
    await page.getByRole('button', { name: 'Recenter route' }).click();
    await expect.poll(markerSeparation).toBeCloseTo(initialSeparation, 0);
    await pickupMarker.click();
    await expect(map.locator('.leaflet-popup-content').getByText('Chathiram Bus Stand, Trichy', { exact: true })).toBeVisible();
    await destinationMarker.click();
    await expect(map.locator('.leaflet-popup-content').getByText(place.label, { exact: true })).toBeVisible();

    await page.getByRole('button', { name: 'Fullscreen', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: 'Fullscreen driving route' });
    await expect(dialog).toBeVisible();
    await expect(dialog.getByRole('button', { name: 'Exit fullscreen' })).toBeFocused();
    await expect(dialog.getByRole('region', { name: 'Estimated driving route map' })).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Fullscreen', exact: true })).toBeFocused();

    if (viewport && viewport.width >= 1024) {
      await page.setViewportSize({ width: 820, height: 900 });
      await expect(map).toBeVisible();
      await expect.poll(() => map.evaluate((element) => {
        const bounds = element.getBoundingClientRect();
        const markers = [...element.querySelectorAll('.route-map-pin')];
        return markers.length === 2 && markers.every((marker) => {
          const rect = marker.getBoundingClientRect();
          return rect.left >= bounds.left && rect.right <= bounds.right && rect.top >= bounds.top && rect.bottom <= bounds.bottom;
        });
      })).toBe(true);
      await page.setViewportSize(viewport);
    }

    await page.getByRole('button', { name: 'Hide route map' }).click();
    await expect(map).toHaveCount(0);

    await page.getByRole('button', { name: 'Review trip' }).click();
    await expect(page.getByText(routeSummary)).toBeVisible();
  });

  test('Route loading and unavailable states preserve the standard fare and review step', async ({ page }) => {
    let releaseQuote!: () => void;
    const quoteDelay = new Promise<void>((resolve) => { releaseQuote = resolve; });
    await page.route('**/api/v1/bookings/quote', async (route) => {
      await quoteDelay;
      await route.fulfill({ json: { quoted_price: '2310.00', currency: 'INR', ac_surcharge: '0', standard_route: true, route: null } });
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
      await expect(page.getByText('Getting the driving route…')).toBeVisible();
    } finally {
      releaseQuote();
    }
    await expect(page.getByText('The route map is unavailable for this trip. You can still request a cab.')).toBeVisible();
    await expect(page.getByText('Estimated fare ₹2,310')).toBeVisible();
    await expect(page.getByText('Based on the standard route.')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Show route map' })).toHaveCount(0);
    await page.getByRole('button', { name: 'Review trip' }).click();
    await expect(page.getByRole('heading', { name: 'Request a Cab' })).toBeVisible();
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
