/**
 * The floating music toggle (MusicMuteButton) sits in the bottom-right corner
 * above the menus. Full-screen phone sheets (Settings, Credits, Sign in…) put
 * their own primary buttons in that same corner, so while one is open it parks
 * the toggle. A counter, so nested sheets release it only when the last closes.
 */
import { useEffect, useSyncExternalStore } from 'react';

let hiders = 0;
const subs = new Set<() => void>();
const emit = () => { for (const f of subs) f(); };
const subscribe = (fn: () => void) => { subs.add(fn); return () => { subs.delete(fn); }; };
const isHidden = () => hiders > 0;

/** Hide the floating music toggle while `active` (call from a full-screen sheet). */
export function useHideMusicButton(active: boolean): void {
  useEffect(() => {
    if (!active) return;
    hiders++;
    emit();
    return () => { hiders--; emit(); };
  }, [active]);
}

/** True while some sheet has parked the toggle. */
export function useMusicButtonHidden(): boolean {
  return useSyncExternalStore(subscribe, isHidden, isHidden);
}
