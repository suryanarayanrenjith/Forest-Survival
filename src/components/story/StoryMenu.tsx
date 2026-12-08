/**
 * SOLO — the story campaign hub (THE LONG SIGNAL).
 *
 * Solo plays the story. The screen keeps the familiar Solo picks — who you
 * are, the difficulty, the atmosphere — and adds the campaign around them:
 * three save slots, the next chapter's briefing, the squad's state, chapter
 * replays and commendations. Finishing the campaign unlocks Survival (the
 * classic per-map setup).
 *
 * Your Warden is chosen ONCE, when a story begins, and is locked for that
 * story. Another Warden means another story: a different slot, or restarting
 * this one from Chapter 1.
 *
 * Guests play the same campaign, but their progress lives only in this tab.
 */
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import {
  Award, BookOpen, Check, ChevronDown, Clock, Cpu, Crosshair, FileText, Lock, Map as MapIcon, Play, RotateCcw, ScrollText, Shield,
  Skull, Trash2, Unlock, Volume2,
  type LucideIcon,
} from 'lucide-react';
import type { SquadState } from '../../story/storyTypes';
import { CLASS_IDS, type ClassId } from '../../utils/CharacterModels';
import { CHARACTER_ABILITIES } from '../../utils/CharacterAbilityRegistry';
import { CHARACTER_PASSIVES } from '../../utils/CharacterPassiveRegistry';
import { MAP_CONFIGS } from '../../utils/MapSystem';
import { detectIsTouch } from '../../hooks/useDeviceInfo';
import {
  MenuBackButton, MenuScreenHeader, MenuSection, MenuOptionCard, AtmosphereSection, MenuStartBar, MenuFootnote,
  type TimeOfDay,
} from '../MenuKit';
import { MENU_RADIUS, MENU_TILE } from '../menuTokens';
import { CAST, VOICE_SAMPLES } from '../../story/storyCast';
import { storyVoice } from '../../story/storyVoice';
import { neuralVoice } from '../../story/neuralVoice';
import { CHAPTERS, CAMPAIGN_TITLE } from '../../story/storyChapters';
import { chapterIntel, chapterRecap, fillTokens, squadStatusLabel } from '../../story/storyLogic';
import {
  COMMENDATIONS, SLOT_COUNT, easierOf, hasCommendation, newSlot, storyStore,
  type StoryDifficulty, type StoryProfile, type StorySlot,
} from '../../story/storySave';
import { buildLaunch } from '../../story/storyLaunch';
import type { StoryLaunch } from '../../story/StoryDirector';
import { CLASS_ICON } from './storyIcons';

const IS_TOUCH = detectIsTouch();

const DIFFICULTIES: { key: StoryDifficulty; icon: LucideIcon; label: string; desc: string; color: string }[] = [
  { key: 'easy', icon: Shield, label: 'Easy', desc: 'Story first', color: '#34d399' },
  { key: 'medium', icon: Crosshair, label: 'Medium', desc: 'Balanced', color: '#fbbf24' },
  { key: 'hard', icon: Skull, label: 'Hard', desc: 'Brutal', color: '#f87171' },
  { key: 'adaptive', icon: Cpu, label: 'Adaptive', desc: 'AI-paced', color: '#22d3ee' },
];
const RARITY: Record<string, string> = { common: '#9ca3af', rare: '#38bdf8', epic: '#c084fc', legendary: '#fbbf24' };
const STATUS_COLOR: Record<SquadState, string> = { active: '#2ee8b4', missing: '#9ca3af', away: '#5cc8ff', injured: '#ffb265', lost: '#ff5a5f' };
const ENDING_NAME: Record<string, string> = { silence: 'Silence', custodian: 'Custodian', answer: 'The Long Signal' };

const subscribeStory = (l: () => void) => storyStore.subscribe(l);
const INTEL_TOTAL = CHAPTERS.reduce((n, c) => n + c.intel.length, 0);

/**
 * The live story profile + load flag. Both come straight from
 * useSyncExternalStore snapshots: reading `storyStore.get()` after a
 * version-only subscription let the React Compiler memoize the FIRST profile,
 * so erasing / restarting a slot never re-rendered the hub. (Every write
 * replaces the profile object, so it is a valid snapshot.)
 */
function useStory(): { profile: StoryProfile; loaded: boolean } {
  const profile = useSyncExternalStore(subscribeStory, () => storyStore.get());
  const loaded = useSyncExternalStore(subscribeStory, () => storyStore.isLoaded);
  return { profile, loaded };
}

function hourLabel(h: number): string {
  if (h < 5 || h >= 21) return 'Night';
  if (h < 7) return 'Dawn';
  if (h < 17) return 'Day';
  if (h < 19.5) return 'Dusk';
  return 'Twilight';
}

interface Props {
  isAuthenticated: boolean;
  selectedCharacter: ClassId;
  onSelectCharacter: (id: ClassId) => void;
  onStart: (launch: StoryLaunch) => void;
  onFreePlay: () => void;
  onBack: () => void;
}

export default function StoryMenu({ isAuthenticated, selectedCharacter, onSelectCharacter, onStart, onFreePlay, onBack }: Props) {
  const { profile, loaded } = useStory();
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const [slotIdx, setSlotIdx] = useState(profile.active);
  const slot: StorySlot | null = profile.slots[slotIdx] ?? null;
  const [difficulty, setDifficulty] = useState<StoryDifficulty>(slot?.difficulty ?? 'medium');
  const [timeOfDay, setTimeOfDay] = useState<TimeOfDay>('auto');
  const [replay, setReplay] = useState<number | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<number | null>(null);
  const [confirmRestart, setConfirmRestart] = useState(false);
  // The Warden for a NEW story (an existing story's Warden is locked).
  const [pick, setPick] = useState<ClassId>(selectedCharacter);
  const pickerRef = useRef<HTMLDivElement | null>(null);
  const [recapAll, setRecapAll] = useState(false);
  // The neural voice cast: start fetching the model while the player reads
  // the briefing (cached by the browser after the first time).
  useEffect(() => { storyVoice.warm(); }, []);

  // The chapter this launch would play.
  const chapterIndex = replay ?? (slot ? (slot.completed ? 0 : slot.chapter) : 0);
  const chapter = CHAPTERS[Math.min(CHAPTERS.length - 1, chapterIndex)];
  const replaying = replay !== null || (slot?.completed ?? false);

  // The player's Warden: the story's protagonist, or the pick for a new story.
  const lead: ClassId = slot ? slot.protagonist : pick;
  const briefing = useMemo(() => fillTokens(chapter.briefing, lead, '', slot?.flags), [chapter, lead, slot]);

  // "The story so far" + the intel dossier: every chapter this save has
  // finished, told to its Warden and shaped by the choices it made.
  const finishedCount = slot ? (slot.completed ? CHAPTERS.length : Math.min(slot.chapter, CHAPTERS.length)) : 0;
  const recaps = useMemo(() => {
    if (!slot) return [];
    const ctx = { flags: slot.flags, squad: slot.squad, lead: slot.protagonist, team: slot.team };
    return CHAPTERS.slice(0, finishedCount).map((c) => ({ id: c.id, number: c.number, title: c.title, text: chapterRecap(c, ctx) }));
  }, [slot, finishedCount]);
  const intel = useMemo(() => (slot
    ? CHAPTERS.slice(0, finishedCount).flatMap((c) => chapterIntel(c, slot.protagonist, slot.flags).map((i) => ({ ...i, chapter: c.number })))
    : []), [slot, finishedCount]);
  const nextIntelChapter = CHAPTERS.slice(finishedCount).find((c) => c.intel.length > 0)?.number ?? null;

  const pickSlot = (i: number) => {
    setSlotIdx(i);
    setReplay(null);
    setConfirmDelete(null);
    setConfirmRestart(false);
    setRecapAll(false);
    const s = profile.slots[i];
    if (s) setDifficulty(s.difficulty);
  };

  const deleteSlot = (i: number) => {
    storyStore.update((p) => { p.slots[i] = null; });
    setConfirmDelete(null);
    setReplay(null);
  };

  /** Restart this story from Chapter 1 — and choose a Warden again. */
  const restartStory = () => {
    const was = slot?.protagonist;
    storyStore.update((p) => { p.slots[slotIdx] = null; });
    if (was) setPick(was);
    setConfirmRestart(false);
    setReplay(null);
    requestAnimationFrame(() => pickerRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' }));
  };

  const start = () => {
    if (!loaded) return;
    let s = storyStore.slot(slotIdx);
    if (!s) {
      const fresh = newSlot(pick, difficulty);
      storyStore.update((p) => { p.slots[slotIdx] = fresh; p.active = slotIdx; });
      onSelectCharacter(pick);
    } else {
      storyStore.update((p) => {
        p.active = slotIdx;
        const cur = p.slots[slotIdx];
        if (cur && !replaying) { cur.difficulty = difficulty; cur.easiest = easierOf(cur.easiest, difficulty); }
      });
    }
    s = storyStore.slot(slotIdx)!;
    const launch = buildLaunch(s, slotIdx, chapterIndex, difficulty, timeOfDay);
    onStart({ ...launch, replay: replaying });
  };

  const map = MAP_CONFIGS[chapter.map];
  const commendCount = COMMENDATIONS.filter((c) => hasCommendation(profile, c.id)).length;
  const startLabel = !loaded ? 'Loading…'
    : !slot ? 'Begin the story'
      : replaying ? `Replay chapter ${chapter.number}`
        : slot.checkpoint > 0 ? `Continue · ${slot.cpLabel ?? `Chapter ${chapter.number}`}`
          : `Play chapter ${chapter.number}`;

  return (
    <div className="relative w-full h-dvh overflow-hidden">
      <MenuBackButton onClick={onBack} />
      <div ref={scrollRef} className="m-safe relative z-20 h-dvh overflow-y-auto">
        <div className={`flex flex-col items-center max-w-2xl xl:max-w-5xl mx-auto ${IS_TOUCH ? 'px-4 pt-16 pb-36' : 'px-4 pt-20 pb-40'}`}>
          <MenuScreenHeader
            eyebrow="Solo Campaign"
            title={CAMPAIGN_TITLE}
            subtitle="A dead satellite is still running its last order: field-test the robots against a live target. Eight Wardens, eight battlefields, and every choice decides who walks out."
            accent="emerald"
            compact={IS_TOUCH}
          />

          {!isAuthenticated && (
            <p className="font-hud mb-4 w-full px-3 py-2 text-center text-[11px] text-amber-100/90"
              style={{ borderRadius: MENU_RADIUS, background: 'rgba(28,19,5,0.82)', border: '1px solid rgba(245,158,11,0.4)' }}>
              Playing as a guest — your story lasts until you close this tab. Sign in to save it to your account.
            </p>
          )}

          <div className="w-full space-y-4 menu-stagger">
            {/* ── Save slots ── */}
            <MenuSection title={isAuthenticated ? 'Save slots · synced to your account' : 'Save slots · this tab only'} accent="emerald">
              {!loaded ? (
                <p className="font-hud py-4 text-center text-xs text-white/55">Loading your saves…</p>
              ) : (
                <div className={`grid gap-2 ${IS_TOUCH ? 'grid-cols-1' : 'grid-cols-3'}`}>
                  {Array.from({ length: SLOT_COUNT }, (_, i) => {
                    const s = profile.slots[i];
                    const active = i === slotIdx;
                    const leadId = s?.protagonist;
                    const per = leadId ? CAST[leadId] : null;
                    const LeadIcon = leadId ? CLASS_ICON[leadId] : BookOpen;
                    const progress = s ? (s.completed ? 1 : s.chapter / CHAPTERS.length) : 0;
                    return (
                      <div key={i} className={`relative ${MENU_TILE}`} style={{ borderRadius: MENU_RADIUS, borderColor: active ? 'rgba(52,211,153,0.7)' : undefined, boxShadow: active ? 'inset 0 -2px 0 #34d399' : undefined }}>
                        <button type="button" onClick={() => pickSlot(i)} className="w-full p-3 text-left">
                          <span className="hud-label block" style={{ fontSize: 8.5 }}>Slot {i + 1}</span>
                          {s ? (
                            <>
                              <span className="mt-1 flex items-center gap-1.5">
                                <LeadIcon className="h-4 w-4" style={{ color: per?.color }} strokeWidth={2} />
                                <span className="font-display text-[15px] font-semibold uppercase tracking-wide text-white">
                                  {s.completed ? 'Complete' : `Chapter ${Math.min(s.chapter + 1, CHAPTERS.length)}`}
                                </span>
                              </span>
                              <span className="font-hud mt-0.5 block truncate text-[10.5px] text-white/60">
                                {s.completed
                                  ? `Ending: ${ENDING_NAME[s.ending ?? ''] ?? '—'}`
                                  : `${CHAPTERS[Math.min(s.chapter, CHAPTERS.length - 1)].title}${s.checkpoint > 0 && s.cpLabel ? ` · ${s.cpLabel}` : ''}`}
                              </span>
                              <span className="font-hud block text-[10px] capitalize text-white/40">{s.difficulty} · {per?.callsign}</span>
                              <span className="mt-2 block h-[3px] overflow-hidden rounded-full bg-white/10">
                                <span className="block h-full bg-emerald-300" style={{ width: `${progress * 100}%` }} />
                              </span>
                            </>
                          ) : (
                            <span className="mt-1 block">
                              <span className="font-display block text-[15px] font-semibold uppercase tracking-wide text-white/80">New story</span>
                              <span className="font-hud block text-[10.5px] text-white/45">Empty slot</span>
                            </span>
                          )}
                        </button>
                        {s && active && (
                          confirmDelete === i ? (
                            <span className="absolute right-2 top-2 flex items-center gap-1">
                              <button type="button" onClick={() => deleteSlot(i)} className="px-1.5 py-0.5 text-[10px] font-bold uppercase text-rose-200" style={{ borderRadius: '6px 2px', background: 'rgba(244,63,94,0.25)' }}>Delete</button>
                              <button type="button" onClick={() => setConfirmDelete(null)} className="px-1.5 py-0.5 text-[10px] font-bold uppercase text-white/60">Keep</button>
                            </span>
                          ) : (
                            <button type="button" title="Delete this save" onClick={() => setConfirmDelete(i)} className="absolute right-2 top-2 p-1 text-white/35 hover:text-rose-300">
                              <Trash2 className="h-3.5 w-3.5" strokeWidth={2.2} />
                            </button>
                          )
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </MenuSection>

            {/* Desktop: the story on the left, your setup on the right. */}
            <div className="grid gap-4 xl:grid-cols-[minmax(0,1.12fr)_minmax(0,1fr)] xl:items-start">
            <div className="contents xl:block xl:min-w-0 xl:space-y-4">
            <div className="order-1 empty:hidden">
              {/* ── Chapter ── */}
              <MenuSection title={replaying ? 'Chapter replay' : slot ? 'Next chapter' : 'Chapter one'} accent="emerald">
                <div className="flex gap-3">
                  <span className="flex h-12 w-12 flex-shrink-0 items-center justify-center border border-emerald-300/25" style={{ borderRadius: MENU_RADIUS, background: 'rgba(52,211,153,0.1)' }}>
                    <span className="font-display text-2xl font-bold text-emerald-200">{chapter.number}</span>
                  </span>
                  <span className="min-w-0">
                    <span className="font-display block text-xl font-semibold uppercase tracking-wide text-white">{chapter.title}</span>
                    <span className="font-hud flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[10.5px] uppercase tracking-[0.15em] text-white/50">
                      <span className="flex items-center gap-1"><MapIcon className="h-3 w-3" />{map.name}</span>
                      <span className="flex items-center gap-1"><Clock className="h-3 w-3" />{timeOfDay === 'auto' ? hourLabel(chapter.hour) : timeOfDay}</span>
                    </span>
                    <span className="mt-1.5 block text-[12.5px] leading-relaxed text-white/75">{briefing}</span>
                  </span>
                </div>
                {slot && (slot.done.length > 0 || slot.completed) && (
                  <div className="mt-3 border-t border-white/[0.07] pt-3">
                    <p className="hud-label mb-2" style={{ fontSize: 8.5 }}>Replay a finished chapter (doesn’t change your save)</p>
                    <div className="flex flex-wrap gap-1.5">
                      {!slot.completed && (
                        <button type="button" onClick={() => setReplay(null)}
                          className="flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold"
                          style={{ borderRadius: '7px 2px', background: replay === null ? 'rgba(52,211,153,0.2)' : 'rgba(255,255,255,0.05)', border: `1px solid ${replay === null ? '#34d399' : 'rgba(255,255,255,0.1)'}`, color: '#e7fff5' }}>
                          <Play className="h-3 w-3" /> Continue story
                        </button>
                      )}
                      {CHAPTERS.map((c, i) => (slot.done.includes(i) || slot.completed) && (
                        <button key={c.id} type="button" onClick={() => setReplay(i)}
                          className="flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold text-white/80"
                          style={{ borderRadius: '7px 2px', background: replay === i ? 'rgba(52,211,153,0.2)' : 'rgba(255,255,255,0.05)', border: `1px solid ${replay === i ? '#34d399' : 'rgba(255,255,255,0.1)'}` }}>
                          <RotateCcw className="h-3 w-3" /> {c.number} · {c.title}
                        </button>
                      ))}
                    </div>
                  </div>
                )}
              </MenuSection>
            </div>

            <div className="order-3 empty:hidden">
              {/* ── The story so far ── */}
              {recaps.length > 0 && (
                <MenuSection title={`The story so far · ${recaps.length} of ${CHAPTERS.length} chapters`} accent="emerald">
                  <div className="space-y-3">
                    {(recapAll ? recaps : recaps.slice(-1)).map((r) => (
                      <div key={r.id} className="flex gap-3">
                        <span className="flex h-7 w-7 flex-shrink-0 items-center justify-center border border-emerald-300/20"
                          style={{ borderRadius: '8px 2px', background: 'rgba(52,211,153,0.08)' }}>
                          <span className="font-display text-[13px] font-bold text-emerald-200/90">{r.number}</span>
                        </span>
                        <span className="min-w-0">
                          <span className="font-display block text-[13px] font-semibold uppercase tracking-wide text-white/90">{r.title}</span>
                          <span className="mt-0.5 block text-[12px] leading-relaxed text-white/65">{r.text}</span>
                        </span>
                      </div>
                    ))}
                  </div>
                  {recaps.length > 1 && (
                    <button type="button" onClick={() => setRecapAll((v) => !v)}
                      className="mt-3 flex items-center gap-1.5 px-2.5 py-1 text-[10.5px] font-bold uppercase tracking-[0.14em] text-white/70 hover:text-white"
                      style={{ borderRadius: '7px 2px', background: 'rgba(255,255,255,0.05)', border: '1px solid rgba(255,255,255,0.1)' }}>
                      {recapAll ? <ChevronDown className="h-3 w-3 rotate-180" strokeWidth={2.4} /> : <ScrollText className="h-3 w-3" strokeWidth={2.4} />}
                      {recapAll ? 'Only the last chapter' : `Read it from the beginning (${recaps.length} chapters)`}
                    </button>
                  )}
                </MenuSection>
              )}
            </div>

            <div className="order-6 empty:hidden">
              {/* ── Intel dossier: the mystery, as this story has uncovered it ── */}
              {slot && (
                <MenuSection title={`Intel · ${intel.length} / ${INTEL_TOTAL}`} accent="emerald">
                  {intel.length === 0 ? (
                    <p className="font-hud flex items-center gap-2 text-[11px] text-white/50">
                      <Lock className="h-3.5 w-3.5 flex-shrink-0" strokeWidth={2.2} />
                      Nothing on file yet. Finish Chapter 1 to open the dossier on ARK-07 and its masts.
                    </p>
                  ) : (
                    <div className={`grid gap-2 ${IS_TOUCH ? 'grid-cols-1' : 'grid-cols-2'}`}>
                      {intel.map((it) => (
                        <div key={it.id} className="p-2.5" style={{ borderRadius: '10px 2.5px', background: 'rgba(92,200,255,0.05)', border: '1px solid rgba(92,200,255,0.18)' }}>
                          <span className="flex items-center gap-1.5">
                            <FileText className="h-3.5 w-3.5 flex-shrink-0 text-sky-300/80" strokeWidth={2.2} />
                            <span className="font-display truncate text-[12.5px] font-semibold uppercase tracking-wide text-white">{it.title}</span>
                            <span className="hud-label ml-auto flex-shrink-0" style={{ fontSize: 7.5 }}>Ch {it.chapter}</span>
                          </span>
                          <span className="mt-1 block text-[11.5px] leading-snug text-white/65">{it.text}</span>
                        </div>
                      ))}
                    </div>
                  )}
                  {intel.length > 0 && intel.length < INTEL_TOTAL && nextIntelChapter !== null && (
                    <p className="font-hud mt-2.5 flex items-center gap-1.5 text-[10.5px] text-white/40">
                      <Lock className="h-3 w-3" strokeWidth={2.2} /> {INTEL_TOTAL - intel.length} more classified — the next opens when you finish Chapter {nextIntelChapter}.
                    </p>
                  )}
                </MenuSection>
              )}
            </div>

            <div className="order-7 empty:hidden">
              {/* ── Commendations ── */}
              <MenuSection title={`Commendations · ${commendCount} / ${COMMENDATIONS.length}`} accent="emerald">
                <div className={`grid gap-1.5 ${IS_TOUCH ? 'grid-cols-2' : 'grid-cols-3'}`}>
                  {COMMENDATIONS.map((c) => {
                    const got = hasCommendation(profile, c.id);
                    return (
                      <div key={c.id} className="flex items-start gap-2 p-2" title={c.description}
                        style={{ borderRadius: '8px 2px', background: got ? `${RARITY[c.rarity]}17` : 'rgba(255,255,255,0.025)', border: `1px solid ${got ? `${RARITY[c.rarity]}55` : 'rgba(255,255,255,0.06)'}` }}>
                        {got
                          ? <Award className="mt-0.5 h-3.5 w-3.5 flex-shrink-0" style={{ color: RARITY[c.rarity] }} strokeWidth={2.2} />
                          : <Lock className="mt-0.5 h-3.5 w-3.5 flex-shrink-0 text-white/25" strokeWidth={2.2} />}
                        <span className="min-w-0">
                          <span className={`font-display block truncate text-[11.5px] font-semibold uppercase tracking-wide ${got ? 'text-white' : 'text-white/40'}`}>{c.name}</span>
                          <span className="block text-[10px] leading-snug text-white/40">{c.description}</span>
                        </span>
                      </div>
                    );
                  })}
                </div>
              </MenuSection>
            </div>
            </div>
            <div className="contents xl:block xl:min-w-0 xl:space-y-4">
            <div className="order-2 empty:hidden">
              {/* ── Your Warden: chosen once, locked for the story ── */}
              {!slot ? (
                <MenuSection title="Choose your Warden" accent="emerald" innerRef={pickerRef}>
                  <div className="grid grid-cols-4 gap-2">
                    {CLASS_IDS.map((id) => {
                      const per = CAST[id];
                      const Icon = CLASS_ICON[id];
                      const on = id === pick;
                      return (
                        <button
                          key={id}
                          type="button"
                          onClick={() => setPick(id)}
                          title={per.role}
                          aria-pressed={on}
                          className="relative flex flex-col items-center justify-center gap-1 border px-1 py-2.5 transition-all duration-200 hover:-translate-y-0.5"
                          style={{
                            borderRadius: MENU_RADIUS,
                            borderColor: on ? `${per.color}cc` : 'rgba(255,255,255,0.08)',
                            background: on ? `${per.color}24` : 'rgba(255,255,255,0.03)',
                          }}
                        >
                          <Icon className="h-5 w-5" style={{ color: on ? per.color : '#9ca3af' }} strokeWidth={1.9} />
                          <span className="font-display text-[12px] font-semibold uppercase tracking-wide text-white">{per.callsign}</span>
                          <span className="font-hud text-[9px] text-white/45">{per.role.split(' · ')[1]}</span>
                        </button>
                      );
                    })}
                  </div>
                  <WardenCard id={pick} />
                  <p className="font-hud mt-3 flex items-start gap-2 text-[11px] leading-snug text-amber-100/80">
                    <Lock className="mt-0.5 h-3.5 w-3.5 flex-shrink-0" strokeWidth={2.2} />
                    You play this Warden for the whole story — every scene, choice and ending is told from their side. To play as someone else, start a new story in another slot or restart this one.
                  </p>
                </MenuSection>
              ) : (
                <MenuSection title="Your Warden · locked for this story" accent="emerald">
                  <WardenCard id={slot.protagonist} locked />
                  <div className="mt-3 border-t border-white/[0.07] pt-3">
                    <p className="hud-label mb-2" style={{ fontSize: 8.5 }}>The squad</p>
                    <div className={`grid gap-1.5 ${IS_TOUCH ? 'grid-cols-2' : 'grid-cols-4'}`}>
                      {CLASS_IDS.filter((id) => id !== slot.protagonist).map((id) => {
                        const per = CAST[id];
                        const Icon = CLASS_ICON[id];
                        const st = slot.squad[id];
                        return (
                          <div key={id} className="flex items-center gap-2 px-2 py-1.5" title={per.name}
                            style={{ borderRadius: '8px 2px', background: 'rgba(255,255,255,0.03)', border: '1px solid rgba(255,255,255,0.06)', opacity: st === 'lost' ? 0.55 : 1 }}>
                            <Icon className="h-4 w-4 flex-shrink-0" style={{ color: st === 'missing' ? '#6b7280' : per.color }} strokeWidth={2} />
                            <span className="min-w-0">
                              <span className="font-display block truncate text-[11.5px] font-semibold uppercase tracking-wide text-white/90">{per.callsign}</span>
                              <span className="hud-label block" style={{ fontSize: 7.5, color: STATUS_COLOR[st] }}>{squadStatusLabel(st, slot.team.includes(id))}</span>
                            </span>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                  <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-white/[0.07] pt-3">
                    <p className="font-hud text-[10.5px] text-white/45">Want a different Warden? Restart the story from Chapter 1.</p>
                    {confirmRestart ? (
                      <span className="flex items-center gap-1.5">
                        <button type="button" onClick={restartStory}
                          className="px-2.5 py-1 text-[10.5px] font-bold uppercase tracking-[0.14em] text-rose-100"
                          style={{ borderRadius: '7px 2px', background: 'rgba(244,63,94,0.25)', border: '1px solid rgba(244,63,94,0.5)' }}>
                          Erase &amp; restart
                        </button>
                        <button type="button" onClick={() => setConfirmRestart(false)}
                          className="px-2.5 py-1 text-[10.5px] font-bold uppercase tracking-[0.14em] text-white/65">
                          Cancel
                        </button>
                      </span>
                    ) : (
                      <button type="button" onClick={() => setConfirmRestart(true)}
                        className="flex items-center gap-1.5 px-2.5 py-1 text-[10.5px] font-bold uppercase tracking-[0.14em] text-white/75 hover:text-white"
                        style={{ borderRadius: '7px 2px', background: 'rgba(255,255,255,0.05)', border: '1px solid rgba(255,255,255,0.12)' }}>
                        <RotateCcw className="h-3 w-3" strokeWidth={2.4} /> Restart story
                      </button>
                    )}
                  </div>
                  {confirmRestart && (
                    <p className="font-hud mt-2 text-[10.5px] text-rose-200/80">This erases this slot’s chapters and choices. Commendations you have earned are kept.</p>
                  )}
                </MenuSection>
              )}
            </div>

            <div className="order-4 empty:hidden">
              {/* ── Difficulty ── */}
              <MenuSection title="Difficulty" accent="emerald">
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                  {DIFFICULTIES.map((d) => {
                    const Icon = d.icon;
                    const active = difficulty === d.key;
                    return (
                      <MenuOptionCard key={d.key} active={active} color={d.color} onClick={() => setDifficulty(d.key)}>
                        <Icon className="w-5 h-5 mb-1.5" style={{ color: active ? d.color : '#9ca3af' }} strokeWidth={2} />
                        <span className={`font-hud text-xs font-bold ${active ? 'text-white' : 'text-white/75'}`}>{d.label}</span>
                        <span className="font-hud text-[10px] text-white/45">{d.desc}</span>
                      </MenuOptionCard>
                    );
                  })}
                </div>
              </MenuSection>
            </div>

            <div className="order-5 space-y-2 empty:hidden">
              <AtmosphereSection value={timeOfDay} onChange={setTimeOfDay} accent="emerald" />
              <p className="font-hud -mt-2 px-1 text-[10.5px] text-white/50" style={{ textShadow: '0 1px 2px rgba(0,0,0,0.8)' }}>
                Auto lets each chapter set its own hour and weather — dawn in the forest, a sandstorm in the canyon, a blizzard on the tundra.
              </p>
              <VoiceStatus />
            </div>

            <div className="order-8 empty:hidden">
              {/* ── Survival (classic endless waves) ── */}
              <MenuSection title="Survival" accent="emerald">
                {profile.freePlay ? (
                  <button type="button" onClick={onFreePlay} className="flex w-full items-center gap-3 p-1 text-left">
                    <Unlock className="h-6 w-6 text-emerald-300" strokeWidth={2} />
                    <span>
                      <span className="font-display block text-lg font-semibold uppercase tracking-wide text-white">Play Survival</span>
                      <span className="font-hud block text-[11px] text-white/55">Classic endless robot waves on any of the eight maps, exactly as before — Solo now opens it first.</span>
                    </span>
                  </button>
                ) : (
                  <div className="flex items-center gap-3 p-1 opacity-70">
                    <Lock className="h-6 w-6 text-white/40" strokeWidth={2} />
                    <span>
                      <span className="font-display block text-lg font-semibold uppercase tracking-wide text-white/70">Locked</span>
                      <span className="font-hud block text-[11px] text-white/50">Finish Chapter 12 to unlock classic Survival — endless waves on any map.</span>
                    </span>
                  </div>
                )}
              </MenuSection>
            </div>
            </div>
            </div>
          </div>

          <MenuFootnote>Version 2.0 · Story Campaign</MenuFootnote>
        </div>
      </div>

      <MenuStartBar accent="emerald" icon={slot && slot.checkpoint > 0 && !replaying ? Check : Play} label={startLabel} onClick={start} />
    </div>
  );
}

/** One line on the voice cast: the neural model downloading / ready, or the device voices. */
function VoiceStatus() {
  const snap = useSyncExternalStore(neuralVoice.subscribe, neuralVoice.getSnapshot);
  if (!storyVoice.enabled) return null;
  const neural = storyVoice.wantsNeural;
  const pct = snap.total > 0 ? Math.min(100, Math.round((snap.loaded / snap.total) * 100)) : 0;
  let text: string;
  if (!neural) text = 'Voice-over: device voices (Settings → Audio to change).';
  else if (neuralVoice.hasBaked) text = 'Voice-over: neural cast — ten dedicated voices, every line acted to the moment.';
  else if (snap.status === 'ready') text = 'Voice-over: neural cast ready — ten dedicated voices.';
  else if (snap.status === 'loading') text = `Voice-over: downloading the neural cast · ${pct}%`;
  else if (snap.status === 'error') text = 'Voice-over: neural cast unavailable — using device voices.';
  else text = 'Voice-over: neural cast — download it in Settings → Audio.';
  return (
    <div className="px-1" aria-live="polite">
      <p className="font-hud flex items-center gap-1.5 text-[10.5px] text-white/55" style={{ textShadow: '0 1px 2px rgba(0,0,0,0.8)' }}>
        <Volume2 className="h-3 w-3 flex-shrink-0 text-emerald-300/80" strokeWidth={2.4} />
        <span className="min-w-0">{text}</span>
      </p>
      {neural && !neuralVoice.hasBaked && snap.status === 'loading' && (
        <div className="mt-1 h-[3px] w-full overflow-hidden rounded-full bg-white/10">
          <div className="h-full rounded-full bg-emerald-400/70 transition-[width] duration-300" style={{ width: `${pct}%` }} />
        </div>
      )}
    </div>
  );
}

function WardenCard({ id, locked = false }: { id: ClassId; locked?: boolean }) {
  const per = CAST[id];
  const Icon = CLASS_ICON[id];
  const ability = CHARACTER_ABILITIES[id];
  const passive = CHARACTER_PASSIVES[id];
  return (
    <div className={locked ? 'flex gap-3' : 'mt-3 flex gap-3 border-t border-white/[0.07] pt-3'}>
      <span className="relative flex h-12 w-12 flex-shrink-0 items-center justify-center"
        style={{ borderRadius: MENU_RADIUS, background: `${per.color}1f`, border: `1px solid ${per.color}66` }}>
        <Icon className="h-6 w-6" style={{ color: per.color }} strokeWidth={1.9} />
        {locked && (
          <span className="absolute -bottom-1 -right-1 flex h-4 w-4 items-center justify-center" style={{ borderRadius: '5px 1.5px', background: '#0b1310', border: `1px solid ${per.color}88` }}>
            <Lock className="h-2.5 w-2.5" style={{ color: per.color }} strokeWidth={2.6} />
          </span>
        )}
      </span>
      <span className="min-w-0 flex-1">
        <span className="flex items-center justify-between gap-2">
          <span className="font-display block min-w-0 text-[15px] font-semibold uppercase tracking-wide" style={{ color: per.color }}>
            {per.name} <span className="text-white/50">· {per.callsign}</span>
          </span>
          {storyVoice.enabled && (
            <button
              type="button"
              onClick={() => storyVoice.speak(-20, id, VOICE_SAMPLES[id])}
              title={`Hear ${per.callsign}`}
              aria-label={`Hear ${per.callsign}'s voice`}
              className="font-hud flex flex-shrink-0 items-center gap-1 px-2 py-[3px] text-[9.5px] font-bold uppercase tracking-[0.14em] text-white/70 transition-colors hover:text-white"
              style={{ borderRadius: '7px 2px', background: `${per.color}1a`, border: `1px solid ${per.color}55` }}
            >
              <Volume2 className="h-3 w-3" style={{ color: per.color }} strokeWidth={2.4} /> Voice
            </button>
          )}
        </span>
        <span className="font-hud block text-[10px] uppercase tracking-[0.18em] text-white/45">{per.role}</span>
        <span className="mt-1 block text-[12px] leading-relaxed text-white/70">{per.bio}</span>
        <span className="font-hud mt-1.5 block text-[11px] text-white/60">
          <span className="font-semibold text-white/85">{ability.name}</span> — {ability.description}
        </span>
        <span className="font-hud block text-[11px] text-white/50">Passive: {passive.description}</span>
      </span>
    </div>
  );
}
