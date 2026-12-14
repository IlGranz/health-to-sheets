// Development only: reads every raw record of the v1 data types for a date range, plus what the
// app's daily aggregates give, and sends it all to a collector on the developer's PC through
// `adb reverse` (http://localhost:18765). Used to reconcile the Sheet with Samsung Health record by
// record. The release app never contains a call to it (see App.tsx, __DEV__).
import { getGrantedPermissions } from 'react-native-health-connect';
import { dayBounds, dayKey } from './days';
import { TYPES, aggregate, readAll } from './health';

const COLLECTOR = 'http://localhost:18765/dump';

export async function sendRawDump(fromKey: string, toKey: string, onStep?: (s: string) => void) {
  const granted = await getGrantedPermissions();
  const start = new Date(dayBounds(fromKey).start.getTime() - 24 * 3600 * 1000);
  const end = new Date(dayBounds(toKey).end.getTime() + 24 * 3600 * 1000);
  const missing = TYPES.filter((t) => !granted.some((g) => g.recordType === t));
  if (missing.length) throw new Error(`questa app non ha i permessi di Health Connect per: ${missing.join(', ')}`);
  const records: Record<string, unknown[]> = {};
  for (const t of TYPES) {
    onStep?.(`Leggo ${t}…`);
    records[t] = await readAll(t, start, end);
  }
  onStep?.('Leggo i totali giornalieri…');
  const days: unknown[] = [];
  for (let d = dayBounds(fromKey).start; dayKey(d) <= toKey; d = dayBounds(dayKey(d)).end) {
    const { start: s, end: e } = dayBounds(dayKey(d));
    days.push({
      day: dayKey(d),
      start: s.toISOString(),
      end: e.toISOString(),
      steps: await aggregate('Steps', s, e),
      nutrition: await aggregate('Nutrition', s, e),
      heartRate: await aggregate('HeartRate', s, e),
      restingHeartRate: await aggregate('RestingHeartRate', s, e),
      sleep: await aggregate('SleepSession', s, e),
    });
  }
  onStep?.('Cerco il battito a riposo in tutto lo storico…');
  const restingEver = await readAll('RestingHeartRate', new Date('2015-01-01T00:00:00Z'), new Date());
  const dump = {
    generatedAt: new Date().toISOString(),
    timezoneOffsetMinutes: -new Date().getTimezoneOffset(),
    range: { fromKey, toKey, start: start.toISOString(), end: end.toISOString() },
    granted,
    records,
    days,
    restingHeartRateAllHistory: restingEver,
  };
  onStep?.('Invio al PC…');
  const r = await fetch(COLLECTOR, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(dump) });
  if (!r.ok) throw new Error(`Il PC ha risposto ${r.status}`);
  return Object.fromEntries(Object.entries(records).map(([k, v]) => [k, v.length]));
}
