// Calendar dates as YYYY-MM-DD strings, computed in UTC so that no time zone shifts a day.
export const iso = (d) => d.toISOString().slice(0, 10);
export const today = () => iso(new Date());
export const isDate = (s) => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(s + 'T00:00:00Z')) && iso(new Date(s + 'T00:00:00Z')) === s;
export const addDays = (s, n) => iso(new Date(Date.parse(s + 'T00:00:00Z') + n * 864e5));

/** Add months, clamping to the end of the month (31 Jan + 1 month = 28/29 Feb). */
export function addMonths(s, n) {
  const d = new Date(s + 'T00:00:00Z');
  const day = d.getUTCDate();
  d.setUTCDate(1);
  d.setUTCMonth(d.getUTCMonth() + n);
  const last = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();
  d.setUTCDate(Math.min(day, last));
  return iso(d);
}

/** Next date of a recurring payment, or null for a one-off one. */
export function nextOccurrence(date, cycle, every = 1) {
  switch (cycle) {
    case 'daily': return addDays(date, every);
    case 'weekly': return addDays(date, 7 * every);
    case 'monthly': return addMonths(date, every);
    case 'yearly': return addMonths(date, 12 * every);
    default: return null;
  }
}

/** Monthly cost of a subscription (average month of 30.4375 days). */
export function monthlyCost(price, cycle, every = 1) {
  const days = { daily: 1, weekly: 7, monthly: 30.4375, yearly: 365.25 }[cycle];
  return days ? Math.round(((price * 30.4375) / (days * every)) * 100) / 100 : null;
}
