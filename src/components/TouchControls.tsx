import { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  Crosshair, ChevronsUp, ChevronsRight, ChevronsDown, RotateCw, Pause, Wind,
  Shield as ShieldIcon, Flame, Heart, Infinity as InfinityIcon, Ghost, Bomb, Swords,
  PackageSearch, ChevronDown, Radio, Hand, type LucideIcon,
} from 'lucide-react';
import { AnimatePresence, m } from 'motion/react';
import { touchControls } from '../utils/touchControls';
import { haptic } from '../utils/haptics';
import { WEAPONS } from '../types/game';
import { useTouchLayout, DEFAULT_LAYOUT, type TouchControlId } from '../utils/touchLayout';
import { measureTouchLane, clearTouchLane } from './hudLane';
import { gameSettingsManager } from '../utils/GameSettingsManager';
import type { AbilityHudItem } from './HUD';
import { GRENADE_HUD } from './throwableHud';
import { POWER_ICONS } from './powerIcons';
import CombatWheel from './CombatWheel';
import { GunIcon, GearIcon } from './combatIcons';
import { combatWheelBridge, type CombatWheelState, type WheelPage } from '../utils/combatWheel';

interface TouchControlsProps {
  currentWeapon: string;
  /** Live ability state (dash cooldown ring + held-power indicator). */
  abilities?: AbilityHudItem[];
  /** Reload duration in ms while a reload is in flight, else null. */
  reloadDuration?: number | null;
  /** Pause is disabled in multiplayer (matches desktop). */
  canPause?: boolean;
}

// ── Synthetic input helpers ──────────────────────────────────────────────
// The on-screen buttons reuse the desktop handlers by re-emitting the same DOM
// events those handlers listen for: keyboard for discrete actions, mouse
// button-0 for firing. Nothing in the game loop needs to know about touch.
const dispatchKey = (type: 'keydown' | 'keyup', code: string) => {
  document.dispatchEvent(new KeyboardEvent(type, { code, key: code, bubbles: true }));
};
const tapKey = (code: string) => {
  haptic('tap'); // tactile confirmation for the on-screen button
  dispatchKey('keydown', code);
  // Release a beat later so per-frame "is held" reads see at least one press.
  window.setTimeout(() => dispatchKey('keyup', code), 60);
};
const dispatchMouse = (type: 'mousedown' | 'mouseup', button = 0) => {
  document.dispatchEvent(new MouseEvent(type, { button, bubbles: true, cancelable: true }));
};

const JOYSTICK_RADIUS = 46; // px of thumb travel

// Positions each on-screen control by its saved CENTER (viewport fraction),
// applying the global size + opacity from the layout store. Its children keep
// their own `pointer-events-auto`, so only the button itself is tappable — the
// wrapper never eats a look-swipe.
const Positioned = ({
  id, layout, children,
}: {
  id: TouchControlId;
  layout: ReturnType<typeof useTouchLayout>;
  children: React.ReactNode;
}) => {
  const pos = layout.positions[id] ?? DEFAULT_LAYOUT.positions[id];
  return (
    <div
      data-hud={`touch-${id}`}
      className="pointer-events-none absolute"
      style={{
        left: `${pos.x * 100}%`,
        top: `${pos.y * 100}%`,
        transform: `translate(-50%, -50%) scale(${layout.scale * screenFit()})`,
        opacity: layout.opacity,
      }}
    >
      {children}
    </div>
  );
};

/**
 * Short / narrow phones: the default cluster is spaced in viewport fractions,
 * so on a 360 px-tall screen 54 px buttons touch. Scale every control down to
 * fit (never up — big tablets keep the player's chosen size).
 */
function screenFit(): number {
  if (typeof window === 'undefined') return 1;
  return Math.max(0.8, Math.min(1, window.innerHeight / 400, window.innerWidth / 860));
}

const TouchControls = ({
  currentWeapon, abilities = [], reloadDuration = null, canPause = true,
}: TouchControlsProps) => {
  // The combat wheel (same one as desktop): weapons page first, a tab flips
  // to tactical gear, a tap equips through the running game (combatWheelBridge).
  const [wheel, setWheel] = useState<CombatWheelState | null>(null);
  const layout = useTouchLayout();

  // If the controls unmount while a finger is still down (e.g. on game over or
  // returning to the menu), make sure no movement/aim input is left "stuck".
  useEffect(() => () => {
    touchControls.reset();
    dispatchMouse('mouseup', 0); // also stop any in-flight auto-fire
  }, []);

  const dash = abilities.find((a) => a.kind === 'dash');
  const power = abilities.find((a) => a.kind === 'power');
  const grenade = abilities.find((a) => a.kind === 'grenade');
  // Explicit readiness, NOT a re-derivation from the quantised fill — see
  // AbilityHudItem.ready for why deriving it leaves the button stuck greyed.
  const dashReady = dash?.ready ?? (dash?.cooldown ?? 1) >= 1;
  // Per-character ability icon (the touch button still dispatches the bound
  // ability key, so any class's signature move fires from here).
  const ABILITY_ICONS: Record<string, LucideIcon> = {
    dash: ChevronsRight, adrenaline: Wind, bulwark: ShieldIcon, overclock: InfinityIcon,
    firestorm: Flame, triage: Heart, demolition: Bomb, cloak: Ghost,
  };
  const abilityIcon = ABILITY_ICONS[dash?.abilityId ?? 'dash'] ?? ChevronsRight;
  // A jammed slot still holds its power but cannot fire it (ARK-07 relay
  // interference), so it must not render as ready-to-tap.
  const powerJammed = power?.jammed === true && power?.state !== 'empty';
  const powerHeld = power?.state === 'held' && !powerJammed;
  const powerActive = power?.state === 'active' && !powerJammed;
  // Held/active pickup icon (shared table with the desktop HUD slot), so
  // mobile players can SEE which power they have.
  const powerIcon = power?.powerType ? (POWER_ICONS[power.powerType] ?? PackageSearch) : PackageSearch;
  const isReloading = reloadDuration !== null;

  // ── Fire (hold) ──
  const onFireDown = useCallback((e: React.PointerEvent) => {
    e.preventDefault();
    (e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId);
    dispatchMouse('mousedown', 0);
  }, []);
  const onFireUp = useCallback((e: React.PointerEvent) => {
    e.preventDefault();
    dispatchMouse('mouseup', 0);
  }, []);

  // NOTE: there is no aim-down-sights button on touch. Firing auto-engages the
  // sights for aim-capable weapons and the aim-assist snaps to the nearest
  // enemy ("auto aim, then shoot" — see the mobile ADS block in App.tsx).

  // ── Jump (hold for full height, tap for a hop) ──
  const onJumpDown = useCallback((e: React.PointerEvent) => {
    e.preventDefault();
    (e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId);
    haptic('tap');
    dispatchKey('keydown', 'Space');
  }, []);
  const onJumpUp = useCallback((e: React.PointerEvent) => {
    e.preventDefault();
    dispatchKey('keyup', 'Space');
  }, []);

  const closeWheel = () => {
    setWheel(null);
    combatWheelBridge.get()?.setTouchOpen(false);
  };
  const openWheel = () => {
    const api = combatWheelBridge.get();
    if (!api) return;
    haptic('tap');
    if (wheel) { closeWheel(); return; }
    setWheel(api.snapshot('weapons'));
    api.setTouchOpen(true);
  };
  const flipWheel = (page: WheelPage) => {
    const api = combatWheelBridge.get();
    if (api) setWheel(api.snapshot(page));
  };
  const pickWheel = (page: WheelPage, id: string) => {
    const api = combatWheelBridge.get();
    if (!api) return;
    const ok = page === 'weapons' ? api.equipWeapon(id) : api.selectGear(id as Parameters<typeof api.selectGear>[0]);
    if (ok) { haptic('tap'); closeWheel(); }
  };
  // Never leave the world slowed if the controls unmount with the wheel open.
  useEffect(() => () => { combatWheelBridge.get()?.setTouchOpen(false); }, []);

  // Fit the top-centre HUD lane between the HUD card and the top-right
  // buttons, ending above the action cluster (components/hudLane).
  useEffect(() => {
    measureTouchLane();
    const id = window.setInterval(measureTouchLane, 1000);
    window.addEventListener('resize', measureTouchLane);
    return () => {
      window.clearInterval(id);
      window.removeEventListener('resize', measureTouchLane);
      clearTouchLane();
    };
  }, [layout]);

  return (
    <div className="touch-control fixed inset-0 z-[45] pointer-events-none select-none">
      {/* Look surface — full screen, lowest layer. Right-thumb swipe aims the
          camera. The joystick zone + buttons sit on top and intercept first. */}
      <LookSurface mirrored={layout.mirrored} />

      {/* Movement joystick zone — above the look surface. Sides swap in
          left-handed mode so the stick lands under the dominant thumb. */}
      <Joystick mirrored={layout.mirrored} />

      {/* ── Weapon button (draggable) → the combat wheel ──
          The wheel is PORTALED to document.body at z-[70]: rendered inside
          this z-[45] stacking context, the right-edge toggle rail (z-46) would
          paint over it and swallow taps. While open its scrim owns the whole
          screen, so overlap is impossible by construction. */}
      <Positioned id="weapon" layout={layout}>
        <div className="pointer-events-auto relative">
          <button
            type="button"
            aria-label="Open the weapon wheel"
            onClick={openWheel}
            className={`flex h-12 items-center gap-2 rounded-2xl border bg-black/80 pl-2 pr-2.5 transition-all active:scale-95 ${
              wheel ? 'border-emerald-400/60 bg-emerald-500/10' : 'border-white/15'
            }`}
          >
            <GunIcon id={currentWeapon} shadow={false} style={{ width: 60, height: 28 }} />
            <span className="flex flex-col items-start leading-none">
              <span className="text-[8px] font-bold uppercase tracking-[0.15em] text-white/45">Weapons</span>
              <span className="mt-0.5 max-w-[80px] truncate text-[12px] font-bold text-white">{WEAPONS[currentWeapon]?.name ?? '—'}</span>
            </span>
            <ChevronDown className={`h-4 w-4 text-white/60 transition-transform ${wheel ? 'rotate-180' : ''}`} strokeWidth={2.5} />
          </button>
          {createPortal(
            <AnimatePresence>
              {wheel && (
                <CombatWheel
                  key="touch-wheel"
                  touch
                  state={wheel}
                  keyLabel=""
                  cycleLabel=""
                  onPick={pickWheel}
                  onPage={flipWheel}
                  onClose={closeWheel}
                />
              )}
            </AnimatePresence>,
            document.body,
          )}
        </div>
      </Positioned>

      {/* ── Pause (draggable) ── */}
      {canPause && (
        <Positioned id="pause" layout={layout}>
          <button
            type="button"
            aria-label="Pause"
            onClick={() => tapKey('Escape')}
            className="pointer-events-auto flex h-12 w-12 items-center justify-center rounded-2xl border border-white/15 bg-black/75 active:scale-95"
          >
            <Pause className="h-5 w-5 text-white" strokeWidth={2.25} fill="currentColor" />
          </button>
        </Positioned>
      )}

      {/* ── Action cluster — each button is independently draggable (positions
          come from the per-device layout the player set in Settings). ── */}
      <Positioned id="reload" layout={layout}>
        <ActionButton label="Reload" icon={RotateCw} onTap={() => tapKey('KeyR')} busy={isReloading} accent="amber" />
      </Positioned>
      <Positioned id="jump" layout={layout}>
        <HoldButton label="Jump" icon={ChevronsUp} onDown={onJumpDown} onUp={onJumpUp} />
      </Positioned>
      <Positioned id="ability" layout={layout}>
        <ActionButton label={dash?.name ?? 'Ability'} icon={abilityIcon} onTap={() => tapKey('KeyQ')} ready={dashReady} cooldown={dash?.cooldown ?? 1} accent="emerald" />
      </Positioned>
      <Positioned id="crouch" layout={layout}>
        <ActionButton label="Crouch" icon={ChevronsDown} onTap={() => tapKey('KeyC')} />
      </Positioned>
      <Positioned id="melee" layout={layout}>
        <ActionButton label="Melee" icon={Swords} onTap={() => tapKey('KeyV')} />
      </Positioned>
      <Positioned id="power" layout={layout}>
        <PowerButton
          label={powerJammed ? 'Jammed' : powerHeld || powerActive ? (power?.name ?? 'Power') : 'Power'}
          jammed={powerJammed}
          icon={powerIcon}
          onTap={() => tapKey('KeyE')}
          held={powerHeld}
          active={powerActive}
          ratio={power?.ratio}
        />
      </Positioned>

      <Positioned id="grenade" layout={layout}>
        <GrenadeButton grenade={grenade} />
      </Positioned>

      {/* ── FIRE (draggable) — primary, under the looking thumb. Firing
          auto-aims to the nearest enemy (and auto-ADS for aim-capable guns),
          so there is no separate aim button. The badge advertises that. ── */}
      <Positioned id="fire" layout={layout}>
        <div className="pointer-events-none relative flex flex-col items-center">
          <span
            className="mb-1.5 flex items-center gap-1 px-2 py-[2px] text-[7.5px] font-bold uppercase tracking-[0.2em] text-emerald-200"
            style={{ background: 'rgba(4,7,6,0.78)', borderRadius: '6px 2px', border: '1px solid rgba(46,232,180,0.35)' }}
          >
            <Crosshair className="h-2.5 w-2.5" strokeWidth={2.5} />
            Auto-aim
          </span>
          <button
            type="button"
            aria-label="Fire (auto-aim)"
            onPointerDown={onFireDown}
            onPointerUp={onFireUp}
            onPointerCancel={onFireUp}
            onContextMenu={(e) => e.preventDefault()}
            className="pointer-events-auto relative flex h-[84px] w-[84px] items-center justify-center rounded-full transition-transform active:scale-90"
            style={{
              background: 'radial-gradient(circle at 50% 38%, rgba(255,90,95,0.32), rgba(120,16,20,0.42))',
              border: '2px solid rgba(255,140,140,0.65)',
              boxShadow: '0 0 22px rgba(255,90,95,0.28), inset 0 1px 0 rgba(255,255,255,0.12)',
            }}
          >
            <Crosshair className="h-9 w-9 text-white" strokeWidth={1.9} />
          </button>
        </div>
      </Positioned>
    </div>
  );
};

// ── Full-screen swipe-to-look surface ─────────────────────────────────────
const LookSurface = ({ mirrored }: { mirrored: boolean }) => {
  const pointerId = useRef<number | null>(null);
  const last = useRef({ x: 0, y: 0 });

  const onDown = (e: React.PointerEvent) => {
    if (pointerId.current !== null) return; // already tracking a look drag
    pointerId.current = e.pointerId;
    last.current = { x: e.clientX, y: e.clientY };
    (e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId);
  };
  const onMove = (e: React.PointerEvent) => {
    if (e.pointerId !== pointerId.current) return;
    touchControls.addLook(e.clientX - last.current.x, e.clientY - last.current.y);
    last.current = { x: e.clientX, y: e.clientY };
  };
  const end = (e: React.PointerEvent) => {
    if (e.pointerId !== pointerId.current) return;
    pointerId.current = null;
  };

  // ~60% of the screen on the aiming side — the standard mobile-FPS look zone.
  // Keeps the opposite corner's HUD and overlays free to receive their own taps.
  return (
    <div
      className={`absolute top-0 h-full w-[60%] pointer-events-auto ${mirrored ? 'left-0' : 'right-0'}`}
      onPointerDown={onDown}
      onPointerMove={onMove}
      onPointerUp={end}
      onPointerCancel={end}
    />
  );
};

// ── Floating movement joystick ─────────────────────────────────────────────
const Joystick = ({ mirrored }: { mirrored: boolean }) => {
  const [origin, setOrigin] = useState<{ x: number; y: number } | null>(null);
  const [thumb, setThumb] = useState({ x: 0, y: 0 });
  const pointerId = useRef<number | null>(null);

  const onDown = (e: React.PointerEvent) => {
    if (pointerId.current !== null) return;
    pointerId.current = e.pointerId;
    setOrigin({ x: e.clientX, y: e.clientY });
    setThumb({ x: 0, y: 0 });
    (e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId);
  };
  const onMove = (e: React.PointerEvent) => {
    if (e.pointerId !== pointerId.current || !origin) return;
    let dx = e.clientX - origin.x;
    let dy = e.clientY - origin.y;
    const dist = Math.hypot(dx, dy);
    if (dist > JOYSTICK_RADIUS) {
      const s = JOYSTICK_RADIUS / dist;
      dx *= s; dy *= s;
    }
    setThumb({ x: dx, y: dy });
    touchControls.moveX = dx / JOYSTICK_RADIUS;
    touchControls.moveY = -dy / JOYSTICK_RADIUS; // up = forward
    touchControls.sprinting = dist > JOYSTICK_RADIUS * 0.92;
  };
  const end = (e: React.PointerEvent) => {
    if (e.pointerId !== pointerId.current) return;
    pointerId.current = null;
    setOrigin(null);
    setThumb({ x: 0, y: 0 });
    touchControls.moveX = 0;
    touchControls.moveY = 0;
    touchControls.sprinting = false;
  };

  return (
    <div
      className={`absolute bottom-0 h-[64%] w-[42%] pointer-events-auto ${mirrored ? 'right-0' : 'left-0'}`}
      onPointerDown={onDown}
      onPointerMove={onMove}
      onPointerUp={end}
      onPointerCancel={end}
    >
      {origin && (
        <>
          <div
            className="fixed h-28 w-28 -translate-x-1/2 -translate-y-1/2 rounded-full border border-white/15 bg-black/45"
            style={{ left: origin.x, top: origin.y }}
          />
          <div
            className="fixed h-14 w-14 -translate-x-1/2 -translate-y-1/2 rounded-full border border-emerald-300/50 bg-emerald-400/30"
            style={{ left: origin.x + thumb.x, top: origin.y + thumb.y }}
          />
        </>
      )}
    </div>
  );
};

// ── Round control family (CoD-Mobile style) ────────────────────────────────
// Every action is a translucent circle with a thin rim: the icon reads at a
// glance, a micro-label sits UNDER the circle (never crowding the glyph), a
// cooldown sweeps around the rim instead of greying the face, and state is
// carried by the rim's accent + a soft glow (ready / held / active / jammed).
type Accent = 'emerald' | 'amber' | 'red' | 'slate';
const ACCENT_HEX: Record<Accent, string> = {
  emerald: '#2ee8b4', amber: '#ffb265', red: '#ff5a5f', slate: 'rgba(255,255,255,0.24)',
};
const ROUND = 54;
const RIM_R = 29;
const RIM_C = 2 * Math.PI * RIM_R;

const RoundShell = ({
  label, accent, glow = false, pulse = false, cooldown = 1, arc, children, size = ROUND, dim = false,
  onPointerDown, onPointerUp, ariaLabel,
}: {
  label: string; accent: string; glow?: boolean; pulse?: boolean; cooldown?: number;
  /** Optional second arc (0..1) on the rim — the shield's absorb, etc. */
  arc?: { value: number; color: string };
  children: React.ReactNode; size?: number; dim?: boolean;
  onPointerDown: (e: React.PointerEvent) => void; onPointerUp?: (e: React.PointerEvent) => void; ariaLabel?: string;
}) => (
  <div className="pointer-events-none flex flex-col items-center">
    <button
      type="button"
      aria-label={ariaLabel ?? label}
      onPointerDown={onPointerDown}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerUp}
      onContextMenu={(e) => e.preventDefault()}
      className={`pointer-events-auto relative flex flex-col items-center justify-center rounded-full transition-transform active:scale-90 ${pulse ? 'animate-pulse' : ''}`}
      style={{
        width: size, height: size,
        background: 'radial-gradient(circle at 50% 38%, rgba(18,26,24,0.62), rgba(4,7,6,0.72))',
        border: `1.5px solid ${accent}`,
        boxShadow: glow ? `0 0 16px ${accent}66, inset 0 0 10px ${accent}22` : 'inset 0 1px 0 rgba(255,255,255,0.08)',
        opacity: dim ? 0.62 : 1,
      }}
    >
      {children}
      <span
        className="mt-[1px] max-w-[46px] truncate text-[6.5px] font-bold uppercase leading-none tracking-[0.12em] text-white/70"
        style={{ textShadow: '0 1px 2px rgba(0,0,0,0.9)' }}
      >
        {label}
      </span>
      {(cooldown < 1 || arc) && (
        <svg className="pointer-events-none absolute" style={{ inset: -4 }} viewBox="0 0 62 62">
          {cooldown < 1 && (
            <circle
              cx="31" cy="31" r={RIM_R} fill="none" stroke="rgba(236,244,240,0.9)" strokeWidth="2.4" strokeLinecap="round"
              strokeDasharray={`${Math.max(0, Math.min(1, cooldown)) * RIM_C} ${RIM_C}`} transform="rotate(-90 31 31)"
            />
          )}
          {arc && (
            <circle
              cx="31" cy="31" r={RIM_R} fill="none" stroke={arc.color} strokeWidth="2.4" strokeLinecap="round"
              strokeDasharray={`${Math.max(0, Math.min(1, arc.value)) * RIM_C} ${RIM_C}`} transform="rotate(-90 31 31)"
            />
          )}
        </svg>
      )}
    </button>
  </div>
);

const ActionButton = ({
  label, icon: Icon, onTap, ready = true, cooldown = 1, busy = false, accent = 'slate',
}: {
  label: string; icon: LucideIcon; onTap: () => void;
  ready?: boolean; cooldown?: number; busy?: boolean; accent?: Accent;
}) => {
  const hex = ACCENT_HEX[ready ? accent : 'slate'];
  return (
    <RoundShell
      label={label}
      accent={busy ? ACCENT_HEX.amber : hex}
      glow={ready && accent !== 'slate' && cooldown >= 1}
      pulse={busy}
      cooldown={cooldown}
      onPointerDown={(e) => { e.preventDefault(); onTap(); }}
    >
      <Icon className="h-[19px] w-[19px]" style={{ color: ready ? '#eef5f1' : 'rgba(238,245,241,0.45)' }} strokeWidth={2.1} />
    </RoundShell>
  );
};

// ── Power / pickup slot button ─────────────────────────────────────────────
// Shows the CURRENTLY held (or running) looted power so mobile players can see
// what they have — empty = a quiet rim, held = amber + pulse, active = emerald
// glow (with the shield's absorb arc on the rim), jammed = red, dimmed.
const PowerButton = ({
  label, icon: Icon, onTap, held, active, ratio, jammed = false,
}: {
  label: string; icon: LucideIcon; onTap: () => void;
  held: boolean; active: boolean; ratio?: number; jammed?: boolean;
}) => {
  const accent = jammed ? ACCENT_HEX.red : held ? ACCENT_HEX.amber : active ? ACCENT_HEX.emerald : ACCENT_HEX.slate;
  return (
    <RoundShell
      label={label}
      accent={accent}
      glow={held || active}
      pulse={held && !jammed}
      dim={jammed}
      arc={active && ratio !== undefined ? { value: ratio, color: ACCENT_HEX.emerald } : undefined}
      onPointerDown={(e) => { e.preventDefault(); onTap(); }}
    >
      <Icon className="h-[19px] w-[19px]" style={{ color: held || active ? accent : 'rgba(238,245,241,0.7)' }} strokeWidth={2.1} />
    </RoundShell>
  );
};

// ── Grenade button ───────────────────────────────────────────────────────────
// Press-and-HOLD aims (the arm parks cocked and the arc shows, exactly like
// holding the key on desktop); lifting the thumb throws. The small circle on
// its shoulder cycles the throwable. Dispatches the player's bound keys.
const GrenadeButton = ({ grenade }: { grenade?: AbilityHudItem }) => {
  const kind = grenade?.grenadeKind ?? 'frag';
  const meta = GRENADE_HUD[kind];
  const unlimited = !!grenade?.unlimited;
  const count = unlimited ? Math.max(1, grenade?.count ?? 0) : grenade?.count ?? 0;
  // Left hand busy with persistent gear (shield / detonator): the button dims
  // under the gear's badge, and a refused press shakes it — same rule and
  // same feedback as the desktop slot. Pressing still goes through App, which
  // remembers a held thumb and throws the moment the hand frees.
  const lock = grenade?.handLock ?? null;
  const LockIcon = lock === 'detonator' ? Radio : lock === 'shield' ? ShieldIcon : Hand;
  const nonce = grenade?.denyNonce ?? 0;
  const keyOf = (a: 'grenade' | 'cycleThrowable') => gameSettingsManager.getSetting('keyBindings')[a];
  const down = (e: React.PointerEvent) => {
    e.preventDefault();
    (e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId);
    haptic('tap');
    dispatchKey('keydown', keyOf('grenade'));
  };
  const up = (e: React.PointerEvent) => {
    e.preventDefault();
    dispatchKey('keyup', keyOf('grenade'));
  };
  const empty = count <= 0;
  return (
    <m.div
      key={`deny-${nonce}`}
      className="pointer-events-none relative"
      animate={{ x: nonce ? [0, -7, 7, -5, 5, -2, 0] : 0 }}
      transition={{ duration: 0.42, ease: 'easeOut' }}
    >
      <RoundShell
        label={lock ? 'Hand busy' : meta.label}
        ariaLabel={lock ? `Throw ${meta.label} — left hand busy` : `Throw ${meta.label} (hold to aim)`}
        accent={lock ? ACCENT_HEX.amber : empty ? ACCENT_HEX.slate : `${meta.color}cc`}
        glow={!lock && !empty}
        dim={empty && !lock}
        onPointerDown={down}
        onPointerUp={up}
      >
        <GearIcon kind={kind} tone={empty ? 'dim' : 'light'} shadow={false} style={{ width: 27, height: 27, opacity: lock ? 0.45 : 1 }} />
        <span
          className="absolute -bottom-1 -right-1 flex h-[18px] min-w-[18px] items-center justify-center rounded-full px-1 text-[10px] font-bold tabular-nums"
          style={{ background: 'rgba(4,7,6,0.92)', border: `1px solid ${empty ? 'rgba(255,90,95,0.7)' : 'rgba(255,255,255,0.3)'}`, color: empty ? '#ff8a8e' : '#fff' }}
        >
          {unlimited ? '∞' : count}
        </span>
        {lock && (
          <span className="absolute -left-1 -top-1 flex h-4 w-4 items-center justify-center rounded-full border border-amber-300/70 bg-black/85">
            <LockIcon className="h-2.5 w-2.5 text-amber-300" strokeWidth={2.5} />
          </span>
        )}
      </RoundShell>
      <button
        type="button"
        aria-label="Switch throwable"
        onPointerDown={(e) => { e.preventDefault(); e.stopPropagation(); tapKey(keyOf('cycleThrowable')); }}
        className="m-tap pointer-events-auto absolute -left-4 -top-3 flex items-center justify-center rounded-full active:scale-90"
        style={{ width: 32, height: 32, background: 'transparent' }}
      >
        <span
          className="flex h-[22px] w-[22px] items-center justify-center rounded-full text-[10px] font-bold text-white/90"
          style={{ background: 'rgba(4,7,6,0.88)', border: '1px solid rgba(255,255,255,0.3)' }}
        >
          ⇄
        </span>
      </button>
    </m.div>
  );
};

// ── Round hold button (press + release driven) ─────────────────────────────
const HoldButton = ({
  label, icon: Icon, onDown, onUp,
}: {
  label: string; icon: LucideIcon;
  onDown: (e: React.PointerEvent) => void; onUp: (e: React.PointerEvent) => void;
}) => (
  <RoundShell label={label} accent={ACCENT_HEX.slate} onPointerDown={onDown} onPointerUp={onUp}>
    <Icon className="h-[19px] w-[19px] text-white/90" strokeWidth={2.1} />
  </RoundShell>
);

export default TouchControls;
