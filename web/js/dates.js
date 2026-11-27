// Calendar days in UTC, as YYYY-MM-DD strings, so a plan means the same thing on every machine.
export const today = () => new Date().toISOString().slice(0, 10);
const ms = (d) => Date.parse(`${d}T00:00:00Z`);
export const addDays = (d, n) => new Date(ms(d) + n * 86400000).toISOString().slice(0, 10);
export const daysBetween = (a, b) => Math.round((ms(b) - ms(a)) / 86400000);
export const valid = (d) => /^\d{4}-\d{2}-\d{2}$/.test(d) && Number.isFinite(ms(d));
export function label(d) {
  const t = new Date(ms(d));
  return `${['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][t.getUTCDay()]} ${t.getUTCDate()} ${['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][t.getUTCMonth()]}`;
}
export function nextFirst(from = today()) {
  const t = new Date(ms(from));
  return new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth() + 1, 1)).toISOString().slice(0, 10);
}
