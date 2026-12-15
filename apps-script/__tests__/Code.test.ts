/** @jest-environment node */
// Runs apps-script/Code.gs in a sandbox with a small in-memory stand-in for Google Sheets, to check
// the contract with the app: upsert by key, columns kept when the app leaves them out, realigned tabs.
import { readFileSync } from 'fs';
import { join } from 'path';
import { createContext, runInContext } from 'vm';

type Cell = unknown;

class FakeSheet {
  rows: Cell[][] = [];
  constructor(readonly name: string) {}
  getName() { return this.name; }
  getLastRow() { return this.rows.length; }
  getLastColumn() { return Math.max(0, ...this.rows.map((r) => r.length)); }
  appendRow(r: Cell[]) { this.rows.push([...r]); }
  setFrozenRows() {}
  clearContents() { this.rows = []; }
  getRange(row: number | string, col = 1, nRows = 1, nCols = 1) {
    if (typeof row === 'string') return { setNumberFormat: () => undefined };
    const sh = this;
    const r0 = row - 1;
    const c0 = col - 1;
    const range = {
      getSheet: () => sh,
      getRow: () => row,
      getColumn: () => col,
      getNumRows: () => nRows,
      getNumColumns: () => nCols,
      getValue: () => sh.rows[r0]?.[c0] ?? '',
      setValue: (x: Cell) => { sh.rows[r0] = sh.rows[r0] ?? []; sh.rows[r0][c0] = x; return range; },
      getValues: () => Array.from({ length: nRows }, (_, i) => Array.from({ length: nCols }, (_, j) => sh.rows[r0 + i]?.[c0 + j] ?? '')),
      setValues: (v: Cell[][]) => {
        v.forEach((line, i) => {
          sh.rows[r0 + i] = sh.rows[r0 + i] ?? [];
          line.forEach((x, j) => { sh.rows[r0 + i][c0 + j] = x; });
        });
        return range;
      },
      setFontWeight: () => range,
      sort: ({ column }: { column: number }) => {
        const part = sh.rows.slice(r0, r0 + nRows).sort((a, b) => String(a[column - 1]).localeCompare(String(b[column - 1])));
        sh.rows.splice(r0, nRows, ...part);
      },
    };
    return range;
  }
}

function load() {
  const sheets = new Map<string, FakeSheet>();
  const props = new Map<string, string>([['CODICE', 'segreto']]);
  const ctx = createContext({
    SpreadsheetApp: {
      getActive: () => ({
        getSheetByName: (n: string) => sheets.get(n) ?? null,
        insertSheet: (n: string) => { const s = new FakeSheet(n); sheets.set(n, s); return s; },
      }),
    },
    PropertiesService: { getScriptProperties: () => ({ getProperty: (k: string) => props.get(k) ?? null }) },
    LockService: { getScriptLock: () => ({ waitLock: () => undefined, releaseLock: () => undefined }) },
    ContentService: { MimeType: { JSON: 'json' }, createTextOutput: (s: string) => ({ setMimeType: () => JSON.parse(s) }) },
  });
  runInContext(readFileSync(join(__dirname, '..', 'Code.gs'), 'utf8'), ctx);
  const edit = (sheet: string, row: number, col: number, value: Cell, nRows = 1, nCols = 1) => {
    const sh = sheets.get(sheet)!;
    sh.rows[row - 1][col - 1] = value; // what the owner typed
    (ctx.onEdit as (e: object) => void)({ range: sh.getRange(row, col, nRows, nCols) });
  };
  const post = (body: object) => (ctx.doPost as (e: object) => { ok: boolean; errore?: string })({ postData: { contents: JSON.stringify(body) } });
  return { sheets, post, edit };
}

const day = (date: string, more: object = {}) => ({ date, status: 'completo', gaps: '', steps: 1000, kcal: 2000, carbs_g: 200, fat_g: 70, protein_g: 120, min_hr: 50, sleep_min: 420, ...more });
/** The Giorni tab as objects keyed by header, without the "Aggiornato" time. */
const giorni = (sheets: Map<string, FakeSheet>) => {
  const [head, ...rows] = sheets.get('Giorni')!.rows;
  return rows.map((r) => Object.fromEntries(head.map((h, i) => [h, r[i]]).filter(([h]) => h !== 'Aggiornato')));
};

describe('Code.gs', () => {
  it('refuses a wrong code', () => {
    const { post, sheets } = load();
    expect(post({ codice: 'no', days: [day('2026-12-10')] })).toEqual({ ok: false, errore: 'codice' });
    expect(sheets.size).toBe(0);
  });

  it('replaces a day already there instead of adding it twice, and keeps the days sorted', () => {
    const { post, sheets } = load();
    post({ codice: 'segreto', days: [day('2026-12-11'), day('2026-12-10')] });
    expect(post({ codice: 'segreto', days: [day('2026-12-11', { steps: 5000 })] })).toMatchObject({ ok: true, scritti: { days: 1, nights: 0 } });
    const rows = giorni(sheets);
    expect(rows.map((r) => r.Data)).toEqual(['2026-12-10', '2026-12-11']);
    expect(rows[1].Passi).toBe(5000);
  });

  it('keeps a column the app left out, and empties one sent as null', () => {
    const { post, sheets } = load();
    post({ codice: 'segreto', days: [day('2026-12-10')] });
    const { steps: _s, ...withoutSteps } = day('2026-12-10', { kcal: null });
    post({ codice: 'segreto', days: [withoutSteps] });
    expect(giorni(sheets)[0]).toMatchObject({ Passi: 1000, Kcal: '' });
  });

  it('a new day with a column left out gets an empty cell', () => {
    const { post, sheets } = load();
    const { min_hr: _m, ...row } = day('2026-12-10');
    post({ codice: 'segreto', days: [row] });
    expect(giorni(sheets)[0]['FC minima']).toBe('');
  });

  it('never sets a day checked by hand back to "da controllare"', () => {
    const { post, sheets } = load();
    const flagged = { status: 'da controllare', gaps: 'nessun dato 02:00–05:00' };
    post({ codice: 'segreto', days: [day('2026-12-10', flagged), day('2026-12-11', flagged)] });
    const tab = sheets.get('Giorni')!;
    const col = (h: string) => tab.rows[0].indexOf(h);
    // The owner checks both days: one becomes "completo", the other "Verificato" with a note.
    tab.rows[1][col('Stato')] = 'completo';
    tab.rows[2][col('Stato')] = 'Verificato';
    tab.rows[2][col('Perché da controllare')] = 'ok, controllato su Samsung';
    post({ codice: 'segreto', days: [day('2026-12-10', { ...flagged, steps: 7000 }), day('2026-12-11', flagged)] });
    const rows = giorni(sheets);
    expect(rows[0]).toMatchObject({ Stato: 'completo', 'Perché da controllare': 'nessun dato 02:00–05:00', Passi: 7000 });
    expect(rows[1]).toMatchObject({ Stato: 'Verificato', 'Perché da controllare': 'ok, controllato su Samsung' });
  });

  it('still updates a day that is "da controllare" or "giornata in corso"', () => {
    const { post, sheets } = load();
    post({ codice: 'segreto', days: [day('2026-12-10', { status: 'giornata in corso' }), day('2026-12-11', { status: 'da controllare', gaps: 'x' })] });
    post({ codice: 'segreto', days: [day('2026-12-10', { status: 'da controllare', gaps: 'y' }), day('2026-12-11')] });
    expect(giorni(sheets).map((r) => [r.Stato, r['Perché da controllare']])).toEqual([['da controllare', 'y'], ['completo', '']]);
  });

  it('a value changed by hand makes the day "verificato", and syncs leave that row alone', () => {
    const { post, sheets, edit } = load();
    post({ codice: 'segreto', days: [day('2026-12-10', { status: 'da controllare', gaps: 'x' }), day('2026-12-11')] });
    const head = sheets.get('Giorni')!.rows[0];
    edit('Giorni', 2, head.indexOf('Passi') + 1, 9999);
    expect(giorni(sheets)[0]).toMatchObject({ Stato: 'verificato', Passi: 9999 });
    post({ codice: 'segreto', days: [day('2026-12-10', { steps: 100, kcal: 1 }), day('2026-12-11', { steps: 200 })] });
    const rows = giorni(sheets);
    expect(rows[0]).toMatchObject({ Stato: 'verificato', Passi: 9999, Kcal: 2000, 'Perché da controllare': 'x' });
    expect(rows[1]).toMatchObject({ Stato: 'completo', Passi: 200 });
  });

  it('any word of the owner\'s in Stato locks the row; an empty Stato lets the app write it again', () => {
    const { post, sheets, edit } = load();
    post({ codice: 'segreto', days: [day('2026-12-10')] });
    const statoCol = sheets.get('Giorni')!.rows[0].indexOf('Stato') + 1;
    edit('Giorni', 2, statoCol, 'Controllato');
    post({ codice: 'segreto', days: [day('2026-12-10', { steps: 5 })] });
    expect(giorni(sheets)[0]).toMatchObject({ Stato: 'Controllato', Passi: 1000 });
    edit('Giorni', 2, statoCol, '');
    expect(giorni(sheets)[0].Stato).toBe('');
    post({ codice: 'segreto', days: [day('2026-12-10', { steps: 5 })] });
    expect(giorni(sheets)[0]).toMatchObject({ Stato: 'completo', Passi: 5 });
  });

  it('edits in other tabs, in the header or in Aggiornato do not lock anything', () => {
    const { post, sheets, edit } = load();
    post({ codice: 'segreto', days: [day('2026-12-10')], nights: [{ id: 'n1', night: '2026-12-10', start: '2026-12-10 00:00' }] });
    const head = sheets.get('Giorni')!.rows[0];
    edit('Giorni', 2, head.indexOf('Aggiornato') + 1, 'ieri');
    edit('Giorni', 1, head.indexOf('Passi') + 1, 'Passi');
    edit('Sonno', 2, 5, 400);
    expect(giorni(sheets)[0].Stato).toBe('completo');
  });

  it('realigns a tab written with an older column order by header name', () => {
    const { post, sheets } = load();
    post({ codice: 'segreto', days: [day('2026-12-10')] });
    const tab = sheets.get('Giorni')!;
    // An older layout: Passi and Kcal swapped, plus a column that no longer exists.
    tab.rows = [['Data', 'Kcal', 'Passi', 'Vecchia'], ['2026-12-09', 1800, 900, 'x']];
    post({ codice: 'segreto', days: [day('2026-12-10')] });
    const rows = giorni(sheets);
    expect(rows[0]).toMatchObject({ Data: '2026-12-09', Passi: 900, Kcal: 1800 });
    expect(rows[0]).not.toHaveProperty('Vecchia');
    expect(rows[1]).toMatchObject({ Data: '2026-12-10', Passi: 1000 });
  });
});
