/**
 * STORY MODE — shared types.
 *
 * A chapter is DATA: an ordered list of beats (cutscenes, radio lines,
 * objectives, choices, checkpoints …) that the StoryDirector plays inside a
 * normal Solo run. Nothing here touches three.js or React — the director turns
 * beats into calls on a StoryHost that App.tsx implements.
 */
import type { ClassId } from '../utils/CharacterModels';
import type { MapType } from '../utils/MapSystem';
import type { Mood } from './storyMood';

/** Robot kinds a beat may ask for (mirrors SmartEnemyManager's EnemyType). */
export type StoryEnemy =
  | 'normal' | 'fast' | 'tank' | 'boss' | 'ranged' | 'revenant'
  | 'bulwark' | 'leaper' | 'howler' | 'splitter';

/** Weighted mix — `{ normal: 3, fast: 1 }` = 75 % normal, 25 % fast. */
export type Mix = Partial<Record<StoryEnemy, number>>;

/** Where an operative is in the campaign. */
export type SquadState =
  | 'active'    // with the squad: can lead or fight beside you
  | 'missing'   // scattered when the camp fell — not found yet
  | 'away'      // split off on another route
  | 'injured'   // out of action for a while
  | 'lost';     // gone for good

/**
 * Who speaks a line. `lead` = the Warden the player is playing — chosen when
 * the story starts and locked for the whole campaign.
 */
export type Speaker = ClassId | 'ark' | 'lead' | 'narrator';

export type FlagValue = number | boolean | string;

/** Conditions gate beats, lines and choice options. */
export type Cond =
  | { flag: string; is?: FlagValue; min?: number; max?: number }
  | { squad: ClassId; state: SquadState | SquadState[] }
  | { lead: ClassId | ClassId[] }
  /** True when this Warden is with the squad (the player's own Warden always is). */
  | { present: ClassId }
  /** True while a second team is out on its own (after the split, before the regroup). */
  | { teamTwo: boolean }
  | { not: Cond }
  | { all: Cond[] }
  | { any: Cond[] };

export interface Line {
  /**
   * Who may say it, in order of preference. The player's own Warden only
   * voices a line it OWNS (listed first, or the line's only speaker) — they
   * never pick up generic squad chatter — and never a line addressed to them.
   */
  who: Speaker | Speaker[];
  /**
   * Tokens:
   *   {lead}            the player's callsign (only in lines said TO the player)
   *   {ranger} …        a Warden's callsign
   *   {scout?A|B}       A when the player IS that Warden, otherwise B — how the
   *                     script stays first-person-correct for any protagonist
   *   {@flag}           the callsign of the Warden stored in a flag (e.g. {@guide})
   *   {interact}        the interact key label
   */
  text: string;
  when?: Cond;
  /** Seconds the line stays up (default scales with its length). */
  hold?: number;
  /**
   * Over the radio from somewhere else: a squadmate who is away (holding a
   * fort, guiding a convoy) or injured may speak it. In-person lines never
   * come from someone who isn't there.
   */
  remote?: boolean;
  /** Only a member of the second team (still out on its own) may say it — over the radio. */
  teamTwo?: boolean;
  /**
   * How it's felt (storyMood.ts). Unset = read from the words. In gameplay the
   * speaker's state can still override it (a Warden bleeding out never sounds
   * calm).
   */
  mood?: Mood;
}

/**
 * A world point, resolved once when its beat starts.
 *   start   — polar from the chapter's start point (bearing 0 = the way the
 *             player faces at the start, +90 = to their right)
 *   from    — polar from a named point resolved earlier
 *   point   — a named point resolved earlier
 *   spire   — the nearest ARK-07 relay spire (falls back to polar if none)
 *   jeep    — the Mule's current position
 *   here    — the player's current position
 */
export type Anchor =
  | { k: 'start'; d: number; b: number }
  | { k: 'from'; id: string; d: number; b: number }
  | { k: 'point'; id: string }
  /**
   * The feed junction of a relay mast — where its power line crosses the
   * field line, on the player's side, so the cut is made from OUTSIDE the
   * field. `id` = a mast this chapter raised (`{ t: 'spire' }`); otherwise the
   * nearest live mast.
   */
  | { k: 'spire'; id?: string; d?: number; b?: number }
  | { k: 'jeep' }
  | { k: 'here' }
  /** The nearest unlooted scavenger site (falls back to polar from the last point). */
  | { k: 'site'; d?: number; b?: number }
  /** Just outside a relay mast's field, on the player's side (scan it without cooking). `id` as for 'spire'. */
  | { k: 'spireEdge'; id?: string };

/** A continuous trickle of robots while an objective is live. */
export interface Trickle {
  /** Seconds between batches. */
  every: number;
  batch: number;
  /** Never let more than this many hostiles be alive from the trickle. */
  cap: number;
  mix?: Mix;
  /** Spawn distance from the player [min, max] (m). */
  dist?: [number, number];
  /** Spawn bias: ahead = toward the objective, behind = chasing you. */
  from?: 'around' | 'ahead' | 'behind' | 'objective';
}

/** One assault wave: spawned in a few batches, fully cleared before the next. */
export interface Wave {
  count: number;
  mix?: Mix;
  dist?: [number, number];
  from?: 'around' | 'ahead' | 'behind' | 'objective';
  /** Optional named elite riding with the wave. */
  elite?: BossSpec;
}

export interface BossSpec {
  kind: StoryEnemy;
  /** Shown on the boss bar and in the intro banner. */
  name: string;
  tag: string;
  blurb: string;
  accent: string;
  /** Health multiplier on top of the normal spawn scaling. */
  hp?: number;
  /** Crowned elite treatment (4× HP + crown) for non-boss kinds. */
  crowned?: boolean;
  count?: number;
  dist?: number;
}

/**
 * An optional challenge riding on an objective ("Bonus · nobody goes down").
 * Measured over the objective; met = a toast, the reward, and a tick on the
 * chapter's field report. Never required — failing it changes nothing else.
 */
export interface Bonus {
  label: string;
  /**
   *   nodowns   no squadmate goes down
   *   unhurt    the player loses under `n` health
   *   fast      done inside `n` seconds
   *   rams      run down `n` robots with the Mule
   *   turned    turn `n` robots (spike or chip)
   *   charged   destroy `n` relay-charged robots
   *   sync      land `n` splice syncs (interact objectives)
   */
  kind: 'nodowns' | 'unhurt' | 'fast' | 'rams' | 'turned' | 'charged' | 'sync';
  n?: number;
  reward?: AirdropKind | 'heal' | 'supply';
}

export type Objective = ObjectiveCore & { bonus?: Bonus };

type ObjectiveCore =
  /** Get to a point (on foot or in the Mule). */
  | { kind: 'reach'; at: Anchor; label: string; radius?: number; point?: string; trickle?: Trickle }
  /** Get to a point IN the Mule. */
  | { kind: 'drive'; at: Anchor; label: string; radius?: number; point?: string; trickle?: Trickle }
  /** Clear a sequence of waves. */
  | { kind: 'assault'; label: string; waves: Wave[]; gap?: number }
  /** Stay inside a radius for N seconds while robots come. */
  | { kind: 'hold'; at: Anchor; radius: number; seconds: number; label: string; point?: string; trickle: Trickle }
  /** Stand at a console and hold the interact key (or keep inside the ring). */
  | { kind: 'interact'; at: Anchor; seconds: number; label: string; prompt: string; point?: string; trickle?: Trickle }
  /** Walk over N items scattered around the area. */
  | { kind: 'collect'; items: Anchor[]; label: string; item: string; trickle?: Trickle }
  /** Kill a named enemy (or several). `reveal` plays a slow-motion intro shot. */
  | { kind: 'boss'; boss: BossSpec; label: string; adds?: Trickle; reveal?: Line }
  /** Stay alive for N seconds. */
  | { kind: 'survive'; seconds: number; label: string; trickle: Trickle }
  /** Turn N robots with Hijack spikes during this objective. */
  | { kind: 'hijack'; count: number; label: string; trickle?: Trickle }
  /** Hack N robots with the Subverter during this objective. */
  | { kind: 'hack'; count: number; label: string; trickle?: Trickle }
  /** Reach a point before the timer runs out — failing ends the attempt. */
  | { kind: 'escape'; at: Anchor; seconds: number; label: string; radius?: number; point?: string; trickle?: Trickle };

/** A camera pose relative to an anchor. Bearing is relative to the anchor's facing. */
export interface CamPose {
  a: 'player' | 'jeep' | 'objective' | 'boss' | 'start' | `point:${string}`;
  /** Distance from the anchor (m). */
  d: number;
  /** Bearing in degrees (0 = in front of the anchor, looking back at it). */
  b: number;
  /** Height above the ground (m). */
  h: number;
  /** Height on the anchor the camera looks at (m). */
  lookH?: number;
  /**
   * Look at a DIFFERENT anchor than the one the camera orbits (e.g. stand
   * behind the player and watch a distant explosion). The orbit's bearing is
   * then measured from the anchor toward this target (180 = behind).
   */
  look?: CamPose['a'];
}

export interface Shot {
  dur: number;
  from: CamPose;
  /** Omit for a static shot. */
  to?: CamPose;
  fov?: number;
}

export interface Effects {
  flags?: Record<string, FlagValue>;
  /** Add to numeric flags (trust, etc.). */
  add?: Record<string, number>;
  squad?: Partial<Record<ClassId, SquadState>>;
  /** The split teams reunite: everyone sent off with team two is active again. */
  regroup?: boolean;
}

export interface ChoiceOption {
  id: string;
  label: string;
  detail: string;
  when?: Cond;
  effects?: Effects;
}

export type AirdropKind = 'health' | 'rapid_fire' | 'invincible' | 'nuke';

export type WeaponKey = 'pistol' | 'rifle' | 'shotgun' | 'smg' | 'sniper' | 'minigun' | 'launcher' | 'subverter';
export type ThrowableKey = 'frag' | 'sticky' | 'thermite' | 'knife' | 'hijack' | 'emp' | 'decoy';

export type Beat =
  /** Letterboxed cutscene: camera shots + lines; input is blocked. */
  | { t: 'cut'; shots: Shot[]; lines: Line[]; title?: boolean; when?: Cond }
  /** Radio chatter over gameplay. `wait` holds the next beat until it ends. */
  | { t: 'radio'; lines: Line[]; wait?: boolean; when?: Cond }
  /** Short slow-motion reveal of the newest boss / a point. */
  | { t: 'reveal'; target: 'boss' | 'objective' | 'jeep'; dur: number; line?: Line; when?: Cond }
  | { t: 'obj'; obj: Objective; when?: Cond }
  /**
   * A decision. With `team`, the options are ignored and the player instead
   * picks up to `team.pick` squadmates to keep beside them — everyone else who
   * is active leaves with the second team.
   */
  | { t: 'choice'; id: string; prompt: string; who: Speaker | Speaker[]; options: ChoiceOption[]; team?: { pick: number }; when?: Cond }
  /**
   * A relay mast the story needs at `at` (an existing live mast within
   * ~110 units is adopted instead). Referenced by `{ k: 'spire', id }` and
   * `{ k: 'spireEdge', id }`. Raise masts BEFORE the objectives near them so
   * their points are resolved clear of the new field.
   */
  | { t: 'spire'; at: Anchor; id: string; when?: Cond }
  /** Rocket-grade blasts walking across a point (scripted demolition). */
  | { t: 'boom'; at: Anchor; n: number; when?: Cond }
  | { t: 'set'; effects: Effects; when?: Cond }
  /** Autosave. Retrying the chapter resumes here; `at` = respawn point. */
  | { t: 'checkpoint'; label: string; at?: string; when?: Cond }
  /** Park the Mule at a point (or bring it next to the player). */
  | { t: 'jeep'; at?: Anchor; point?: string; when?: Cond }
  /**
   * Squadmates fall in beside you (up to the chapter's cap). `max` limits how
   * many this beat adds; `force` makes room by sending the newest squadmate
   * back to the radio (rescues always join the fight).
   */
  | { t: 'join'; who: ClassId[]; max?: number; force?: boolean; when?: Cond }
  | { t: 'leave'; who: ClassId[]; when?: Cond }
  | { t: 'arsenal'; add: WeaponKey[]; throwables?: Partial<Record<ThrowableKey, number>>; when?: Cond }
  | { t: 'heal'; when?: Cond }
  | { t: 'wait'; s: number; when?: Cond }
  /** A supply crate lands near the player (health by default). */
  | { t: 'airdrop'; kind?: AirdropKind; when?: Cond }
  /** Ammunition boxes for the guns you carry, dropped around you. */
  | { t: 'supply'; when?: Cond }
  /** Allied artillery walks onto the densest robot cluster. */
  | { t: 'barrage'; when?: Cond }
  /** ARK-07 network event: OVERDRIVE SURGE, NULL WAVE, or back to normal. */
  | { t: 'net'; kind: 'surge' | 'glitch' | 'off'; intensity?: number; when?: Cond }
  /** Story weather (applied only when the player picked the Auto atmosphere). */
  | { t: 'weather'; state: 'clear' | 'mist' | 'overcast' | 'drizzle' | 'storm'; when?: Cond }
  /** Remove every hostile robot (scene cleanup before a calm beat). */
  | { t: 'clear'; when?: Cond }
  | { t: 'commend'; id: string; when?: Cond }
  /** Chapter finished. */
  | { t: 'end'; when?: Cond };

/**
 * One sentence of a chapter's "story so far" recap — second person, told to
 * the player's Warden. The object form appears only when its condition holds
 * against the save (choices are stored as flags: `flags[choiceId] = optionId`).
 */
export type RecapLine = string | { text: string; when: Cond };

/**
 * A driveable mud track for the chapter (StoryRoad.ts): props, random relay
 * masts, barrels and turrets keep out of a corridor along it, and the ground
 * shader paints it. Only chapters that hand you the Mule lay one.
 */
export interface RoadSpec {
  /** Centreline through these points in the chapter's start frame: [forward, right] (units; ~3 per metre). */
  pts: [number, number][];
  /** Half-width of the visible track (default 7.5). */
  half?: number;
  /** Half-width of the prop-free corridor, to a prop's edge (default 15). */
  clear?: number;
  /** Mud colour (sRGB hex). */
  color?: number;
  /** 0 dry … 1 puddles standing in the ruts. */
  wet?: number;
}

/** A dossier entry the player unlocks by finishing a chapter. */
export interface Intel {
  /** Stable id (unique across the campaign). */
  id: string;
  title: string;
  /** Tokens allowed (same rules as lines — never the player in the third person). */
  text: string;
}

export interface Chapter {
  id: string;
  number: number;
  title: string;
  /** One line under the title card. */
  place: string;
  map: MapType;
  /** Hour the Auto atmosphere starts at (0–24). */
  hour: number;
  /** Starting threat level — drives the per-wave robot scaling and archetypes. */
  threat: number;
  /** Most squadmates fighting beside you at once. */
  maxCompanions: number;
  /** Short briefing shown on the chapter card / menu (tokens allowed). */
  briefing: string;
  /** Weapons carried into the chapter (cumulative arsenal). */
  arsenal: WeaponKey[];
  /** What happened in this chapter, for the hub's "The story so far" (after it is finished). */
  recap: RecapLine[];
  /** Dossier entries unlocked by finishing it — the mystery, explained as you uncover it. */
  intel: Intel[];
  /**
   * Squad talk for the quiet stretches (a drive, a trek, a lull). Each entry
   * is a short exchange played ONCE, in order, when an objective is live, no
   * robot is near and the radio has been quiet a while. An exchange whose
   * first line nobody present can voice is skipped; a reply is never voiced
   * by whoever said the line before it. Must make sense at ANY point of the
   * chapter (no spoilers of its own beats).
   */
  chatter?: Line[][];
  /** The convoy road the Mule drives (start-frame points; see RoadSpec). */
  road?: RoadSpec;
  beats: Beat[];
}
