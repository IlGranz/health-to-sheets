// What the first page says about the data: how far the Sheet is covered, and when it was last sent.
// Two different things: after the automatic sync at 04:12 the Sheet covers "until yesterday" while
// the last send was "today at 04:12".
import { addDays, dayLabel } from './days';
import type { LastSent } from './sheet';

/** "oggi", "ieri" or "14 dic" for a day key, seen from `today`. */
export function dayName(key: string, today: string): string {
  if (key === today) return 'oggi';
  if (key === addDays(today, -1)) return 'ieri';
  const [y, m, d] = key.split('-').map(Number);
  return new Date(y, m - 1, d).toLocaleDateString('it-IT', { day: 'numeric', month: 'short' }).replace('.', '');
}

/** The end of "Dati fino …": "a oggi", "a ieri" or "al 14 dic". */
export function coverageText(lastSync: string, today: string): string {
  const n = dayName(lastSync, today);
  return n === 'oggi' || n === 'ieri' ? `a ${n}` : `al ${n}`;
}

/** The end of "Ultimo invio: …": "oggi alle 07:12", with ", automatico" for the automatic sync. */
export function sentText(sent: LastSent, today: string): string {
  const day = sent.at.slice(0, 10);
  const n = day === today || day === addDays(today, -1) ? dayName(day, today) : dayLabel(day);
  return `${n} alle ${sent.at.slice(11, 16)}${sent.how === 'auto' ? ', automatico' : ''}`;
}
