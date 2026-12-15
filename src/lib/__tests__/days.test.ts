import { addDays, dayBounds, dayKey, localTime } from '../days';

describe('days', () => {
  it('formats a local day and time', () => {
    const d = new Date(2026, 11, 5, 7, 3);
    expect(dayKey(d)).toBe('2026-12-05');
    expect(localTime(d)).toBe('2026-12-05 07:03');
  });

  it('adds days across month and year ends', () => {
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
    expect(addDays('2026-03-01', -1)).toBe('2026-02-28');
    expect(addDays('2026-12-15', -2)).toBe('2026-12-13');
  });

  it('bounds a day from local midnight to the next local midnight', () => {
    const { start, end } = dayBounds('2026-12-14');
    expect(start.getTime()).toBe(new Date(2026, 11, 14).getTime());
    expect(end.getTime()).toBe(new Date(2026, 11, 15).getTime());
    expect(dayKey(end)).toBe('2026-12-15');
  });
});
