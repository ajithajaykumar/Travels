import { expect, type Page } from '@playwright/test';

export const CUSTOMER_URL = process.env.E2E_CUSTOMER_URL || 'http://127.0.0.1:5173';
export const ADMIN_URL = process.env.E2E_ADMIN_URL || 'http://127.0.0.1:5174';

export function tomorrowIST(): string {
  const tomorrow = new Date(Date.now() + 24 * 60 * 60 * 1000);
  return new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Kolkata' }).format(tomorrow);
}

export async function createGuestBooking(
  page: Page,
  opts: {
    name: string;
    phone: string;
    email: string;
    pickup?: string;
    destination?: string;
    pickupTime?: string;
  }
): Promise<string> {
  await page.goto(CUSTOMER_URL, { waitUntil: 'domcontentloaded' });

  await expect(page.locator('#cab-booking-title')).toHaveText('Book a Cab');

  await page.getByLabel('Pickup location').fill(opts.pickup || 'Chathiram Bus Stand, Trichy');
  await page.getByLabel('Destination').fill(opts.destination || 'Trichy → Madurai & Rameswaram');
  await page.getByLabel('Pickup date').fill(tomorrowIST());

  const timeInput = page.getByLabel('Pickup time (IST)');
  await timeInput.fill(opts.pickupTime || '10:30');
  await timeInput.press('Tab');

  await page.getByRole('button', { name: 'Check Fare' }).click();

  await expect(page.getByRole('heading', { name: 'Car and Fare' })).toBeVisible();
  const carSelect = page.locator('#reserve').getByRole('combobox', { name: 'Car', exact: true });
  await carSelect.selectOption({ index: 1 });
  await page.getByLabel('AC preference').selectOption('AC');
  await expect(page.getByText(/KGR Travels will confirm the final fare/)).toBeVisible();

  await page.getByRole('button', { name: 'Review trip' }).click();

  await expect(page.getByRole('heading', { name: 'Request a Cab' })).toBeVisible();
  await page.getByLabel('Name').fill(opts.name);
  await page.getByLabel('Mobile number').fill(opts.phone);
  await page.locator('#reserve').getByLabel('Email').fill(opts.email);

  const responsePromise = page.waitForResponse(
    (res) => res.url().includes('/api/v1/bookings/request') && res.request().method() === 'POST'
  );
  await page.getByRole('button', { name: 'Send cab request' }).click();
  const resp = await responsePromise;
  const body = (await resp.json()) as { booking_reference: string };

  const popup = page.getByRole('dialog');
  await expect(popup).toBeVisible();
  await expect(popup).toContainText('Booking sent to KGR Travels successfully');
  await expect(popup).not.toContainText(body.booking_reference);
  await popup.getByRole('button', { name: 'OK' }).click();
  await expect(popup).toHaveCount(0);

  return body.booking_reference;
}
