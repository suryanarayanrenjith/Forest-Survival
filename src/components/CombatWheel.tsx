import { useEffect, useState } from 'react';
import { AnimatePresence, m } from 'motion/react';
import { Lock } from 'lucide-react';
import { GunIcon, GearIcon } from './combatIcons';
import type { CombatWheelState, WheelPage } from '../utils/combatWheel';

/**
 * COMBAT WHEEL — GTA-style radial selector for guns and tactical gear.
 *
 * Desktop: rendered by App while the wheel key is held (pointer-locked mouse
 * deltas steer `state.hover`; releasing the key equips it), so it is purely
 * presentational there. Touch (`touch`): the same wheel opens from the
 * weapon button, and a tap on a wedge picks it.
 *
 * Wedges run clockwise from the top in list order — App's steering maths
 * (utils/combatWheel.wheelSegment) assumes the same. Motion: the wheel springs
 * open, the page flips with a short turn + cross-fade, the hovered wedge
 * lights up. Plain fills, no backdrop blur (in-game perf rule).
 */
interface CombatWheelProps {
  state: CombatWheelState;
  /** The wheel key's label (e.g. 'T'). */
  keyLabel: string;
  /** The cycle-throwable key's label (it also flips the page while open). */
  cycleLabel: string;
  touch?: boolean;
  onPick?: (page: WheelPage, id: string) => void;
  onPage?: (page: WheelPage) => void;
  onClose?: () => void;
}

const R = 226;          // wedge outer radius
const R0 = 106;         // wedge inner radius (the centre disc sits inside)
const SIZE = R * 2 + 20;
const C = SIZE / 2;
const GAP = 0.016;      // radians trimmed off each wedge edge
const ICON_R = (R + R0) / 2 + 4;
const ACCENT = '#2ee8b4';
const SPRING = { type: 'spring', stiffness: 480, damping: 30 } as const;

const polar = (r: number, a: number) => `${(C + Math.sin(a) * r).toFixed(2)} ${(C - Math.cos(a) * r).toFixed(2)}`;
/** Annular sector from angle a0 to a1 (0 = up, clockwise). */
function sector(r0: number, r1: number, a0: number, a1: number): string {
  const large = a1 - a0 > Math.PI ? 1 : 0;
  return `M ${polar(r1, a0)} A ${r1} ${r1} 0 ${large} 1 ${polar(r1, a1)} L ${polar(r0, a1)} A ${r0} ${r0} 0 ${large} 0 ${polar(r0, a0)} Z`;
}
function arc(r: number, a0: number, a1: number): string {
  return `M ${polar(r, a0)} A ${r} ${r} 0 ${a1 - a0 > Math.PI ? 1 : 0} 1 ${polar(r, a1)}`;
}

/** Fit the wheel to small (phone) viewports. */
function useFitScale(): number {
  const calc = () => {
    if (typeof window === 'undefined') return 1;
    return Math.min(1, (Math.min(window.innerWidth, window.innerHeight) - 36) / (SIZE + 64));
  };
  const [s, setS] = useState(calc);
  useEffect(() => {
    const on = () => setS(calc());
    window.addEventListener('resize', on);
    return () => window.removeEventListener('resize', on);
  }, []);
  return s;
}

const fmt = (n: number) => n.toLocaleString();

const CombatWheel = ({ state, keyLabel, cycleLabel, touch = false, onPick, onPage, onClose }: CombatWheelProps) => {
  const scale = useFitScale();
  const { page, hover } = state;
  const weaponsPage = page === 'weapons';
  const n = weaponsPage ? state.weapons.length : state.gear.length;
  const slice = (Math.PI * 2) / n;
  const ids = weaponsPage ? state.weapons.map((w) => w.id) : state.gear.map((g) => g.id);
  const activeId = weaponsPage ? state.currentWeapon : state.selectedGear;
  const focusId = hover ?? activeId;
  const accentOf = (id: string) => (weaponsPage ? ACCENT : (state.gear.find((g) => g.id === id)?.color ?? ACCENT));

  return (
    <m.div
      className={`fixed inset-0 z-[70] flex items-center justify-center select-none ${touch ? 'pointer-events-auto' : 'pointer-events-none'}`}
      initial={{ opacity: 0 }}
      animate={{ opacity: 1, transition: { duration: 0.12 } }}
      exit={{ opacity: 0, transition: { duration: 0.14 } }}
      onPointerDown={touch ? (e) => { e.preventDefault(); onClose?.(); } : undefined}
    >
      {/* Legibility wash: a plain vignette, darker toward the wheel. */}
      <div
        className="absolute inset-0"
        style={{ background: 'radial-gradient(circle at 50% 50%, rgba(2,4,4,0.62) 0%, rgba(2,4,4,0.38) 38%, rgba(2,4,4,0.12) 70%)' }}
      />
      <m.div
        className="relative"
        style={{ width: SIZE, height: SIZE }}
        initial={{ scale: scale * 0.84, rotate: -10 }}
        animate={{ scale, rotate: 0, transition: SPRING }}
        exit={{ scale: scale * 0.92, transition: { duration: 0.14 } }}
      >
        {/* ── Wedges ── */}
        <svg width={SIZE} height={SIZE} className="absolute inset-0" style={{ overflow: 'visible' }}>
          {/* Dark under-disc: the gaps between wedges read as clean seams. */}
          <circle cx={C} cy={C} r={R + 1} fill="rgba(2,4,4,0.55)" />
          <circle cx={C} cy={C} r={R + 7} fill="none" stroke="rgba(214,228,220,0.1)" strokeWidth="1" />
          {ids.map((id, i) => {
            const a = i * slice;
            const a0 = a - slice / 2 + GAP;
            const a1 = a + slice / 2 - GAP;
            const isHover = id === hover;
            const isActive = id === activeId;
            const w = weaponsPage ? state.weapons[i] : null;
            const g = weaponsPage ? null : state.gear[i];
            const off = w ? !w.unlocked : (g ? g.count <= 0 && !state.unlimitedGear : false);
            const acc = accentOf(id);
            return (
              <g key={`${page}-${id}`}>
                <path
                  d={sector(R0, R, a0, a1)}
                  fill={isHover ? 'rgba(232,242,238,0.2)' : off ? 'rgba(4,6,6,0.8)' : 'rgba(8,12,11,0.76)'}
                  stroke={isHover ? acc : 'rgba(214,228,220,0.14)'}
                  strokeWidth={isHover ? 1.6 : 1}
                  style={{ transition: 'fill 0.08s, stroke 0.08s', cursor: touch ? 'pointer' : undefined }}
                  onPointerDown={touch ? (e) => { e.preventDefault(); e.stopPropagation(); onPick?.(page, id); } : undefined}
                />
                {(isHover || isActive) && (
                  <path
                    d={arc(R - 2.5, a0 + 0.01, a1 - 0.01)}
                    fill="none"
                    stroke={acc}
                    strokeOpacity={isHover ? 1 : 0.55}
                    strokeWidth={isHover ? 4 : 2.5}
                    strokeLinecap="butt"
                    style={{ pointerEvents: 'none' }}
                  />
                )}
              </g>
            );
          })}
        </svg>

        {/* ── Wedge contents (icons + counts); turns in on a page flip ── */}
        <AnimatePresence mode="popLayout" initial={false}>
          <m.div
            key={page}
            className="pointer-events-none absolute inset-0"
            initial={{ opacity: 0, rotate: -14 }}
            animate={{ opacity: 1, rotate: 0, transition: { duration: 0.2, ease: 'easeOut' } }}
            exit={{ opacity: 0, rotate: 12, transition: { duration: 0.12 } }}
          >
            {ids.map((id, i) => {
              const a = i * slice;
              const x = C + Math.sin(a) * ICON_R;
              const y = C - Math.cos(a) * ICON_R;
              const isHover = id === hover;
              if (weaponsPage) {
                const w = state.weapons[i];
                const tone = w.unlocked && !w.dry ? 'light' : 'dim';
                return (
                  <m.div
                    key={id}
                    className="absolute flex flex-col items-center"
                    style={{ left: x - 58, top: y - 32, width: 116 }}
                    initial={{ opacity: 0, scale: 0.7 }}
                    animate={{ opacity: !w.unlocked ? (isHover ? 0.85 : 0.5) : isHover ? 1 : 0.86, scale: isHover ? 1.1 : 1, transition: { ...SPRING, opacity: { duration: 0.12, delay: i * 0.015 } } }}
                  >
                    <GunIcon id={id} tone={tone} style={{ width: 104, height: 40 }} />
                    {w.unlocked ? (
                      <span className="hud-num mt-1 text-[11px] leading-none" style={{ color: w.dry ? '#ff5a5f' : isHover ? '#fff' : 'var(--hud-dim)' }}>
                        {w.dry ? 'NO AMMO' : `${w.mag} | ${w.reserve === null ? '∞' : w.reserve}`}
                      </span>
                    ) : (
                      <span className="hud-label mt-1 flex items-center gap-1" style={{ fontSize: 8.5, letterSpacing: '0.14em', color: 'var(--hud-faint)' }}>
                        <Lock className="h-2.5 w-2.5" strokeWidth={2.6} /> {fmt(w.unlockAt)}
                      </span>
                    )}
                  </m.div>
                );
              }
              const g = state.gear[i];
              const empty = g.count <= 0 && !state.unlimitedGear;
              return (
                <m.div
                  key={id}
                  className="absolute flex flex-col items-center"
                  style={{ left: x - 40, top: y - 38, width: 80 }}
                  initial={{ opacity: 0, scale: 0.7 }}
                  animate={{ opacity: empty ? 0.5 : isHover ? 1 : 0.9, scale: isHover ? 1.12 : 1, transition: { ...SPRING, opacity: { duration: 0.12, delay: i * 0.015 } } }}
                >
                  <GearIcon kind={g.id} tone={empty ? 'dim' : 'light'} style={{ width: 52, height: 52 }} />
                  <span className="hud-num mt-0.5 text-[12px] leading-none" style={{ color: empty ? '#ff5a5f' : isHover ? '#fff' : 'var(--hud-dim)' }}>
                    {state.unlimitedGear ? '∞' : `×${g.count}`}
                  </span>
                </m.div>
              );
            })}
          </m.div>
        </AnimatePresence>

        {/* ── Centre disc: page tabs + the focused item's read-out ── */}
        <div
          className="absolute flex flex-col items-center"
          style={{
            left: C - (R0 - 8), top: C - (R0 - 8), width: (R0 - 8) * 2, height: (R0 - 8) * 2, borderRadius: '50%',
            background: 'radial-gradient(circle at 50% 35%, rgba(16,22,20,0.95), rgba(4,7,6,0.95))',
            border: '1px solid rgba(214,228,220,0.16)',
          }}
          onPointerDown={touch ? (e) => e.stopPropagation() : undefined}
        >
          <div className="mt-[22px] flex items-center gap-1.5">
            {(['weapons', 'tactical'] as const).map((pg) => {
              const on = pg === page;
              return (
                <button
                  key={pg}
                  type="button"
                  tabIndex={-1}
                  className={`hud-label relative px-1.5 pb-1 ${touch ? 'pointer-events-auto' : 'pointer-events-none'}`}
                  style={{ fontSize: 8.5, letterSpacing: '0.2em', color: on ? '#fff' : 'var(--hud-faint)' }}
                  onPointerDown={touch ? (e) => { e.preventDefault(); e.stopPropagation(); onPage?.(pg); } : undefined}
                >
                  {pg === 'weapons' ? 'Weapons' : 'Tactical'}
                  {on && (
                    <m.span
                      className="absolute inset-x-1 bottom-0 h-[2px]"
                      style={{ background: pg === 'weapons' ? ACCENT : '#ffb265' }}
                      initial={{ scaleX: 0 }}
                      animate={{ scaleX: 1 }}
                      transition={SPRING}
                    />
                  )}
                </button>
              );
            })}
          </div>
          <div className="relative mt-1 flex w-full flex-1 items-start justify-center px-4 text-center">
            <AnimatePresence mode="popLayout" initial={false}>
              <m.div
                key={`${page}:${focusId}`}
                className="flex flex-col items-center"
                initial={{ opacity: 0, y: 6 }}
                animate={{ opacity: 1, y: 0, transition: { duration: 0.13, ease: 'easeOut' } }}
                exit={{ opacity: 0, y: -6, transition: { duration: 0.09 } }}
              >
                <CentreReadout state={state} id={focusId} />
              </m.div>
            </AnimatePresence>
          </div>
        </div>

        {/* ── Control hint under the wheel ── */}
        <div
          className="hud-label absolute left-0 right-0 text-center"
          style={{ top: SIZE + 8, fontSize: 9, letterSpacing: '0.22em', color: 'var(--hud-dim)' }}
        >
          {touch ? (
            <>Tap to equip <span className="mx-2 text-[color:var(--hud-faint)]">·</span> Tap outside to close</>
          ) : (
            <>
              Release <Key>{keyLabel}</Key> to equip
              <span className="mx-2.5 text-[color:var(--hud-faint)]">·</span>
              Scroll <span className="text-[color:var(--hud-faint)]">/</span> RMB <span className="text-[color:var(--hud-faint)]">/</span> <Key>{cycleLabel}</Key> {weaponsPage ? 'Tactical' : 'Weapons'}
            </>
          )}
        </div>
      </m.div>
    </m.div>
  );
};

const Key = ({ children }: { children: string }) => (
  <span className="hud-key mx-0.5 inline-flex min-w-[16px] items-center justify-center rounded-[2px] border border-[color:var(--hud-line)] px-1 py-[1px] align-middle text-white">
    {children}
  </span>
);

/** The focused wedge, spelled out in the middle of the wheel. */
const CentreReadout = ({ state, id }: { state: CombatWheelState; id: string }) => {
  if (state.page === 'weapons') {
    const w = state.weapons.find((x) => x.id === id);
    if (!w) return null;
    const equipped = w.id === state.currentWeapon;
    return (
      <>
        <span className="font-display text-[21px] uppercase leading-none text-white">{w.name}</span>
        {!w.unlocked ? (
          <span className="hud-label mt-2 flex items-center gap-1" style={{ fontSize: 8.5, letterSpacing: '0.16em', color: '#ffb265' }}>
            <Lock className="h-3 w-3" strokeWidth={2.5} /> Unlocks at {fmt(w.unlockAt)} pts
          </span>
        ) : w.dry ? (
          <span className="hud-label mt-2" style={{ fontSize: 9, letterSpacing: '0.2em', color: '#ff5a5f' }}>Out of ammo</span>
        ) : (
          <span className="hud-num mt-1.5 text-[22px] leading-none text-white">
            {w.mag}
            <span className="mx-1.5 text-[15px] text-[color:var(--hud-faint)]">|</span>
            <span className="text-[17px] text-[color:var(--hud-dim)]">{w.reserve === null ? '∞' : w.reserve}</span>
          </span>
        )}
        <span className="hud-label mt-2" style={{ fontSize: 8, letterSpacing: '0.22em', color: equipped ? ACCENT : 'var(--hud-faint)' }}>
          {equipped ? 'Equipped' : w.unlocked && !w.dry ? 'Release to equip' : '—'}
        </span>
      </>
    );
  }
  const g = state.gear.find((x) => x.id === id);
  if (!g) return null;
  return (
    <>
      <span className="hud-label" style={{ fontSize: 8.5, letterSpacing: '0.22em', color: g.lethal ? '#ffb265' : '#39d0e6' }}>
        {g.lethal ? 'Lethal' : 'Tactical'}
      </span>
      <span className="font-display mt-0.5 text-[21px] uppercase leading-none text-white">{g.name}</span>
      <span className="hud-num mt-1 text-[15px] leading-none" style={{ color: g.count > 0 || state.unlimitedGear ? 'var(--hud-ink)' : '#ff5a5f' }}>
        {state.unlimitedGear ? '∞' : `×${g.count}`}
      </span>
      <span className="mt-1 text-[9.5px] leading-snug text-[color:var(--hud-dim)]" style={{ maxWidth: 150 }}>{g.blurb}</span>
    </>
  );
};

export default CombatWheel;
