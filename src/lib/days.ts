// Local calendar days, as the owner sees them in Samsung Health: a day runs from local midnight to
// the next local midnight (23 or 25 hours on daylight-saving days).

const pad = (n: number) => String(n).padStart(2, '0');

/** "2026-12-14" for a moment, in the phone's time zone. */
export const dayKey = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

/** "2026-12-14 07:30" for a moment, in the phone's time zone. Google Sheets reads it as a date and time. */
export const localTime = (d: Date) => `${dayKey(d)} ${pad(d.getHours())}:${pad(d.getMinutes())}`;

export function dayBounds(key: string) {
  const [y, m, d] = key.split('-').map(Number);
  return { start: new Date(y, m - 1, d), end: new Date(y, m - 1, d + 1) };
}

export const addDays = (key: string, n: number) => {
  const [y, m, d] = key.split('-').map(Number);
  return dayKey(new Date(y, m - 1, d + n));
};

export const today = () => dayKey(new Date());

/** "lunedì 14 dicembre" */
export const dayLabel = (key: string) =>
  dayBounds(key).start.toLocaleDateString('it-IT', { weekday: 'long', day: 'numeric', month: 'long' });
