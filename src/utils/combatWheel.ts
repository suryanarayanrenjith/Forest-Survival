import type { ThrowableKind } from './Throwables';

/**
 * COMBAT WHEEL — the one radial selector for guns AND tactical gear.
 * =================================================================
 *
 * Hold the wheel key (default T) and the wheel opens on the WEAPONS page;
 * scroll, right-click or the cycle-throwable key flips it to the TACTICAL
 * page (throwables). The pointer picks a wedge, releasing the key equips it.
 * A quick TAP of the key swaps back to the last gun instead. It replaced the
 * old digit-key / scroll-wheel weapon switching and the throwables-only wheel.
 *
 * This module holds the shared shapes and maths: App builds a
 * `CombatWheelState` snapshot (desktop renders it while the key is held),
 * and publishes a `CombatWheelApi` on `combatWheelBridge` so the touch
 * weapon button can open the same wheel and drive the same equip paths
 * (equipWeapon / selectGrenade) without synthetic key events.
 */

export type WheelPage = 'weapons' | 'tactical';

export interface WheelWeaponItem {
  id: string;
  name: string;
  unlocked: boolean;
  /** Rounds in this gun's magazine (what it comes up with). */
  mag: number;
  /** Spare rounds; null = unlimited (tutorial). */
  reserve: number | null;
  /** Owned but completely out of rounds. */
  dry: boolean;
  /** Difficulty-scaled score that unlocks it (shown while locked). */
  unlockAt: number;
}

export interface WheelGearItem {
  id: ThrowableKind;
  name: string;
  count: number;
  color: string;
  lethal: boolean;
  blurb: string;
}

export interface CombatWheelState {
  page: WheelPage;
  /** Wedge under the pointer (an id on the current page), or null. */
  hover: string | null;
  weapons: WheelWeaponItem[];
  currentWeapon: string;
  gear: WheelGearItem[];
  selectedGear: ThrowableKind;
  unlimitedGear: boolean;
}

/** What the touch UI may ask of the running game. Null between runs. */
export interface CombatWheelApi {
  snapshot(page: WheelPage): CombatWheelState;
  /** False (the game says why) when it can't be equipped right now. */
  equipWeapon(id: string): boolean;
  selectGear(kind: ThrowableKind): boolean;
  /** The touch wheel opened / closed (the world slows while it's up). */
  setTouchOpen(open: boolean): void;
}

let _api: CombatWheelApi | null = null;
export const combatWheelBridge = {
  set(api: CombatWheelApi | null): void { _api = api; },
  get(): CombatWheelApi | null { return _api; },
};

/** Hold this long before the wheel opens (a shorter press is a tap). */
export const WHEEL_HOLD_MS = 220;
/** Pointer travel (px, accumulated deltas) before a wedge is picked. */
export const WHEEL_DEADZONE = 26;
/** Clamp on the accumulated steering vector. */
export const WHEEL_STEER_CLAMP = 170;

/**
 * Which of `n` wedges a steering vector points at: 0 = straight up, then
 * clockwise (the order the wheel draws its wedges in). -1 inside the dead zone.
 */
export function wheelSegment(x: number, y: number, n: number): number {
  if (n <= 0 || Math.hypot(x, y) < WHEEL_DEADZONE) return -1;
  const ang = (Math.atan2(x, -y) + Math.PI * 2) % (Math.PI * 2);
  return Math.round(ang / ((Math.PI * 2) / n)) % n;
}
