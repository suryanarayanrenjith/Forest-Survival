import { useLayoutEffect, useRef, useState } from 'react';
import {
  Pause, Play, Heart, Crosshair, Skull, Waves, Trophy, Network, LogOut, ChevronRight, Lock, Camera, RotateCcw,
  Flag, Target, Gauge, AlertTriangle, Radio, ChevronDown, type LucideIcon,
} from 'lucide-react';
import type { ClassId } from '../utils/CharacterModels';
import { CAST } from '../story/storyCast';
import { CLASS_ICON } from './story/storyIcons';

/** What the pause menu shows during a story chapter (read once when it opens). */
export interface StoryPauseInfo {
  chapter: number;
  title: string;
  place: string;
  objective: string | null;
  /** Label of the last checkpoint reached in this chapter (null = chapter start). */
  checkpoint: string | null;
  lead: ClassId;
  /** Squadmates with the squad right now (not the player). */
  squad: ClassId[];
  difficulty: string;
  replay: boolean;
  guest: boolean;
  /** The latest lines of dialogue this attempt (oldest first). */
  comms?: StoryCommsEntry[];
}

/** One line in the story comms log. */
export interface StoryCommsEntry {
  key: number;
  who: string;
  role: string;
  color: string;
  you: boolean;
  text: string;
  ark: boolean;
  narrator: boolean;
}

interface PauseMenuProps {
  health: number;
  ammo: number;
  maxAmmo: number;
  enemiesKilled: number;
  score: number;
  wave: number;
  onMainMenu: () => void;
  onSkillTree: () => void;
  /** When false the Skill Tree action is hidden (e.g. Tutorial mode). */
  showSkillTree?: boolean;
  /** When true the Skill Tree is shown locked (guest play — sign-in required). */
  skillTreeLocked?: boolean;
  /** Enters the in-game photoshoot. */
  onPhotoMode?: () => void;
  /** When true the Photo Mode action is shown (solo + signed in). */
  showPhotoMode?: boolean;
  /** Touch devices have no ESC key — the hint changes. */
  isTouch?: boolean;
  /** Resume gameplay (both the button and ESC). */
  onResume?: () => void;
  /** Story chapter: snapshot getter (called once when the menu opens). */
  story?: () => StoryPauseInfo | null;
  /** Story chapter: go back to the last checkpoint. */
  onRestartCheckpoint?: () => void;
  t: (key: string) => string;
}

const SHAPE = '12px 3px';

/** One partial-rounded action row (Resume / Skill Tree / Photo / Main Menu). */
const ActionRow = ({
  icon: Icon, label, desc, accent, onClick, primary = false,
}: {
  icon: LucideIcon; label: string; desc?: string; accent: string; onClick: () => void; primary?: boolean;
}) => (
  <button
    type="button"
    onClick={onClick}
    className="group relative flex w-full items-center gap-3.5 overflow-hidden border py-3 pl-4 pr-3.5 text-left transition-all duration-200 hover:-translate-y-0.5"
    style={{
      borderRadius: SHAPE,
      borderColor: primary ? `${accent}66` : 'rgba(255,255,255,0.09)',
      background: primary ? `linear-gradient(90deg, ${accent}2a, rgba(6,11,9,0.92))` : 'rgba(6,11,9,0.88)',
    }}
  >
    <span
      className="absolute left-0 top-0 h-full w-[3px] origin-center scale-y-0 transition-transform duration-200 group-hover:scale-y-100"
      style={{ background: accent, transform: primary ? 'scaleY(1)' : undefined }}
    />
    <span className="flex h-9 w-9 flex-shrink-0 items-center justify-center rounded-md border" style={{ borderColor: `${accent}44`, background: `${accent}18` }}>
      <Icon className="h-[17px] w-[17px]" style={{ color: accent }} strokeWidth={2.1} fill={Icon === Play ? 'currentColor' : 'none'} />
    </span>
    <span className="min-w-0 flex-1">
      <span className="font-display block text-[15px] font-semibold uppercase tracking-wide text-white">{label}</span>
      {desc && <span className="font-hud block truncate text-[11px] text-white/45">{desc}</span>}
    </span>
    <ChevronRight className="h-4 w-4 flex-shrink-0 text-white/30 transition-all group-hover:translate-x-0.5 group-hover:text-white" strokeWidth={2} />
  </button>
);

interface Confirm {
  title: string;
  body: string;
  action: string;
  accent: string;
  onConfirm: () => void;
}

/** Inline "are you sure?" that replaces the action list (no stacked modals). */
const ConfirmPanel = ({ c, onCancel }: { c: Confirm; onCancel: () => void }) => (
  <div className="border p-4" style={{ borderRadius: SHAPE, borderColor: `${c.accent}55`, background: 'rgba(6,11,9,0.94)' }}>
    <p className="flex items-center gap-2 font-display text-[15px] font-semibold uppercase tracking-wide text-white">
      <AlertTriangle className="h-4 w-4" style={{ color: c.accent }} strokeWidth={2.3} /> {c.title}
    </p>
    <p className="font-hud mt-1.5 text-[11.5px] leading-relaxed text-white/60">{c.body}</p>
    <div className="mt-3.5 flex gap-2">
      <button type="button" onClick={c.onConfirm}
        className="flex-1 py-2.5 text-[12px] font-bold uppercase tracking-[0.16em] text-white"
        style={{ borderRadius: SHAPE, background: `${c.accent}33`, border: `1px solid ${c.accent}88` }}>
        {c.action}
      </button>
      <button type="button" onClick={onCancel}
        className="flex-1 py-2.5 text-[12px] font-bold uppercase tracking-[0.16em] text-white/70 hover:text-white"
        style={{ borderRadius: SHAPE, background: 'rgba(255,255,255,0.05)', border: '1px solid rgba(255,255,255,0.12)' }}>
        Cancel
      </button>
    </div>
  </div>
);

/**
 * Story: the attempt's dialogue so far, newest at the bottom — for the line
 * that scrolled past mid-firefight. Collapsed until asked for.
 */
const CommsLog = ({ entries }: { entries: StoryCommsEntry[] }) => {
  const [open, setOpen] = useState(false);
  const listRef = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const el = listRef.current;
    if (open && el) el.scrollTop = el.scrollHeight;
  }, [open]);
  return (
    <div className="mt-2.5 border-t border-white/[0.07] pt-2.5">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="flex w-full items-center gap-2.5 text-left"
        aria-expanded={open}
      >
        <Radio className="h-3.5 w-3.5 flex-shrink-0 text-amber-300" strokeWidth={2.2} />
        <span className="font-hud flex-1 text-[11px] text-white/60">
          Comms log <span className="text-white/35">· {entries.length} line{entries.length === 1 ? '' : 's'}</span>
        </span>
        <ChevronDown className="h-3.5 w-3.5 text-white/45 transition-transform" style={{ transform: open ? 'rotate(180deg)' : undefined }} strokeWidth={2.4} />
      </button>
      {open && (
        <div ref={listRef} className="mt-2 max-h-[220px] space-y-2 overflow-y-auto pr-1">
          {entries.map((e) => (
            <div key={e.key} className="text-left">
              {!e.narrator && (
                <span className="font-display flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wide" style={{ color: e.color }}>
                  {e.who}
                  {e.you && (
                    <span className="hud-label px-1 py-px" style={{ fontSize: 7, letterSpacing: '0.18em', color: '#061410', background: e.color, borderRadius: '4px 1px' }}>You</span>
                  )}
                </span>
              )}
              <p className={`text-[12px] leading-snug ${e.ark ? 'font-hud uppercase tracking-wide text-rose-200/90' : e.narrator ? 'italic text-white/60' : 'text-white/80'}`}>
                {e.text}
              </p>
            </div>
          ))}
        </div>
      )}
    </div>
  );
};

const PauseMenu = ({
  health, ammo, maxAmmo, enemiesKilled, score, wave, onMainMenu, onSkillTree, showSkillTree = true, skillTreeLocked = false,
  onPhotoMode, showPhotoMode = false, isTouch = false, onResume, story, onRestartCheckpoint,
}: PauseMenuProps) => {
  // Story context is read ONCE as the menu opens (the world is frozen anyway).
  const [info] = useState<StoryPauseInfo | null>(() => story?.() ?? null);
  const [confirm, setConfirm] = useState<Confirm | null>(null);

  const stats = info
    ? [
      { icon: Heart, label: 'Health', value: `${Math.floor(health)}`, color: '#ff5a5f' },
      { icon: Crosshair, label: 'Ammo', value: `${ammo}/${maxAmmo}`, color: '#ffb265' },
      { icon: Skull, label: 'Robots', value: `${enemiesKilled}`, color: '#c084fc' },
      { icon: Gauge, label: 'Difficulty', value: info.difficulty, color: '#2ee8b4' },
    ]
    : [
      { icon: Heart, label: 'Health', value: `${Math.floor(health)}`, color: '#ff5a5f' },
      { icon: Crosshair, label: 'Ammo', value: `${ammo}/${maxAmmo}`, color: '#ffb265' },
      { icon: Skull, label: 'Kills', value: `${enemiesKilled}`, color: '#c084fc' },
      { icon: Waves, label: 'Wave', value: `${wave}`, color: '#2ee8b4' },
    ];

  const persona = info ? CAST[info.lead] : null;
  const LeadIcon = info ? CLASS_ICON[info.lead] : null;
  const cpText = info?.checkpoint ? `Back to: ${info.checkpoint}` : 'Back to the start of the chapter';
  const quitDesc = !info ? 'This run will end'
    : info.replay ? 'Chapter replays never change your save'
      : info.guest ? 'Saved in this tab until you close it'
        : 'Your story is saved to your account';

  const askQuit = () => setConfirm(info
    ? {
      title: 'Quit to the menu?',
      body: info.replay
        ? 'This replay ends here. Your story save is untouched.'
        : `Your story resumes from ${info.checkpoint ? `“${info.checkpoint}”` : 'the start of this chapter'}. Anything since then is lost.`,
      action: 'Save & quit', accent: '#ff5a5f', onConfirm: onMainMenu,
    }
    : { title: 'End this run?', body: 'You will return to the main menu. This run’s progress ends here.', action: 'End run', accent: '#ff5a5f', onConfirm: onMainMenu });
  const askRestart = () => onRestartCheckpoint && setConfirm({
    title: 'Restart from checkpoint?',
    body: `${cpText}. Your choices so far are kept; anything since that checkpoint is replayed.`,
    action: 'Restart', accent: '#ffb265', onConfirm: onRestartCheckpoint,
  });

  return (
    <div
      // Near-opaque grade — no backdrop-filter: the game canvas keeps
      // rendering underneath and a live blur of it costs frame time.
      className="absolute inset-0 flex overflow-y-auto p-4 menu-overlay-in"
      style={{ background: 'radial-gradient(ellipse at center, rgba(5,9,8,0.9) 0%, rgba(2,4,4,0.97) 100%)' }}
    >
      <div
        // m-auto (not parent items-center): centred when it fits, but on a
        // short landscape-phone viewport the card scrolls from the TOP instead
        // of clipping its header off-screen (flex-centred overflow bug).
        className={`relative m-auto w-full ${info ? 'max-w-md' : 'max-w-sm'}`}
        style={{ animation: 'pmFade 0.35s cubic-bezier(0.16, 1, 0.3, 1) forwards' }}
      >
        <div className="mb-5 text-center">
          <div className="mb-4 inline-flex h-12 w-12 items-center justify-center border border-white/15 bg-white/[0.04]" style={{ borderRadius: '8px 2px' }}>
            <Pause className="h-6 w-6 text-white" strokeWidth={2} fill="currentColor" />
          </div>
          <p className="font-hud mb-1.5 text-[10px] font-semibold uppercase tracking-[0.42em] text-emerald-300/80">
            {info ? `Paused · Chapter ${info.chapter}${info.replay ? ' · Replay' : ''}` : 'Run Suspended'}
          </p>
          <h1 className="font-display text-4xl font-semibold uppercase tracking-[0.14em] text-white" style={{ paddingLeft: '0.14em' }}>
            {info ? info.title : 'Paused'}
          </h1>
          {info && <p className="font-hud mt-1 text-[11px] uppercase tracking-[0.22em] text-white/45">{info.place}</p>}
          <div className="mx-auto mt-3 h-px w-40 bg-gradient-to-r from-transparent via-emerald-300/60 to-transparent" />
          <p className="font-hud mt-3 text-xs text-white/50">
            {isTouch ? (
              'Tap Resume to keep playing'
            ) : (
              <>Press <kbd className="mx-0.5 border border-white/15 bg-white/[0.06] px-1.5 py-0.5 font-hud text-[10px] font-bold text-white/80">ESC</kbd> to resume</>
            )}
          </p>
        </div>

        {/* Story: where you are and what you're doing. */}
        {info && (
          <div className="mb-3 border border-white/[0.09] bg-[#060b09]/90 p-3.5" style={{ borderRadius: SHAPE }}>
            <div className="flex items-start gap-2.5">
              <Target className="mt-0.5 h-4 w-4 flex-shrink-0 text-emerald-300" strokeWidth={2.2} />
              <div className="min-w-0">
                <div className="hud-label" style={{ fontSize: 9 }}>Current objective</div>
                <div className="font-display mt-0.5 text-[15px] font-semibold uppercase tracking-wide text-white">{info.objective ?? 'Follow the squad'}</div>
              </div>
            </div>
            <div className="mt-2.5 flex items-center gap-2.5 border-t border-white/[0.07] pt-2.5">
              <Flag className="h-3.5 w-3.5 flex-shrink-0 text-sky-300" strokeWidth={2.2} />
              <span className="font-hud text-[11px] text-white/60">Last checkpoint: <span className="text-white/85">{info.checkpoint ?? 'Chapter start'}</span></span>
            </div>
            {persona && LeadIcon && (
              <div className="mt-2.5 flex items-center gap-2.5 border-t border-white/[0.07] pt-2.5">
                <span className="flex h-8 w-8 flex-shrink-0 items-center justify-center" style={{ borderRadius: '8px 2px', background: `${persona.color}1f`, border: `1px solid ${persona.color}66` }}>
                  <LeadIcon className="h-4 w-4" style={{ color: persona.color }} strokeWidth={2} />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="font-display block text-[13px] font-semibold uppercase tracking-wide" style={{ color: persona.color }}>{persona.callsign} <span className="text-white/40">· you</span></span>
                  <span className="font-hud block truncate text-[10px] text-white/45">{persona.role}</span>
                </span>
                <span className="flex -space-x-1">
                  {info.squad.slice(0, 7).map((id) => {
                    const Icon = CLASS_ICON[id];
                    return (
                      <span key={id} title={CAST[id].callsign} className="flex h-6 w-6 items-center justify-center" style={{ borderRadius: '6px 1.5px', background: '#0b1310', border: `1px solid ${CAST[id].color}66` }}>
                        <Icon className="h-3 w-3" style={{ color: CAST[id].color }} strokeWidth={2.2} />
                      </span>
                    );
                  })}
                </span>
              </div>
            )}
            {info.comms && info.comms.length > 0 && <CommsLog entries={info.comms} />}
          </div>
        )}

        <div className="mb-4 overflow-hidden border border-white/[0.09] bg-[#060b09]/90" style={{ borderRadius: SHAPE }}>
          <div className="grid grid-cols-2">
            {stats.map((s, i) => {
              const Icon = s.icon;
              return (
                <div
                  key={s.label}
                  className={`flex items-center gap-3 px-4 py-3 ${i % 2 === 0 ? 'border-r' : ''} ${i < 2 ? 'border-b' : ''} border-white/[0.07]`}
                >
                  <Icon className="h-4 w-4 flex-shrink-0" style={{ color: s.color }} strokeWidth={2.25} />
                  <div className="min-w-0">
                    <div className="hud-label" style={{ fontSize: 9 }}>{s.label}</div>
                    <div className={`hud-num mt-1 text-white ${s.label === 'Difficulty' ? 'text-[17px] capitalize' : 'text-[22px]'}`}>{s.value}</div>
                  </div>
                </div>
              );
            })}
          </div>
          {!info && (
            <div className="flex items-center justify-between border-t border-white/[0.07] bg-white/[0.02] px-4 py-3">
              <div className="flex items-center gap-2.5">
                <Trophy className="h-4 w-4 text-cyan-300" strokeWidth={2.25} />
                <span className="hud-label">Score</span>
              </div>
              <span className="hud-num text-[30px] text-cyan-300">{score.toLocaleString()}</span>
            </div>
          )}
        </div>

        {confirm ? (
          <ConfirmPanel c={confirm} onCancel={() => setConfirm(null)} />
        ) : (
          <div className="flex flex-col gap-2">
            {onResume && (
              <ActionRow icon={Play} label="Resume" desc={isTouch ? undefined : 'Or press ESC'} accent="#2ee8b4" onClick={onResume} primary />
            )}

            {info && onRestartCheckpoint && (
              <ActionRow icon={RotateCcw} label="Restart from checkpoint" desc={cpText} accent="#ffb265" onClick={askRestart} />
            )}

            {showSkillTree && (
              skillTreeLocked ? (
                <div
                  className="flex w-full items-center gap-3.5 border border-white/[0.08] bg-[#060b09]/80 py-3 pl-4 pr-3.5 opacity-80"
                  style={{ borderRadius: SHAPE }}
                  title="Sign in to unlock the skill tree"
                >
                  <span className="flex h-9 w-9 items-center justify-center rounded-md border border-white/10 bg-white/[0.05]">
                    <Lock className="h-[17px] w-[17px] text-white/50" strokeWidth={2} />
                  </span>
                  <span className="flex-1 text-left">
                    <span className="font-display block text-[15px] font-semibold uppercase tracking-wide text-white/70">Skill Tree</span>
                    <span className="font-hud block text-[11px] text-white/40">Sign in to unlock</span>
                  </span>
                </div>
              ) : (
                <ActionRow icon={Network} label="Skill Tree" accent="#a78bfa" onClick={onSkillTree} />
              )
            )}

            {showPhotoMode && onPhotoMode && (
              <ActionRow icon={Camera} label="Photo Mode" desc="Freeze the world & capture the shot" accent="#2ee8b4" onClick={onPhotoMode} />
            )}

            <ActionRow icon={LogOut} label={info ? 'Save & quit' : 'Main Menu'} desc={quitDesc} accent="#ff5a5f" onClick={askQuit} />
          </div>
        )}
      </div>

      <style>{`
        @keyframes pmFade {
          from { opacity: 0; transform: scale(0.96) translateY(12px); }
          to { opacity: 1; transform: scale(1) translateY(0); }
        }
      `}</style>
    </div>
  );
};

export default PauseMenu;
