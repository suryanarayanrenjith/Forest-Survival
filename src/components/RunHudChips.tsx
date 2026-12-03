import { useRef } from 'react';
import { PERK_ICON, PERK_RARITY } from './perkVisuals';
import { WAVE_PERKS, type WavePerkId } from '../utils/WavePerkRegistry';
import { useLaneSlot, LANE_TRANSITION } from './hudLane';

/**
 * Run-scoped HUD chips, each a slot in a HUD lane (hudLane) so they can never
 * sit under the boss bar, banners or achievement cards:
 *
 *  • RunModifierChip — the active mutator, heading the top-centre lane.
 *  • RunPerksList    — the picked wave perks in the left column: under any
 *    achievement cards on desktop, under the compact HUD card on touch (a
 *    short wrapping row there, capped at three + "+N").
 */
export function RunModifierChip({ name, scoreMult }: { name: string; scoreMult: number }) {
  const ref = useRef<HTMLDivElement>(null);
  const top = useLaneSlot('top', 'modifier', ref);
  return (
    <div
      ref={ref}
      data-hud="lane-modifier"
      className="pointer-events-none fixed z-30 -translate-x-1/2"
      style={{ top, left: 'var(--lane-cx, 50%)', transition: LANE_TRANSITION }}
    >
      <div className="flex items-center gap-2 rounded-lg border border-rose-400/40 bg-rose-950/75 px-3 py-1">
        <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-rose-300" />
        <span className="text-[10px] font-bold uppercase tracking-[0.18em] text-rose-200">
          {name} · ×{scoreMult.toFixed(2)}
        </span>
      </div>
    </div>
  );
}

const TOUCH_CAP = 3;

export function RunPerksList({ perks, isTouch }: { perks: WavePerkId[]; isTouch: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  const top = useLaneSlot('left', 'perks', ref);
  const visible = isTouch ? perks.slice(0, TOUCH_CAP) : perks;
  const overflow = isTouch ? perks.length - visible.length : 0;
  return (
    <div
      ref={ref}
      data-hud="run-perks"
      className={`pointer-events-none fixed z-30 flex gap-1 ${isTouch ? 'flex-row flex-wrap items-center' : 'flex-col'}`}
      style={{ left: isTouch ? 8 : 16, top, maxWidth: isTouch ? 'var(--touch-col-w, 214px)' : undefined, transition: LANE_TRANSITION }}
    >
      <p className={`hud-label ${isTouch ? 'mr-0.5' : 'mb-1'}`} style={{ fontSize: 8.5 }}>
        Run Perks{isTouch ? '' : ` · ${perks.length}`}
      </p>
      {visible.map((id, idx) => {
        const perk = WAVE_PERKS[id];
        if (!perk) return null;
        const PerkIcon = PERK_ICON[id];
        const c = PERK_RARITY[perk.rarity].color;
        return (
          <span
            key={`${id}-${idx}`}
            className="relative flex items-center gap-1.5 py-[3px] pl-2 pr-2"
            style={{ borderRadius: '7px 2px', background: 'rgba(5,9,8,0.62)' }}
          >
            <span className="absolute bottom-[3px] left-0 top-[3px] w-[2px]" style={{ background: c }} />
            <PerkIcon className="h-3 w-3 flex-shrink-0" style={{ color: c }} strokeWidth={2.3} />
            <span className="hud-label" style={{ fontSize: 9, letterSpacing: '0.12em', color: 'var(--hud-ink)' }}>{perk.name}</span>
          </span>
        );
      })}
      {overflow > 0 && (
        <span className="hud-label px-1.5 py-[3px]" style={{ fontSize: 9, borderRadius: '7px 2px', background: 'rgba(5,9,8,0.62)' }}>
          +{overflow}
        </span>
      )}
    </div>
  );
}
