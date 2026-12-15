// The automatic daily sync's timing, without Android's scheduler: when a run sends, what it sends,
// and how it waits after a failure.
import { allowRetryNow, loadAutoStatus, runAutoSync } from '../autosync';
import { checkHealth, readRange } from '../health';
import { SheetError, loadLastSync, saveLink, send } from '../sheet';

const mockStorage = new Map<string, string>();
jest.mock('expo-secure-store', () => ({
  getItemAsync: async (k: string) => mockStorage.get(k) ?? null,
  setItemAsync: async (k: string, v: string) => { mockStorage.set(k, v); },
  deleteItemAsync: async (k: string) => { mockStorage.delete(k); },
}));
jest.mock('expo-task-manager', () => ({ defineTask: jest.fn(), isTaskRegisteredAsync: jest.fn() }));
jest.mock('expo-background-task', () => ({ BackgroundTaskResult: {}, BackgroundTaskStatus: {} }));
jest.mock('expo-network', () => ({ getNetworkStateAsync: async () => ({ isConnected: true, isInternetReachable: true }) }));
jest.mock('../health', () => ({ checkHealth: jest.fn(), readRange: jest.fn() }));
jest.mock('../sheet', () => ({ ...jest.requireActual('../sheet'), send: jest.fn() }));

const at = (day: number, h: number, m = 0) => new Date(2026, 11, day, h, m);
const healthOk = { available: true, historyAvailable: true, backgroundAvailable: true, backgroundGranted: true, granted: new Set(['Steps']) };

beforeEach(async () => {
  mockStorage.clear();
  jest.mocked(checkHealth).mockReset().mockResolvedValue(healthOk as never);
  jest.mocked(readRange).mockReset().mockResolvedValue({ days: [], nights: [] });
  jest.mocked(send).mockReset().mockResolvedValue({ days: 3, nights: 3 });
  await saveLink({ u: 'https://script.google.com/macros/s/x/exec', c: 'c' });
});

describe('runAutoSync', () => {
  it('does nothing before 04:00, but remembers the run', async () => {
    await runAutoSync(at(15, 3, 50));
    expect(send).not.toHaveBeenCalled();
    expect((await loadAutoStatus()).runs).toEqual(['2026-12-15 03:50']);
  });

  it('after 04:00 sends the last three complete days once a day', async () => {
    await runAutoSync(at(15, 4, 10));
    expect(readRange).toHaveBeenCalledWith('2026-12-12', '2026-12-14', healthOk.granted);
    const s = await loadAutoStatus();
    expect(s.okDay).toBe('2026-12-15');
    expect(s.last).toMatchObject({ ok: true, from: '2026-12-12', to: '2026-12-14' });
    expect(await loadLastSync()).toBe('2026-12-14');

    await runAutoSync(at(15, 9));
    expect(send).toHaveBeenCalledTimes(1);
    await runAutoSync(at(16, 4, 30));
    expect(send).toHaveBeenCalledTimes(2);
  });

  it('does not move the button\'s last synced day back', async () => {
    mockStorage.set('lastSync', '2026-12-15');
    await runAutoSync(at(15, 5));
    expect(await loadLastSync()).toBe('2026-12-15');
  });

  it('after a failure waits about an hour, unless the app is opened', async () => {
    jest.mocked(send).mockRejectedValueOnce(new SheetError('Il codice non è più valido', 'code'));
    await runAutoSync(at(15, 5));
    expect((await loadAutoStatus()).last).toMatchObject({ ok: false, reason: 'Il codice non è più valido' });

    await runAutoSync(at(15, 5, 30));
    expect(send).toHaveBeenCalledTimes(1);
    await runAutoSync(at(15, 6, 1));
    expect(send).toHaveBeenCalledTimes(2);
    expect((await loadAutoStatus()).okDay).toBe('2026-12-15');
  });

  it('opening the app allows a retry at the next run', async () => {
    jest.mocked(send).mockRejectedValueOnce(new SheetError('x', 'sheet'));
    await runAutoSync(at(15, 5));
    await allowRetryNow();
    await runAutoSync(at(15, 5, 10));
    expect(send).toHaveBeenCalledTimes(2);
  });

  it('says what is missing when background reading is not allowed, without sending', async () => {
    jest.mocked(checkHealth).mockResolvedValue({ ...healthOk, backgroundGranted: false } as never);
    await runAutoSync(at(15, 5));
    expect(send).not.toHaveBeenCalled();
    expect((await loadAutoStatus()).last).toMatchObject({ ok: false, reason: expect.stringContaining('background') });
  });
});
