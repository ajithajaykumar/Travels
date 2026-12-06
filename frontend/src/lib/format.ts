export function formatMoney(amount: string | number, currency = 'INR'): string {
  const num = Number(amount);
  if (Number.isNaN(num)) return `${currency} ${amount}`;
  if (currency === 'INR') {
    return `₹${num.toLocaleString('en-IN', { maximumFractionDigits: 0 })}`;
  }
  return `${currency} ${num.toLocaleString('en-US', { maximumFractionDigits: 2 })}`;
}
