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
 * hand becomes "verificato" by itself, and syncs no longer touch any cell of it; empty its Stato
 * to let the app write it again.
 */

// Web app URL: Deploy > Manage deployments > URL (ends in /exec).
const WEB_APP_URL = '';

// Tabs and columns: [key sent by the app, column header]. The first column is the row's key.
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
      ['id', 'ID'], ['night', 'Notte'], ['start', 'Inizio'], ['end', 'Fine'], ['asleep_min', 'Dormito (min)'],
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
 *  writes do not fire it). A value changed by hand in a day of "Giorni" sets that day's Stato to
 *  "verificato", so later syncs leave the whole row alone. Editing Stato itself changes nothing else. */
function onEdit(e) {
  if (!e || !e.range) return;
  const sh = e.range.getSheet();
  if (sh.getName() !== TABS.days.name) return;
  const headers = sh.getRange(1, 1, 1, Math.max(sh.getLastColumn(), 1)).getValues()[0].map(String);
  const statusCol = headers.indexOf('Stato') + 1;
  const ignore = ['Stato', 'Aggiornato'];
  if (!statusCol) return;
  const firstCol = e.range.getColumn();
  let valueEdited = false;
  for (let c = firstCol; c < firstCol + e.range.getNumColumns(); c++) {
    if (ignore.indexOf(headers[c - 1]) < 0) valueEdited = true;
  }
  if (!valueEdited) return;
  const firstRow = Math.max(e.range.getRow(), 2);
  const lastRow = e.range.getRow() + e.range.getNumRows() - 1;
  for (let r = firstRow; r <= lastRow; r++) {
    const cell = sh.getRange(r, statusCol);
    if (!String(sh.getRange(r, 1).getValue()).trim()) continue; // no date: not a day row
    if (STATI_APP.indexOf(statoDi(cell.getValue())) >= 0) cell.setValue(VERIFICATO);
  }
}

function doGet() {
  return risposta({ ok: true, messaggio: 'health-to-sheets è attivo.' });
}

function risposta(o) {
  return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON);
}

/* ---------- writing ---------- */

/** The tab's data rows, rearranged to the current columns by matching header names. A tab written
 *  by an older version of this script (columns added, moved or removed) is rewritten in the new
 *  layout instead of getting values in the wrong columns. Old columns with no match are dropped. */
function readAligned(sh, tab) {
  const headers = tab.columns.map(function (c) { return c[1]; });
  const lastRow = sh.getLastRow();
  const lastCol = Math.max(sh.getLastColumn(), 1);
  const old = sh.getRange(1, 1, Math.max(lastRow, 1), lastCol).getValues();
  const oldHeaders = old[0].map(String);
  if (oldHeaders.join('\u0001') === headers.join('\u0001')) return old.slice(1);
  const from = headers.map(function (h) { return oldHeaders.indexOf(h); });
  const rows = old.slice(1).map(function (r) {
    return from.map(function (i) { return i < 0 ? '' : r[i]; });
  });
  sh.clearContents();
  sh.getRange(1, 1, 1, headers.length).setValues([headers]).setFontWeight('bold');
  return rows;
}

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

/** Replaces the rows whose key is already there, appends the others, then sorts the tab. */
function upsert(tab, rows) {
  if (!rows.length) return 0;
  const sh = sheetFor(tab);
  const keys = tab.columns.map(function (c) { return c[0]; });
  const width = keys.length;
  const existing = readAligned(sh, tab);
  const index = {};
  existing.forEach(function (r, i) { index[String(r[0])] = i; });
  const now = new Date();
  const statusAt = keys.indexOf('status');
  rows.forEach(function (row) {
    const key = String(row[keys[0]]);
    const old = key in index ? existing[index[key]] : null;
    // A day corrected by hand ("verificato", or any word of the owner's in Stato): left as it is.
    if (old && statusAt >= 0 && STATI_APP.indexOf(statoDi(old[statusAt])) < 0) return;
    // A day marked complete or checked (by the app or by hand) keeps its Stato and its reason.
    const keepStatus = !!old && statusAt >= 0 && STATO_DELL_APP.indexOf(statoDi(old[statusAt])) < 0;
    const values = keys.map(function (k, i) {
      if (k === 'updated') return now;
      if (keepStatus && (k === 'status' || k === 'gaps')) return old[i];
      // A field the app left out was not read (no Health Connect permission for it): keep what the
      // Sheet has. null means "no data that day" and empties the cell.
      if (!(k in row)) return old ? old[i] : '';
      const v = row[k];
      return v === null || v === undefined ? '' : v;
    });
    if (old) existing[index[key]] = values;
    else { index[key] = existing.length; existing.push(values); }
  });
  const range = sh.getRange(2, 1, existing.length, width);
  range.setValues(existing);
  // Sheets' own sort, so dates already in the tab and dates just written compare the same way.
  range.sort({ column: keys.indexOf(tab.sortBy) + 1, ascending: true });
  return rows.length;
}
