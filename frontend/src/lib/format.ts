export function formatMoney(amount: string | number | null, currency = 'INR', maximumFractionDigits = currency === 'INR' ? 0 : 2): string {
  if (amount === null) return 'Fare to be confirmed';
  const num = Number(amount);
  if (Number.isNaN(num)) return `${currency} ${amount}`;
  if (currency === 'INR') {
    return `₹${num.toLocaleString('en-IN', { maximumFractionDigits })}`;
  }
  return `${currency} ${num.toLocaleString('en-US', { maximumFractionDigits })}`;
}

export function getBookingPhone(phone?: string): { display: string; href: string } {
  const defaultNumber = '+91 93853 94338';
  const display = phone?.trim() || defaultNumber;
  const normalized = display.replace(/[^+\d]/g, '');
  return /^\+?\d{6,15}$/.test(normalized)
    ? { display, href: `tel:${normalized}` }
    : { display: defaultNumber, href: 'tel:+919385394338' };
}

export function normalizeWhatsAppDigits(phone: string, defaultCountryCode = '91'): string {
  const digits = (phone || '').replace(/\D/g, '');
  if (digits.length === 10) return `${defaultCountryCode}${digits}`;
  if (digits.length === 11 && digits.startsWith('0')) return `${defaultCountryCode}${digits.slice(1)}`;
  return digits;
}
