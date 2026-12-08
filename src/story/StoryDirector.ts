/**
 * STORY DIRECTOR — plays one chapter inside a normal Solo run.
 *
 * The director owns the chapter's FLOW (which beat is live, objective
 * progress, dialogue timing, the cinematic camera) and nothing else. Every
 * effect on the world goes through the StoryHost that App.tsx implements, the
 * same separation the RunContext uses: the director decides, App applies.
 *
 * Perf: ticked once per frame; React is only touched on transitions (new
 * beat, new line, objective change). Per-frame numbers (timers, distances,
 * the waypoint) go through refs the overlay reads directly.
 */
import * as THREE from 'three';
import type { ClassId } from '../utils/CharacterModels';
import type { Enemy } from '../types/game';
import { CAST } from './storyCast';
import { inferMood, intensify, strongerMood, type Mood } from './storyMood';
import { escalation, type Escalation } from './storyEscalation';
import { gradeObjective, tierLine, verdictLine, VERDICT_SCORE, type ArkTally, type ArkVerdict } from './storyArk';
import {
  applyEffects, evalCond, fillTokens, resolveAsker, resolveSpeaker,
  type EvalCtx, type Flags, type Squad,
} from './storyLogic';
import type {
  AirdropKind, Anchor, Beat, BossSpec, CamPose, Chapter, ChoiceOption, Line, Mix, Objective, Shot, Speaker,
  StoryEnemy, ThrowableKey, Trickle, WeaponKey,
} from './storyTypes';

// ── What the chapter was launched with ─────────────────────────────────────
export interface StoryLaunch {
  slot: number;
  chapterIndex: number;
  chapter: Chapter;
  lead: ClassId;
  /** Beat index to resume at (0 = from the top). */
  checkpoint: number;
  flags: Flags;
  /** The squad AS THIS CHAPTER SEES IT (team two swapped in for chapter 6). */
  squad: Squad;
  team: ClassId[];
  difficulty: 'easy' | 'medium' | 'hard' | 'adaptive';
  /** Player's atmosphere pick — story weather only applies on Auto. */
  timeOfDay: 'day' | 'night' | 'auto';
  /** World seed (fixed per chapter so a retry finds the same forest). */
  seed: number;
  /** Replaying a finished chapter: nothing is saved back to the campaign. */
  replay?: boolean;
}

// ── UI views (plain data handed to React on transitions only) ───────────────
export interface LineView {
  key: number;
  speaker: Speaker;
  callsign: string;
  role: string;
  color: string;
  text: string;
  isLead: boolean;
  /** Seconds this line stays up (drives the typewriter + timer bar). */
  hold: number;
  /** Shown as a cinematic subtitle rather than a radio card. */
  cinematic: boolean;
  /** Over the radio from somewhere else (static under the voice). */
  remote?: boolean;
  /** A squad call-out in the heat of a fight (spoken quicker). */
  bark?: boolean;
  /** How the line is felt (drives the voice's delivery and the subtitle's styling). */
  mood: Mood;
  /**
   * The line's own reading when the moment changed it (the live overlay): the
   * voice falls back to it — performed in `mood` — if the pushed words aren't baked.
   */
  plain?: { text: string; mood: Mood };
}
export interface ObjectiveView {
  key: number;
  label: string;
  kind: Objective['kind'];
  /** Chapter number + title for the tracker header. */
  chapter: string;
  /** For the "New objective" banner: metres to the point, the clock, the count. */
  meters: number | null;
  seconds: number | null;
  count: number | null;
  /** The objective's ring/marker colour. */
  color: number;
  /** Where this objective falls in the chapter: step of steps (the route as it stands now). */
  step: number;
  steps: number;
  /** The optional bonus challenge riding on it (null = none). */
  bonus: string | null;
}

/** One line of the chapter's field report (the end screen): what ARK made of each objective. */
export interface ObjectiveReport {
  label: string;
  verdict: ArkVerdict | null;
  bonus: { label: string; done: boolean } | null;
}
export interface TitleView { number: number; title: string; place: string; key: number }
export interface ChoiceView {
  key: number;
  id: string;
  prompt: string;
  speaker: Speaker | null;
  callsign: string;
  color: string;
  options: { id: string; label: string; detail: string }[];
  /** Team pick: choose up to `pick` of these squadmates. */
  team?: { pick: number; members: ClassId[] };
}

export interface StoryUiBridge {
  objective(o: ObjectiveView | null): void;
  line(l: LineView | null): void;
  title(t: TitleView | null): void;
  letterbox(on: boolean): void;
  choice(c: ChoiceView | null): void;
  prompt(text: string | null): void;
  /** Objective complete / checkpoint toasts (`kind` picks the banner's icon). */
  toast(eyebrow: string, title: string, accent: string, kind: ToastKind): void;
}

/** What a toast announces: the banner art, and whether it retires the threat card. */
export type ToastKind = 'objective' | 'checkpoint' | 'kit' | 'support' | 'wave' | 'item';

/**
 * Real seconds a finished objective's "Objective complete" banner gets before
 * a cutscene / decision / chapter end takes the screen. Without it the outro's
 * letterbox slid straight over the banner and sliced the title in half.
 */
const SETTLE_S = 2.8; // the banner's 2.4 s on screen + its fold-away

/** Splice sync: how long a signal spike's window stays open, and the share of the job a landed sync is worth. */
const SYNC_WINDOW = 1.15;
const SYNC_GAIN = 0.1;

/** Per-frame readouts the overlay polls via a ref (no React state). */
export interface StoryLive {
  progressText: string;
  progressFrac: number;
  /** -1 = hide the bar. */
  progressShown: boolean;
  waypoint: { x: number; y: number; z: number; label: string } | null;
  /** Hint under the objective (e.g. "Get in the Mule"). */
  hint: string;
  /** The bonus readout ("2 / 4", "38s", "Missed") and its state: 0 open · 1 met · −1 missed. */
  bonusText: string;
  bonusState: number;
}

/** Everything the director may ask of the game. */
export interface StoryHost {
  readonly ui: StoryUiBridge;
  /** Player eye position (alias of camera.position — read only). */
  readonly player: THREE.Vector3;
  /** Player heading (radians): forward = (sin h, cos h). */
  playerHeading(): number;
  groundY(x: number, z: number): number;
  /**
   * How much scenery (tree crowns / trunks / rocks) stands between a camera at
   * (ax, ay, az) and what it looks at (bx, by, bz): 0 = a clean view.
   */
  camBlock?(ax: number, ay: number, az: number, bx: number, by: number, bz: number): number;
  /**
   * Voice-over: start speaking a line as it is shown. Returns its expected
   * length in seconds (0 = silent) — the subtitle stays up at least that long.
   */
  voiceLine?(v: LineView): number;
  /** True while line `key` is still being spoken. */
  voiceBusy?(key: number): boolean;
  /**
   * Lines that are coming (a cutscene's script, the radio queue, a squadmate's
   * bark bank): synthesise their voices ahead. `soon` = within seconds.
   */
  voicePrefetch?(lines: readonly LineView[], soon: boolean): void;
  /**
   * The speaker's state right now (gameplay lines only): a badly hurt Warden,
   * a squad pinned in a firefight. Null = nothing to add.
   */
  moodOf?(speaker: Speaker): Mood | null;
  clearSpot(x: number, z: number, minR: number, maxR: number): { x: number; z: number };
  /** Nearest relay spire that is still broadcasting. */
  spireNear(x: number, z: number): { x: number; z: number; index: number } | null;
  silenceSpire(index: number): void;
  /** Suppress a spire's field while its feed is cut (restored if abandoned). */
  dampSpire(index: number, on: boolean): void;
  /**
   * The story needs a mast here: adopt a live one within ~110 units, else
   * build one. Returns its index (-1 = no relay network in this mode).
   */
  raiseSpire(x: number, z: number): number;
  /** A mast by index (null when out of range). */
  spireInfo(index: number): { x: number; z: number; silenced: boolean } | null;
  /** Radius of a mast's radiation field (units). */
  fieldRadius(): number;
  /** Make sure the player can do this objective (spikes for hijack, chips for hack). */
  ensureKit(kind: 'hijack' | 'hack'): void;
  /** Nearest scavenger site whose crates are still sealed. */
  siteNear(x: number, z: number): { x: number; z: number } | null;
  /** Running totals for this run (objectives count from their start). */
  hijacks(): number;
  hacks(): number;
  /** ARK-07 network event; 'off' ends whatever is running. */
  netEvent(kind: 'surge' | 'glitch' | 'off', intensity: number): void;
  /** Allied artillery on the densest robot cluster. False when there is nothing to hit. */
  barrage(): boolean;
  /** Ammo boxes for the guns being carried. */
  supply(): void;
  /** A new objective: reopen the per-wave loot budgets (power-ups, throwables). */
  lootWindow(): void;
  /** The campaign escalation now in force: App applies it to every story robot it spawns. */
  setEscalation?(e: Escalation): void;
  /** Adaptive's live read of the player: 0 struggling … 0.5 even … 1 dominating. */
  adaptiveSkill?(): number;
  /** Running totals since the chapter began (ARK grades an objective on the difference). */
  tally?(): ArkTally;

  /** Spawn n robots drawn from `mix` around the player. Returns how many spawned. */
  spawn(n: number, mix: Mix | undefined, dist: [number, number], bearing: number | null, spread: number): number;
  /** Spawn a named story boss at a spot; returns the enemies created. */
  spawnBoss(spec: BossSpec, x: number, z: number): Enemy[];
  hostiles(): number;
  /** Any hostile robot within `r` units of the player? */
  hostileWithin(r: number): boolean;
  removeHostiles(): void;
  setThreat(level: number): void;

  heal(): void;
  /** Give kit. `announce` = found mid-chapter (show the "Weapon unlocked" banner); false on resume/carry-in. */
  grantArsenal(weapons: WeaponKey[], throwables?: Partial<Record<ThrowableKey, number>>, announce?: boolean): void;
  airdrop(kind?: AirdropKind): void;
  boom(x: number, z: number, n: number): void;
  inJeep(): boolean;
  jeep(): { x: number; z: number; heading: number } | null;
  placeJeep(x: number, z: number, heading: number): void;
  /** The chapter's convoy road (StoryRoad), when it lays one: the Mule parks on it. */
  road?(): StoryRoadApi | null;
  teleport(x: number, z: number, heading: number): void;
  interactHeld(): boolean;
  /** Label for the interact control ("F" / "the ACTION button"). */
  interactLabel(): string;

  /** `inPlace` = they are already with you (chapter start, checkpoint resume) — no run-in. */
  squadJoin(ids: ClassId[], inPlace?: boolean): void;
  /** Push a point out of every live relay-spire field (+ margin) — nobody respawns or holds inside one. */
  outsideFields(x: number, z: number, margin: number): { x: number; z: number };
  squadLeave(ids: ClassId[]): void;
  squadFollowing(): ClassId[];

  setCinematic(on: boolean): void;
  setTimeScale(s: number): void;
  /** Freeze the simulation (choices). */
  setFrozen(on: boolean): void;
  sound(name: string, volume?: number, rate?: number): void;
  weather(state: 'clear' | 'mist' | 'overcast' | 'drizzle' | 'storm'): void;

  props: StoryPropsApi;

  checkpoint(c: { beat: number; label: string; flags: Flags; squad: Squad; team: ClassId[] }): void;
  complete(c: { flags: Flags; squad: Squad; team: ClassId[]; report: ObjectiveReport[]; tier: number }): void;
  fail(reason: string): void;
  commend(id: string): void;
}

/** What the director reads of a chapter's road (story/StoryRoad.ts). */
export interface StoryRoadApi {
  nearest(x: number, z: number): { x: number; z: number; heading: number; dist: number; along: number };
  pointAt(along: number): { x: number; z: number; heading: number };
}

/** World markers the director shows (implemented in StoryProps.ts). */
export interface StoryPropsApi {
  beacon(x: number, z: number, color: number, radius: number): void;
  clearBeacon(): void;
  items(points: { x: number; z: number }[]): void;
  takeItem(i: number): void;
  clearItems(): void;
  /** A glowing feed cable from a junction (the objective) to its mast's base. */
  feed(fromX: number, fromZ: number, mastX: number, mastZ: number, color: number): void;
  clearFeed(): void;
  /** The field terminal an interact objective is worked at (faces `heading`). */
  terminal(x: number, z: number, heading: number): void;
  /** Per frame while it's up: work done (0 … 1), a sync window open, a sync just landed (1 → 0). */
  terminalState(frac: number, spike: boolean, flash: number): void;
  clearTerminal(): void;
}

// ── Internal ────────────────────────────────────────────────────────────────
interface Pt { x: number; z: number }

interface ObjRun {
  obj: Objective;
  t: number;
  point: Pt | null;
  // assault
  wave: number;
  toSpawn: number;
  /** This wave's robot count after escalation (the script's count × esc.count). */
  waveTotal: number;
  spawnT: number;
  gapT: number;
  // hold / interact / survive / escape
  progress: number;
  // collect
  items: Pt[];
  taken: boolean[];
  // boss
  bosses: Enemy[];
  // hijack / hack: the running total when the objective began
  base: number;
  revealed: boolean;
  done: boolean;
}

interface CutRun {
  shots: Shot[];
  lines: LineView[];
  shotIdx: number;
  shotT: number;
  lineIdx: number;
  lineT: number;
  titleT: number;
  /** Freeze the anchors at the cut's start so a moving player doesn't drag the frame. */
  reveal: boolean;
  /** The player's heading when the cut began — player-anchored shots never swing with the mouse. */
  heading: number;
  revealTarget: THREE.Vector3 | null;
  done: boolean;
  /** This shot's framing fix (see frameShot): extra bearing (deg) and height scale. */
  bOff: number;
  hMul: number;
}

const DEG = Math.PI / 180;
/**
 * Framing fallbacks for a blocked shot, nearest to the authored one first:
 * [extra bearing (deg), camera-height scale]. A lower camera slips under the
 * crowns; a swing round the subject finds a gap between the trunks.
 */
const FRAMINGS: readonly (readonly [number, number])[] = [
  [0, 1], [0, 0.55], [30, 1], [-30, 1], [30, 0.55], [-30, 0.55], [60, 1], [-60, 1], [60, 0.55], [-60, 0.55],
  [100, 1], [-100, 1], [100, 0.55], [-100, 0.55], [140, 1], [-140, 1], [180, 1], [180, 0.55],
];
/** Clearance past the field line for a mast's feed junction (interact radius 7.5 + a step). */
const FEED_CLEAR = 11;
const SHOT_SAMPLES = [0, 0.5, 1] as const;
const easeInOut = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
const lineHold = (text: string, hold?: number) => hold ?? Math.max(2.6, Math.min(7.5, 1.5 + text.length * 0.048));

const OBJECTIVE_ACCENT = '#2ee8b4';
const BEACON_COLOR: Record<Objective['kind'], number> = {
  reach: 0x2ee8b4, drive: 0xffb24a, assault: 0xff5a5f, hold: 0x5cc8ff, interact: 0xc084fc,
  collect: 0xfbbf24, boss: 0xff4d5e, survive: 0xff5a5f, escape: 0xff7a33, hijack: 0x4c9dff, hack: 0x39ff14,
};

/**
 * How far past the field line an objective's point must sit so its whole
 * ring (and the player standing at its edge) stays out of every relay field.
 */
function marginFor(o: Objective): number {
  switch (o.kind) {
    case 'reach': return Math.max(12, (o.radius ?? 14) + 4);
    case 'drive': return Math.max(12, (o.radius ?? 24) + 4);
    case 'escape': return Math.max(12, (o.radius ?? 26) + 4);
    case 'hold': return Math.max(12, o.radius + 4);
    case 'interact': return FEED_CLEAR - 1;
    default: return 12;
  }
}

export class StoryDirector {
  readonly chapter: Chapter;
  readonly lead: ClassId;
  readonly live: StoryLive = { progressText: '', progressFrac: 0, progressShown: false, waypoint: null, hint: '', bonusText: '', bonusState: 0 };

  private flags: Flags;
  private squad: Squad;
  private team: ClassId[];
  private beats: Beat[];
  private i = -1;
  private beatT = 0;
  private points = new Map<string, Pt>();
  private start: Pt;
  private startHeading: number;
  private lastPoint: Pt;
  private lineKey = 1;
  private objKey = 1;

  private radio: LineView[] = [];
  private radioCur: LineView | null = null;
  private radioT = 0;

  private obj: ObjRun | null = null;
  private trickle: Trickle | null = null;
  private trickleT = 0;
  private cut: CutRun | null = null;
  private choiceOpen: { beat: Extract<Beat, { t: 'choice' }>; options: ChoiceOption[] } | null = null;
  private waitT = 0;
  /** > 0: holding before the next cut / choice / end (see SETTLE_S). */
  private settleT = 0;
  /** Set by completeObjective: the next cut / choice / end waits SETTLE_S. */
  private settlePending = false;
  private finished = false;
  private failed = false;
  private promptShown: string | null = null;
  private threat: number;

  // ── Escalation + ARK's grades ─────────────────────────────────────────────
  /** How hard ARK pushes right now (re-read at every objective). */
  private esc: Escalation;
  /** The escalation tier ARK last announced. */
  private escTier: number;
  /** ARK's read of the player's recent form, 0 … 1 (Adaptive leans on it). */
  private form = 0.5;
  /** The run's totals when the live objective began. */
  private tallyAtStart: ArkTally | null = null;
  /** Verdicts ARK has said out loud this chapter (it files at most three). */
  private verdicts = 0;
  private lastVerdictT = -999;
  /** Real seconds since the chapter started. */
  private clock = 0;
  /** The field report so far (one entry per finished objective). */
  private report: ObjectiveReport[] = [];
  /** Throttle for the bonus readout (the tally is read 4× a second, not per frame). */
  private bonusT = 0;
  // ── Splice sync (long interact objectives) ────────────────────────────────
  /** Seconds of work until the next signal spike. */
  private syncT = 0;
  /** > 0: a spike's window is open (seconds left) — re-press to lock it. */
  private syncOpen = 0;
  /** A sync just landed (1 → 0: the terminal's flash + the prompt's confirmation). */
  private syncFlash = 0;
  /** Syncs landed during the live objective. */
  private syncs = 0;
  private heldPrev = false;

  // Cinematic camera output (read by App around the render call).
  readonly camPos = new THREE.Vector3();
  readonly camLook = new THREE.Vector3();
  camFov = 0;
  private _a = new THREE.Vector3();
  private _b = new THREE.Vector3();
  private _la = new THREE.Vector3();
  private _lb = new THREE.Vector3();

  private readonly launch: StoryLaunch;
  private readonly host: StoryHost;

  constructor(launch: StoryLaunch, host: StoryHost) {
    this.launch = launch;
    this.host = host;
    this.chapter = launch.chapter;
    this.lead = launch.lead;
    this.flags = { ...launch.flags };
    this.squad = { ...launch.squad };
    this.team = [...launch.team];
    this.beats = launch.chapter.beats;
    this.threat = launch.chapter.threat;
    this.start = { x: host.player.x, z: host.player.z };
    this.startHeading = host.playerHeading();
    this.lastPoint = { ...this.start };
    host.setThreat(this.threat);
    // Escalation: the chapter's opening push. Tiers rise mid-chapter
    // (storyEscalation TIER_AT), so the tier at the chapter's start is the one
    // ARK has already announced.
    this.form = host.adaptiveSkill?.() ?? 0.5;
    this.esc = escalation(launch.difficulty, launch.chapterIndex, 0, this.form);
    this.escTier = this.esc.tier;
    host.setEscalation?.(this.esc);
    if (launch.checkpoint > 0) this.fastForward(launch.checkpoint);
  }

  // ── Public API (App) ──────────────────────────────────────────────────────
  get isCinematic(): boolean { return this.cut !== null; }
  get isChoiceOpen(): boolean { return this.choiceOpen !== null; }
  get isFinished(): boolean { return this.finished; }
  get currentFlags(): Flags { return this.flags; }
  get currentSquad(): Squad { return this.squad; }
  get currentTeam(): ClassId[] { return this.team; }
  /** True while an interact objective wants the interact key (beats the jeep). */
  get wantsInteract(): boolean { return this.promptShown !== null; }

  /** Space / click / tap during a cutscene: next line. */
  advance(): void {
    const c = this.cut;
    if (!c || c.reveal) return;
    if (c.titleT > 0) { c.titleT = 0; this.host.ui.title(null); this.showCutLine(); return; }
    if (c.lineT < 0.35) return; // a double press can't skip a line unread
    c.lineIdx++;
    c.lineT = 0;
    this.showCutLine();
  }

  /**
   * A short squad call-out ("Contact!", "Reloading!", "I'm down!") on the radio
   * card. Dropped when the comms are busy so the script's own lines win.
   */
  bark(who: ClassId, text: string, mood?: Mood): void {
    if (this.cut || this.choiceOpen || this.finished || this.radio.length > 1) return;
    const v = this.view({ who, text, hold: Math.min(2.6, 1.2 + text.length * 0.035), mood }, false);
    if (v) { v.bark = true; this.radio.push(v); }
  }

  /**
   * A squadmate's whole bark bank, synthesised ahead in the background (so a
   * call-out in the middle of a fight plays the moment it's shouted).
   */
  prefetchBarks(who: ClassId, lines: readonly { text: string; mood: Mood }[]): void {
    const out: LineView[] = [];
    for (const l of lines) {
      const text = intensify(this.say(l.text), l.mood);
      out.push({ key: -1, speaker: who, callsign: '', role: '', color: '', text, isLead: false, hold: 0, cinematic: false, bark: true, mood: l.mood });
    }
    this.host.voicePrefetch?.(out, false);
  }

  /** Esc / the SKIP button: end the cutscene now. */
  skip(): void {
    const c = this.cut;
    if (!c || c.reveal) return;
    c.done = true;
  }

  /** The player picked a choice option (or, for a team pick, the squadmates kept). */
  choose(id: string, team?: ClassId[]): void {
    const open = this.choiceOpen;
    if (!open) return;
    const beat = open.beat;
    if (beat.team) {
      const keep = new Set(team ?? []);
      const leaving: ClassId[] = [];
      for (const [cid, st] of Object.entries(this.squad) as [ClassId, string][]) {
        if (st !== 'active' || cid === this.lead || keep.has(cid)) continue;
        this.squad[cid] = 'away';
        if (!this.team.includes(cid)) this.team.push(cid);
        leaving.push(cid);
      }
      this.flags[`${beat.id}`] = keep.size;
      if (leaving.length) this.host.squadLeave(leaving);
    } else {
      const opt = open.options.find((o) => o.id === id);
      if (!opt) return;
      this.flags[beat.id] = opt.id;
      applyEffects(opt.effects, this.flags, this.squad, this.team, this.lead);
      this.dropUnavailableSquad();
    }
    this.choiceOpen = null;
    this.host.ui.choice(null);
    this.host.setFrozen(false);
    this.host.sound('story_choice', 0.7);
    this.nextBeat();
  }

  /** Per sim frame. `dt` follows slow-mo; `rawDt` doesn't (cutscenes, dialogue). */
  tick(dt: number, rawDt: number): void {
    if (this.finished || this.failed) return;
    this.clock += rawDt;
    this.tickRadio(rawDt);
    if (this.choiceOpen) return;
    if (this.cut) { this.tickCut(rawDt); return; }
    // First tick: start at beat 0, or right AFTER the checkpoint a resumed
    // chapter fast-forwarded to (fastForward leaves `i` on that checkpoint).
    if (!this.started) { this.started = true; this.nextBeat(); }
    if (this.settleT > 0) {
      this.settleT -= rawDt;
      if (this.settleT <= 0) { this.settleT = 0; this.nextBeat(); }
      return;
    }
    this.beatT += dt;
    const beat = this.beats[this.i];
    if (!beat) return;
    switch (beat.t) {
      case 'radio':
        if (!beat.wait || (this.radio.length === 0 && !this.radioCur)) this.nextBeat();
        break;
      case 'wait':
        this.waitT -= dt;
        if (this.waitT <= 0) this.nextBeat();
        break;
      case 'obj':
        this.tickObjective(dt);
        break;
      default:
        break;
    }
  }

  /** Writes the cinematic camera pose. Returns false when the player's view is live. */
  cameraPose(): boolean {
    return this.cut !== null && this.camFov > 0;
  }

  // ── Beats ─────────────────────────────────────────────────────────────────
  private ctx(): EvalCtx { return { flags: this.flags, squad: this.squad, lead: this.lead, team: this.team }; }

  /** Display text as the player's Warden reads it (self-aware tokens filled in). */
  private say(text: string): string {
    return fillTokens(text, this.lead, this.host.interactLabel(), this.flags);
  }

  /** A boss/elite spec with its banner text filled in for this protagonist. */
  private bossSpec(s: BossSpec): BossSpec {
    // The escalation's boss factor rides on the script's own multiplier.
    return { ...s, hp: (s.hp ?? 1) * this.esc.boss, name: this.say(s.name), tag: this.say(s.tag), blurb: this.say(s.blurb) };
  }

  private nextBeat(): void {
    for (;;) {
      this.i++;
      this.beatT = 0;
      const b = this.beats[this.i];
      if (!b) { this.finish(); return; }
      if (!evalCond(b.when, this.ctx())) continue;
      if (this.settlePending && (b.t === 'cut' || b.t === 'choice' || b.t === 'end')) {
        // Let the "Objective complete" banner land first; re-enter this beat
        // when the hold runs out (instant beats before it already ran).
        this.settlePending = false;
        this.settleT = SETTLE_S;
        this.i--;
        return;
      }
      if (this.enter(b)) { this.settlePending = false; return; } // the beat runs over time
    }
  }

  /** Start a beat. Returns true when it stays live (needs ticking), false when instant. */
  private enter(b: Beat): boolean {
    const h = this.host;
    switch (b.t) {
      case 'weather':
        if (this.launch.timeOfDay === 'auto') h.weather(b.state);
        return false;
      case 'cut':
        this.startCut(b.shots, b.lines, b.title === true);
        return true;
      case 'reveal': {
        const target = this.revealTarget(b.target);
        if (!target) return false;
        this.startReveal(target, b.dur, b.line);
        return true;
      }
      case 'radio':
        for (const l of b.lines) this.queueRadio(l);
        return b.wait === true;
      case 'obj':
        this.startObjective(b.obj);
        return true;
      case 'choice':
        return this.openChoice(b);
      case 'set':
        applyEffects(b.effects, this.flags, this.squad, this.team, this.lead);
        this.dropUnavailableSquad();
        return false;
      case 'checkpoint': {
        h.checkpoint({ beat: this.i + 1, label: b.label, flags: { ...this.flags }, squad: { ...this.squad }, team: [...this.team] });
        h.ui.toast('Checkpoint', b.label, '#5cc8ff', 'checkpoint');
        return false;
      }
      case 'jeep': {
        const p = b.at ? this.resolve(b.at, true) : this.resolve({ k: 'here' }, true);
        if (b.point) this.points.set(b.point, p);
        // On a chapter with a road, the Mule waits ON it, pointing down it.
        const road = h.road?.() ?? null;
        const n = road ? road.nearest(p.x, p.z) : null;
        if (n && n.dist < 30) h.placeJeep(n.x, n.z, n.heading);
        else h.placeJeep(p.x, p.z, this.startHeading);
        return false;
      }
      case 'join':
        this.join(b.who, b.max, b.force === true);
        return false;
      case 'leave': {
        const who = b.who.filter((id) => id !== this.lead);
        if (who.length) h.squadLeave(who);
        return false;
      }
      case 'arsenal': {
        // New guns get the host's "Weapon unlocked" banner; throwables a kit toast.
        h.grantArsenal(b.add, b.throwables, true);
        const kit = Object.entries(b.throwables ?? {}).filter(([, n]) => (n ?? 0) > 0)
          .map(([k, n]) => `${THROWABLE_NAMES[k as ThrowableKey] ?? k} ×${n}`);
        if (kit.length) h.ui.toast('Kit', kit.join(' · '), '#fbbf24', 'kit');
        return false;
      }
      case 'heal': h.heal(); return false;
      case 'airdrop': h.airdrop(b.kind); return false;
      case 'supply': h.supply(); return false;
      case 'barrage':
        if (h.barrage()) h.ui.toast('Allied artillery', 'Shells inbound', '#ff7a33', 'support');
        return false;
      case 'net':
        h.netEvent(b.kind, b.intensity ?? 0.8);
        return false;
      case 'boom': {
        const p = this.resolve(b.at, false);
        h.boom(p.x, p.z, b.n);
        return false;
      }
      case 'spire': this.raiseMast(b); return false;
      case 'clear': h.removeHostiles(); return false;
      case 'commend': h.commend(b.id); return false;
      case 'wait': this.waitT = b.s; return true;
      case 'end': this.finish(); return true;
    }
    return false;
  }

  private finish(): void {
    if (this.finished) return;
    this.finished = true;
    this.clearObjective();
    this.host.complete({ flags: { ...this.flags }, squad: { ...this.squad }, team: [...this.team], report: [...this.report], tier: this.esc.tier });
  }

  /**
   * Resume at a checkpoint: replay the STRUCTURE of every earlier beat
   * (points, the Mule, the squad, the arsenal, weather) without the drama.
   * Flags and squad come from the checkpoint snapshot, so choices and `set`
   * beats are not re-applied.
   */
  private fastForward(to: number): void {
    let jeepPlaced = false;
    const weapons: WeaponKey[] = [];
    const throwables: Partial<Record<ThrowableKey, number>> = {};
    let weather: Extract<Beat, { t: 'weather' }>['state'] | null = null;
    let net: Extract<Beat, { t: 'net' }> | null = null;
    let respawn: Pt | null = null;
    const following: ClassId[] = [];
    /** Masts whose feed was already cut before the checkpoint. */
    const cut: string[] = [];
    for (let k = 0; k < to && k < this.beats.length; k++) {
      const b = this.beats[k];
      if (!evalCond(b.when, this.ctx())) continue;
      switch (b.t) {
        case 'spire': this.raiseMast(b); break;
        case 'obj': {
          const o = b.obj;
          if ('at' in o && o.at) {
            if (o.kind === 'interact' && o.at.k === 'spire' && o.at.id) { cut.push(o.at.id); break; }
            const p = this.resolve(o.at, false, marginFor(o));
            if ('point' in o && o.point) this.points.set(o.point, p);
            this.lastPoint = p;
          }
          break;
        }
        case 'jeep': {
          const p = b.at ? this.resolve(b.at, false) : { ...this.lastPoint };
          if (b.point) this.points.set(b.point, p);
          jeepPlaced = true;
          break;
        }
        case 'join': {
          const cap = this.chapter.maxCompanions;
          let added = 0;
          for (const id of b.who) {
            if (b.max !== undefined && added >= b.max) break;
            if (id === this.lead || this.squad[id] !== 'active' || following.includes(id)) continue;
            if (following.length >= cap) { if (!b.force) break; following.pop(); }
            following.push(id);
            added++;
          }
          break;
        }
        case 'leave':
          for (const id of b.who) { const at = following.indexOf(id); if (at >= 0) following.splice(at, 1); }
          break;
        case 'arsenal':
          for (const w of b.add) if (!weapons.includes(w)) weapons.push(w);
          for (const [kk, n] of Object.entries(b.throwables ?? {})) throwables[kk as ThrowableKey] = (throwables[kk as ThrowableKey] ?? 0) + (n ?? 0);
          break;
        case 'weather': weather = b.state; break;
        case 'net': net = b; break;
        case 'checkpoint':
          respawn = b.at ? this.points.get(b.at) ?? null : null;
          break;
        default: break;
      }
    }
    const h = this.host;
    // The masts you already cut stay dark on a resume.
    for (const id of cut) { const at = this.masts.get(id); if (at !== undefined && at >= 0) h.silenceSpire(at); }
    if (weather && this.launch.timeOfDay === 'auto') h.weather(weather);
    if (net && net.kind !== 'off') h.netEvent(net.kind, net.intensity ?? 0.8);
    if (weapons.length || Object.keys(throwables).length) h.grantArsenal(weapons, throwables);
    const at = respawn ?? this.lastPoint;
    const safe = h.outsideFields(at.x, at.z, 12);
    const spot = h.clearSpot(safe.x, safe.z, 0, 6);
    h.teleport(spot.x, spot.z, this.startHeading);
    if (jeepPlaced) {
      // Back on the road a few lengths ahead of you when there is one near.
      const road = h.road?.() ?? null;
      const n = road ? road.nearest(spot.x, spot.z) : null;
      if (road && n && n.dist < 80) {
        const q = road.pointAt(n.along + 12);
        h.placeJeep(q.x, q.z, q.heading);
      } else {
        const js = h.clearSpot(spot.x + Math.sin(this.startHeading + Math.PI / 2) * 9, spot.z + Math.cos(this.startHeading + Math.PI / 2) * 9, 0, 6);
        h.placeJeep(js.x, js.z, this.startHeading);
      }
    }
    const alive = following.filter((id) => this.squad[id] === 'active' && id !== this.lead);
    if (alive.length) h.squadJoin(alive, true);
    this.i = to - 1;
  }

  private join(who: ClassId[], max: number | undefined, force: boolean): void {
    const h = this.host;
    const following = h.squadFollowing();
    const cap = this.chapter.maxCompanions;
    const add: ClassId[] = [];
    for (const id of who) {
      if (max !== undefined && add.length >= max) break;
      if (id === this.lead || this.squad[id] !== 'active' || following.includes(id) || add.includes(id)) continue;
      if (following.length + add.length >= cap) {
        if (!force) break;
        const bump = following[following.length - 1];
        if (bump) { h.squadLeave([bump]); following.pop(); }
        else break;
      }
      add.push(id);
    }
    // Before the chapter's first objective the squad arrived with you.
    if (add.length) h.squadJoin(add, this.objKey === 0);
  }

  /** Anyone who stopped being active (injured, lost, sent away) leaves the field. */
  private dropUnavailableSquad(): void {
    const out = this.host.squadFollowing().filter((id) => this.squad[id] !== 'active');
    if (out.length) this.host.squadLeave(out);
  }

  // ── Anchors ───────────────────────────────────────────────────────────────
  private polar(base: Pt, d: number, bDeg: number): Pt {
    const a = this.startHeading - bDeg * DEG;
    return { x: base.x + Math.sin(a) * d, z: base.z + Math.cos(a) * d };
  }

  /**
   * Resolve an anchor to a ground point. Every objective point, checkpoint
   * and respawn lands OUTSIDE every live relay field by `margin` units past
   * the field line (an objective passes its ring radius + a step, so not even
   * the ring's edge reaches into a field). `margin < 0` = raw (mast sites).
   */
  private resolve(a: Anchor, snapClear: boolean, margin = 12): Pt {
    const h = this.host;
    let p: Pt;
    switch (a.k) {
      case 'start': p = this.polar(this.start, a.d, a.b); break;
      case 'from': p = this.polar(this.points.get(a.id) ?? this.lastPoint, a.d, a.b); break;
      case 'point': return { ...(this.points.get(a.id) ?? this.lastPoint) };
      case 'spire':
      case 'spireEdge': {
        const s = this.mastFor(a.id);
        if (s) {
          // 'spire' = the feed junction where the mast's power line crosses
          // the field line; 'spireEdge' = a scan / staging point past it.
          // Both on the player's side, both outside the field.
          const R = h.fieldRadius();
          const out = a.k === 'spire' ? R + FEED_CLEAR : R + Math.max(9, margin);
          const dx = h.player.x - s.x, dz = h.player.z - s.z;
          const len = Math.hypot(dx, dz) || 1;
          p = { x: s.x + (dx / len) * out, z: s.z + (dz / len) * out };
          if (a.k === 'spire') { this.spireIndex = s.index; this.feedMast = { x: s.x, z: s.z }; }
          const c = snapClear ? h.clearSpot(p.x, p.z, 0, 4) : p;
          return h.outsideFields(c.x, c.z, Math.max(a.k === 'spire' ? FEED_CLEAR - 1 : 9, margin));
        }
        p = a.k === 'spire' ? this.polar(this.lastPoint, a.d ?? 90, a.b ?? 0) : this.polar(this.lastPoint, 140, 0);
        break;
      }
      case 'jeep': { const j = h.jeep(); p = j ? { x: j.x, z: j.z } : { x: h.player.x, z: h.player.z }; break; }
      case 'site': {
        // App only offers sites well clear of every field.
        const s = h.siteNear(h.player.x, h.player.z);
        if (s) return margin < 0 ? { x: s.x, z: s.z } : h.outsideFields(s.x, s.z, margin);
        p = this.polar(this.lastPoint, a.d ?? 140, a.b ?? 0);
        break;
      }
      case 'here':
      default: {
        // Beside the player (for the Mule: off to the right, clear of trees).
        const hd = h.playerHeading();
        p = { x: h.player.x + Math.sin(hd - Math.PI / 2) * 9, z: h.player.z + Math.cos(hd - Math.PI / 2) * 9 };
        break;
      }
    }
    const c = snapClear ? h.clearSpot(p.x, p.z, 0, 8) : p;
    // Objective points, checkpoints and respawns never sit inside a relay field.
    return a.k === 'jeep' || margin < 0 ? c : h.outsideFields(c.x, c.z, margin);
  }

  /** A chapter's named mast (if still broadcasting), else the nearest live one. */
  private mastFor(id: string | undefined): { x: number; z: number; index: number } | null {
    const h = this.host;
    if (id) {
      const at = this.masts.get(id);
      const info = at !== undefined && at >= 0 ? h.spireInfo(at) : null;
      if (info && !info.silenced) return { x: info.x, z: info.z, index: at! };
    }
    return h.spireNear(h.player.x, h.player.z);
  }

  /** `{ t: 'spire' }`: put (or adopt) the chapter's mast. */
  private raiseMast(b: Extract<Beat, { t: 'spire' }>): void {
    const p = this.resolve(b.at, false, -1);
    this.masts.set(b.id, this.host.raiseSpire(p.x, p.z));
  }

  /** The chapter's masts by id → relay-network index. */
  private masts = new Map<string, number>();
  /** The mast whose feed the live interact objective cuts (cable prop). */
  private feedMast: Pt | null = null;
  private spireIndex = -1;
  private started = false;

  // ── Dialogue ──────────────────────────────────────────────────────────────
  private view(l: Line, cinematic: boolean): LineView | null {
    if (!evalCond(l.when, this.ctx())) return null;
    const sp = resolveSpeaker(l, this.ctx());
    if (!sp) return null;
    const text = this.say(l.text);
    let callsign: string, role: string, color: string;
    if (sp === 'ark') { callsign = 'ARK://'; role = 'Autonomous Reclamation Kernel'; color = '#ff4d5e'; }
    else if (sp === 'narrator') { callsign = ''; role = ''; color = '#e7efe9'; }
    else { const p = CAST[sp as ClassId]; callsign = p.callsign; role = p.role; color = p.color; }
    // How it's felt: the script's own mood (or the words'), then — in
    // gameplay — the speaker's state on top (bleeding out beats "calm").
    const base: Mood = l.mood ?? inferMood(text, sp);
    const live = cinematic ? null : this.host.moodOf?.(sp) ?? null;
    const mood = strongerMood(base, live);
    // The words are pushed when the feeling comes from the script or the
    // moment — not when it was only read from the words themselves.
    const said = l.mood || (live && mood === live) ? intensify(text, mood) : text;
    const plain = mood !== base ? { text: l.mood ? intensify(text, base) : text, mood: base } : undefined;
    return {
      key: this.lineKey++, speaker: sp, callsign, role, color, text: said,
      isLead: sp === this.lead, hold: lineHold(said, l.hold), cinematic, remote: !!(l.remote || l.teamTwo), mood, plain,
    };
  }

  /** Hand a line to the voice-over; its subtitle stays up until it is said. */
  private voice(v: LineView): void {
    const s = this.host.voiceLine?.(v) ?? 0;
    if (s > 0) v.hold = Math.max(v.hold, s + 0.3);
  }

  /**
   * A line's time is up once its hold ran out AND its voice finished — capped
   * a few seconds past the hold, so a speech engine that never reports the
   * end can't stall the story.
   */
  private lineOver(v: LineView, t: number): boolean {
    if (t < v.hold) return false;
    return !(t < v.hold + 4 && this.host.voiceBusy?.(v.key));
  }

  private queueRadio(l: Line): void {
    const v = this.view(l, false);
    if (!v) return;
    this.radio.push(v);
    this.host.voicePrefetch?.([v], true);
  }

  private tickRadio(rawDt: number): void {
    if (this.cut) return; // the cutscene owns the dialogue line while it runs
    if (this.radioCur) {
      this.radioT += rawDt;
      if (this.lineOver(this.radioCur, this.radioT)) {
        this.radioCur = null;
        this.host.ui.line(null);
      }
      return;
    }
    const next = this.radio.shift();
    if (!next) return;
    this.radioCur = next;
    this.radioT = 0;
    this.voice(next);
    this.host.ui.line(next);
    this.host.sound(next.speaker === 'ark' ? 'story_ark' : 'radio_in', next.speaker === 'ark' ? 0.55 : 0.45,
      next.speaker === 'ark' || next.speaker === 'narrator' ? 1 : CAST[next.speaker as ClassId]?.pitch ?? 1);
  }

  // ── Cutscenes ─────────────────────────────────────────────────────────────
  private startCut(shots: Shot[], lines: Line[], title: boolean): void {
    // A radio line in flight hands over to the cutscene.
    this.radioCur = null;
    this.host.ui.line(null);
    const views: LineView[] = [];
    for (const l of lines) { const v = this.view(l, true); if (v) views.push(v); }
    if (views.length) this.host.voicePrefetch?.(views, true);
    this.cut = {
      shots, lines: views, shotIdx: 0, shotT: 0, lineIdx: 0, lineT: 0,
      titleT: title ? 4.2 : 0, reveal: false, revealTarget: null, done: false, heading: this.host.playerHeading(),
      bOff: 0, hMul: 1,
    };
    this.frameShot();
    this.host.setCinematic(true);
    this.host.ui.letterbox(true);
    this.clearPrompt();
    if (title) {
      this.host.ui.title({ number: this.chapter.number, title: this.chapter.title, place: this.chapter.place, key: this.lineKey++ });
      this.host.sound('story_title', 0.8);
    } else {
      this.showCutLine();
    }
    this.poseCamera(0);
  }

  private startReveal(target: THREE.Vector3, dur: number, line?: Line): void {
    this.cut = {
      shots: [{ dur, from: { a: 'boss', d: 16, b: 35, h: 5, lookH: 5 }, to: { a: 'boss', d: 11, b: 10, h: 3.5, lookH: 6 } }],
      lines: [], shotIdx: 0, shotT: 0, lineIdx: 0, lineT: 0, titleT: 0, reveal: true, revealTarget: target.clone(), done: false,
      heading: this.host.playerHeading(), bOff: 0, hMul: 1,
    };
    this.frameShot();
    if (line) { const v = this.view(line, true); if (v) { v.hold = dur; this.cut.lines.push(v); } }
    this.host.setCinematic(true);
    this.host.setTimeScale(0.25);
    this.host.ui.letterbox(true);
    this.host.sound('boss_roar', 0.7, 0.9);
    this.showCutLine();
    this.poseCamera(0);
  }

  private showCutLine(): void {
    const c = this.cut;
    if (!c) return;
    const l = c.lines[c.lineIdx] ?? null;
    if (l) this.voice(l);
    this.host.ui.line(l);
    if (l) this.host.sound(l.speaker === 'ark' ? 'story_ark' : 'radio_in', 0.3,
      l.speaker === 'ark' || l.speaker === 'narrator' ? 1 : CAST[l.speaker as ClassId]?.pitch ?? 1);
  }

  private tickCut(rawDt: number): void {
    const c = this.cut!;
    if (c.titleT > 0) {
      c.titleT -= rawDt;
      if (c.titleT <= 0) { this.host.ui.title(null); this.showCutLine(); }
    } else if (c.lineIdx < c.lines.length) {
      c.lineT += rawDt;
      if (this.lineOver(c.lines[c.lineIdx], c.lineT)) { c.lineIdx++; c.lineT = 0; this.showCutLine(); }
    }
    // Shots
    const shot = c.shots[c.shotIdx];
    if (shot) {
      c.shotT += rawDt;
      if (c.shotT >= shot.dur && c.shotIdx < c.shots.length - 1) { c.shotIdx++; c.shotT = 0; this.frameShot(); }
    }
    const shotsDone = !shot || (c.shotIdx >= c.shots.length - 1 && c.shotT >= (c.shots[c.shotIdx]?.dur ?? 0));
    const linesDone = c.titleT <= 0 && c.lineIdx >= c.lines.length;
    this.poseCamera(shot ? Math.min(1, c.shotT / shot.dur) : 1);
    if (c.done || (shotsDone && linesDone)) this.endCut();
  }

  private endCut(): void {
    const wasReveal = this.cut?.reveal === true;
    this.cut = null;
    this.camFov = 0;
    this.host.ui.title(null);
    this.host.ui.line(null);
    this.host.ui.letterbox(false);
    this.host.setCinematic(false);
    if (wasReveal) { this.host.setTimeScale(1); return; } // a reveal sits inside a live objective
    this.nextBeat();
  }

  private anchorFrame(pose: CamPose, out: THREE.Vector3): number {
    // Returns the anchor's heading and writes its ground position into `out`.
    const h = this.host;
    const heading = this.cut ? this.cut.heading : h.playerHeading();
    if (pose.a === 'player') { out.set(h.player.x, 0, h.player.z); return heading; }
    if (pose.a === 'jeep') {
      const j = h.jeep();
      if (j) { out.set(j.x, 0, j.z); return j.heading; }
      out.set(h.player.x, 0, h.player.z); return heading;
    }
    if (pose.a === 'boss') {
      const t = this.cut?.revealTarget;
      if (t) {
        out.set(t.x, 0, t.z);
        return Math.atan2(h.player.x - t.x, h.player.z - t.z);
      }
    }
    if (pose.a === 'start') { out.set(this.start.x, 0, this.start.z); return this.startHeading; }
    let p: Pt | null = null;
    if (pose.a === 'objective') p = this.obj?.point ?? this.lastPoint;
    else if (pose.a.startsWith('point:')) p = this.points.get(pose.a.slice(6)) ?? this.lastPoint;
    if (p) {
      out.set(p.x, 0, p.z);
      return Math.atan2(h.player.x - p.x, h.player.z - p.z);
    }
    out.set(h.player.x, 0, h.player.z);
    return heading;
  }

  private posePoint(pose: CamPose, pos: THREE.Vector3, look: THREE.Vector3, bOff = 0, hMul = 1): void {
    let heading = this.anchorFrame(pose, look);
    const g = this.host.groundY(look.x, look.z);
    const ax = look.x, az = look.z;
    let lookGround = g;
    if (pose.look) {
      // Orbit `a`, look at `look`: bearing 0 faces the target, 180 is behind.
      this.anchorFrame({ a: pose.look, d: 0, b: 0, h: 0 }, this._lt);
      heading = Math.atan2(this._lt.x - ax, this._lt.z - az);
      lookGround = this.host.groundY(this._lt.x, this._lt.z);
      look.set(this._lt.x, 0, this._lt.z);
    }
    const a = heading - (pose.b + bOff) * DEG;
    pos.set(ax + Math.sin(a) * pose.d, 0, az + Math.cos(a) * pose.d);
    const camGround = this.host.groundY(pos.x, pos.z);
    pos.y = Math.max(camGround + 1.4, g + pose.h * hMul);
    look.y = lookGround + (pose.lookH ?? 4);
  }
  private _lt = new THREE.Vector3();

  /** The camera + look point of `shot` at progress t (0..1) under a framing fix. */
  private evalShot(shot: Shot, t: number, bOff: number, hMul: number, pos: THREE.Vector3, look: THREE.Vector3): void {
    this.posePoint(shot.from, this._a, this._la, bOff, hMul);
    if (shot.to) {
      this.posePoint(shot.to, this._b, this._lb, bOff, hMul);
      const k = easeInOut(t);
      pos.copy(this._a).lerp(this._b, k);
      look.copy(this._la).lerp(this._lb, k);
    } else {
      pos.copy(this._a);
      look.copy(this._la);
    }
  }

  /**
   * Keep the lens out of the trees: score the shot's start, middle and end
   * for scenery between camera and subject, and if the authored framing is
   * blocked take the nearest clean variant (a lower camera, then a swing round
   * the subject). Runs once per shot, never per frame.
   */
  private frameShot(): void {
    const c = this.cut;
    if (!c) return;
    c.bOff = 0;
    c.hMul = 1;
    const shot = c.shots[c.shotIdx];
    const block = this.host.camBlock?.bind(this.host);
    if (!shot || !block) return;
    let best = Infinity;
    for (const [off, hm] of FRAMINGS) {
      let s = 0;
      for (const t of SHOT_SAMPLES) {
        this.evalShot(shot, t, off, hm, this._fp, this._fl);
        s += block(this._fp.x, this._fp.y, this._fp.z, this._fl.x, this._fl.y, this._fl.z);
        if (s >= best) break;
      }
      if (s < best) { best = s; c.bOff = off; c.hMul = hm; }
      if (best === 0) break;
    }
  }
  private _fp = new THREE.Vector3();
  private _fl = new THREE.Vector3();

  private poseCamera(t: number): void {
    const c = this.cut;
    if (!c) return;
    const shot = c.shots[c.shotIdx];
    if (!shot) return;
    this.evalShot(shot, t, c.bOff, c.hMul, this.camPos, this.camLook);
    this.camFov = shot.fov ?? 52;
  }

  private revealTarget(kind: 'boss' | 'objective' | 'jeep'): THREE.Vector3 | null {
    if (kind === 'jeep') { const j = this.host.jeep(); return j ? new THREE.Vector3(j.x, 0, j.z) : null; }
    if (kind === 'objective') { const p = this.obj?.point; return p ? new THREE.Vector3(p.x, 0, p.z) : null; }
    const b = this.obj?.bosses.find((e) => !e.dead);
    return b ? b.mesh.position.clone() : null;
  }

  // ── Choices ───────────────────────────────────────────────────────────────
  private openChoice(b: Extract<Beat, { t: 'choice' }>): boolean {
    const ctx = this.ctx();
    // The decision is the player's: it is put to them by a squadmate, never by
    // their own Warden.
    const asker = resolveAsker(b.who, ctx);
    const persona = asker && asker !== 'ark' ? CAST[asker] : null;
    let team: ChoiceView['team'];
    let options: ChoiceOption[] = [];
    if (b.team) {
      const members = (Object.keys(this.squad) as ClassId[]).filter((id) => id !== this.lead && this.squad[id] === 'active');
      if (members.length === 0) return false; // nobody to split — the squad stays together
      const pick = Math.min(b.team.pick, Math.max(0, members.length - 1));
      team = { pick, members };
    } else {
      options = b.options.filter((o) => evalCond(o.when, ctx));
      if (options.length === 0) return false;
    }
    this.choiceOpen = { beat: b, options };
    this.clearPrompt();
    this.host.setFrozen(true);
    this.host.sound('story_choice', 0.6, 0.8);
    this.host.ui.choice({
      key: this.lineKey++, id: b.id,
      prompt: this.say(b.prompt),
      speaker: asker, callsign: asker === 'ark' ? 'ARK://' : persona?.callsign ?? '',
      color: asker === 'ark' ? '#ff4d5e' : persona?.color ?? '#2ee8b4',
      options: options.map((o) => ({ id: o.id, label: this.say(o.label), detail: this.say(o.detail) })),
      team,
    });
    return true;
  }

  // ── Objectives ────────────────────────────────────────────────────────────
  private startObjective(o: Objective): void {
    const run: ObjRun = {
      obj: o, t: 0, point: null, wave: 0, toSpawn: 0, waveTotal: 0, spawnT: 0, gapT: 0, progress: 0,
      items: [], taken: [], bosses: [], revealed: false, done: false, base: 0,
    };
    this.spireIndex = -1;
    this.feedMast = null;
    this.host.lootWindow();
    this.escalate(o);
    this.tallyAtStart = this.host.tally?.() ?? null;
    this.live.bonusText = '';
    this.live.bonusState = 0;
    this.bonusT = 0;
    this.syncs = 0;
    this.syncOpen = 0;
    this.syncFlash = 0;
    this.syncT = 3 + Math.random() * 2;
    this.heldPrev = false;
    if (o.kind === 'hijack') { run.base = this.host.hijacks(); this.host.ensureKit('hijack'); }
    if (o.kind === 'hack') { run.base = this.host.hacks(); this.host.ensureKit('hack'); }
    if ('at' in o && o.at) {
      run.point = this.resolve(o.at, o.kind !== 'hold', marginFor(o));
      if ('point' in o && o.point) this.points.set(o.point, run.point);
      this.lastPoint = run.point;
    }
    const trickle = 'trickle' in o ? o.trickle ?? null : o.kind === 'boss' ? o.adds ?? null : null;
    this.trickle = trickle ? this.scaleTrickle(trickle) : null;
    this.trickleT = this.trickle ? this.trickle.every * 0.5 : 0;
    const h = this.host;
    switch (o.kind) {
      case 'assault':
        this.startWave(run);
        break;
      case 'collect':
        run.items = o.items.map((a) => this.resolve(a, true, 10));
        run.taken = run.items.map(() => false);
        h.props.items(run.items);
        break;
      case 'boss': {
        const hd = h.playerHeading();
        const d = o.boss.dist ?? 45;
        const c = h.clearSpot(h.player.x + Math.sin(hd) * d, h.player.z + Math.cos(hd) * d, 0, 10);
        // Never stage a boss fight inside a relay field.
        const spot = h.outsideFields(c.x, c.z, 14);
        run.point = spot;
        run.bosses = h.spawnBoss(this.bossSpec(o.boss), spot.x, spot.z);
        if (run.bosses.length === 0) { run.done = true; break; }
        if (o.reveal) {
          run.revealed = true;
          this.obj = run;
          this.startReveal(run.bosses[0].mesh.position, 2.8, o.reveal);
        }
        break;
      }
      default: break;
    }
    if (run.point && o.kind !== 'boss' && o.kind !== 'assault' && o.kind !== 'survive') {
      h.props.beacon(run.point.x, run.point.z, BEACON_COLOR[o.kind], 'radius' in o && o.radius ? o.radius : o.kind === 'interact' ? 6 : 16);
    }
    if (o.kind === 'interact' && this.spireIndex >= 0) {
      this.host.dampSpire(this.spireIndex, true);
      // resolve() set the mast (TS can't see through the call).
      const mast = this.feedMast as Pt | null;
      if (run.point && mast) h.props.feed(run.point.x, run.point.z, mast.x, mast.z, BEACON_COLOR.interact);
    }
    // Every interact objective is worked at a real field terminal: its door
    // faces the way the player came (or the mast whose feed it cuts).
    if (o.kind === 'interact' && run.point) {
      const mast = this.feedMast as Pt | null;
      const face = mast
        ? Math.atan2(run.point.x - mast.x, run.point.z - mast.z)
        : Math.atan2(h.player.x - run.point.x, h.player.z - run.point.z);
      h.props.terminal(run.point.x, run.point.z, face);
    }
    this.obj = run;
    this.objKey++;
    const pt = run.point;
    h.ui.objective({
      key: this.objKey, label: this.say(o.label), kind: o.kind, chapter: `Chapter ${this.chapter.number} · ${this.chapter.title}`,
      meters: pt && o.kind !== 'boss' ? Math.round(Math.hypot(h.player.x - pt.x, h.player.z - pt.z) * 0.5) : null,
      seconds: 'seconds' in o ? o.seconds : null,
      count: o.kind === 'collect' ? run.items.length : o.kind === 'hijack' || o.kind === 'hack' ? o.count : o.kind === 'assault' ? o.waves.length : null,
      color: BEACON_COLOR[o.kind],
      ...this.objectiveStep(),
      bonus: o.bonus ? this.say(o.bonus.label) : null,
    });
    h.sound('story_objective', 0.5);
    this.live.hint = '';
    this.updateLive(run);
  }

  private startWave(run: ObjRun): void {
    const o = run.obj as Extract<Objective, { kind: 'assault' }>;
    const w = o.waves[run.wave];
    if (!w) return;
    run.toSpawn = run.waveTotal = Math.max(1, Math.round(w.count * this.esc.count));
    run.spawnT = 0;
    this.host.setThreat(this.threat + run.wave);
    if (w.elite) {
      const hd = this.host.playerHeading();
      const spot = this.host.clearSpot(this.host.player.x + Math.sin(hd) * 48, this.host.player.z + Math.cos(hd) * 48, 0, 10);
      run.bosses.push(...this.host.spawnBoss(this.bossSpec(w.elite), spot.x, spot.z));
    }
  }

  // ── Escalation + ARK's grades ─────────────────────────────────────────────
  /**
   * Read the campaign's escalation curve for this objective (how far into the
   * campaign, the chosen difficulty, and — on Adaptive — how the player is
   * doing) and hand it to App. A new tier gets ARK's announcement.
   */
  private escalate(o: Objective): void {
    const { step, steps } = this.objectiveStep();
    const frac = steps > 1 ? (step - 1) / (steps - 1) : 0;
    const live = this.host.adaptiveSkill?.() ?? 0.5;
    this.esc = escalation(this.launch.difficulty, this.launch.chapterIndex, frac, live * 0.6 + this.form * 0.4);
    this.host.setEscalation?.(this.esc);
    // Never over a boss's own reveal line: the rise waits for the next objective.
    if (this.esc.tier > this.escTier && !(o.kind === 'boss' && o.reveal)) {
      this.escTier = this.esc.tier;
      const text = tierLine(this.esc.tier);
      if (text) this.queueRadio({ who: 'ark', text });
    }
  }

  /** A script trickle at the current escalation: bigger batches, a higher cap, shorter gaps. */
  private scaleTrickle(t: Trickle): Trickle {
    const e = this.esc;
    const batch = Math.max(1, Math.round(t.batch * e.count));
    return { ...t, batch, cap: Math.max(batch, Math.round(t.cap * e.count)), every: Math.max(2, t.every * e.cadence) };
  }

  /**
   * ARK grades the objective that just ended. The verdict always feeds the
   * player's form (Adaptive's curve); it's only SAID when it can't trample
   * the script — nothing scripted for ARK, no cutscene, choice or ending
   * before the next objective — at most three times a chapter, spaced out.
   */
  private grade(run: ObjRun, t: ArkTally | null): ArkVerdict | null {
    this.tallyAtStart = null;
    if (!t) return null;
    const o = run.obj;
    const v = gradeObjective(t, o.kind === 'boss', o.kind === 'hijack' || o.kind === 'hack');
    if (!v) return null;
    this.form = this.form * 0.55 + VERDICT_SCORE[v] * 0.45;
    if (this.verdicts >= 3 || this.clock - this.lastVerdictT < (v === 'adequate' ? 150 : 60)) return v;
    if (!this.quietAhead()) return v;
    this.verdicts++;
    this.lastVerdictT = this.clock;
    this.queueRadio({ who: 'ark', text: verdictLine(v, this.launch.chapterIndex + this.verdicts) });
    return v;
  }

  /** What happened since the live objective began (null without a tally). */
  private tallyDiff(): ArkTally | null {
    const start = this.tallyAtStart;
    const now = start ? this.host.tally?.() : undefined;
    if (!start || !now) return null;
    return {
      hurt: now.hurt - start.hurt, kills: now.kills - start.kills, downs: now.downs - start.downs,
      rams: now.rams - start.rams, turned: now.turned - start.turned, charged: now.charged - start.charged,
    };
  }

  /** The bonus's count so far (counting kinds) — or −1 for the kinds settled at the end. */
  private bonusCount(kind: NonNullable<Objective['bonus']>['kind'], d: ArkTally): number {
    switch (kind) {
      case 'rams': return d.rams;
      case 'turned': return d.turned;
      case 'charged': return d.charged;
      case 'sync': return this.syncs;
      default: return -1;
    }
  }

  /** Live bonus readout (4× a second): counts tick up, a broken condition fails early. */
  private tickBonus(run: ObjRun): void {
    const b = run.obj.bonus;
    if (!b || this.live.bonusState !== 0) return;
    const d = this.tallyDiff();
    if (!d) return;
    const n = b.n ?? 1;
    const got = this.bonusCount(b.kind, d);
    if (got >= 0) {
      this.live.bonusText = `${Math.min(got, n)} / ${n}`;
      if (got >= n) this.bonusMet(b);
      return;
    }
    let failed = false;
    if (b.kind === 'nodowns') { failed = d.downs > 0; this.live.bonusText = ''; }
    else if (b.kind === 'unhurt') { failed = d.hurt >= n; this.live.bonusText = failed ? '' : `${Math.max(0, Math.round(n - d.hurt))} HP to spare`; }
    else if (b.kind === 'fast') { const left = n - run.t; failed = left <= 0; this.live.bonusText = failed ? '' : `${Math.ceil(left)}s`; }
    if (failed) { this.live.bonusState = -1; this.live.bonusText = 'Missed'; }
  }

  /** The objective ended: settle its bonus (end-measured kinds pass here). */
  private settleBonus(run: ObjRun, d: ArkTally | null): { label: string; done: boolean } | null {
    const b = run.obj.bonus;
    if (!b) return null;
    if (this.live.bonusState === 0 && d) {
      const got = this.bonusCount(b.kind, d);
      const n = b.n ?? 1;
      const ok = got >= 0 ? got >= n
        : b.kind === 'nodowns' ? d.downs === 0
          : b.kind === 'unhurt' ? d.hurt < n
            : run.t <= n;
      if (ok) this.bonusMet(b);
      else this.live.bonusState = -1;
    }
    return { label: this.say(b.label), done: this.live.bonusState === 1 };
  }

  private bonusMet(b: NonNullable<Objective['bonus']>): void {
    const h = this.host;
    this.live.bonusState = 1;
    this.live.bonusText = 'Done';
    h.ui.toast('Bonus complete', this.say(b.label), '#fbbf24', 'item');
    h.sound('story_bonus', 0.7);
    switch (b.reward) {
      case undefined: break;
      case 'heal': h.heal(); break;
      case 'supply': h.supply(); break;
      default: h.airdrop(b.reward); break;
    }
  }

  /** The beats up to the next objective hold no cutscene, choice, ending or scripted ARK line. */
  private quietAhead(): boolean {
    const ctx = this.ctx();
    const isArk = (l: Line) => l.who === 'ark' || (Array.isArray(l.who) && l.who[0] === 'ark');
    for (let k = this.i + 1; k < this.beats.length; k++) {
      const b = this.beats[k];
      if (!evalCond(b.when, ctx)) continue;
      if (b.t === 'obj') return !(b.obj.kind === 'boss' && b.obj.reveal && isArk(b.obj.reveal));
      if (b.t === 'cut' || b.t === 'choice' || b.t === 'end' || b.t === 'reveal') return false;
      if (b.t === 'radio' && b.lines.some(isArk)) return false;
    }
    return false;
  }

  // ── Quiet-moment chatter ────────────────────────────────────────────────
  /** Exchanges already played (an unvoiceable one waits for a later lull). */
  private chatterPlayed: boolean[] = [];
  private chatterAt = 0;
  private calmT = 0;
  /** The rest of the exchange in progress. */
  private chatterQ: Line[] = [];
  private chatterPrev: Speaker | null = null;

  private tickChatter(dt: number, run: ObjRun): void {
    const lines = this.chapter.chatter;
    if (!lines) return;
    const h = this.host;
    const radioBusy = this.radioCur !== null || this.radio.length > 0;
    if (this.chatterQ.length) {
      // A fight breaks out mid-conversation: the rest of it can wait forever.
      if (h.hostileWithin(30)) { this.chatterQ.length = 0; return; }
      if (radioBusy) { this.calmT = 0; return; }
      this.calmT += dt;
      if (this.calmT < 0.5) return;
      this.calmT = 0;
      this.sayChatter(this.chatterQ.shift()!);
      return;
    }
    if (this.chatterAt >= lines.length) return;
    const k = run.obj.kind;
    const quiet = k !== 'boss' && k !== 'assault' && k !== 'survive' && k !== 'escape' && !radioBusy && !h.hostileWithin(35);
    if (!quiet) { this.calmT = 0; return; }
    this.calmT += dt;
    if (this.calmT < 12) return;
    this.calmT = 0;
    // Squad talk needs a squad: nobody beside you, nobody talks.
    if (h.squadFollowing().length === 0) return;
    for (let e = 0; e < lines.length; e++) {
      if (this.chatterPlayed[e]) continue;
      const ex = lines[e];
      this.chatterPrev = null;
      if (ex.length && this.sayChatter(ex[0])) {
        this.chatterPlayed[e] = true;
        this.chatterAt++;
        this.chatterQ = ex.slice(1);
        this.prefetchChatter(this.chatterQ);
        break;
      }
    }
  }

  /**
   * The rest of an exchange, voiced ahead by whoever would most likely say
   * each line (the same filter sayChatter uses, alternating speakers).
   */
  private prefetchChatter(lines: readonly Line[]): void {
    if (!this.host.voicePrefetch) return;
    const near = this.host.squadFollowing();
    let prev: Speaker | null = this.chatterPrev;
    const out: LineView[] = [];
    for (const l of lines) {
      const list = Array.isArray(l.who) ? l.who : [l.who];
      const own = list[0] === this.lead;
      const who = list.filter((w) => (w === 'lead' || (w === this.lead && own) || near.includes(w as ClassId)) && w !== prev);
      if (!who.length) continue;
      const v = this.view({ ...l, who }, false);
      if (!v) continue;
      this.lineKey--; // a preview, not a shown line
      prev = v.speaker;
      out.push(v);
    }
    if (out.length) this.host.voicePrefetch(out, false);
  }

  /**
   * Voice one chatter line — only by the player or a squadmate actually
   * beside them, never by the previous line's speaker.
   */
  private sayChatter(l: Line): boolean {
    const list = Array.isArray(l.who) ? l.who : [l.who];
    const near = this.host.squadFollowing();
    const prev = this.chatterPrev;
    // The player keeps only lines they OWN (listed first, or 'lead') — filtering
    // must never promote them to the front of someone else's line.
    const own = list[0] === this.lead;
    const who = list.filter((w) => (w === 'lead' || (w === this.lead && own) || near.includes(w as ClassId))
      && w !== prev && !(w === 'lead' && prev === this.lead));
    if (!who.length) return false;
    const v = this.view({ ...l, who }, false);
    if (!v) return false;
    this.chatterPrev = v.speaker;
    this.radio.push(v);
    this.host.voicePrefetch?.([v], true);
    return true;
  }

  private tickObjective(dt: number): void {
    const run = this.obj;
    if (!run) return;
    const o = run.obj;
    const h = this.host;
    run.t += dt;
    this.tickChatter(dt, run);
    const px = h.player.x, pz = h.player.z;
    const distTo = (p: Pt | null) => (p ? Math.hypot(px - p.x, pz - p.z) : Infinity);
    this.tickTrickle(dt, run);

    switch (o.kind) {
      case 'reach': {
        if (distTo(run.point) <= (o.radius ?? 14)) run.done = true;
        break;
      }
      case 'drive': {
        const j = h.jeep();
        const r = o.radius ?? 24;
        const jd = j && run.point ? Math.hypot(j.x - run.point.x, j.z - run.point.z) : Infinity;
        if (jd <= r && (h.inJeep() || distTo(run.point) <= r)) run.done = true;
        this.live.hint = h.inJeep() ? '' : j ? 'Get in the Mule' : '';
        break;
      }
      case 'assault': {
        const w = o.waves[run.wave];
        if (!w) { run.done = true; break; }
        if (run.gapT > 0) {
          run.gapT -= dt;
          if (run.gapT <= 0) this.startWave(run);
          break;
        }
        if (run.toSpawn > 0) {
          run.spawnT -= dt;
          if (run.spawnT <= 0) {
            const opening = run.toSpawn === run.waveTotal;
            const n = Math.min(run.toSpawn, opening ? Math.max(3, Math.ceil(run.waveTotal * 0.5)) : 2 + Math.floor(Math.random() * 2));
            const got = h.spawn(n, w.mix, w.dist ?? [40, 62], this.bearingFor(w.from ?? 'around', run), Math.PI * 2);
            run.toSpawn -= got > 0 ? got : 0;
            // The pool may refuse (cap); retry shortly rather than stall.
            run.spawnT = got > 0 ? 2.6 : 1.0;
            if (got === 0 && h.hostiles() === 0) run.toSpawn = Math.max(0, run.toSpawn - n);
          }
        } else if (h.hostiles() === 0 && run.bosses.every((b) => b.dead)) {
          run.wave++;
          run.bosses = [];
          if (run.wave >= o.waves.length) { run.done = true; break; }
          run.gapT = o.gap ?? 4;
          h.ui.toast('Wave cleared', `${run.wave} / ${o.waves.length}`, '#ff5a5f', 'wave');
          h.sound('waveComplete', 0.55);
        }
        break;
      }
      case 'hold': {
        const inside = distTo(run.point) <= o.radius * 1.12;
        if (inside) run.progress += dt;
        this.live.hint = inside ? '' : 'Get back to the area!';
        if (run.progress >= o.seconds) run.done = true;
        break;
      }
      case 'interact': {
        const near = distTo(run.point) <= 7.5;
        const held = near && h.interactHeld() && !h.inJeep();
        if (held) {
          run.progress += dt;
          if (Math.floor(run.progress * 3) !== Math.floor((run.progress - dt) * 3)) h.sound('story_tick', 0.25, 0.8 + (run.progress / o.seconds) * 0.6);
        }
        // SPLICE SYNC — on the longer jobs the line throws a signal spike every
        // few seconds of work: let go and press again inside the window to lock
        // it for a chunk of progress. Purely a bonus: ignore it and the job just
        // runs at its normal speed.
        if (o.seconds >= 12) {
          if (this.syncOpen > 0) {
            this.syncOpen -= dt;
            if (held && !this.heldPrev) {
              this.syncOpen = 0;
              this.syncs++;
              this.syncFlash = 1;
              run.progress = Math.min(o.seconds, run.progress + o.seconds * SYNC_GAIN);
              h.sound('story_sync', 0.75);
            }
          } else if (held && run.progress < o.seconds * 0.92) {
            this.syncT -= dt;
            if (this.syncT <= 0) {
              this.syncOpen = SYNC_WINDOW;
              this.syncT = 4.2 + Math.random() * 2.6;
              h.sound('story_spike', 0.6);
            }
          }
        }
        if (this.syncFlash > 0) this.syncFlash = Math.max(0, this.syncFlash - dt * 1.6);
        this.heldPrev = held;
        const text = !near ? null
          : this.syncOpen > 0 ? `Signal spike — tap ${h.interactLabel()} again!`
            : this.syncFlash > 0.45 ? 'Sync locked!'
              : this.say(o.prompt);
        if (text !== this.promptShown) { this.promptShown = text; h.ui.prompt(text); }
        h.props.terminalState(Math.min(1, run.progress / o.seconds), this.syncOpen > 0, this.syncFlash);
        this.live.hint = near ? '' : 'Get to the marker';
        if (run.progress >= o.seconds) run.done = true;
        break;
      }
      case 'collect': {
        for (let k = 0; k < run.items.length; k++) {
          if (run.taken[k]) continue;
          if (distTo(run.items[k]) <= 5) {
            run.taken[k] = true;
            h.props.takeItem(k);
            h.sound('powerUp', 0.7, 1.2);
            h.ui.toast(o.item, `${run.taken.filter(Boolean).length} / ${run.items.length}`, '#fbbf24', 'item');
          }
        }
        if (run.taken.every(Boolean)) run.done = true;
        break;
      }
      case 'boss': {
        if (run.bosses.length > 0 && run.bosses.every((b) => b.dead || b.health <= 0)) run.done = true;
        break;
      }
      case 'survive': {
        run.progress += dt;
        if (run.progress >= o.seconds) run.done = true;
        break;
      }
      case 'hijack':
      case 'hack': {
        run.progress = (o.kind === 'hijack' ? h.hijacks() : h.hacks()) - run.base;
        if (run.progress >= o.count) run.done = true;
        // Never a dead end: top the kit back up every 20 s while it's open.
        run.spawnT -= dt;
        if (run.spawnT <= 0) { run.spawnT = 20; h.ensureKit(o.kind); }
        this.live.hint = o.kind === 'hijack' ? 'Pick the Hijack spike, throw it at a robot' : 'Fire a Subverter chip at a robot';
        break;
      }
      case 'escape': {
        run.progress += dt;
        if (distTo(run.point) <= (o.radius ?? 26)) { run.done = true; break; }
        if (run.progress >= o.seconds) {
          this.failed = true;
          this.clearObjective();
          h.fail('You didn’t get clear in time.');
          return;
        }
        break;
      }
    }

    this.updateLive(run);
    this.bonusT -= dt;
    if (this.bonusT <= 0) { this.bonusT = 0.25; this.tickBonus(run); }
    if (run.done) this.completeObjective();
  }

  private bearingFor(mode: 'around' | 'ahead' | 'behind' | 'objective', run: ObjRun | null): number | null {
    const h = this.host;
    const p = run?.point ?? null;
    // Spawner bearing convention: position = (cos a, sin a) · dist.
    let hd = h.playerHeading();
    if (p && (mode === 'ahead' || mode === 'objective')) hd = Math.atan2(p.x - h.player.x, p.z - h.player.z);
    if (h.inJeep()) { const j = h.jeep(); if (j && mode === 'ahead' && !p) hd = j.heading; }
    switch (mode) {
      case 'ahead':
      case 'objective': return Math.atan2(Math.cos(hd), Math.sin(hd));
      case 'behind': return Math.atan2(-Math.cos(hd), -Math.sin(hd));
      default: return null;
    }
  }

  private tickTrickle(dt: number, run: ObjRun): void {
    const t = this.trickle;
    if (!t) return;
    this.trickleT -= dt;
    if (this.trickleT > 0) return;
    this.trickleT = t.every * (0.8 + Math.random() * 0.4);
    if (this.host.hostiles() >= t.cap) return;
    const mode = t.from ?? 'around';
    const bearing = this.bearingFor(mode, run);
    const spread = bearing === null ? Math.PI * 2 : 1.2;
    this.host.spawn(Math.min(t.batch, t.cap - this.host.hostiles()), t.mix, t.dist ?? [42, 66], bearing, spread);
  }

  private updateLive(run: ObjRun): void {
    const o = run.obj;
    const live = this.live;
    const p = run.point;
    live.progressShown = false;
    switch (o.kind) {
      case 'reach':
      case 'drive':
      case 'escape': {
        const d = p ? Math.hypot(this.host.player.x - p.x, this.host.player.z - p.z) : 0;
        if (o.kind === 'escape') {
          const left = Math.max(0, o.seconds - run.progress);
          live.progressText = `${left.toFixed(1)}s`;
          live.progressFrac = left / o.seconds;
          live.progressShown = true;
        } else {
          live.progressText = `${Math.round(d * 0.5)} m`;
          live.progressFrac = 0;
        }
        break;
      }
      case 'assault': {
        const left = this.host.hostiles() + Math.max(0, run.toSpawn);
        live.progressText = run.gapT > 0 ? `Next wave in ${Math.ceil(run.gapT)}` : `Wave ${Math.min(run.wave + 1, o.waves.length)} / ${o.waves.length} · ${left} left`;
        live.progressFrac = run.wave / o.waves.length;
        live.progressShown = true;
        break;
      }
      case 'hold':
      case 'interact':
      case 'survive': {
        const total = o.seconds;
        live.progressFrac = Math.min(1, run.progress / total);
        live.progressText = o.kind === 'interact'
          ? `${Math.round(live.progressFrac * 100)}%`
          : `${Math.max(0, Math.ceil(total - run.progress))}s`;
        live.progressShown = true;
        break;
      }
      case 'hijack':
      case 'hack': {
        const got = Math.min(o.count, run.progress);
        live.progressText = `${got} / ${o.count}`;
        live.progressFrac = got / o.count;
        live.progressShown = true;
        break;
      }
      case 'collect': {
        const got = run.taken.filter(Boolean).length;
        live.progressText = `${got} / ${run.items.length}`;
        live.progressFrac = got / run.items.length;
        live.progressShown = true;
        break;
      }
      case 'boss': {
        const alive = run.bosses.filter((b) => !b.dead && b.health > 0).length;
        live.progressText = run.bosses.length > 1 ? `${run.bosses.length - alive} / ${run.bosses.length}` : '';
        live.progressFrac = 0;
        break;
      }
    }
    // Waypoint: the objective point, or the nearest untaken item.
    let wp: Pt | null = null;
    let label = '';
    if (o.kind === 'collect') {
      let best = Infinity;
      for (let k = 0; k < run.items.length; k++) {
        if (run.taken[k]) continue;
        const it = run.items[k];
        const d = Math.hypot(this.host.player.x - it.x, this.host.player.z - it.z);
        if (d < best) { best = d; wp = it; }
      }
      label = o.item;
    } else if (o.kind === 'boss') {
      const b = run.bosses.find((e) => !e.dead);
      if (b) { wp = { x: b.mesh.position.x, z: b.mesh.position.z }; label = this.say(o.boss.name); }
    } else if (o.kind === 'drive' && !this.host.inJeep()) {
      const j = this.host.jeep();
      if (j) { wp = { x: j.x, z: j.z }; label = 'The Mule'; }
    } else if (p && o.kind !== 'assault' && o.kind !== 'survive') {
      wp = p;
      label = o.kind === 'interact' ? 'Interact' : o.kind === 'hold' ? 'Hold' : '';
    }
    if (wp) {
      const y = this.host.groundY(wp.x, wp.z) + 6;
      if (!live.waypoint) live.waypoint = { x: wp.x, y, z: wp.z, label };
      else { live.waypoint.x = wp.x; live.waypoint.y = y; live.waypoint.z = wp.z; live.waypoint.label = label; }
    } else {
      live.waypoint = null;
    }
  }

  private completeObjective(): void {
    const run = this.obj;
    if (!run) return;
    // A finished feed cut takes its mast down for good.
    if (run.obj.kind === 'interact' && this.spireIndex >= 0) { this.host.silenceSpire(this.spireIndex); this.spireIndex = -1; }
    this.host.ui.toast('Objective complete', this.say(run.obj.label), OBJECTIVE_ACCENT, 'objective');
    this.host.sound('story_complete', 0.7);
    const diff = this.tallyDiff();
    const bonus = this.settleBonus(run, diff);
    const verdict = this.grade(run, diff);
    this.report.push({ label: this.say(run.obj.label), verdict, bonus });
    this.clearObjective();
    this.settlePending = true;
    this.nextBeat();
  }

  private clearObjective(): void {
    this.obj = null;
    this.trickle = null;
    this.live.waypoint = null;
    this.live.progressShown = false;
    this.live.hint = '';
    this.host.props.clearBeacon();
    this.host.props.clearItems();
    this.host.props.clearFeed();
    this.host.props.clearTerminal();
    // An abandoned cut gives the mast its field back.
    if (this.spireIndex >= 0) { this.host.dampSpire(this.spireIndex, false); this.spireIndex = -1; }
    this.feedMast = null;
    this.clearPrompt();
    this.host.ui.objective(null);
  }

  private clearPrompt(): void {
    if (this.promptShown !== null) { this.promptShown = null; this.host.ui.prompt(null); }
  }

  /** DEV harness: what is running right now. */
  debugState(): { chapter: number; lead: ClassId; beat: number; type: string; objective: string | null; cut: boolean; choice: string | null; finished: boolean; flags: Flags; squad: Squad } {
    const b = this.beats[this.i];
    return {
      chapter: this.chapter.number, lead: this.lead, beat: this.i, type: b?.t ?? 'none', objective: this.obj ? this.obj.obj.label : null,
      cut: this.cut !== null, choice: this.choiceOpen ? this.choiceOpen.beat.id : null,
      finished: this.finished, flags: { ...this.flags }, squad: { ...this.squad },
    };
  }

  /**
   * "Objective 3 of 8": counts the chapter's objective beats on the route the
   * flags take right now (a later choice can add or drop a branch, so the
   * total is re-read at every objective rather than fixed up front).
   */
  private objectiveStep(): { step: number; steps: number } {
    const ctx = this.ctx();
    let step = 0, steps = 0;
    for (let k = 0; k < this.beats.length; k++) {
      const b = this.beats[k];
      if (b.t !== 'obj') continue;
      if (k === this.i) { steps++; step = steps; continue; } // the live one always counts
      if (evalCond(b.when, ctx)) steps++;
    }
    return { step: Math.max(1, step), steps: Math.max(step, steps) };
  }

  /** DEV harness: stop the live objective's trickle (a guaranteed lull). */
  debugQuiet(): void { this.trickle = null; }

  /** DEV harness: the live objective's point + completion radius (null = none). */
  debugPoint(): { kind: string; x: number; z: number; r: number } | null {
    const run = this.obj;
    if (!run || !run.point) return null;
    const o = run.obj;
    const r = o.kind === 'reach' ? o.radius ?? 14 : o.kind === 'drive' ? o.radius ?? 24 : o.kind === 'escape' ? o.radius ?? 26
      : o.kind === 'hold' ? o.radius * 1.12 : o.kind === 'interact' ? 7.5 : 0;
    return { kind: o.kind, x: run.point.x, z: run.point.z, r };
  }

  /** DEV harness: skip the cutscene, take the first option, or finish the objective. */
  debugSkip(): void {
    if (this.settleT > 0) { this.settleT = 0; this.nextBeat(); return; }
    if (this.cut) { this.cut.done = true; return; }
    if (this.choiceOpen) {
      const open = this.choiceOpen;
      if (open.beat.team) this.choose('team', []);
      else if (open.options[0]) this.choose(open.options[0].id);
      return;
    }
    if (this.obj) {
      const run = this.obj;
      if (run.obj.kind === 'collect') run.taken = run.items.map(() => true);
      run.done = true;
      this.completeObjective();
    }
  }

  /** The player went down: the attempt ends (App shows the retry screen). */
  onPlayerDown(): void {
    this.failed = true;
    this.trickle = null;
    this.clearPrompt();
  }

  /** Spawn weight helper exposed for App's spawner. */
  static pickFromMix(mix: Mix | undefined): StoryEnemy {
    if (!mix) return 'normal';
    let total = 0;
    for (const v of Object.values(mix)) total += v ?? 0;
    let r = Math.random() * total;
    for (const [k, v] of Object.entries(mix)) {
      r -= v ?? 0;
      if (r <= 0) return k as StoryEnemy;
    }
    return 'normal';
  }
}

const THROWABLE_NAMES: Record<ThrowableKey, string> = {
  frag: 'Frag', sticky: 'Sticky charge', thermite: 'Thermite', knife: 'Throwing knife',
  hijack: 'Hijack spike', emp: 'EMP', decoy: 'Decoy',
};

