/**
 * health-to-sheets: receives the data sent by the phone app and writes it into this Google Sheet.
 *
 * Setup (once):
 *  1. In your Sheet: Extensions > Apps Script. Delete what is there and paste this whole file. Save.
 *  2. Deploy > New deployment > type "Web app". Execute as: "Me". Who has access: "Anyone".
 *     Deploy and authorize. ("Anyone" lets the phone reach the script without a Google login;
 *     nothing is read or written without the secret code made in step 4.)
 *  3. Copy the web app URL (it ends in /exec) into WEB_APP_URL below and save.
 *  4. Pick "impostaCodice" in the toolbar and press Run. The execution log shows a link: copy it,
 *     open the app and tap "Incolla e collega". Do not share the link: it holds the secret code.
 *
 * Every sync replaces the rows it sends (same day, same sleep session), so syncing again never
 * duplicates anything. Rows the app does not send are left alone, and so are the columns it leaves
 * out of a row (data it has no permission to read). A day whose Stato is "completo", or anything
 * you typed there yourself, is never set back to "da controllare". A day where you change a value by
 * hand becomes "verificato" by itself, in every tab ("Giorni" and "Sonno"), and syncs no longer
 * touch any cell of it; empty its Stato to let the app write it again. Columns you add yourself
 * are kept and stay on their row. To drop a row (for example a wrong sleep session), do not delete
 * it, or the next sync writes it again: write a word of yours in its Stato, such as "escluso".
 */

// Web app URL: Deploy > Manage deployments > URL (ends in /exec).
const WEB_APP_URL = '';

// Tabs and columns: [key sent by the app, column header]. The first column is the row's key. Every
// tab has a "Stato" column: a word of yours there (such as "verificato") locks the row, see onEdit.
const TABS = {
  days: {
    name: 'Giorni',
    sortBy: 'date',
    columns: [
      ['date', 'Data'], ['status', 'Stato'], ['steps', 'Passi'], ['kcal', 'Kcal'], ['carbs_g', 'Carboidrati (g)'], ['fat_g', 'Grassi (g)'],
      ['protein_g', 'Proteine (g)'], ['min_hr', 'FC minima'], ['sleep_min', 'Sonno (min)'],
      ['gaps', 'Perché da controllare'], ['updated', 'Aggiornato'],
    ],
  },
  nights: {
    name: 'Sonno',
    sortBy: 'start',
    columns: [
      ['id', 'ID'], ['status', 'Stato'], ['night', 'Notte'], ['start', 'Inizio'], ['end', 'Fine'], ['asleep_min', 'Dormito (min)'],
      ['awake_min', 'Sveglio (min)'], ['light_min', 'Leggero (min)'], ['deep_min', 'Profondo (min)'], ['rem_min', 'REM (min)'],
      ['source', 'Fonte'], ['updated', 'Aggiornato'],
    ],
  },
};

/* ---------- run by hand ---------- */

function impostaCodice() {
  const codice = Utilities.getUuid().replace(/-/g, '') + Utilities.getUuid().replace(/-/g, '').slice(0, 8);
  PropertiesService.getScriptProperties().setProperty('CODICE', codice);
  const url = WEB_APP_URL || ScriptApp.getService().getUrl();
  if (!url || /\/dev$/.test(url)) {
    Logger.log('Prima fai "Esegui il deployment > Nuovo deployment" come App web, copia in WEB_APP_URL l\'indirizzo che finisce con /exec, salva ed esegui di nuovo impostaCodice.');
    return;
  }
  const chiave = Utilities.base64EncodeWebSafe(JSON.stringify({ u: url, c: codice }));
  Logger.log('Copia questo link e incollalo nell\'app con «Incolla e collega» (non condividerlo con altri):');
  Logger.log('healthtosheets://collega#collega=' + chiave);
}

/* ---------- requests from the app ---------- */

function doPost(e) {
  let body = {};
  try { body = JSON.parse(e.postData.contents); } catch (err) { return risposta({ ok: false, errore: 'richiesta' }); }
  const codice = PropertiesService.getScriptProperties().getProperty('CODICE');
  if (!codice || body.codice !== codice) return risposta({ ok: false, errore: 'codice' });
  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    const days = upsert(TABS.days, Array.isArray(body.days) ? body.days : []);
    const nights = upsert(TABS.nights, Array.isArray(body.nights) ? body.nights : []);
    return risposta({ ok: true, scritti: { days: days, nights: nights } });
  } catch (err) {
    return risposta({ ok: false, errore: String((err && err.message) || err) });
  } finally {
    lock.releaseLock();
  }
}

/** Runs by itself when the owner edits the Sheet by hand (Google's simple trigger; the script's own
 *  writes do not fire it). A value changed by hand in a row of any tab the app writes ("Giorni",
 *  "Sonno") sets that row's Stato to "verificato", so later syncs leave the whole row alone. Editing
 *  Stato itself, "Aggiornato", the header or columns you added yourself locks nothing. */
function onEdit(e) {
  if (!e || !e.range) return;
  const sh = e.range.getSheet();
  const tab = tabByName(sh.getName());
  if (!tab) return;
  const headers = sh.getRange(1, 1, 1, Math.max(sh.getLastColumn(), 1)).getValues()[0].map(String);
  const statusCol = headers.indexOf('Stato') + 1;
  if (!statusCol) return;
  const appValue = tab.columns
    .filter(function (c) { return c[0] !== 'status' && c[0] !== 'updated'; })
    .map(function (c) { return c[1]; });
  const firstCol = e.range.getColumn();
  let valueEdited = false;
  for (let c = firstCol; c < firstCol + e.range.getNumColumns(); c++) {
    if (appValue.indexOf(headers[c - 1]) >= 0) valueEdited = true;
  }
  if (!valueEdited) return;
  const firstRow = Math.max(e.range.getRow(), 2);
  const lastRow = e.range.getRow() + e.range.getNumRows() - 1;
  for (let r = firstRow; r <= lastRow; r++) {
    if (!String(sh.getRange(r, 1).getValue()).trim()) continue; // no key: not a row of the app
    const cell = sh.getRange(r, statusCol);
    if (STATI_APP.indexOf(statoDi(cell.getValue())) >= 0) cell.setValue(VERIFICATO);
  }
}

function tabByName(name) {
  for (const k in TABS) if (TABS[k].name === name) return TABS[k];
  return null;
}

function doGet() {
  return risposta({ ok: true, messaggio: 'health-to-sheets è attivo.' });
}

function risposta(o) {
  return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON);
}

/* ---------- writing ---------- */

/** The tab as it is now: the header and every row, as plain values. */
function readRaw(sh) {
  const lastRow = Math.max(sh.getLastRow(), 1);
  const lastCol = Math.max(sh.getLastColumn(), 1);
  return sh.getRange(1, 1, lastRow, lastCol).getValues();
}

/** The tab's rows rearranged to the current layout: the app's columns first, in the order of
 *  tab.columns, matched by header name, then every other column already in the tab (columns you
 *  added yourself, with or without a header) in their order. Nothing in the tab is ever dropped.
 *  `moved` says whether the layout differs from the tab's, so the header must be rewritten. */
function align(raw, tab) {
  const appHeaders = tab.columns.map(function (c) { return c[1]; });
  const oldHeaders = raw[0].map(String);
  const from = appHeaders.map(function (h) { return oldHeaders.indexOf(h); });
  oldHeaders.forEach(function (h, i) { if (from.indexOf(i) < 0) from.push(i); });
  const headers = from.map(function (i, n) { return n < appHeaders.length ? appHeaders[n] : raw[0][i]; });
  const rows = raw.slice(1).map(function (r) {
    return from.map(function (i) { return i < 0 ? '' : r[i]; });
  });
  const moved = headers.length !== oldHeaders.length || headers.some(function (h, n) { return String(h) !== oldHeaders[n]; });
  return { headers: headers, rows: rows, moved: moved };
}

const sameRows = function (a, b) {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    if (a[i].length !== b[i].length) return false;
    for (let j = 0; j < a[i].length; j++) if (String(a[i][j]) !== String(b[i][j])) return false;
  }
  return true;
};

function sheetFor(tab) {
  const ss = SpreadsheetApp.getActive();
  let sh = ss.getSheetByName(tab.name);
  if (!sh) sh = ss.insertSheet(tab.name);
  if (sh.getLastRow() === 0) {
    sh.appendRow(tab.columns.map(function (c) { return c[1]; }));
    sh.setFrozenRows(1);
    sh.getRange(1, 1, 1, tab.columns.length).setFontWeight('bold');
    // The key column stays plain text, so "2026-12-14" is matched as written.
    sh.getRange('A:A').setNumberFormat('@');
  }
  return sh;
}

/** Values of "Stato" that the app writes and may replace. Any other value ("completo", or anything
 *  the owner typed, such as "verificato") stays, with its "Perché da controllare": the app never
 *  turns a complete or checked day back into "da controllare". Data in Health Connect only grows
 *  (Samsung writes late, never deletes), so a day the app found complete stays complete anyway. */
const STATO_DELL_APP = ['', 'da controllare', 'giornata in corso'];

/** Stato of a day the owner corrected by hand. The app never changes any cell of such a row. To
 *  let the app write the day again, empty its Stato. */
const VERIFICATO = 'verificato';

/** Every Stato the app writes itself. Any other word in Stato locks the whole row. */
const STATI_APP = STATO_DELL_APP.concat(['completo']);

const statoDi = function (v) { return String(v).trim().toLowerCase(); };

/** Replaces the rows whose key is already there, appends the others, then sorts the tab.
 *
 *  What is never overwritten: a row whose Stato holds a word of yours (see onEdit), a column the
 *  app left out of a row, columns you added, and a row you edit while the sync is running: the tab
 *  is read again just before writing, and a row that changed meanwhile is kept as you left it and
 *  marked "verificato". */
function upsert(tab, rows) {
  if (!rows.length) return 0;
  const sh = sheetFor(tab);
  for (let attempt = 0; attempt < 3; attempt++) {
    const raw = readRaw(sh);
    const t = align(raw, tab);
    const width = t.headers.length;
    const keys = tab.columns.map(function (c) { return c[0]; });
    const statusAt = keys.indexOf('status');
    const existing = t.rows.map(function (r) { return r.slice(); });
    const before = existing.length;
    const index = {};
    existing.forEach(function (r, i) { index[String(r[0])] = i; });
    const now = new Date();
    rows.forEach(function (row) {
      const key = String(row[keys[0]]);
      const old = key in index ? existing[index[key]] : null;
      // A row corrected by hand ("verificato", or any word of yours in Stato): left as it is.
      if (old && statusAt >= 0 && STATI_APP.indexOf(statoDi(old[statusAt])) < 0) return;
      // A day marked complete keeps its Stato and its reason.
      const keepStatus = !!old && statusAt >= 0 && STATO_DELL_APP.indexOf(statoDi(old[statusAt])) < 0;
      const values = [];
      for (let i = 0; i < width; i++) {
        const k = keys[i];
        if (i >= keys.length) values.push(old ? old[i] : ''); // a column of yours
        else if (k === 'updated') values.push(now);
        else if (keepStatus && (k === 'status' || k === 'gaps')) values.push(old[i]);
        // A field the app left out was not read (no permission for it, or a column the app does
        // not fill, like Stato in "Sonno"): keep what the Sheet has. null empties the cell.
        else if (!(k in row)) values.push(old ? old[i] : '');
        else values.push(row[k] === null || row[k] === undefined ? '' : row[k]);
      }
      if (old) existing[index[key]] = values;
      else { index[key] = existing.length; existing.push(values); }
    });

    // Edited by hand while this sync was reading? Then start again, or keep those rows as they are.
    const now2 = readRaw(sh);
    if (now2.length !== raw.length || (t.moved && !sameRows(now2, raw))) continue;
    if (!t.moved) {
      for (let i = 0; i < before; i++) {
        const fresh = now2[i + 1];
        if (sameRows([fresh], [raw[i + 1]])) continue;
        const kept = fresh.slice();
        if (statusAt >= 0 && STATI_APP.indexOf(statoDi(kept[statusAt])) >= 0) kept[statusAt] = VERIFICATO;
        existing[i] = kept;
      }
    }

    if (t.moved) {
      sh.clearContents();
      sh.getRange(1, 1, 1, width).setValues([t.headers]).setFontWeight('bold');
    }
    const range = sh.getRange(2, 1, existing.length, width);
    range.setValues(existing);
    // Whole rows, columns of yours included, so nothing gets out of line. Sheets' own sort, so
    // dates already in the tab and dates just written compare the same way.
    range.sort({ column: keys.indexOf(tab.sortBy) + 1, ascending: true });
    return rows.length;
  }
  throw new Error('il Foglio è stato modificato durante la sincronizzazione: riprova');
}
