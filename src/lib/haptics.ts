import * as SecureStore from 'expo-secure-store';
import { useSyncExternalStore } from 'react';

/**
 * The in-app switch for Quiete's haptics (Impostazioni > Vibrazione), as in the other Quiete apps: the
 * root passes it to QuieteProvider, which turns every component's haptic off at once. The system's own
 * setting is respected on top of it. The automatic sync never vibrates: it runs without a screen and
 * does not touch Quiete.
 */
const KEY = 'haptics';
let enabled = true;
const listeners = new Set<() => void>();

SecureStore.getItemAsync(KEY).then(
  (v) => { if (v === '0') { enabled = false; listeners.forEach((l) => l()); } },
  () => undefined,
);

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export const useHapticsEnabled = () => useSyncExternalStore(subscribe, () => enabled);

export function setHapticsEnabled(value: boolean) {
  enabled = value;
  listeners.forEach((l) => l());
  (value ? SecureStore.deleteItemAsync(KEY) : SecureStore.setItemAsync(KEY, '0')).catch(() => undefined);
}
