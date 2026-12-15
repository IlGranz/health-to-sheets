import { coverageText, dayName, sentText } from '../freshness';
import * as fs from 'fs';
import * as path from 'path';

const today = '2026-12-15';

describe('freshness', () => {
  it('names today, yesterday and older days', () => {
    expect(dayName('2026-12-15', today)).toBe('oggi');
    expect(dayName('2026-12-14', today)).toBe('ieri');
    expect(dayName('2026-12-10', today)).toMatch(/^10 dic/);
  });
  it('says how far the data goes, apart from when it was sent', () => {
    expect(coverageText('2026-12-14', today)).toBe('a ieri');
    expect(coverageText('2026-12-15', today)).toBe('a oggi');
    expect(coverageText('2026-12-10', today)).toMatch(/^al 10 dic/);
    expect(sentText({ at: '2026-12-15 04:12', how: 'auto' }, today)).toBe('oggi alle 04:12, automatico');
    expect(sentText({ at: '2026-12-14 21:30', how: 'manual' }, today)).toBe('ieri alle 21:30');
  });
});

describe('haptics', () => {
  it('the automatic sync never vibrates: it does not use Quiete or expo-haptics', () => {
    const src = fs.readFileSync(path.join(__dirname, '..', 'autosync.ts'), 'utf8');
    expect(src).not.toMatch(/haptic|quiete/i);
  });
});
