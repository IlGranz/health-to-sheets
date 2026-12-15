// Reading the owner's data from Health Connect. Daily numbers come from Health Connect's aggregate
// reads, which merge the apps that write the same data (Samsung Health, the phone's own step
// counter, Hevy, RENPHO…) by the app priority set in Health Connect, instead of adding up
// overlapping raw records. Food is the exception: see dedupeFood. Health values are
// never logged: they only go to the screen and to the owner's Sheet.
import {
  FeatureStatus,
  HealthConnectFeature,
  SdkAvailabilityStatus,
  SleepStageType,
  aggregateRecord,
  getFeatureStatus,
  getGrantedPermissions,
  getSdkStatus,
  initialize,
  openHealthConnectSettings,
  readRecords,
  requestPermission,
  type AggregateResultRecordType,
  type BackgroundAccessPermission,
  type Permission,
  type ReadHealthDataHistoryPermission,
  type RecordType,
} from 'react-native-health-connect';
import { dayBounds, dayKey, localTime } from './days';

/** The data types v1 reads: steps, food, heart rate, resting heart rate and sleep. */
export const TYPES = ['Steps', 'Nutrition', 'HeartRate', 'RestingHeartRate', 'SleepSession'] as const;
export type DataType = (typeof TYPES)[number];

export const TYPE_LABEL: Record<DataType, string> = {
  Steps: 'Passi',
  Nutrition: 'Cibo',
  HeartRate: 'Battito',
  RestingHeartRate: 'Battito a riposo',
  SleepSession: 'Sonno',
};

const SOURCE_LABEL: Record<string, string> = {
  'com.sec.android.app.shealth': 'Samsung Health',
  'com.hevy': 'Hevy',
  'com.renpho.health': 'RENPHO Health',
};
export const sourceLabel = (pkg?: string) => (pkg ? SOURCE_LABEL[pkg] ?? pkg : 'sconosciuta');

const SAMSUNG = 'com.sec.android.app.shealth';

/* ---------- availability and permissions ---------- */

export type HealthState =
  | { available: false; reason: string }
  | {
      available: true;
      granted: Set<DataType>;
      historyAvailable: boolean;
      /** The phone lets apps read Health Connect while they are not on screen. */
      backgroundAvailable: boolean;
      /** The owner allowed it (needed by the automatic daily sync). */
      backgroundGranted: boolean;
    };

export async function checkHealth(): Promise<HealthState> {
  const status = await getSdkStatus();
  if (status === SdkAvailabilityStatus.SDK_UNAVAILABLE_PROVIDER_UPDATE_REQUIRED) {
    return { available: false, reason: 'Health Connect va aggiornato dal Play Store.' };
  }
  if (status !== SdkAvailabilityStatus.SDK_AVAILABLE) {
    return { available: false, reason: 'Health Connect non è disponibile su questo telefono.' };
  }
  await initialize();
  const historyAvailable =
    (await getFeatureStatus(HealthConnectFeature.READ_HEALTH_DATA_HISTORY)) === FeatureStatus.AVAILABLE;
  const backgroundAvailable =
    (await getFeatureStatus(HealthConnectFeature.READ_HEALTH_DATA_IN_BACKGROUND)) === FeatureStatus.AVAILABLE;
  return { available: true, historyAvailable, backgroundAvailable, ...(await grantedPermissions()) };
}

export type Granted = { granted: Set<DataType>; backgroundGranted: boolean };

/** What the owner allowed: the data types, and reading while the app is not on screen. */
export async function grantedPermissions(): Promise<Granted> {
  const list = await getGrantedPermissions();
  const granted = new Set<DataType>();
  let backgroundGranted = false;
  for (const p of list) {
    if (p.accessType !== 'read') continue;
    if (p.recordType === 'BackgroundAccessPermission') backgroundGranted = true;
    else if ((TYPES as readonly string[]).includes(p.recordType)) granted.add(p.recordType as DataType);
  }
  return { granted, backgroundGranted };
}

/**
 * Opens Health Connect's own dialog. Asks for older data and for background reads (the automatic
 * sync) too, when the phone supports them.
 */
export async function askPermissions(historyAvailable: boolean, backgroundAvailable: boolean): Promise<Granted> {
  const read: (Permission | ReadHealthDataHistoryPermission | BackgroundAccessPermission)[] =
    TYPES.map((recordType) => ({ accessType: 'read', recordType }));
  if (historyAvailable) read.push({ accessType: 'read', recordType: 'ReadHealthDataHistory' });
  if (backgroundAvailable) read.push({ accessType: 'read', recordType: 'BackgroundAccessPermission' });
  await requestPermission(read);
  return grantedPermissions();
}

export { openHealthConnectSettings };

/* ---------- low-level reads ---------- */

function range(start: Date, end: Date) {
  return { operator: 'between' as const, startTime: start.toISOString(), endTime: end.toISOString() };
}

export async function readAll<T extends RecordType>(type: T, start: Date, end: Date, dataOriginFilter?: string[]) {
  const out = [];
  let pageToken: string | undefined;
  do {
    const r = await readRecords(type, { timeRangeFilter: range(start, end), pageSize: 1000, pageToken, dataOriginFilter });
    out.push(...r.records);
    pageToken = r.pageToken || undefined;
  } while (pageToken);
  return out;
}

export async function aggregate<T extends AggregateResultRecordType>(type: T, start: Date, end: Date, dataOriginFilter?: string[]) {
  return aggregateRecord({ recordType: type, timeRangeFilter: range(start, end), dataOriginFilter });
}

const round1 = (n: number) => Math.round(n * 10) / 10;

/* ---------- food: Samsung Health writes some meals twice ---------- */

type Food = Awaited<ReturnType<typeof readAll<'Nutrition'>>>[number];

/** Two records closer than this, and otherwise identical, are one meal written twice. */
const SAME_MEAL_MS = 60 * 1000;

/** Samsung Health sometimes writes the same meal twice into Health Connect: same app, same time,
 *  same name and same values, different record id (seen on a real phone, where two meals of
 *  one day were doubled; the start times differed by a few milliseconds). Health Connect's aggregate
 *  adds both, so food is summed here from the raw records, keeping one of each identical group. */
export function dedupeFood(records: Food[]) {
  /** Start times of the records kept so far, per app, name and values. */
  const kept = new Map<string, number[]>();
  const unique: Food[] = [];
  const duplicates: Food[] = [];
  for (const r of records) {
    // Same app, same name and same values, starting less than a minute apart. Comparing the distance
    // instead of the minute also catches a pair on either side of a minute (20:00:59.9 and 20:01:00.0).
    // End time and meal type are left out: they are not what makes two meals different.
    const key = [
      r.metadata?.dataOrigin, (r.name ?? '').trim().toLowerCase(),
      Math.round(r.energy?.inKilocalories ?? 0), round1(r.protein?.inGrams ?? 0),
      round1(r.totalFat?.inGrams ?? 0), round1(r.totalCarbohydrate?.inGrams ?? 0),
    ].join('|');
    const t = Date.parse(r.startTime);
    const times = kept.get(key) ?? [];
    if (times.some((k) => Math.abs(k - t) < SAME_MEAL_MS)) duplicates.push(r);
    else { kept.set(key, [...times, t]); unique.push(r); }
  }
  return { unique, duplicates };
}

function sumFood(list: Food[]) {
  return {
    kcal: list.reduce((t, r) => t + (r.energy?.inKilocalories ?? 0), 0),
    protein: list.reduce((t, r) => t + (r.protein?.inGrams ?? 0), 0),
    fat: list.reduce((t, r) => t + (r.totalFat?.inGrams ?? 0), 0),
    carbs: list.reduce((t, r) => t + (r.totalCarbohydrate?.inGrams ?? 0), 0),
  };
}

/* ---------- the rows sent to the Sheet ---------- */

/** One row of the "Giorni" tab. null means "no data that day", which becomes an empty cell. A field
 *  left out (undefined) was not read, because Health Connect gives no permission for it: the script
 *  then keeps what the Sheet already has, instead of blanking a value synced earlier. */
export type DayRow = {
  date: string;
  steps?: number | null;
  kcal?: number | null;
  protein_g?: number | null;
  fat_g?: number | null;
  carbs_g?: number | null;
  min_hr?: number | null;
  sleep_min?: number | null;
  /** "completo", "da controllare" or "giornata in corso". See findGaps. */
  status: string;
  /** Why a day is "da controllare": what Samsung Health did not write into Health Connect. */
  gaps: string;
};

/** One row of the "Sonno" tab: one sleep session, keyed by its Health Connect id. */
export type NightRow = {
  id: string;
  night: string;
  start: string;
  end: string;
  asleep_min: number;
  awake_min: number;
  light_min: number;
  deep_min: number;
  rem_min: number;
  source: string;
};

/* ---------- days Health Connect has holes in ---------- */

/** A stretch with no heart-rate sample this long means nothing was written for it. */
const GAP_MS = 2 * 3600 * 1000;
const hhmm = (ms: number, dayEnd: number) => (ms >= dayEnd ? '24:00' : localTime(new Date(ms)).slice(11));

/** Samsung Health sometimes stops writing to Health Connect for hours or days and never fills the
 *  hole in (seen on a real phone: once for about two days). Then steps, food, heart
 *  rate and sleep for that stretch are missing or stale, and nothing read from Health Connect can be
 *  right. The watch measures heart rate all day, so a long stretch without samples is the clearest
 *  sign; a missing Samsung daily step record is the other one. The text says what is missing. */
async function findGaps(key: string, granted: Set<DataType>, hr: HeartSample[]): Promise<{ status: string; gaps: string }> {
  const { start, end } = dayBounds(key);
  const isToday = key === dayKey(new Date());
  const until = isToday ? Date.now() : end.getTime();
  const found: string[] = [];
  if (granted.has('HeartRate')) {
    const times = hr.map((x) => x.t).filter((t) => t < until).sort((a, b) => a - b);
    if (!times.length) found.push('nessun dato in tutto il giorno');
    else {
      // Today the last hour or two may simply not be written yet, so only past holes count.
      const edges = [start.getTime(), ...times, ...(isToday ? [] : [end.getTime()])];
      const holes: string[] = [];
      for (let i = 1; i < edges.length; i++) {
        if (edges[i] - edges[i - 1] >= GAP_MS) holes.push(`${hhmm(edges[i - 1], end.getTime())}–${hhmm(edges[i], end.getTime())}`);
      }
      if (holes.length) found.push(`nessun dato ${holes.join(', ')}`);
    }
  }
  if (granted.has('Steps') && !isToday) {
    const samsungSteps = await readAll('Steps', start, end, [SAMSUNG]);
    if (!samsungSteps.length) found.push('manca il totale passi di Samsung');
  }
  // A hole means Samsung Health wrote nothing for that stretch: steps, food, heart rate and sleep
  // can all be short, not only heart rate (on one such day steps and food were wrong too).
  const gaps = found.length ? `${found.join('; ')}. Passi, cibo, battito e sonno possono essere incompleti` : '';
  if (isToday) return { status: 'giornata in corso', gaps };
  return { status: found.length ? 'da controllare' : 'completo', gaps };
}

type HeartSample = { t: number; bpm: number };

/** Every heart-rate sample measured during the day, from all apps. Read once per day: the gaps and
 *  the minimum both come from it. */
async function heartSamples(start: Date, end: Date): Promise<HeartSample[]> {
  return (await readAll('HeartRate', start, end))
    .flatMap((r) => r.samples.map((x) => ({ t: Date.parse(x.time), bpm: x.beatsPerMinute })))
    .filter((x) => x.t >= start.getTime() && x.t < end.getTime());
}

async function readDay(key: string, granted: Set<DataType>): Promise<DayRow> {
  const { start, end } = dayBounds(key);
  const hr = granted.has('HeartRate') ? await heartSamples(start, end) : [];
  const row: DayRow = { date: key, ...(await findGaps(key, granted, hr)) };
  if (granted.has('Steps')) {
    const r = await aggregate('Steps', start, end);
    row.steps = r.dataOrigins.length ? Math.round(r.COUNT_TOTAL) : null;
  }
  if (granted.has('Nutrition')) {
    const { unique } = dedupeFood(await readAll('Nutrition', start, end));
    const t = sumFood(unique);
    row.kcal = unique.length ? Math.round(t.kcal) : null;
    row.protein_g = unique.length ? round1(t.protein) : null;
    row.fat_g = unique.length ? round1(t.fat) : null;
    row.carbs_g = unique.length ? round1(t.carbs) : null;
  }
  // The minimum of the day's samples: what Health Connect's BPM_MIN gives, without reading them twice.
  // (reduce, not Math.min(...): a day can hold tens of thousands of samples.)
  if (granted.has('HeartRate')) row.min_hr = hr.length ? Math.round(hr.reduce((m, x) => Math.min(m, x.bpm), Infinity)) : null;
  // No resting heart rate column: Samsung Health does not write it into Health Connect (no record in
  // a whole real history, checked in December 2026). The diagnostic view still looks for it.
  return row;
}

const minutes = (a: string, b: string) => Math.max(0, Math.round((Date.parse(b) - Date.parse(a)) / 60000));

/** Sleep sessions that end between the start of `fromKey` and the end of `toKey`. A night belongs
 *  to the day it ends (the morning you wake up). */
async function readNights(fromKey: string, toKey: string): Promise<NightRow[]> {
  const from = dayBounds(fromKey).start;
  const to = dayBounds(toKey).end;
  const lookBack = new Date(from.getTime() - 24 * 3600 * 1000);
  const sessions = await readAll('SleepSession', lookBack, to);
  const rows: NightRow[] = [];
  for (const s of sessions) {
    const endMs = Date.parse(s.endTime);
    if (endMs < from.getTime() || endMs >= to.getTime()) continue;
    const by: Record<number, number> = {};
    for (const st of s.stages ?? []) by[st.stage] = (by[st.stage] ?? 0) + minutes(st.startTime, st.endTime);
    const awake = (by[SleepStageType.AWAKE] ?? 0) + (by[SleepStageType.OUT_OF_BED] ?? 0);
    const light = by[SleepStageType.LIGHT] ?? 0;
    const deep = by[SleepStageType.DEEP] ?? 0;
    const rem = by[SleepStageType.REM] ?? 0;
    rows.push({
      id: s.metadata?.id ?? `${s.startTime}-${s.metadata?.dataOrigin ?? ''}`,
      night: dayKey(new Date(endMs)),
      start: localTime(new Date(s.startTime)),
      end: localTime(new Date(endMs)),
      // Slept = light + deep + REM, as the Sheet's header says. A session written without stages
      // (some apps do that) counts whole.
      asleep_min: s.stages?.length ? light + deep + rem : minutes(s.startTime, s.endTime),
      awake_min: awake,
      light_min: light,
      deep_min: deep,
      rem_min: rem,
      source: sourceLabel(s.metadata?.dataOrigin),
    });
  }
  return rows;
}

/** Days read from Health Connect at the same time. */
const PARALLEL_DAYS = 3;

/** Reads every day from `fromKey` to `toKey` (local dates, both included). */
export async function readRange(fromKey: string, toKey: string, granted: Set<DataType>, onDay?: (n: number, of: number) => void) {
  const keys: string[] = [];
  for (let d = dayBounds(fromKey).start; dayKey(d) <= toKey; d = dayBounds(dayKey(d)).end) keys.push(dayKey(d));
  // A few days at a time: most of the time is spent waiting on Health Connect, and a small number
  // keeps clear of its read rate limits. The rows stay in date order.
  const days: DayRow[] = new Array(keys.length);
  let next = 0;
  let done = 0;
  const worker = async () => {
    while (next < keys.length) {
      const i = next++;
      days[i] = await readDay(keys[i], granted);
      onDay?.(++done, keys.length);
    }
  };
  await Promise.all(Array.from({ length: Math.min(PARALLEL_DAYS, keys.length) }, worker));
  if (!granted.has('SleepSession')) return { days, nights: [] };
  const nights = await readNights(fromKey, toKey);
  // Daily sleep: the nights ending that day. When Samsung Health wrote one, only its sessions count,
  // so a second app tracking the same night is not added twice.
  for (const day of days) {
    const mine = nights.filter((n) => n.night === day.date);
    day.sleep_min = null;
    if (!mine.length) continue;
    const samsung = mine.filter((n) => n.source === sourceLabel(SAMSUNG));
    day.sleep_min = (samsung.length ? samsung : mine).reduce((t, n) => t + n.asleep_min, 0);
  }
  return { days, nights };
}

/* ---------- the diagnostic view: one day, raw records per source app ---------- */

export type SourceLine = { source: string; text: string };
export type Diagnosis = {
  type: DataType;
  /** What Health Connect's aggregate gives for the day (what the Sheet gets). */
  total: string;
  /** Per source app: how many raw records and what they add up to. */
  sources: SourceLine[];
  /** Single records worth seeing one by one (food, resting heart rate, sleep sessions). */
  items: string[];
};

const groupBy = <T,>(list: T[], key: (x: T) => string) => {
  const m = new Map<string, T[]>();
  for (const x of list) m.set(key(x), [...(m.get(key(x)) ?? []), x]);
  return m;
};
const origin = (r: { metadata?: { dataOrigin?: string } }) => r.metadata?.dataOrigin ?? '';
const n0 = (n: number) => Math.round(n).toLocaleString('it-IT');
const g1 = (n: number) => round1(n).toLocaleString('it-IT');

export async function diagnose(key: string, granted: Set<DataType>): Promise<Diagnosis[]> {
  const { start, end } = dayBounds(key);
  const out: Diagnosis[] = [];

  if (granted.has('Steps')) {
    const agg = await aggregate('Steps', start, end);
    const raw = await readAll('Steps', start, end);
    const sources: SourceLine[] = [];
    for (const [src, list] of groupBy(raw, origin)) {
      const own = await aggregate('Steps', start, end, [src]);
      sources.push({
        source: sourceLabel(src),
        text: `${list.length} record, somma grezza ${n0(list.reduce((t, r) => t + r.count, 0))}, totale della sola app ${n0(own.COUNT_TOTAL)}`,
      });
    }
    out.push({ type: 'Steps', total: agg.dataOrigins.length ? n0(agg.COUNT_TOTAL) : 'nessun dato', sources, items: [] });
  }

  if (granted.has('Nutrition')) {
    const agg = await aggregate('Nutrition', start, end);
    const raw = (await readAll('Nutrition', start, end)).sort((a, b) => a.startTime.localeCompare(b.startTime));
    const { unique, duplicates } = dedupeFood(raw);
    const sources: SourceLine[] = [];
    for (const [src, list] of groupBy(raw, origin)) {
      const dup = duplicates.filter((d) => origin(d) === src).length;
      sources.push({ source: sourceLabel(src), text: `${list.length} record${dup ? `, di cui ${dup} doppioni scartati` : ''}` });
    }
    if (duplicates.length && agg.dataOrigins.length) {
      sources.push({ source: 'Health Connect da solo', text: `${n0(agg.ENERGY_TOTAL?.inKilocalories ?? 0)} kcal, contando anche i doppioni` });
    }
    const items = raw.map((r) => {
      const what = r.name || `pasto tipo ${r.mealType}`;
      const dup = duplicates.includes(r) ? ' · doppione, scartato' : '';
      return `${localTime(new Date(r.startTime)).slice(11)} ${what}: ${n0(r.energy?.inKilocalories ?? 0)} kcal, P ${g1(r.protein?.inGrams ?? 0)} G ${g1(r.totalFat?.inGrams ?? 0)} C ${g1(r.totalCarbohydrate?.inGrams ?? 0)} (${sourceLabel(origin(r))})${dup}`;
    });
    const t = sumFood(unique);
    const total = unique.length
      ? `${n0(t.kcal)} kcal, proteine ${g1(t.protein)} g, grassi ${g1(t.fat)} g, carboidrati ${g1(t.carbs)} g`
      : 'nessun dato';
    out.push({ type: 'Nutrition', total, sources, items });
  }

  if (granted.has('HeartRate')) {
    const agg = await aggregate('HeartRate', start, end);
    const raw = await readAll('HeartRate', start, end);
    const sources: SourceLine[] = [];
    for (const [src, list] of groupBy(raw, origin)) {
      const bpm = list.flatMap((r) => r.samples.map((s) => s.beatsPerMinute));
      sources.push({
        source: sourceLabel(src),
        text: bpm.length ? `${list.length} record, ${bpm.length} misure, min ${Math.min(...bpm)} max ${Math.max(...bpm)}` : `${list.length} record senza misure`,
      });
    }
    const total = agg.dataOrigins.length && agg.MEASUREMENTS_COUNT > 0
      ? `minimo ${n0(agg.BPM_MIN)}, medio ${n0(agg.BPM_AVG)}, massimo ${n0(agg.BPM_MAX)} (${n0(agg.MEASUREMENTS_COUNT)} misure)`
      : 'nessun dato';
    out.push({ type: 'HeartRate', total, sources, items: [] });
  }

  if (granted.has('RestingHeartRate')) {
    const agg = await aggregate('RestingHeartRate', start, end);
    const raw = await readAll('RestingHeartRate', start, end);
    const sources = [...groupBy(raw, origin)].map(([src, list]) => ({ source: sourceLabel(src), text: `${list.length} record` }));
    const items = raw.map((r) => `${localTime(new Date(r.time)).slice(11)}: ${r.beatsPerMinute} bpm (${sourceLabel(origin(r))})`);
    out.push({
      type: 'RestingHeartRate',
      total: agg.dataOrigins.length ? `${n0(agg.BPM_AVG)} bpm` : 'nessun record in Health Connect',
      sources,
      items,
    });
  }

  if (granted.has('SleepSession')) {
    const nights = await readNights(key, key);
    const sources = [...groupBy(nights, (n) => n.source)].map(([src, list]) => ({
      source: src,
      text: `${list.length} sessioni, ${n0(list.reduce((t, n) => t + n.asleep_min, 0))} min di sonno`,
    }));
    const items = nights.map(
      (n) => `${n.start.slice(11)}–${n.end.slice(11)}: dormito ${n.asleep_min} min (leggero ${n.light_min}, profondo ${n.deep_min}, REM ${n.rem_min}, sveglio ${n.awake_min}) · ${n.source}`,
    );
    out.push({ type: 'SleepSession', total: nights.length ? `${nights.length} sessioni che finiscono oggi` : 'nessun dato', sources, items });
  }

  return out;
}
