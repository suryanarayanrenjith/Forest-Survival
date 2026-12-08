/**
 * STORY OVERLAY — everything the story draws over the game:
 *   • the objective tracker, the squad's health and the radio card (left HUD lane);
 *   • a marker over a downed squadmate with their bleed-out clock;
 *   • cutscene letterbox, chapter title card and subtitles;
 *   • choices (including the squad split);
 *   • the interact prompt and the Mule's speedometer (bottom HUD lane);
 *   • the 3D waypoint marker.
 *
 * React state changes only on transitions. Per-frame numbers (the objective
 * timer / distance bar, the waypoint's screen position, the speedometer) are
 * written by App's loop straight into the elements registered in `hud`.
 */
import { useEffect, useRef, useState, type MutableRefObject } from 'react';
import { AnimatePresence, m } from 'motion/react';
import { ChevronUp, Crosshair, Gauge, Hand, SkipForward, Star } from 'lucide-react';
import { useLaneSlot, LANE_TRANSITION } from '../hudLane';
import { CAST } from '../../story/storyCast';
import { moodClass } from '../../story/storyMood';
import type { ChoiceView, LineView, ObjectiveView, TitleView } from '../../story/StoryDirector';
import type { ClassId } from '../../utils/CharacterModels';
import { CLASS_ICON, speakerIcon } from './storyIcons';
import type { StoryHudEls } from './storyHud';

interface Props {
  hud: MutableRefObject<StoryHudEls>;
  objective: ObjectiveView | null;
  line: LineView | null;
  title: TitleView | null;
  letterbox: boolean;
  choice: ChoiceView | null;
  prompt: string | null;
  driving: boolean;
  /** Squadmates following the player (the HUD panel's rows). */
  squad: ClassId[];
  isTouch: boolean;
  onAdvance: () => void;
  onSkip: () => void;
  onChoose: (id: string, team?: ClassId[]) => void;
  /** Touch: the on-screen action button (hold = interact, tap = enter/exit). */
  onAction: (down: boolean) => void;
}

const SHAPE = '10px 2.5px';
const SHAPE_LG = '16px 4px';

export default function StoryOverlay(p: Props) {
  const cinematic = p.letterbox;
  return (
    // No z-index on this root: each layer sits in the page's stacking order on
    // its own — the HUD pieces with the HUD, the cutscene chrome and the
    // decision panel ABOVE the game's banners (but under pause / game over).
    <div className="pointer-events-none absolute inset-0">
      {!cinematic && <ObjectiveTracker objective={p.objective} hud={p.hud} isTouch={p.isTouch} />}
      {!cinematic && p.squad.length > 0 && <SquadPanel ids={p.squad} hud={p.hud} isTouch={p.isTouch} />}
      {!cinematic && p.squad.map((id) => <DownMarker key={id} id={id} hud={p.hud} />)}
      {!cinematic && p.line && !p.line.cinematic && <RadioCard line={p.line} isTouch={p.isTouch} />}
      <Waypoint hud={p.hud} hidden={cinematic || !p.objective} />
      {!cinematic && p.driving && <Speedometer hud={p.hud} isTouch={p.isTouch} />}
      {!cinematic && (p.prompt || (p.isTouch && p.driving)) && (
        <ActionPrompt text={p.prompt ?? 'Exit the Mule'} isTouch={p.isTouch} onAction={p.onAction} />
      )}
      <Letterbox on={cinematic} />
      <AnimatePresence>
        {p.title && <TitleCard key={p.title.key} title={p.title} />}
      </AnimatePresence>
      {cinematic && (
        <CinematicLayer line={p.line && p.line.cinematic ? p.line : null} titleUp={!!p.title} isTouch={p.isTouch} onAdvance={p.onAdvance} onSkip={p.onSkip} />
      )}
      <AnimatePresence>
        {p.choice && <ChoicePanel key={p.choice.key} choice={p.choice} isTouch={p.isTouch} onChoose={p.onChoose} />}
      </AnimatePresence>
    </div>
  );
}

// ── Objective tracker (left lane) ───────────────────────────────────────────
function ObjectiveTracker({ objective, hud, isTouch }: { objective: ObjectiveView | null; hud: MutableRefObject<StoryHudEls>; isTouch: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  const top = useLaneSlot('left', 'objective', ref, objective !== null);
  if (!objective) return null;
  return (
    <div
      ref={ref}
      data-hud="story-objective"
      className="fixed"
      style={{ zIndex: 34, left: isTouch ? 8 : 16, top, width: isTouch ? 'min(var(--touch-col-w, 214px), 240px)' : 300, transition: LANE_TRANSITION }}
    >
      <m.div
        key={objective.key}
        initial={{ opacity: 0, x: -18 }}
        animate={{ opacity: 1, x: 0 }}
        transition={{ duration: 0.35, ease: [0.22, 1, 0.36, 1] }}
        className="relative overflow-hidden py-2 pl-3 pr-3"
        style={{ borderRadius: SHAPE, background: 'rgba(5,9,8,0.72)', boxShadow: '0 8px 24px rgba(0,0,0,0.35)' }}
      >
        <span className="absolute bottom-0 left-0 top-0 w-[3px]" style={{ background: '#2ee8b4' }} />
        <p className="hud-label flex items-baseline justify-between gap-2" style={{ fontSize: isTouch ? 8 : 8.5, letterSpacing: '0.2em', color: 'rgba(46,232,180,0.85)' }}>
          <span className="min-w-0 truncate">{objective.chapter}</span>
          {objective.steps > 1 && (
            <span className="flex-shrink-0" style={{ letterSpacing: '0.12em', color: 'rgba(255,255,255,0.5)' }} title="Objective in this chapter">
              {objective.step}/{objective.steps}
            </span>
          )}
        </p>
        <p className={`mt-1 flex items-start gap-1.5 font-hud font-semibold leading-snug text-white ${isTouch ? 'text-[11.5px]' : 'text-[13px]'}`}>
          <Crosshair className="mt-[2px] h-3.5 w-3.5 flex-shrink-0 text-emerald-300" strokeWidth={2.4} />
          <span>{objective.label}</span>
        </p>
        <div
          ref={(el) => { hud.current.progressWrap = el; }}
          className="mt-1.5 flex items-center gap-2"
          style={{ display: 'none' }}
        >
          <div className="relative h-[3px] flex-1 overflow-hidden rounded-full bg-white/10">
            <div ref={(el) => { hud.current.progressBar = el; }} className="absolute inset-y-0 left-0 bg-emerald-300" style={{ width: '0%' }} />
          </div>
        </div>
        <div className="mt-1 flex items-center justify-between gap-2">
          <span ref={(el) => { hud.current.progressText = el; }} className="hud-num text-[11px] text-white/70" />
          <p ref={(el) => { hud.current.hint = el; }} className="hud-label truncate" style={{ fontSize: 8.5, color: '#ffb265' }} />
        </div>
        {objective.bonus && (
          <div ref={(el) => { hud.current.bonusRow = el; }} className="mt-1 flex items-center justify-between gap-2 border-t border-white/[0.07] pt-1" title="Optional bonus challenge">
            <span className="hud-label flex min-w-0 items-center gap-1" style={{ fontSize: 8.5, color: '#fbbf24' }}>
              <Star className="h-2.5 w-2.5 flex-shrink-0" strokeWidth={2.6} />
              <span className="truncate">Bonus · {objective.bonus}</span>
            </span>
            <span ref={(el) => { hud.current.bonusText = el; }} className="hud-num flex-shrink-0 text-[10.5px]" style={{ color: 'rgba(251,191,36,0.85)' }} />
          </div>
        )}
      </m.div>
    </div>
  );
}

// ── Squad (left lane, under the objective) ──────────────────────────────────
function rowEls(hud: MutableRefObject<StoryHudEls>, id: ClassId) {
  return (hud.current.squad[id] ??= { bar: null, state: null, marker: null, markerText: null });
}

function SquadPanel({ ids, hud, isTouch }: { ids: ClassId[]; hud: MutableRefObject<StoryHudEls>; isTouch: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  const top = useLaneSlot('left', 'squad', ref, ids.length > 0);
  return (
    <div
      ref={ref}
      data-hud="story-squad"
      className="fixed"
      style={{ zIndex: 34, left: isTouch ? 8 : 16, top, width: isTouch ? 'min(var(--touch-col-w, 214px), 214px)' : 250, transition: LANE_TRANSITION }}
    >
      <div className="space-y-1 px-2.5 py-2" style={{ borderRadius: SHAPE, background: 'rgba(5,9,8,0.66)' }}>
        {ids.map((id) => {
          const per = CAST[id];
          const Icon = CLASS_ICON[id];
          const els = rowEls(hud, id);
          return (
            <div key={id} className="flex items-center gap-2">
              <Icon className="h-3.5 w-3.5 flex-shrink-0" style={{ color: per.color }} strokeWidth={2.2} />
              <span className="font-display w-[62px] flex-shrink-0 truncate text-[11px] font-semibold uppercase tracking-wide text-white/90">{per.callsign}</span>
              <span className="relative h-[5px] flex-1 overflow-hidden" style={{ borderRadius: 2, background: 'rgba(255,255,255,0.1)' }}>
                <span ref={(el) => { els.bar = el as HTMLDivElement | null; }} className="absolute inset-y-0 left-0 block" style={{ width: '100%', background: '#2ee8b4', transition: 'width 120ms linear' }} />
              </span>
              <span ref={(el) => { els.state = el; }} className="hud-label w-[66px] flex-shrink-0 whitespace-nowrap text-right" style={{ fontSize: 7.5, color: 'rgba(255,255,255,0.55)' }} />
            </div>
          );
        })}
      </div>
    </div>
  );
}

/** Over a downed Warden: positioned per frame by App (hidden otherwise). */
function DownMarker({ id, hud }: { id: ClassId; hud: MutableRefObject<StoryHudEls> }) {
  const els = rowEls(hud, id);
  return (
    <div
      ref={(el) => { els.marker = el; }}
      className="fixed left-0 top-0 flex flex-col items-center"
      style={{ zIndex: 33, display: 'none', transform: 'translate(-9999px,-9999px)', willChange: 'transform' }}
    >
      <span className="story-down-pulse flex h-6 w-6 items-center justify-center" style={{ borderRadius: '7px 2px', background: 'rgba(255,90,95,0.25)', border: '2px solid #ff5a5f' }}>
        <span className="text-[13px] font-bold leading-none text-white">+</span>
      </span>
      <span ref={(el) => { els.markerText = el; }} className="hud-label mt-1 whitespace-nowrap" style={{ fontSize: 9, color: '#ffd2d3', textShadow: '0 1px 3px #000' }} />
    </div>
  );
}

// ── Radio card (left lane, under the objective) ─────────────────────────────
function RadioCard({ line, isTouch }: { line: LineView; isTouch: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  const top = useLaneSlot('left', 'comms', ref);
  const Icon = speakerIcon(line.speaker);
  const ark = line.speaker === 'ark';
  const narrator = line.speaker === 'narrator';
  return (
    <div
      ref={ref}
      data-hud="story-comms"
      className="fixed"
      style={{ zIndex: 34, left: isTouch ? 8 : 16, top, width: isTouch ? 'min(var(--touch-col-w, 214px), 260px)' : 340, transition: LANE_TRANSITION }}
    >
      <m.div
        key={line.key}
        initial={{ opacity: 0, x: -16 }}
        animate={{ opacity: 1, x: 0 }}
        transition={{ duration: 0.28, ease: [0.22, 1, 0.36, 1] }}
        className="relative flex gap-2.5 overflow-hidden p-2.5"
        style={{
          borderRadius: SHAPE,
          background: ark ? 'rgba(40,6,10,0.82)' : line.isLead ? `linear-gradient(90deg, ${line.color}26, rgba(5,9,8,0.82) 70%)` : 'rgba(5,9,8,0.78)',
          border: `1px solid ${ark ? 'rgba(255,77,94,0.45)' : line.isLead ? `${line.color}59` : 'rgba(255,255,255,0.07)'}`,
        }}
      >
        {!narrator && (
          <span
            className="flex flex-shrink-0 items-center justify-center"
            style={{ width: isTouch ? 30 : 38, height: isTouch ? 30 : 38, borderRadius: '8px 2px', background: `${line.color}22`, border: `1px solid ${line.color}66` }}
          >
            <Icon style={{ width: isTouch ? 15 : 19, height: isTouch ? 15 : 19, color: line.color }} strokeWidth={2} />
          </span>
        )}
        <span className="min-w-0 flex-1">
          {!narrator && (
            <span className="flex items-baseline gap-1.5">
              <span className="font-display text-[13px] font-semibold uppercase tracking-wide" style={{ color: line.color }}>
                {line.callsign}
              </span>
              {line.isLead ? <YouTag color={line.color} /> : !isTouch && <span className="hud-label truncate" style={{ fontSize: 8 }}>{line.role}</span>}
            </span>
          )}
          <span
            className={`block leading-snug ${ark ? 'font-hud uppercase tracking-wide text-rose-100' : narrator ? 'italic text-white/80' : 'text-white/90'} ${isTouch ? 'text-[11px]' : 'text-[12.5px]'} ${moodClass(line.mood)}`}
          >
            {line.text}
          </span>
        </span>
        <span
          className="absolute bottom-0 left-0 h-[2px]"
          style={{ background: line.color, opacity: 0.7, animation: `storyLineTimer ${line.hold}s linear forwards` }}
        />
      </m.div>
    </div>
  );
}

// ── Waypoint (positioned per frame by App) ──────────────────────────────────
function Waypoint({ hud, hidden }: { hud: MutableRefObject<StoryHudEls>; hidden: boolean }) {
  return (
    <div
      ref={(el) => { hud.current.waypoint = el; }}
      className="fixed left-0 top-0 flex flex-col items-center"
      style={{ zIndex: 33, display: hidden ? 'none' : 'flex', transform: 'translate(-9999px,-9999px)', willChange: 'transform' }}
    >
      <span className="relative flex h-3.5 w-3.5 items-center justify-center">
        <span
          className="block h-3.5 w-3.5 rotate-45"
          style={{ background: 'rgba(46,232,180,0.25)', border: '2px solid #2ee8b4', boxShadow: '0 0 12px rgba(46,232,180,0.6)' }}
        />
        {/* Off-screen: pinned to the screen edge, this chevron points the way. */}
        <span
          ref={(el) => { hud.current.waypointArrow = el; }}
          className="absolute left-1/2 top-1/2 h-5 w-5"
          style={{ display: 'none', margin: '-10px 0 0 -10px', color: '#2ee8b4', filter: 'drop-shadow(0 0 6px rgba(46,232,180,0.8))' }}
        >
          <ChevronUp className="h-5 w-5" strokeWidth={3} />
        </span>
      </span>
      <span ref={(el) => { hud.current.waypointLabel = el; }} className="hud-label mt-1.5" style={{ fontSize: 8.5, color: '#bff7e6', textShadow: '0 1px 3px #000' }} />
      <span ref={(el) => { hud.current.waypointDist = el; }} className="hud-num text-[11px] text-white" style={{ textShadow: '0 1px 3px #000' }} />
    </div>
  );
}

// ── Speedometer (bottom lane) ───────────────────────────────────────────────
function Speedometer({ hud, isTouch }: { hud: MutableRefObject<StoryHudEls>; isTouch: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  const bottom = useLaneSlot('bottom', 'vehicle', ref);
  return (
    <div ref={ref} data-hud="story-vehicle" className="fixed -translate-x-1/2" style={{ zIndex: 34, left: 'var(--lane-cx, 50%)', bottom, transition: LANE_TRANSITION }}>
      <div className="flex items-center gap-3 px-3.5 py-2" style={{ borderRadius: SHAPE, background: 'rgba(5,9,8,0.72)' }}>
        <Gauge className="h-4 w-4 text-amber-300" strokeWidth={2.2} />
        <span className="flex items-baseline gap-1">
          <span ref={(el) => { hud.current.speed = el; }} className="hud-num text-[20px] leading-none text-white">0</span>
          <span className="hud-label" style={{ fontSize: 8 }}>km/h</span>
        </span>
        <div className="relative h-[4px] w-24 overflow-hidden rounded-full bg-white/10">
          <div ref={(el) => { hud.current.speedBar = el; }} className="absolute inset-y-0 left-0" style={{ width: '0%', background: 'linear-gradient(90deg,#ffd27a,#ff7a33)' }} />
        </div>
        {!isTouch && (
          <span className="hud-label whitespace-nowrap" style={{ fontSize: 8 }}>
            W/S drive · A/D steer · Space handbrake · R horn · F exit
          </span>
        )}
      </div>
    </div>
  );
}

// ── Interact prompt (bottom lane) ───────────────────────────────────────────
function ActionPrompt({ text, isTouch, onAction }: { text: string; isTouch: boolean; onAction: (down: boolean) => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const bottom = useLaneSlot('bottom', 'prompt', ref);
  return (
    <div ref={ref} data-hud="story-prompt" className="fixed -translate-x-1/2" style={{ zIndex: 47, left: 'var(--lane-cx, 50%)', bottom, transition: LANE_TRANSITION }}>
      {isTouch ? (
        <button
          type="button"
          className="pointer-events-auto flex items-center gap-2 px-4 py-2.5 text-[12px] font-bold uppercase tracking-wide text-[#062016]"
          style={{ borderRadius: SHAPE, background: '#2ee8b4', boxShadow: '0 6px 18px rgba(0,0,0,0.4)' }}
          onPointerDown={(e) => { e.preventDefault(); onAction(true); }}
          onPointerUp={() => onAction(false)}
          onPointerCancel={() => onAction(false)}
          onPointerLeave={() => onAction(false)}
        >
          <Hand className="h-4 w-4" strokeWidth={2.4} />
          {text}
        </button>
      ) : (
        <div className="flex items-center gap-2 px-3.5 py-2" style={{ borderRadius: SHAPE, background: 'rgba(5,9,8,0.78)', border: '1px solid rgba(46,232,180,0.35)' }}>
          <span className="font-hud text-[12.5px] font-semibold text-white">{text}</span>
        </div>
      )}
    </div>
  );
}

// ── Cutscene chrome ─────────────────────────────────────────────────────────
function Letterbox({ on }: { on: boolean }) {
  const bar = 'fixed left-0 right-0 bg-black';
  const style = (edge: 'top' | 'bottom') => ({
    [edge]: 0, height: '11vh', transform: on ? 'translateY(0)' : `translateY(${edge === 'top' ? '-100%' : '100%'})`,
    transition: 'transform 600ms cubic-bezier(0.22, 1, 0.36, 1)', zIndex: 70,
  });
  return (
    <>
      <div className={bar} style={style('top')} />
      <div className={bar} style={style('bottom')} />
    </>
  );
}

function TitleCard({ title }: { title: TitleView }) {
  return (
    <m.div
      className="fixed inset-0 flex flex-col items-center justify-center px-6 text-center"
      style={{ zIndex: 72 }}
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0, transition: { duration: 0.6 } }}
      transition={{ duration: 0.9 }}
    >
      <m.p
        className="hud-label"
        style={{ fontSize: 11, letterSpacing: '0.5em', color: '#2ee8b4' }}
        initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.2, duration: 0.7 }}
      >
        Chapter {title.number}
      </m.p>
      <m.h2
        className="font-display mt-2 text-5xl font-bold uppercase tracking-wide text-white sm:text-7xl"
        style={{ textShadow: '0 4px 30px rgba(0,0,0,0.7)' }}
        initial={{ opacity: 0, letterSpacing: '0.35em' }} animate={{ opacity: 1, letterSpacing: '0.06em' }}
        transition={{ delay: 0.35, duration: 1.4, ease: [0.16, 1, 0.3, 1] }}
      >
        {title.title}
      </m.h2>
      <m.div
        className="mt-3 h-[2px] bg-emerald-300/80"
        initial={{ width: 0 }} animate={{ width: 180 }} transition={{ delay: 0.6, duration: 1.1, ease: [0.22, 1, 0.36, 1] }}
      />
      <m.p
        className="font-hud mt-3 text-sm uppercase tracking-[0.3em] text-white/75"
        initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ delay: 1.0, duration: 0.8 }}
      >
        {title.place}
      </m.p>
    </m.div>
  );
}

/** The speaker's class icon in a small tinted tile (cutscene subtitles). */
function SpeakerChip({ line }: { line: LineView }) {
  const Icon = speakerIcon(line.speaker);
  return (
    <span
      className="flex h-[22px] w-[22px] flex-shrink-0 items-center justify-center"
      style={{ borderRadius: '6px 1.5px', background: `${line.color}26`, border: `1px solid ${line.color}80`, boxShadow: '0 2px 8px rgba(0,0,0,0.6)' }}
    >
      <Icon style={{ width: 13, height: 13, color: line.color }} strokeWidth={2.2} />
    </span>
  );
}

/** Marks a line spoken by the player's own Warden. */
function YouTag({ color }: { color: string }) {
  return (
    <span
      className="hud-label inline-flex items-center px-1.5 py-[1px]"
      style={{ fontSize: 8, letterSpacing: '0.2em', color: '#061410', background: color, borderRadius: '5px 1.5px', textShadow: 'none' }}
    >
      You
    </span>
  );
}

function CinematicLayer({ line, titleUp, isTouch, onAdvance, onSkip }: {
  line: LineView | null; titleUp: boolean; isTouch: boolean; onAdvance: () => void; onSkip: () => void;
}) {
  return (
    <div className="pointer-events-auto fixed inset-0" style={{ zIndex: 71 }} onClick={onAdvance}>
      <AnimatePresence mode="wait">
        {line && !titleUp && (
          // Full-width row + a centred, width-capped column. (Never centre this
          // with a translate class: Motion's `y` writes an inline transform that
          // REPLACES it, and the subtitle slid half off the right edge.)
          <m.div
            key={line.key}
            className="absolute inset-x-0 flex justify-center px-[6vw]"
            style={{ bottom: 'calc(11vh + 18px)' }}
            initial={{ opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -6, transition: { duration: 0.18 } }}
            transition={{ duration: 0.32, ease: [0.22, 1, 0.36, 1] }}
          >
            <div className="w-full max-w-[860px] text-center">
              {line.speaker !== 'narrator' && (
                <p className="flex items-center justify-center gap-2 font-display text-[15px] font-semibold uppercase tracking-[0.18em]" style={{ color: line.color, textShadow: '0 2px 8px #000' }}>
                  <SpeakerChip line={line} />
                  {line.callsign}
                  {line.isLead && <YouTag color={line.color} />}
                </p>
              )}
              <p
                className={`mt-1 leading-relaxed ${line.speaker === 'ark' ? 'font-hud uppercase tracking-wider text-rose-100' : line.speaker === 'narrator' ? 'italic text-white/90' : 'text-white'} ${isTouch ? 'text-[15px]' : 'text-[19px]'} ${moodClass(line.mood)}`}
                style={{ textShadow: '0 2px 10px rgba(0,0,0,0.95), 0 0 2px #000' }}
              >
                {line.text}
              </p>
            </div>
          </m.div>
        )}
      </AnimatePresence>
      {/* Inside the bottom letterbox bar, vertically centred in it. */}
      <div className="absolute bottom-0 right-4 flex items-center gap-3" style={{ height: '11vh', zIndex: 1 }}>
        {!isTouch && <span className="hud-label" style={{ fontSize: 8.5, color: 'rgba(255,255,255,0.55)' }}>Space · next &nbsp; Esc · skip</span>}
        <button
          type="button"
          className="pointer-events-auto flex items-center gap-1.5 px-2.5 py-1 text-[10px] font-bold uppercase tracking-[0.2em] text-white/75 hover:text-white"
          style={{ borderRadius: '7px 2px', background: 'rgba(255,255,255,0.08)', border: '1px solid rgba(255,255,255,0.15)' }}
          onClick={(e) => { e.stopPropagation(); onSkip(); }}
        >
          <SkipForward className="h-3 w-3" strokeWidth={2.4} /> Skip
        </button>
      </div>
    </div>
  );
}

// ── Choices ─────────────────────────────────────────────────────────────────
function ChoicePanel({ choice, isTouch, onChoose }: { choice: ChoiceView; isTouch: boolean; onChoose: (id: string, team?: ClassId[]) => void }) {
  const [picked, setPicked] = useState<ClassId[]>([]);
  const team = choice.team;
  // Keyboard: 1–4 pick an option (or toggle a squadmate), Enter confirms a team.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const n = Number(e.key);
      if (team) {
        if (n >= 1 && n <= team.members.length) {
          const id = team.members[n - 1];
          setPicked((cur) => (cur.includes(id) ? cur.filter((x) => x !== id) : cur.length < team.pick ? [...cur, id] : cur));
        } else if (e.key === 'Enter') onChoose('team', picked);
        return;
      }
      if (n >= 1 && n <= choice.options.length) onChoose(choice.options[n - 1].id);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [choice, team, picked, onChoose]);

  return (
    <m.div
      className="pointer-events-auto fixed inset-0 flex items-center justify-center overflow-y-auto p-4"
      style={{ zIndex: 90, background: 'radial-gradient(ellipse at center, rgba(3,8,6,0.78), rgba(0,0,0,0.92))' }}
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0, transition: { duration: 0.25 } }}
    >
      <m.div
        className="w-full max-w-2xl"
        initial={{ y: 22, opacity: 0 }}
        animate={{ y: 0, opacity: 1 }}
        transition={{ duration: 0.45, ease: [0.22, 1, 0.36, 1], delay: 0.08 }}
      >
        <p className="hud-label text-center" style={{ fontSize: 10, letterSpacing: '0.45em', color: '#ffb265' }}>Decision</p>
        {choice.callsign && (
          <p className="font-display mt-2 text-center text-sm font-semibold uppercase tracking-[0.2em]" style={{ color: choice.color }}>
            {choice.callsign}
          </p>
        )}
        <h2 className={`font-display mt-1 text-center font-semibold leading-tight text-white ${isTouch ? 'text-xl' : 'text-3xl'}`}>
          {choice.prompt}
        </h2>
        {team ? (
          <>
            <p className="font-hud mt-2 text-center text-xs text-white/60">
              Pick {team.pick === 1 ? 'one Warden' : `up to ${team.pick} Wardens`} to keep beside you. Everyone else heads north with the second team.
            </p>
            <div className={`mt-5 grid gap-2 ${isTouch ? 'grid-cols-2' : 'grid-cols-3'}`}>
              {team.members.map((id, i) => {
                const per = CAST[id];
                const Icon = CLASS_ICON[id];
                const on = picked.includes(id);
                return (
                  <button
                    key={id}
                    type="button"
                    onClick={() => setPicked((cur) => (cur.includes(id) ? cur.filter((x) => x !== id) : cur.length < team.pick ? [...cur, id] : cur))}
                    className="flex items-center gap-2.5 p-3 text-left transition-colors"
                    style={{
                      borderRadius: SHAPE,
                      background: on ? `${per.color}26` : 'rgba(255,255,255,0.04)',
                      border: `1px solid ${on ? per.color : 'rgba(255,255,255,0.1)'}`,
                    }}
                  >
                    <Icon className="h-5 w-5 flex-shrink-0" style={{ color: per.color }} strokeWidth={2} />
                    <span className="min-w-0">
                      <span className="font-display block text-sm font-semibold uppercase tracking-wide text-white">{!isTouch && <span className="text-white/40">{i + 1} · </span>}{per.callsign}</span>
                      <span className="font-hud block truncate text-[10px] text-white/55">{per.role}</span>
                    </span>
                  </button>
                );
              })}
            </div>
            <div className="mt-5 flex justify-center">
              <button
                type="button"
                onClick={() => onChoose('team', picked)}
                className="px-6 py-3 text-sm font-bold uppercase tracking-[0.2em] text-[#062016]"
                style={{ borderRadius: SHAPE_LG, background: '#2ee8b4' }}
              >
                {picked.length === 0 ? 'Go alone' : `Take ${picked.map((id) => CAST[id].callsign).join(' & ')}`}
              </button>
            </div>
          </>
        ) : (
          <div className="mt-6 space-y-2.5">
            {choice.options.map((o, i) => (
              <button
                key={o.id}
                type="button"
                onClick={() => onChoose(o.id)}
                className="group flex w-full items-start gap-3 p-4 text-left transition-colors hover:bg-white/[0.08]"
                style={{ borderRadius: SHAPE_LG, background: 'rgba(255,255,255,0.04)', border: '1px solid rgba(255,255,255,0.12)' }}
              >
                {!isTouch && (
                  <span className="hud-num flex h-7 w-7 flex-shrink-0 items-center justify-center text-sm text-amber-200" style={{ borderRadius: '7px 2px', border: '1px solid rgba(255,178,101,0.5)' }}>
                    {i + 1}
                  </span>
                )}
                <span>
                  <span className="font-display block text-lg font-semibold uppercase tracking-wide text-white group-hover:text-amber-100">{o.label}</span>
                  <span className="mt-0.5 block text-sm leading-snug text-white/65">{o.detail}</span>
                </span>
              </button>
            ))}
          </div>
        )}
      </m.div>
    </m.div>
  );
}
