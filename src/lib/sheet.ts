// Talking to the owner's Google Sheet through the Apps Script in apps-script/Code.gs. The Sheet's
// impostaCodice function prints a link (…#collega=…) holding the script address and a secret code;
// the owner pastes it here once. Both are kept in the phone's encrypted storage.
import * as SecureStore from 'expo-secure-store';
import type { DayRow, NightRow } from './health';

export type Link = { u: string; c: string };

const KEY_LINK = 'link';
const KEY_LAST = 'lastSync';
const KEY_SENT = 'lastSent';

/** Reads the link printed by impostaCodice out of any pasted text. */
export function parseLink(text: string): Link | null {
  const m = String(text).match(/collega=([\w=-]+)/);
  if (!m) return null;
  try {
    const o = JSON.parse(atob(m[1].replace(/-/g, '+').replace(/_/g, '/')));
    if (typeof o.u === 'string' && /^https:\/\/script\.google\.com\//.test(o.u) && o.c) return { u: o.u, c: String(o.c) };
  } catch {
    // not a link of ours
  }
  return null;
}

export async function loadLink(): Promise<Link | null> {
  const v = await SecureStore.getItemAsync(KEY_LINK);
  return v ? (JSON.parse(v) as Link) : null;
}
export const saveLink = (l: Link) => SecureStore.setItemAsync(KEY_LINK, JSON.stringify(l));
export async function forgetLink() {
  await SecureStore.deleteItemAsync(KEY_LINK);
  await SecureStore.deleteItemAsync(KEY_LAST);
  await SecureStore.deleteItemAsync(KEY_SENT);
}

/** The last day already sent ("2026-12-14"), or null before the first sync. */
export const loadLastSync = () => SecureStore.getItemAsync(KEY_LAST);
export const saveLastSync = (key: string) => SecureStore.setItemAsync(KEY_LAST, key);

/** When the last successful send happened ("2026-12-15 07:12", local time) and who started it. This is
 *  not the data's coverage: that is `loadLastSync`, the last day the Sheet holds. */
export type LastSent = { at: string; how: 'manual' | 'auto' };
export async function loadLastSent(): Promise<LastSent | null> {
  try {
    const v = await SecureStore.getItemAsync(KEY_SENT);
    const o = v ? JSON.parse(v) : null;
    return o && typeof o.at === 'string' && (o.how === 'manual' || o.how === 'auto') ? o : null;
  } catch {
    return null;
  }
}
export const saveLastSent = (s: LastSent) => SecureStore.setItemAsync(KEY_SENT, JSON.stringify(s));

/** Why a send failed: no answer at all (network or script down), the secret code, or anything else. */
export type SheetErrorKind = 'unreachable' | 'code' | 'sheet';

export class SheetError extends Error {
  constructor(message: string, readonly kind: SheetErrorKind = 'sheet') {
    super(message);
  }
}

/** Days sent in one request: each request stays small and well inside the 60 s timeout, also on
 *  the first sync (30 days) or a slow Sheet. */
export const CHUNK_DAYS = 7;

/** Sends the rows in blocks of CHUNK_DAYS days, each with the nights that end on those days; the
 *  script upserts them (same day or same session: the row is replaced). If a block fails, the ones
 *  before it are already written; sending again is safe, because nothing is ever duplicated. */
export async function send(link: Link, days: DayRow[], nights: NightRow[]): Promise<{ days: number; nights: number }> {
  const total = { days: 0, nights: 0 };
  const sorted = [...days].sort((a, b) => a.date.localeCompare(b.date));
  const left = new Set(nights);
  for (let i = 0; i < sorted.length || (i === 0 && left.size); i += CHUNK_DAYS) {
    const block = sorted.slice(i, i + CHUNK_DAYS);
    const last = i + CHUNK_DAYS >= sorted.length;
    // The last block also takes any night whose day is not among the days sent.
    const dates = new Set(block.map((d) => d.date));
    const blockNights = [...left].filter((n) => last || dates.has(n.night));
    blockNights.forEach((n) => left.delete(n));
    const r = await sendBlock(link, block, blockNights);
    total.days += r.days;
    total.nights += r.nights;
  }
  return total;
}

async function sendBlock(link: Link, days: DayRow[], nights: NightRow[]): Promise<{ days: number; nights: number }> {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), 60000);
  try {
    // Apps Script answers through a redirect to script.googleusercontent.com; fetch follows it.
    const r = await fetch(link.u, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify({ codice: link.c, azione: 'salva', days, nights }),
      signal: ctl.signal,
    });
    let j: { ok?: boolean; errore?: string; scritti?: { days: number; nights: number } };
    try {
      j = await r.json();
    } catch {
      throw new SheetError('Il Foglio ha risposto in un modo che non capisco. Controlla il deployment dello script.');
    }
    if (!j.ok) {
      if (j.errore === 'codice') {
        throw new SheetError('Il codice non è più valido: esegui di nuovo impostaCodice e ricollega l\'app.', 'code');
      }
      throw new SheetError(`Il Foglio ha dato un errore: ${j.errore ?? 'sconosciuto'}`);
    }
    return j.scritti ?? { days: days.length, nights: nights.length };
  } catch (e) {
    if (e instanceof SheetError) throw e;
    throw new SheetError('Non riesco a raggiungere il Foglio: controlla la connessione.', 'unreachable');
  } finally {
    clearTimeout(timer);
  }
}
