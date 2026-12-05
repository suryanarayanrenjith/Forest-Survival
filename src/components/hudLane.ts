import { useId, useLayoutEffect, useSyncExternalStore, type RefObject } from 'react';

/**
 * HUD LANES — one owner for each strip of the screen that several transient
 * UI pieces compete for.
 *
 * Every piece used to pick its own hard-coded `top` (the boss bar at 12, the
 * combo/streak stack at 12-48, the weapon-unlock banner at 64, the power
 * banner at 168, the wave band at 24% …), so any two that happened to show at
 * once — a weapon unlock during a kill streak, a mystery-box gun on the wave-
 * cleared band — painted over each other.
 *
 * Now each piece MEASURES itself (ResizeObserver) into a named slot of a lane,
 * and reads back its offset: the sum of every earlier slot that is currently
 * showing, plus a gap. Pieces stack in a fixed priority order, slide smoothly
 * when one above them appears or leaves (CSS `top` / `bottom` transition), and
 * by construction can never overlap — whatever combination is on screen.
 *
 *   top    (from the top edge, centred): modifier → tutorial → boss → banner →
 *          threat → wave → power → combo → toast → callout
 *   bottom (from the bottom edge, centred): hudCenter → vehicle → prompt →
 *          tutorial → callout
 *   left   (from the top, left column): hudPanel (touch) → objective →
 *          comms → achievements → perks → feed
 *
 * A lane can have a LIMIT (touch: the top of the action buttons). A slot that
 * would cross it waits off-screen until the pieces above it leave — lower
 * priority waits for higher, never on top of it. On touch the top lane also
 * narrows to the measured gap between the HUD card and the weapon / pause
 * buttons (CSS vars --lane-left / --lane-right / --lane-cx / --lane-max-w,
 * set by useTouchLaneGeometry).
 */
export type Lane = 'top' | 'bottom' | 'left';
export type LaneSlot =
  | 'modifier' | 'tutorial' | 'boss' | 'banner' | 'threat' | 'wave' | 'power' | 'combo' | 'toast' | 'callout'
  | 'hudCenter' | 'hudPanel' | 'achievements' | 'perks' | 'feed'
  // Story mode: the objective tracker + radio card (left), the Mule's
  // speedometer and the interact prompt (bottom).
  | 'objective' | 'squad' | 'comms' | 'vehicle' | 'prompt';

const ORDER: Record<Lane, readonly LaneSlot[]> = {
  top: ['modifier', 'tutorial', 'boss', 'banner', 'threat', 'wave', 'power', 'combo', 'toast', 'callout'],
  bottom: ['hudCenter', 'vehicle', 'prompt', 'tutorial', 'callout'],
  left: ['hudPanel', 'objective', 'squad', 'comms', 'achievements', 'perks', 'feed'],
};
/** Where a lane must end (px from its edge); a slot that doesn't fit waits. */
const limit: Record<Lane, number> = { top: Infinity, bottom: Infinity, left: Infinity };
/** Offset handed to a slot that has to wait — far off its lane's edge. */
const PARKED = -4000;
const GAP: Record<Lane, number> = { top: 8, bottom: 10, left: 10 };
const base: Record<Lane, number> = { top: 10, bottom: 24, left: 24 };
/** lane → slot → instance id → measured extent (px). Slot extent = max of instances. */
const regs = new Map<string, Map<string, number>>();
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());
const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => { listeners.delete(l); };
};

function slotExtent(lane: Lane, slot: LaneSlot): number {
  const m = regs.get(`${lane}:${slot}`);
  if (!m) return 0;
  let h = 0;
  m.forEach((v) => { if (v > h) h = v; });
  return h;
}

/** Offset (px from the lane's edge) of `slot` right now (PARKED = waiting). */
export function laneOffset(lane: Lane, slot: LaneSlot): number {
  let y = base[lane];
  const lim = limit[lane];
  for (const s of ORDER[lane]) {
    const h = slotExtent(lane, s);
    if (s === slot) return h > 0 && y + h > lim ? PARKED : y;
    // Only pieces that are actually ON screen push the ones below them.
    if (h > 0 && y + h <= lim) y += h + GAP[lane];
  }
  return y;
}

/** Where a lane must end (Infinity = unbounded). */
export function setLaneLimit(lane: Lane, px: number): void {
  if (limit[lane] === px) return;
  limit[lane] = px;
  emit();
}

/** Where a lane starts (px from its edge) — e.g. below the FPS pill. */
export function setLaneBase(lane: Lane, px: number): void {
  if (base[lane] === px) return;
  base[lane] = px;
  emit();
}

/** Register / update / clear (extent 0) one instance's extent in a slot. */
export function setLaneExtent(lane: Lane, slot: LaneSlot, id: string, extent: number): void {
  const key = `${lane}:${slot}`;
  let m = regs.get(key);
  const v = Math.max(0, Math.round(extent));
  if (!m) { if (v === 0) return; m = new Map(); regs.set(key, m); }
  if (v === 0) { if (!m.has(id)) return; m.delete(id); }
  else { if (m.get(id) === v) return; m.set(id, v); }
  emit();
}

/** The current offset of `slot` (re-renders only when it changes). */
export function useLaneOffset(lane: Lane, slot: LaneSlot): number {
  return useSyncExternalStore(subscribe, () => laneOffset(lane, slot), () => base[lane]);
}

/**
 * Measure `ref` into `slot` while `active` (its height, plus `extra` — e.g. a
 * card's own offset inside a stack) and return the slot's offset.
 */
export function useLaneSlot(
  lane: Lane, slot: LaneSlot, ref: RefObject<HTMLElement | null>, active = true, extra = 0,
): number {
  const id = useId();
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el || !active) { setLaneExtent(lane, slot, id, 0); return; }
    const measure = () => setLaneExtent(lane, slot, id, el.offsetHeight > 0 ? el.offsetHeight + extra : 0);
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => { ro.disconnect(); setLaneExtent(lane, slot, id, 0); };
  }, [lane, slot, id, ref, active, extra]);
  return useLaneOffset(lane, slot);
}

/**
 * TOUCH: fit the top lane into the gap between the HUD card (top-left) and the
 * weapon / pause buttons (top-right), and end it above the action buttons it
 * would otherwise slide over. Re-measured on resize and every second (the card
 * widens as the score grows; the player can drag the buttons around).
 */
export function measureTouchLane(): void {
  const W = window.innerWidth, H = window.innerHeight;
  const root = document.documentElement;
  const panel = document.querySelector('[data-hud="hud-touch-panel"]')?.getBoundingClientRect();
  let left = panel && panel.width > 0 ? panel.right + 8 : 8;
  // The left column (perks, kill feed) is held to the card's own width so it
  // never pokes into the lane beside it.
  const colW = Math.max(140, Math.round((panel?.right ?? 222) - 8));
  root.style.setProperty('--touch-col-w', `${colW}px`);
  left = Math.max(left, 8 + colW + 8);
  let right = W - 8;
  const controls = document.querySelectorAll<HTMLElement>('[data-hud^="touch-"], [data-hud^="rail-"]');
  controls.forEach((el) => {
    const r = el.getBoundingClientRect();
    if (r.width === 0 || r.top > H * 0.3) return;
    if (r.left > W * 0.45) right = Math.min(right, r.left - 8);
    else if (r.right < W * 0.55) left = Math.max(left, r.right + 8);
  });
  // Lowest point the lane may reach: just above any control below the top
  // chrome that sits under it.
  let lim = H * 0.62;
  controls.forEach((el) => {
    const r = el.getBoundingClientRect();
    if (r.width === 0 || r.top <= H * 0.3) return;
    if (r.right > left && r.left < right) lim = Math.min(lim, r.top - 8);
  });
  if (right - left < 180) { left = 8; right = W - 8; } // pathological layout: use the full width
  root.style.setProperty('--lane-left', `${Math.round(left)}px`);
  root.style.setProperty('--lane-right', `${Math.round(W - right)}px`);
  root.style.setProperty('--lane-cx', `${Math.round((left + right) / 2)}px`);
  root.style.setProperty('--lane-max-w', `${Math.round(right - left)}px`);
  setLaneLimit('top', Math.round(lim));
}

/** Desktop: the top lane ends at 62% of the screen height, so a full stack
 *  (boss, banner, wave band, power line, combo) never meets the bottom lane. */
export function measureDesktopLane(): void {
  setLaneLimit('top', Math.round(window.innerHeight * 0.62));
}

export function clearTouchLane(): void {
  const root = document.documentElement;
  for (const v of ['--lane-left', '--lane-right', '--lane-cx', '--lane-max-w', '--touch-col-w']) root.style.removeProperty(v);
  setLaneLimit('top', Infinity);
}

/** Smooth slide when a piece above appears / leaves. */
export const LANE_TRANSITION = 'top 260ms cubic-bezier(0.22, 1, 0.36, 1), bottom 260ms cubic-bezier(0.22, 1, 0.36, 1)';
