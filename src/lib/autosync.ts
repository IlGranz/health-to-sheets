// The automatic daily sync. Android runs a background task about every 30 minutes (WorkManager,
// through expo-background-task) whenever it allows it. Each run does nothing unless it is past 04:00
// and today's sync has not succeeded yet; then it resends the last three complete days (from three
// days ago to yesterday) with the same upsert as the "Sincronizza" button, so data that Samsung
// Health writes late is picked up on the following nights. A failure is retried at the next run that
// comes at least an hour later. If Android holds the task back during the night, it runs as soon as
// the phone is used in the morning.
//
// Only times and outcomes are stored (in the phone's encrypted storage), never health values.
import * as BackgroundTask from 'expo-background-task';
import * as Network from 'expo-network';
import * as SecureStore from 'expo-secure-store';
import * as TaskManager from 'expo-task-manager';
import { addDays, dayKey, localTime } from './days';
import { checkHealth, readRange } from './health';
import { SheetError, loadLastSync, loadLink, saveLastSent, saveLastSync, send } from './sheet';

export const AUTO_TASK = 'sincronizzazione-automatica';
/** Not before this local hour: most of yesterday's data is in Health Connect by then. */
export const START_HOUR = 4;
/** Complete days sent each time, ending yesterday. */
export const AUTO_DAYS = 3;
/** Minutes between two background runs (WorkManager treats it as a minimum). */
const INTERVAL_MIN = 30;
/** After a failure, wait this long before trying again. */
const RETRY_MS = 55 * 60 * 1000;
/** How many recent background runs to remember, to see when Android actually runs the task. */
const KEEP_RUNS = 12;

const KEY = 'autoSync';

export type AutoResult =
  | { ok: true; at: string; from: string; to: string; days: number; nights: number }
  | { ok: false; at: string; reason: string };

export type AutoStatus = {
  /** The last attempt to send. */
  last?: AutoResult;
  /** Local day ("2026-12-15") of the last attempt that worked. */
  okDay?: string;
  /** When the last attempt started, in ms, to space out retries. */
  triedMs?: number;
  /** Local times ("2026-12-15 04:12") of the most recent background runs, newest first. */
  runs: string[];
};

export async function loadAutoStatus(): Promise<AutoStatus> {
  try {
    const v = await SecureStore.getItemAsync(KEY);
    if (v) return { runs: [], ...(JSON.parse(v) as Partial<AutoStatus>) };
  } catch {
    // unreadable: start again
  }
  return { runs: [] };
}
const saveAutoStatus = (s: AutoStatus) => SecureStore.setItemAsync(KEY, JSON.stringify(s));

/**
 * Called when the owner opens the app: they may have just fixed the cause of a failure (a
 * permission, the battery setting), so the next background run tries again without waiting an hour.
 */
export async function allowRetryNow() {
  const s = await loadAutoStatus();
  if (s.last && !s.last.ok && s.triedMs !== undefined) {
    delete s.triedMs;
    await saveAutoStatus(s);
  }
}
export const forgetAutoStatus = () => SecureStore.deleteItemAsync(KEY);

/** A failure whose message is already the reason shown to the owner. */
class AutoError extends Error {}

const NO_NETWORK = 'Niente rete: il telefono non era connesso a internet.';

async function online() {
  try {
    const n = await Network.getNetworkStateAsync();
    return !!n.isConnected && n.isInternetReachable !== false;
  } catch {
    return true; // unknown: let the send itself tell
  }
}

async function reasonFor(e: unknown): Promise<string> {
  if (e instanceof AutoError) return e.message;
  if (e instanceof SheetError) {
    if (e.kind !== 'unreachable') return e.message;
    return (await online())
      ? 'Foglio non raggiungibile: lo script non ha risposto. Controlla il deployment in Apps Script.'
      : NO_NETWORK;
  }
  const msg = String((e as Error)?.message ?? e);
  if (/SecurityException|permission/i.test(msg)) {
    return 'Permessi mancanti: Health Connect ha rifiutato la lettura. Controlla i permessi nell\'app.';
  }
  return `Lettura da Health Connect non riuscita: ${msg.slice(0, 160)}`;
}

/** Reads the days and sends them, or throws with a reason the owner can act on. */
async function sendDays(from: string, to: string) {
  const link = await loadLink();
  if (!link) throw new AutoError('Il Foglio non è collegato: collegalo nell\'app.');
  // No network check up front: in the background Android can report no active network to the app
  // even while the job has one (seen on the owner's phone). The send itself is the test; only when it
  // fails is the network state asked, to tell "no network" from "Sheet unreachable".
  const h = await checkHealth();
  if (!h.available) throw new AutoError(h.reason);
  if (!h.backgroundAvailable) {
    throw new AutoError('Questo telefono non permette di leggere Health Connect in background.');
  }
  if (!h.backgroundGranted) {
    throw new AutoError('Permessi mancanti: manca il permesso di leggere i dati in background. Dallo dall\'app.');
  }
  if (!h.granted.size) throw new AutoError('Permessi mancanti: Health Connect non dà accesso a nessun dato.');
  const { days, nights } = await readRange(from, to, h.granted);
  return send(link, days, nights);
}

/** One background run. Exported so it can be tested without Android's scheduler. */
export async function runAutoSync(now = new Date()) {
  const s = await loadAutoStatus();
  s.runs = [localTime(now), ...s.runs].slice(0, KEEP_RUNS);
  const today = dayKey(now);
  const waitingRetry = s.last && !s.last.ok && s.triedMs !== undefined && now.getTime() - s.triedMs < RETRY_MS;
  if (now.getHours() < START_HOUR || s.okDay === today || waitingRetry) {
    await saveAutoStatus(s);
    return;
  }

  s.triedMs = now.getTime();
  const to = addDays(today, -1);
  const from = addDays(to, -(AUTO_DAYS - 1));
  try {
    const r = await sendDays(from, to);
    s.last = { ok: true, at: localTime(new Date()), from, to, days: r.days, nights: r.nights };
    await saveLastSent({ at: s.last.at, how: 'auto' });
    s.okDay = today;
    // The button's next sync can start from here.
    const last = await loadLastSync();
    if (!last || last < to) await saveLastSync(to);
  } catch (e) {
    s.last = { ok: false, at: localTime(new Date()), reason: await reasonFor(e) };
  }
  await saveAutoStatus(s);
}

// Must run in the global scope: when Android starts the app in the background, no screen is mounted.
TaskManager.defineTask(AUTO_TASK, async () => {
  try {
    await runAutoSync();
    return BackgroundTask.BackgroundTaskResult.Success;
  } catch {
    return BackgroundTask.BackgroundTaskResult.Failed;
  }
});

/** Schedules the background task once; Android keeps it across restarts and app updates. */
export async function startAutoSync() {
  if (await TaskManager.isTaskRegisteredAsync(AUTO_TASK)) return;
  await BackgroundTask.registerTaskAsync(AUTO_TASK, { minimumInterval: INTERVAL_MIN });
}

export async function stopAutoSync() {
  if (await TaskManager.isTaskRegisteredAsync(AUTO_TASK)) await BackgroundTask.unregisterTaskAsync(AUTO_TASK);
  await forgetAutoStatus();
}

/** False when Android does not allow background tasks for this app at all. */
export async function backgroundTasksAllowed() {
  return (await BackgroundTask.getStatusAsync()) === BackgroundTask.BackgroundTaskStatus.Available;
}
