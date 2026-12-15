// Health Connect is replaced by an in-memory list of raw records, so these tests run the app's real
// reading code: food duplicates, the daily rows, sleep and the gap flags.
import { dedupeFood, readRange, type DataType } from '../health';

type Rec = { type: string; startTime?: string; endTime?: string; time?: string; metadata: { id: string; dataOrigin: string }; [k: string]: unknown };
let mockStore: Rec[] = [];

jest.mock('react-native-health-connect', () => ({
  SleepStageType: jest.requireActual('react-native-health-connect/src/constants').SleepStageType,
  readRecords: jest.fn(async (type: string, o: { timeRangeFilter: { startTime: string; endTime: string }; dataOriginFilter?: string[] }) => {
    const a = Date.parse(o.timeRangeFilter.startTime);
    const b = Date.parse(o.timeRangeFilter.endTime);
    const records = mockStore.filter((r) => {
      const s = Date.parse(r.startTime ?? r.time!);
      const e = Date.parse(r.endTime ?? r.time!);
      return r.type === type && s < b && e >= a && (!o.dataOriginFilter || o.dataOriginFilter.includes(r.metadata.dataOrigin));
    });
    return { records, pageToken: undefined };
  }),
  aggregateRecord: jest.fn(async (o: { recordType: string; timeRangeFilter: { startTime: string; endTime: string } }) => {
    const a = Date.parse(o.timeRangeFilter.startTime);
    const b = Date.parse(o.timeRangeFilter.endTime);
    const list = mockStore.filter((r) => r.type === o.recordType && Date.parse(r.startTime!) >= a && Date.parse(r.startTime!) < b);
    return { COUNT_TOTAL: list.reduce((t, r) => t + (r.count as number), 0), dataOrigins: [...new Set(list.map((r) => r.metadata.dataOrigin))] };
  }),
}));

const SAMSUNG = 'com.sec.android.app.shealth';
const at = (day: number, h: number, m = 0, s = 0, ms = 0) => new Date(2026, 11, day, h, m, s, ms).toISOString();
let n = 0;
const meta = (dataOrigin = SAMSUNG) => ({ id: `r${++n}`, dataOrigin });

const food = (startTime: string, kcal: number, name = 'Pranzo', dataOrigin = SAMSUNG): Rec => ({
  type: 'Nutrition', startTime, endTime: startTime, name, metadata: meta(dataOrigin),
  energy: { inKilocalories: kcal }, protein: { inGrams: 10 }, totalFat: { inGrams: 5 }, totalCarbohydrate: { inGrams: 50 },
});
/** Heart-rate samples every 10 minutes from `fromH` to `toH` (hours) of a day. */
const heart = (day: number, fromH: number, toH: number, bpm = 60): Rec[] => {
  const out: Rec[] = [];
  for (let t = fromH * 60; t < toH * 60; t += 10) {
    const time = at(day, 0, t);
    out.push({ type: 'HeartRate', startTime: time, endTime: time, metadata: meta(), samples: [{ time, beatsPerMinute: bpm }] });
  }
  return out;
};
const steps = (day: number, count: number): Rec => ({ type: 'Steps', startTime: at(day, 0), endTime: at(day, 23, 59), count, metadata: meta() });

const ALL = new Set<DataType>(['Steps', 'Nutrition', 'HeartRate', 'SleepSession']);

beforeEach(() => { mockStore = []; });

describe('dedupeFood', () => {
  it('drops a meal written twice, also when the two times sit on either side of a minute', () => {
    const a = food(at(10, 20, 0, 59, 990), 300);
    const b = food(at(10, 20, 1, 0, 5), 300);
    const { unique, duplicates } = dedupeFood([a, b] as never);
    expect(unique).toEqual([a]);
    expect(duplicates).toEqual([b]);
  });

  it('keeps the same food eaten again later, a different food, and the same food from another app', () => {
    const list = [food(at(10, 10), 100), food(at(10, 10, 5), 100), food(at(10, 10), 120), food(at(10, 10), 100, 'Pranzo', 'com.other')];
    expect(dedupeFood(list as never).unique).toHaveLength(4);
  });
});

describe('readRange', () => {
  it('builds the daily row: steps, food without duplicates, minimum heart rate of the day', async () => {
    mockStore = [
      steps(10, 8000),
      food(at(10, 13, 0, 0, 1), 500), food(at(10, 13, 0, 0, 4), 500), food(at(10, 20), 200),
      ...heart(10, 0, 24, 70),
      { type: 'HeartRate', startTime: at(10, 3), endTime: at(10, 3), metadata: meta(), samples: [{ time: at(10, 3), beatsPerMinute: 48 }] },
      // A sample of the day before, inside a record that reaches into the day: not the day's minimum.
      { type: 'HeartRate', startTime: at(9, 23, 59), endTime: at(10, 0, 1), metadata: meta(), samples: [{ time: at(9, 23, 59), beatsPerMinute: 40 }] },
    ];
    const { days } = await readRange('2026-12-10', '2026-12-10', ALL);
    expect(days[0]).toMatchObject({ date: '2026-12-10', steps: 8000, kcal: 700, protein_g: 20, fat_g: 10, carbs_g: 100, min_hr: 48, status: 'completo', gaps: '' });
  });

  it('reads several days at a time and keeps them in date order', async () => {
    mockStore = [steps(8, 100), steps(9, 200), steps(10, 300), steps(11, 400), steps(12, 500)];
    const seen: number[] = [];
    const { days } = await readRange('2026-12-08', '2026-12-12', new Set<DataType>(['Steps']), (n) => seen.push(n));
    expect(days.map((d) => [d.date, d.steps])).toEqual([
      ['2026-12-08', 100], ['2026-12-09', 200], ['2026-12-10', 300], ['2026-12-11', 400], ['2026-12-12', 500],
    ]);
    expect(seen).toEqual([1, 2, 3, 4, 5]);
  });

  it('leaves out what it has no permission to read, so the Sheet keeps it, and sends null for no data', async () => {
    mockStore = [...heart(10, 0, 24)];
    const { days } = await readRange('2026-12-10', '2026-12-10', new Set<DataType>(['HeartRate', 'Nutrition']));
    const sent = JSON.parse(JSON.stringify(days[0]));
    expect(sent).not.toHaveProperty('steps');
    expect(sent).not.toHaveProperty('sleep_min');
    expect(sent).toMatchObject({ kcal: null, protein_g: null, min_hr: 60 });
  });

  it('flags a day with a long hole in heart rate or without Samsung\'s step total', async () => {
    mockStore = [...heart(10, 0, 9), ...heart(10, 12, 24)];
    const { days } = await readRange('2026-12-10', '2026-12-10', ALL);
    expect(days[0].status).toBe('da controllare');
    expect(days[0].gaps).toContain('nessun dato 08:50–12:00');
    expect(days[0].gaps).toContain('manca il totale passi di Samsung');
  });

  it('counts sleep as light + deep + REM, and prefers Samsung Health\'s sessions', async () => {
    const stage = (stage: number, h1: number, m1: number, h2: number, m2: number) => ({ stage, startTime: at(10, h1, m1), endTime: at(10, h2, m2) });
    mockStore = [
      {
        type: 'SleepSession', startTime: at(10, 0), endTime: at(10, 7), metadata: meta(),
        // 60 light + 90 deep + 60 REM + 30 awake + 180 generic "sleeping" + 60 light
        stages: [stage(4, 0, 0, 1, 0), stage(5, 1, 0, 2, 30), stage(6, 2, 30, 3, 30), stage(1, 3, 30, 4, 0), stage(2, 4, 0, 7, 0)],
      },
      { type: 'SleepSession', startTime: at(10, 0, 30), endTime: at(10, 6), metadata: meta('com.other'), stages: [] },
    ];
    const { days, nights } = await readRange('2026-12-10', '2026-12-10', ALL);
    const samsung = nights.find((x) => x.source === 'Samsung Health')!;
    expect(samsung).toMatchObject({ asleep_min: 210, light_min: 60, deep_min: 90, rem_min: 60, awake_min: 30, night: '2026-12-10' });
    // A session written without stages counts whole.
    expect(nights.find((x) => x.source === 'com.other')!.asleep_min).toBe(330);
    expect(days[0].sleep_min).toBe(210);
  });
});
