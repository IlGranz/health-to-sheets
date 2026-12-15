import type { DayRow, NightRow } from '../health';
import { parseLink, send } from '../sheet';

jest.mock('expo-secure-store', () => ({}));

const encode = (o: object) => btoa(JSON.stringify(o)).replace(/\+/g, '-').replace(/\//g, '_');

describe('parseLink', () => {
  const u = 'https://script.google.com/macros/s/abc/exec';

  it('reads the link printed by impostaCodice, inside any text', () => {
    const text = `Copia questo link: healthtosheets://collega#collega=${encode({ u, c: 'segreto' })} grazie`;
    expect(parseLink(text)).toEqual({ u, c: 'segreto' });
  });

  it('refuses an address that is not an Apps Script', () => {
    expect(parseLink(`#collega=${encode({ u: 'https://example.com/exec', c: 'x' })}`)).toBeNull();
  });

  it('refuses a link without a code, and text that is not a link', () => {
    expect(parseLink(`#collega=${encode({ u })}`)).toBeNull();
    expect(parseLink('ciao')).toBeNull();
    expect(parseLink('#collega=!!!')).toBeNull();
  });
});

describe('send', () => {
  const link = { u: 'https://script.google.com/macros/s/abc/exec', c: 'segreto' };
  const date = (i: number) => `2026-11-${String(i).padStart(2, '0')}`;
  const day = (i: number) => ({ date: date(i), status: 'completo', gaps: '' }) as DayRow;
  const night = (i: number) => ({ id: `n${i}`, night: date(i) }) as NightRow;
  let bodies: { days: DayRow[]; nights: NightRow[] }[] = [];

  beforeEach(() => {
    bodies = [];
    global.fetch = jest.fn(async (_u: unknown, init?: { body?: unknown }) => {
      const b = JSON.parse(String(init?.body));
      bodies.push(b);
      return { json: async () => ({ ok: true, scritti: { days: b.days.length, nights: b.nights.length } }) };
    }) as never;
  });

  it('sends 30 days in blocks of 7, each with the nights of its days', async () => {
    const days = Array.from({ length: 30 }, (_, i) => day(i + 1));
    const nights = [night(1), night(8), night(30)];
    expect(await send(link, days, nights)).toEqual({ days: 30, nights: 3 });
    expect(bodies.map((b) => b.days.length)).toEqual([7, 7, 7, 7, 2]);
    expect(bodies.map((b) => b.nights.map((n) => n.id))).toEqual([['n1'], ['n8'], [], [], ['n30']]);
    expect(bodies[0].days[0].date).toBe('2026-11-01');
  });

  it('stops at the first block that fails, with the reason', async () => {
    global.fetch = jest.fn(async () => ({ json: async () => ({ ok: false, errore: 'codice' }) })) as never;
    await expect(send(link, [day(1)], [])).rejects.toMatchObject({ kind: 'code' });
  });
});
