/**
 * STORY SAVES.
 *
 *   • Signed in  → three save slots + commendations, stored on the account
 *                  (ONE compact JSON string on playerStats, see convex/story.ts).
 *   • Guest      → the same structure kept in sessionStorage: it survives a
 *                  reload (returning to the menu reloads the page) but is gone
 *                  the moment the tab or window closes. Nothing is ever
 *                  written to localStorage for a guest.
 *
 * Writes happen only at checkpoints, chapter ends and menu actions — never
 * per frame.
 */
import { CLASS_IDS, type ClassId } from '../utils/CharacterModels';
import { isClassId } from './storyCast';
import { CHAPTER_COUNT, initialSquad, type Flags, type Squad } from './storyLogic';
import type { FlagValue, SquadState } from './storyTypes';

export type StoryDifficulty = 'easy' | 'medium' | 'hard' | 'adaptive';
export const SLOT_COUNT = 3;
const GUEST_KEY = 'fs-story-guest-v1';
/** Matches convex/story.ts MAX_STORY_BYTES. */
export const MAX_STORY_BYTES = 9000;

export interface StoryStats {
  kills: number;
  deaths: number;
  rams: number;
  /** Seconds played. */
  time: number;
  /** Legacy: Wardens who led a chapter (only the protagonist since the Warden lock). */
  leads: ClassId[];
  /** Wardens who played or fought beside the player in this story. */
  fought: ClassId[];
}

export interface StorySlot {
  v: 1;
  started: number;
  updated: number;
  /** Chapter to play next (0-based). CHAPTER_COUNT = campaign finished. */
  chapter: number;
  /** Beat to resume at inside `chapter` (0 = from the start). */
  checkpoint: number;
  cpLabel?: string;
  /** The player's Warden — chosen when the story began, locked until it is restarted. */
  protagonist: ClassId;
  /** Legacy (always the protagonist now). */
  lastLead?: ClassId;
  difficulty: StoryDifficulty;
  /** Lowest difficulty used across the campaign (Hardline commendation). */
  easiest: StoryDifficulty;
  /** State committed at the last chapter end. */
  flags: Flags;
  squad: Squad;
  /** Members of the second team while the squad is split. */
  team: ClassId[];
  /** Mid-chapter snapshot taken at the last checkpoint. */
  cp?: { flags: Flags; squad: Squad; team: ClassId[] };
  completed: boolean;
  ending?: string;
  /** Chapters ever finished in this slot (chapter select). */
  done: number[];
  /** Times the player went down in the current chapter. */
  falls: number;
  stats: StoryStats;
}

export interface StoryProfile {
  v: 1;
  slots: (StorySlot | null)[];
  active: number;
  /** Commendation bitmask (see COMMENDATIONS, append-only). */
  commend: number;
  /** The campaign has been finished once: per-map Free Play is unlocked. */
  freePlay: boolean;
  /** Bitmask (CLASS_IDS order) of Wardens the player has finished a chapter as, across stories. */
  voices: number;
}

// ── Commendations — story achievements. APPEND-ONLY: index = bit. ───────────
export interface Commendation {
  id: string;
  name: string;
  description: string;
  rarity: 'common' | 'rare' | 'epic' | 'legendary';
}
export const COMMENDATIONS: Commendation[] = [
  { id: 'ch_first_light', name: 'First Light', description: 'Finish Chapter 1 and get out of the trees.', rarity: 'common' },
  { id: 'ch_iron_garrison', name: 'Iron Garrison', description: 'Take back Fort Greyline.', rarity: 'common' },
  { id: 'ch_drowned_signal', name: 'Drowned Signal', description: 'Cross the Drowned Fens and learn who wrote the test.', rarity: 'common' },
  { id: 'ch_dust_and_bone', name: 'Dust and Bone', description: 'Cut the canyon relay and survive the Dustjacks.', rarity: 'rare' },
  { id: 'ch_ashfall', name: 'Ashfall', description: 'Put out the furnace.', rarity: 'rare' },
  { id: 'ch_white_noise', name: 'White Noise', description: 'Bring the second team out of Station Nine.', rarity: 'rare' },
  { id: 'ch_old_choir', name: 'The Old Choir', description: 'Silence the singing array.', rarity: 'rare' },
  { id: 'ch_long_signal', name: 'Field Test Over', description: 'Finish the campaign.', rarity: 'epic' },
  { id: 'ending_silence', name: 'Silence', description: 'Destroy the uplink.', rarity: 'rare' },
  { id: 'ending_custodian', name: 'Custodian', description: 'Seize ARK’s network.', rarity: 'epic' },
  { id: 'ending_answer', name: 'The Long Signal', description: 'Answer the signal — the true ending.', rarity: 'legendary' },
  { id: 'no_one_left_behind', name: 'No One Left Behind', description: 'Finish the campaign without losing a single Warden.', rarity: 'epic' },
  { id: 'road_warrior', name: 'Road Warrior', description: 'Flatten 50 robots with the Mule.', rarity: 'rare' },
  { id: 'redline', name: 'Redline', description: 'Push the Mule to top speed.', rarity: 'common' },
  { id: 'hardline', name: 'Hardline', description: 'Finish the campaign without dropping below Hard.', rarity: 'legendary' },
  { id: 'iron_will', name: 'Iron Will', description: 'Finish a chapter without going down once.', rarity: 'rare' },
  { id: 'every_voice', name: 'Every Voice', description: 'Finish chapters as four different Wardens across your stories.', rarity: 'rare' },
  { id: 'full_squad', name: 'Full Squad', description: 'Fight beside every other Warden in a single story.', rarity: 'epic' },
  { id: 'ch_siege_greyline', name: 'Siege of Greyline', description: 'Hold Fort Greyline until dawn.', rarity: 'rare' },
  { id: 'ch_ghost_light', name: 'Ghost Light', description: 'Open the cache under the ranger tower and survive the Nightjars.', rarity: 'rare' },
  { id: 'ch_glass_storm', name: 'Glass Storm', description: 'Cut the canyon relay spine in the storm.', rarity: 'epic' },
  { id: 'ch_cradle', name: 'Cradle', description: 'Go beneath Station Nine and face ECHO.', rarity: 'epic' },
  { id: 'long_way_round', name: 'The Long Way Round', description: 'Send a Warden to lead the refugee convoy out of the storm.', rarity: 'rare' },
  { id: 'teacher', name: 'Teacher', description: 'Teach ECHO instead of erasing it.', rarity: 'epic' },
  { id: 'field_medic', name: 'Nobody Bleeds Out', description: 'Get a downed squadmate back on their feet yourself.', rarity: 'rare' },
];
const COMMEND_BIT = new Map(COMMENDATIONS.map((c, i) => [c.id, i] as const));

/** Record that the player finished a chapter as this Warden; returns how many Wardens so far. */
export function addVoice(p: StoryProfile, id: ClassId): number {
  const bit = CLASS_IDS.indexOf(id);
  if (bit >= 0) p.voices |= 1 << bit;
  let n = 0;
  for (let v = p.voices; v; v &= v - 1) n++;
  return n;
}

export function hasCommendation(p: StoryProfile, id: string): boolean {
  const bit = COMMEND_BIT.get(id);
  return bit !== undefined && (p.commend & (1 << bit)) !== 0;
}

// ── Construction ────────────────────────────────────────────────────────────
export function emptyProfile(): StoryProfile {
  return { v: 1, slots: Array.from({ length: SLOT_COUNT }, () => null), active: 0, commend: 0, freePlay: false, voices: 0 };
}

export function newSlot(protagonist: ClassId, difficulty: StoryDifficulty): StorySlot {
  const now = Date.now();
  return {
    v: 1, started: now, updated: now, chapter: 0, checkpoint: 0,
    protagonist, lastLead: protagonist, difficulty, easiest: difficulty,
    flags: {}, squad: initialSquad(protagonist), team: [],
    completed: false, done: [], falls: 0,
    stats: { kills: 0, deaths: 0, rams: 0, time: 0, leads: [], fought: [] },
  };
}

const DIFF_RANK: Record<StoryDifficulty, number> = { easy: 0, adaptive: 1, medium: 2, hard: 3 };
export function easierOf(a: StoryDifficulty, b: StoryDifficulty): StoryDifficulty {
  return DIFF_RANK[a] <= DIFF_RANK[b] ? a : b;
}

// ── Validation (the blob crosses a trust boundary: account storage) ─────────
const DIFFS: StoryDifficulty[] = ['easy', 'medium', 'hard', 'adaptive'];
const STATES: SquadState[] = ['active', 'missing', 'away', 'injured', 'lost'];

function cleanFlags(v: unknown): Flags {
  const out: Flags = {};
  if (!v || typeof v !== 'object') return out;
  let n = 0;
  for (const [k, raw] of Object.entries(v as Record<string, unknown>)) {
    if (n++ > 48 || k.length > 32) break;
    if (typeof raw === 'number' && Number.isFinite(raw)) out[k] = Math.max(-99, Math.min(99, raw));
    else if (typeof raw === 'boolean') out[k] = raw;
    else if (typeof raw === 'string' && raw.length <= 24) out[k] = raw as FlagValue;
  }
  return out;
}
function cleanSquad(v: unknown, fallback: ClassId): Squad {
  const s = initialSquad(fallback);
  if (v && typeof v === 'object') {
    for (const id of CLASS_IDS) {
      const st = (v as Record<string, unknown>)[id];
      if (typeof st === 'string' && (STATES as string[]).includes(st)) s[id] = st as SquadState;
    }
  }
  return s;
}
function cleanIds(v: unknown): ClassId[] {
  return Array.isArray(v) ? Array.from(new Set(v.filter(isClassId))) : [];
}
const num = (v: unknown, lo: number, hi: number, d = 0): number =>
  typeof v === 'number' && Number.isFinite(v) ? Math.max(lo, Math.min(hi, Math.floor(v))) : d;

function cleanSlot(v: unknown): StorySlot | null {
  if (!v || typeof v !== 'object') return null;
  const o = v as Record<string, unknown>;
  const protagonist = isClassId(o.protagonist) ? o.protagonist : 'ranger';
  const difficulty = (DIFFS as string[]).includes(o.difficulty as string) ? (o.difficulty as StoryDifficulty) : 'medium';
  const easiest = (DIFFS as string[]).includes(o.easiest as string) ? (o.easiest as StoryDifficulty) : difficulty;
  const st = (o.stats && typeof o.stats === 'object' ? o.stats : {}) as Record<string, unknown>;
  const cpRaw = o.cp && typeof o.cp === 'object' ? o.cp as Record<string, unknown> : null;
  return {
    v: 1,
    started: num(o.started, 0, 9e15, Date.now()),
    updated: num(o.updated, 0, 9e15, Date.now()),
    chapter: num(o.chapter, 0, CHAPTER_COUNT),
    checkpoint: num(o.checkpoint, 0, 400),
    cpLabel: typeof o.cpLabel === 'string' ? o.cpLabel.slice(0, 40) : undefined,
    protagonist,
    lastLead: isClassId(o.lastLead) ? o.lastLead : undefined,
    difficulty,
    easiest,
    flags: cleanFlags(o.flags),
    squad: cleanSquad(o.squad, protagonist),
    team: cleanIds(o.team),
    cp: cpRaw ? { flags: cleanFlags(cpRaw.flags), squad: cleanSquad(cpRaw.squad, protagonist), team: cleanIds(cpRaw.team) } : undefined,
    completed: o.completed === true,
    ending: typeof o.ending === 'string' ? o.ending.slice(0, 16) : undefined,
    done: Array.isArray(o.done) ? Array.from(new Set(o.done.filter((n): n is number => typeof n === 'number' && n >= 0 && n < CHAPTER_COUNT))) : [],
    falls: num(o.falls, 0, 9999),
    stats: {
      kills: num(st.kills, 0, 1e7), deaths: num(st.deaths, 0, 1e6), rams: num(st.rams, 0, 1e6),
      time: num(st.time, 0, 1e8), leads: cleanIds(st.leads), fought: cleanIds(st.fought),
    },
  };
}

export function parseProfile(json: string | null | undefined): StoryProfile {
  if (!json) return emptyProfile();
  try {
    const o = JSON.parse(json) as Record<string, unknown>;
    const p = emptyProfile();
    if (Array.isArray(o.slots)) for (let i = 0; i < SLOT_COUNT; i++) p.slots[i] = cleanSlot(o.slots[i]);
    p.active = num(o.active, 0, SLOT_COUNT - 1);
    p.commend = num(o.commend, 0, 2 ** 30);
    p.freePlay = o.freePlay === true || p.slots.some((s) => s?.completed === true);
    p.voices = num(o.voices, 0, 255);
    return p;
  } catch {
    return emptyProfile();
  }
}

export function serializeProfile(p: StoryProfile): string {
  return JSON.stringify(p);
}

// ── The live store (one per page) ───────────────────────────────────────────
type Listener = () => void;
export type StoryBackend =
  | { kind: 'guest' }
  | { kind: 'account'; save: (json: string) => Promise<boolean> };

class StoryStore {
  private profile: StoryProfile = emptyProfile();
  private backend: StoryBackend = { kind: 'guest' };
  /** True once the account blob (or the guest session) has been read. */
  private loaded = false;
  private listeners = new Set<Listener>();
  private version = 0;
  /** Account saves still in flight — a server copy arriving now is older. */
  private inflight = 0;

  get isLoaded(): boolean { return this.loaded; }
  get isAccount(): boolean { return this.backend.kind === 'account'; }
  get snapshotVersion(): number { return this.version; }

  /** Guests: read this tab's session copy. */
  useGuest(): void {
    this.backend = { kind: 'guest' };
    let json: string | null = null;
    try { json = sessionStorage.getItem(GUEST_KEY); } catch { /* storage blocked */ }
    this.profile = parseProfile(json);
    this.loaded = true;
    this.emit();
  }

  /** Signed in: adopt the account blob (from the getStory query). */
  useAccount(json: string | null, save: (json: string) => Promise<boolean>): void {
    const wasAccount = this.backend.kind === 'account' && this.loaded;
    this.backend = { kind: 'account', save };
    // A refreshed server copy that raced one of our own writes is stale: keep
    // the newer in-memory profile (the write will land and echo back).
    if (wasAccount && this.inflight > 0) return;
    // Never let a guest's session progress leak into an account.
    try { sessionStorage.removeItem(GUEST_KEY); } catch { /* ignore */ }
    this.profile = parseProfile(json);
    this.loaded = true;
    this.emit();
  }

  /** Account selected but its blob is still loading. */
  setPending(): void {
    this.loaded = false;
    this.emit();
  }

  get(): StoryProfile { return this.profile; }
  slot(i = this.profile.active): StorySlot | null { return this.profile.slots[i] ?? null; }

  subscribe(l: Listener): () => void {
    this.listeners.add(l);
    return () => { this.listeners.delete(l); };
  }
  private emit(): void {
    this.version++;
    this.listeners.forEach((l) => l());
  }

  /** Replace the profile and persist it. */
  commit(next: StoryProfile): void {
    this.profile = next;
    this.emit();
    void this.persist();
  }

  /** Mutate in place (caller is done editing) and persist. */
  update(fn: (p: StoryProfile) => void): void {
    const copy: StoryProfile = JSON.parse(serializeProfile(this.profile));
    fn(copy);
    this.commit(copy);
  }

  private async persist(): Promise<void> {
    const json = serializeProfile(this.profile);
    if (this.backend.kind === 'guest') {
      try { sessionStorage.setItem(GUEST_KEY, json); } catch { /* quota / blocked — progress stays in memory */ }
      return;
    }
    if (json.length > MAX_STORY_BYTES) {
      console.error('[story] save is too large to sync', json.length);
      return;
    }
    this.inflight++;
    try { await this.backend.save(json); } catch (err) { console.error('[story] save failed', err); }
    finally { this.inflight--; }
  }

  /** Award a commendation. Returns it when newly unlocked. */
  commend(id: string): Commendation | null {
    const bit = COMMEND_BIT.get(id);
    if (bit === undefined) return null;
    if (this.profile.commend & (1 << bit)) return null;
    this.update((p) => { p.commend |= 1 << bit; });
    return COMMENDATIONS[bit];
  }
}

export const storyStore = new StoryStore();
