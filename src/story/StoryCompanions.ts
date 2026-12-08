/**
 * STORY SQUAD — the Wardens who fight beside you.
 *
 * Each squadmate is a full avatar (the multiplayer RemotePlayerManager rig:
 * IK hold, gait, lean, crouch, wounds, nameplate + health bar) driven DIRECTLY
 * by this module. They are independent soldiers, not a formation:
 *
 *   ZONE     They fight anywhere inside a small zone (≈7 m) that follows you —
 *            stand still and they hold their ground around you; move and the
 *            zone (and the squad) comes with you.
 *   BRAIN    Every few hundred ms each Warden re-reads the fight and picks a
 *            spot: cover beside a trunk or rock with a clear line to its
 *            target, at its weapon's preferred range, out of YOUR line of
 *            fire, spread for crossfire, never inside a relay field. Taking
 *            fire sends them to cover; a target they can't see makes them
 *            move for a shot. Targets are shared out (two Wardens don't pour
 *            fire into one robot while another walks up), and anything closing
 *            on YOU jumps the queue. No robots → a loose, drifting formation
 *            behind your direction of travel; stop, and they post up round
 *            you, kneeling at cover and watching their own arc.
 *   GUNPLAY  Real rounds (SquadBallistics): every shot flies from the muzzle
 *            and hits whatever it meets first — robot, tree or ground. Aim is
 *            a model, not a dice roll: lead on a moving target, an aim that
 *            settles the longer they hold it, recoil bloom through a burst,
 *            worse on the move, better kneeling. Real magazines and reloads
 *            (the avatar strips and seats the mag), recoil kick, no shooting
 *            through the player. Accuracy, reaction, lead and target sense
 *            grow from Chapter 1 rookies to Chapter 12 veterans.
 *   ROUTES   They path-find (SquadNav): a straight walk when it's clear, an A*
 *            route round trunks and rocks when it isn't. A watchdog notices a
 *            Warden making no progress (wedged, or shuffling in a pocket) and
 *            escalates: replan → squeeze through tighter → give up that spot
 *            and pick another → slip out (or, out of sight, step clear).
 *   VOICE    Call-outs come from what they actually see: "Tank, left side!",
 *            "Behind us!", kill confirms, "Clear." when it's over — one voice
 *            at a time, never a chorus. Every Warden has their own lines for
 *            every moment (storyBarks.ts), with the feeling it carries: pain,
 *            fury, relief, a grin after a big kill.
 *   HEALTH   Robots hunt them with every attack they have (App registers each
 *            Warden as an ally stand-in). Hurt Wardens flinch, bleed (rig
 *            wounds), call it in and fall back; VOS patches people up. At zero
 *            they go DOWN and start bleeding out — you (hold the interact key)
 *            or a squadmate must get them up. If the clock runs out the
 *            mission fails.
 *   ABILITIES Every Warden uses their own signature power on their own read
 *            of the fight: RIDGE dashes through a lane of robots, SWIFT stims
 *            to cover ground, ANVIL throws up the Bulwark and pulls the robots
 *            onto himself, SABLE overclocks against crowds and heavies, CINDER
 *            sets everything around him burning, VOS triages whoever is worst
 *            off (you included), SPROCKET plants a charge in a cluster well
 *            clear of you, and WREN cloaks out of trouble — robots lose her.
 *   THE MULE You walk to the door, step up and swing into the seat; the squad
 *            runs to their own doors and climbs aboard; getting out is the
 *            reverse.
 *
 * Squadmates carry only the guns the story has unlocked (pistols in Chapter 1).
 */
import * as THREE from 'three';
import type { ClassId } from '../utils/CharacterModels';
import type { RemotePlayerManager } from '../utils/RemotePlayerManager';
import type { PlayerData } from '../utils/MultiplayerManager';
import type { Enemy } from '../types/game';
import { CAST } from './storyCast';
import type { StoryJeep, JeepObstacle, SeatName } from './StoryJeep';
import { SquadNav } from './SquadNav';
import { ABILITY_BARKS, barkFor, CALL_NAME, contactLines, onYouLines, type BarkEvent } from './storyBarks';
import type { Mood } from './storyMood';

export interface SquadEvents {
  roster(ids: ClassId[]): void;
  downed(id: ClassId): void;
  revived(id: ClassId, byPlayer: boolean): void;
  bledOut(id: ClassId): void;
}

/** What a squad ability needs from the game (App owns damage, healing and VFX). */
export interface SquadAbilityHost {
  /** Activation flash in the power's colour. */
  burst(x: number, y: number, z: number, color: number): void;
  /** A direct ability hit on a robot (Dash trample, Firestorm lick). */
  strike(target: Enemy, dmg: number, from: THREE.Vector3): void;
  /** An explosive charge (robots only). False = refused (too close to the player). */
  blast(x: number, z: number, damage: number): boolean;
  /** Set a robot burning. */
  ignite(target: Enemy, ms: number, dps: number): void;
  /** Heal the player; returns the HP actually restored. */
  healPlayer(amount: number): number;
  /** The player's health, 0…1. */
  playerHealth(): number;
}

export interface SquadHost {
  rpm: RemotePlayerManager;
  player: THREE.Vector3;
  /** forward = (sin h, cos h) */
  playerHeading(): number;
  /** Eye height above the feet right now (crouch-aware). */
  playerEyeHeight(): number;
  /** The gun the player is holding (their own third-person body carries it). */
  playerWeapon(): string;
  groundY(x: number, z: number): number;
  obstacles(x: number, z: number, r: number): JeepObstacle[];
  enemies(): readonly Enemy[];
  /** A robot type's body scale (aim at the chest of what you see). */
  enemyScale(e: Enemy): number;
  /** The muzzle flash + report of one trigger pull (once per shot, not per pellet). */
  report(from: THREE.Vector3, weapon: string, heavy: boolean): void;
  /**
   * One real round from `from` along unit `dir` (SquadBallistics) — it hits
   * what it meets first. `aggro` = this Warden's stand-in: a robot it hits may
   * turn on them. App calls `noteHit` back when it strikes a robot.
   */
  round(from: THREE.Vector3, dir: THREE.Vector3, weapon: string, damage: number, heavy: boolean, aggro: Enemy | null, shooter: ClassId): void;
  /** Push (x, z) out of every live relay field into `out`; true when it moved. */
  safe(x: number, z: number, out: { x: number; z: number }): boolean;
  /** A short call-out on the radio card (dropped when the comms are busy). */
  bark(who: ClassId, text: string, mood?: Mood): void;
  sound(name: string, x: number, y: number, z: number, volume: number, rate?: number): void;
  jeep(): StoryJeep | null;
  inJeep(): boolean;
  events: SquadEvents;
  ability: SquadAbilityHost;
}

export interface SquadOptions {
  /** 0 = Chapter 1 rookies … 1 = Chapter 12 veterans. */
  skill: number;
  /** Guns the story has unlocked so far (the squad shares the player's kit). */
  arsenal: readonly string[];
}

/**
 * `spread` scales the aim error (lower = a steadier gun), `recoil` is the
 * bloom one shot adds (rad, decays), `kick` the avatar's recoil, `pellets`
 * rounds per trigger pull (shotgun).
 */
interface WeaponStats {
  range: number; cadence: number; damage: number; spread: number; recoil: number; kick: number;
  burst: number; mag: number; reload: number; pref: number; pellets?: number;
}
/** Veteran (skill 1) numbers; lower skill scales them down. `pref` = preferred engagement distance. */
const WEAPON: Record<string, WeaponStats> = {
  rifle: { range: 62, cadence: 0.34, damage: 13, spread: 0.85, recoil: 0.006, kick: 0.55, burst: 4, mag: 30, reload: 2.0, pref: 30 },
  smg: { range: 40, cadence: 0.16, damage: 7, spread: 1.1, recoil: 0.008, kick: 0.4, burst: 7, mag: 32, reload: 1.8, pref: 20 },
  shotgun: { range: 22, cadence: 0.95, damage: 34, spread: 1.0, recoil: 0.02, kick: 1.0, burst: 1, mag: 6, reload: 2.6, pref: 13, pellets: 6 },
  sniper: { range: 95, cadence: 1.7, damage: 62, spread: 0.45, recoil: 0.03, kick: 1.0, burst: 1, mag: 5, reload: 2.8, pref: 48 },
  minigun: { range: 46, cadence: 0.1, damage: 5, spread: 1.3, recoil: 0.003, kick: 0.35, burst: 14, mag: 100, reload: 4.0, pref: 24 },
  pistol: { range: 36, cadence: 0.48, damage: 10, spread: 1.0, recoil: 0.012, kick: 0.45, burst: 3, mag: 12, reload: 1.4, pref: 18 },
};
const MOUNTED_GUN: WeaponStats = { range: 72, cadence: 0.11, damage: 9, spread: 1.15, recoil: 0.004, kick: 0, burst: 12, mag: 200, reload: 3, pref: 30 };
/** Muzzle velocity per gun (units / s) — the lead a veteran puts on a mover (matches SquadBallistics). */
const ROUND_SPEED: Record<string, number> = { pistol: 135, smg: 150, rifle: 185, shotgun: 125, sniper: 310, minigun: 175, mounted: 190 };
/** Cone of a shotgun's pellets (rad). */
const PELLET_CONE = 0.055;
/** Each Warden's signature power, as a squadmate uses it (cooldown s, active s, colour, HUD tag). */
const ABILITY: Record<ClassId, { cd: number; dur: number; color: number; tag: string }> = {
  ranger: { cd: 5, dur: 0, color: 0x22d3ee, tag: 'DASH' },
  scout: { cd: 11, dur: 4, color: 0xf6b53b, tag: 'ADRENALINE' },
  heavy: { cd: 15, dur: 5, color: 0xe0564f, tag: 'BULWARK' },
  operative: { cd: 15, dur: 5, color: 0xfbbf24, tag: 'OVERCLOCK' },
  pyro: { cd: 13, dur: 0, color: 0xff7a33, tag: 'FIRESTORM' },
  medic: { cd: 14, dur: 0, color: 0x19c37d, tag: 'TRIAGE' },
  engineer: { cd: 12, dur: 0, color: 0xff5a36, tag: 'CHARGE SET' },
  phantom: { cd: 15, dur: 4, color: 0xa06bff, tag: 'CLOAKED' },
};
/** Robots a Bulwark taunts / a grudge lasts (matches App's ALLY_AGGRO_MS). */
const TAUNT_MS = 4500;

/** What a Warden reaches for when their signature gun isn't unlocked yet. */
const FALLBACK = ['rifle', 'smg', 'shotgun', 'pistol'];

// ── Space (units, ~3 per metre) ──────────────────────────────────────────────
/** Formation slots behind the player's direction of travel: bearing (deg, 180 = straight back) + distance. */
const SLOTS: [number, number][] = [[145, 10.5], [215, 10.5], [180, 14.5]];
/** The squad fights inside this radius of the zone anchor (which follows the player). */
const ZONE_R = 22;
/** Nobody stands closer to the player than this (≈2.5 m). */
const PERSONAL = 7.5;
/** Squadmates keep this far from each other. */
const MATE_GAP = 5;
const WALK = 8, RUN = 17, SPRINT = 28;
/** A Warden's body radius against props (separate() pushes to radius + this). */
const BODY = 1.2;
/** Clearance a planned route keeps (a little more than the body, so the push never fights it). */
const PLAN_CLEAR = 1.3;
/** Squeezing through: the tightest gap they'll try once the roomy plan fails. */
const SQUEEZE_CLEAR = 0.85;
/** Waypoint reached. */
const WAYPOINT_R = 1.4;
const SLIP_S = 0.45;
/** Where the last-resort slide looks for open ground (units along the way to the goal). */
const UNSTICK_STEPS = [3.5, 5.5, 8];

// ── Health ───────────────────────────────────────────────────────────────────
const MATE_HP = 100;
/** Share of a robot's blow a Warden actually takes (body armour + difficulty). */
const TAKEN: Record<string, number> = { easy: 0.32, medium: 0.48, hard: 0.68, adaptive: 0.48 };
/** Seconds a downed Warden lasts before bleeding out. */
const BLEED: Record<string, number> = { easy: 48, medium: 35, hard: 25, adaptive: 35 };
const REVIVE_BY_PLAYER = 2.2;
const REVIVE_BY_MATE = 4.2;
const REVIVE_BY_MEDIC = 2.6;
const REVIVE_RANGE = 7;

// ── The Mule ─────────────────────────────────────────────────────────────────
const SEAT_ORDER: SeatName[] = ['passenger', 'gunner', 'rear'];
const SELF_BOARD = 1.35;
const SELF_ALIGHT = 1.15;
const MATE_CLIMB = 0.7;
/** After this long the Mule stops waiting and stragglers hop on. */
const BOARD_WAIT = 3.2;
const SELF_ID = 'story-self';
const EYE = 5;
/** The stand-in's position sits at chest height (robots aim + strike there). */
const PROXY_LIFT = 2.6;

type Mode = 'follow' | 'fight' | 'fallback' | 'revive' | 'board' | 'seat' | 'alight';

interface Board {
  seat: SeatName;
  phase: 'run' | 'climb' | 'done';
  t: number;
  fx: number; fy: number; fz: number;
  /** Seconds spent waiting on a door that hasn't swung open yet (capped). */
  wait?: number;
}

interface Mate {
  id: ClassId;
  rid: string;
  weapon: string;
  x: number; z: number; y: number;
  yaw: number; pitch: number;
  // Health
  hp: number;
  downed: boolean;
  bleedT: number;
  reviveProg: number;
  sinceHurt: number;
  // Brain
  mode: Mode;
  spot: { x: number; z: number; cover: boolean } | null;
  decideT: number;
  target: Enemy | null;
  hasLos: boolean;
  retargetT: number;
  fireT: number;
  shotsLeft: number;
  restT: number;
  mag: number;
  reloadT: number;
  crouch: boolean;
  strafeT: number;
  strafeX: number; strafeZ: number;
  reviveWho: Mate | null;
  // Movement (steered, not teleported to a speed)
  vx: number; vz: number;
  /** Personal drift of their follow slot (deg / units) so the formation breathes. */
  seed: number;
  // Aim
  /** Seconds the gun has been held on the current target (the aim settles). */
  aimHold: number;
  /** Recoil bloom (rad), decays between shots. */
  bloom: number;
  /** The target's tracked ground velocity (lead). */
  tvx: number; tvz: number;
  lastTX: number; lastTZ: number;
  lastT: Enemy | null;
  /** Line-of-sight re-check clock + how long they've had no shot. */
  losT: number;
  noLosT: number;
  /** Seconds of "I'm being shot at" left — they want cover. */
  suppress: number;
  // Idle
  scanT: number;
  scanYaw: number;
  // Barks
  barkT: number;
  // Signature ability
  abilityCd: number;
  abilityT: number;
  /** A brief flash of the ability's tag on the squad panel (instant powers). */
  abilityFlash: number;
  dash: { dx: number; dz: number; t: number; hit: Set<Enemy> } | null;
  charge: { x: number; z: number; t: number; hold: number } | null;
  cloaked: boolean;
  // Stand-in robots target
  proxy: Enemy;
  slot: number;
  board: Board | null;
  // Navigation (SquadNav): the planned route, a progress watchdog, recovery.
  path: Float32Array;
  pathN: number;
  pathI: number;
  pathGX: number; pathGZ: number;
  pathAge: number;
  pathSkipT: number;
  /** Consecutive plans that found no way through. */
  pathFail: number;
  /** Watchdog: a 2 s ring of samples (position, distance to the goal, travel wanted). */
  watchT: number;
  watchK: number;
  watchX: Float32Array; watchZ: Float32Array; watchGD: Float32Array; watchW: Float32Array;
  wantTravel: number;
  /** Seconds judged stuck (wanting to move, getting nowhere). */
  stuck: number;
  /** A short slide out of a pinch (the last resort while the player is watching). */
  slip: { fx: number; fz: number; tx: number; tz: number; t: number } | null;
  /** Follow-slot nudge (rad) after the slot proved unreachable; eases back to 0. */
  slotBias: number;
  // How the fight is going for them (voice).
  streak: number;
  streakT: number;
  /** A line to say a beat from now (a thank-you after the injector lands). */
  pend: { ev: BarkEvent; at: number } | null;
}

interface SelfAnim { kind: 'board' | 'alight'; t: number; fx: number; fy: number; fz: number; fyaw: number; tx: number; tz: number; clank?: boolean }

const _from = new THREE.Vector3();
const _a = new THREE.Vector3();
const _b = new THREE.Vector3();
const _c = new THREE.Vector3();
const _aim = new THREE.Vector3();
const _dir = new THREE.Vector3();
const _right = new THREE.Vector3();
const _upv = new THREE.Vector3();
const _pel = new THREE.Vector3();
const _UP = new THREE.Vector3(0, 1, 0);
const _safe = { x: 0, z: 0 };
const _free = { x: 0, z: 0 };
const _probe = new Float32Array(48);
const _steer = { x: 0, z: 0 };
/** A normal deviate (Box–Muller) — aim error is a bell curve, not a flat box. */
const gauss = (): number => {
  const u = 1 - Math.random(), v = Math.random();
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
};
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
const smooth = (t: number) => t * t * (3 - 2 * t);
const clamp01 = (t: number) => (t < 0 ? 0 : t > 1 ? 1 : t);

export class StoryCompanions {
  private readonly host: SquadHost;
  private readonly mates: Mate[] = [];
  private readonly damageMult: number;
  private readonly taken: number;
  private readonly bleed: number;
  private readonly skill: number;
  private arsenal: Set<string>;
  private selfShown = false;
  private selfBuilt = false;
  private time = 0;
  // Formation heading = the player's direction of TRAVEL (smoothed).
  private formHd: number;
  private lastPX = Number.NaN;
  private lastPZ = Number.NaN;
  // The fight zone's centre — eases after the player when they move.
  private ax: number;
  private az: number;
  // Skill-derived combat tuning (fixed for the chapter).
  private readonly reaction: number;
  private readonly settle: number;
  private readonly cadenceMult: number;
  private readonly restMult: number;
  private readonly rangeMult: number;
  private readonly turnRate: number;
  // The player getting a Warden up.
  private playerRevive: { id: ClassId; t: number } | null = null;
  // The Mule.
  private selfAnim: SelfAnim | null = null;
  private selfSeated = false;
  private boardT = 0;
  private boarding = false;
  // Harness readout.
  private shots = 0;
  private hits = 0;
  private stuckEvents = 0;
  private unsticks = 0;
  // Navigation.
  private readonly nav: SquadNav;
  /** Spots that proved unreachable (skipped by the spot pickers until `until`). */
  private readonly bad: { x: number; z: number; until: number }[] = [];
  /** Plans allowed this frame (spread the work). */
  private planBudget = 0;
  /** Squad-wide cooldown for "you're hurt" calls to the player. */
  private playerHurtT = 0;

  constructor(host: SquadHost, lead: ClassId, difficulty: string, opts: SquadOptions) {
    this.host = host;
    this.damageMult = difficulty === 'easy' ? 1.15 : difficulty === 'hard' ? 0.8 : difficulty === 'adaptive' ? 0.95 : 1;
    this.taken = TAKEN[difficulty] ?? TAKEN.medium;
    this.bleed = BLEED[difficulty] ?? BLEED.medium;
    const s = this.skill = THREE.MathUtils.clamp(opts.skill, 0, 1);
    this.arsenal = new Set(opts.arsenal);
    this.reaction = lerp(1.05, 0.25, s);
    this.settle = lerp(0.75, 0.12, s);
    this.cadenceMult = lerp(1.4, 1.0, s);
    this.restMult = lerp(1.6, 0.55, s);
    this.rangeMult = lerp(0.72, 1.06, s);
    this.turnRate = lerp(3.2, 9, s);
    this.formHd = host.playerHeading();
    this.nav = new SquadNav(host.obstacles);
    this.ax = host.player.x;
    this.az = host.player.z;
    // The player's own body (hidden in first person).
    this.host.rpm.addOrUpdatePlayer(this.data(SELF_ID, lead, '', host.player.x, host.player.z, 0, host.playerWeapon()), [SELF_ID]);
    this.host.rpm.setNameplateVisible(SELF_ID, false);
    this.host.rpm.setAvatarVisible(SELF_ID, false);
    this.selfBuilt = true;
  }

  private data(rid: string, cls: ClassId, name: string, x: number, z: number, camYaw: number, weapon: string): PlayerData {
    const p = CAST[cls];
    return {
      id: rid, name, position: { x, y: this.host.groundY(x, z) + EYE, z },
      rotation: { x: 0, y: camYaw, z: 0 }, health: MATE_HP, maxHealth: MATE_HP,
      kills: 0, deaths: 0, score: 0, currentWeapon: weapon, isAlive: true,
      color: p.hex, modelClass: cls,
    };
  }

  // ── Roster ─────────────────────────────────────────────────────────────────
  private weaponFor(id: ClassId): string {
    const own = CAST[id].weapon;
    if (this.arsenal.has(own)) return own;
    return FALLBACK.find((w) => this.arsenal.has(w)) ?? 'pistol';
  }

  /** The story unlocked more guns: squadmates re-arm (signature weapon first). */
  setArsenal(weapons: readonly string[]): void {
    let changed = false;
    for (const w of weapons) if (!this.arsenal.has(w)) { this.arsenal.add(w); changed = true; }
    if (!changed) return;
    for (const m of this.mates) {
      const w = this.weaponFor(m.id);
      if (w === m.weapon) continue;
      m.weapon = w;
      m.mag = (WEAPON[w] ?? WEAPON.pistol).mag;
      this.host.rpm.setHeldWeapon(m.rid, w);
    }
  }

  following(): ClassId[] { return this.mates.map((m) => m.id); }

  /** Stand-ins robots can target (App folds them into its ally list). */
  proxies(): readonly Enemy[] { return this.proxyList; }
  private proxyList: Enemy[] = [];

  /**
   * Squadmates fall in. `inPlace` = they are already with you (a new map at
   * the start of a chapter, a checkpoint resume): they stand in formation
   * around you from the first frame. Otherwise they run up from a little way back.
   */
  join(ids: ClassId[], inPlace = false): void {
    const h = this.host;
    for (const id of ids) {
      if (this.mates.some((m) => m.id === id)) continue;
      const slot = this.mates.length % SLOTS.length;
      let spot: { x: number; z: number };
      if (inPlace) {
        const [bDeg, dist] = SLOTS[slot];
        const a = h.playerHeading() - (bDeg * Math.PI) / 180;
        spot = this.clearAround(h.player.x + Math.sin(a) * dist, h.player.z + Math.cos(a) * dist);
      } else {
        const a = this.formHd + Math.PI + (Math.random() - 0.5) * 0.9;
        spot = this.clearAround(h.player.x + Math.sin(a) * 16, h.player.z + Math.cos(a) * 16);
      }
      if (h.safe(spot.x, spot.z, _safe)) spot = { x: _safe.x, z: _safe.z };
      const rid = `story-${id}`;
      const weapon = this.weaponFor(id);
      h.rpm.addOrUpdatePlayer(this.data(rid, id, CAST[id].callsign, spot.x, spot.z, 0, weapon), [rid]);
      h.rpm.setVitals(rid, MATE_HP, MATE_HP);
      const proxy = {
        mesh: { position: new THREE.Vector3(spot.x, h.groundY(spot.x, spot.z) + PROXY_LIFT, spot.z) },
        type: 'normal', dead: false, health: MATE_HP, maxHealth: MATE_HP, hijacked: true, hacked: false,
        storyMate: id, damageFlashTime: 0,
      } as unknown as Enemy;
      this.mates.push({
        id, rid, weapon, x: spot.x, z: spot.z, y: h.groundY(spot.x, spot.z), yaw: this.formHd, pitch: 0,
        hp: MATE_HP, downed: false, bleedT: 0, reviveProg: 0, sinceHurt: 99,
        mode: 'follow', spot: null, decideT: Math.random() * 0.4, target: null, hasLos: true, retargetT: Math.random() * 0.3,
        fireT: 0.6 + Math.random(), shotsLeft: 0, restT: 0, mag: (WEAPON[weapon] ?? WEAPON.pistol).mag, reloadT: 0,
        crouch: false, strafeT: 1 + Math.random() * 2, strafeX: 0, strafeZ: 0, reviveWho: null,
        vx: 0, vz: 0, seed: Math.random() * 100,
        aimHold: 0, bloom: 0, tvx: 0, tvz: 0, lastTX: 0, lastTZ: 0, lastT: null, losT: 0, noLosT: 0, suppress: 0,
        scanT: 1 + Math.random() * 2, scanYaw: 0,
        barkT: 0, proxy, slot, board: null,
        abilityCd: 4 + Math.random() * 5, abilityT: 0, abilityFlash: 0, dash: null, charge: null, cloaked: false,
        path: new Float32Array(48), pathN: 0, pathI: 0, pathGX: 0, pathGZ: 0, pathAge: 0, pathSkipT: 0, pathFail: 0,
        watchT: 0.5, watchK: 0,
        watchX: new Float32Array(4).fill(spot.x), watchZ: new Float32Array(4).fill(spot.z),
        watchGD: new Float32Array(4), watchW: new Float32Array(4), wantTravel: 0,
        stuck: 0, slip: null, slotBias: 0, streak: 0, streakT: 0, pend: null,
      });
      this.proxyList.push(proxy);
      // Already in the Mule? They climb straight aboard.
      if (h.inJeep() && h.jeep()) this.startMateBoard(this.mates[this.mates.length - 1], this.mates.length - 1, true);
    }
    this.host.events.roster(this.following());
  }

  leave(ids: ClassId[]): void {
    for (const id of ids) {
      const k = this.mates.findIndex((m) => m.id === id);
      if (k < 0) continue;
      const m = this.mates[k];
      this.host.rpm.removePlayer(m.rid);
      m.proxy.dead = true;
      this.proxyList.splice(this.proxyList.indexOf(m.proxy), 1);
      this.mates.splice(k, 1);
      if (this.playerRevive?.id === id) this.playerRevive = null;
    }
    this.mates.forEach((m, i) => { m.slot = i % SLOTS.length; });
    this.host.events.roster(this.following());
  }

  /** Show the player's own body (third-person views). */
  setSelfVisible(on: boolean): void {
    if (!this.selfBuilt || on === this.selfShown) return;
    this.selfShown = on;
    this.host.rpm.setAvatarVisible(SELF_ID, on);
  }

  // ── Health API (App) ──────────────────────────────────────────────────────
  /** A robot's blow landed on a Warden's stand-in. */
  hurt(proxy: Enemy, dmg: number, from: THREE.Vector3): void {
    const m = this.mates.find((x) => x.proxy === proxy);
    if (!m || m.downed || m.mode === 'seat' || m.mode === 'board' || m.mode === 'alight') return;
    const applied = dmg * this.taken * (m.id === 'heavy' && m.abilityT > 0 ? 0.3 : 1);
    m.hp = Math.max(0, m.hp - applied);
    m.sinceHurt = 0;
    this.host.rpm.flinch(m.rid, from.x, from.z);
    this.host.rpm.setVitals(m.rid, m.hp, MATE_HP);
    this.host.sound('hit', m.x, m.y + 3, m.z, 0.4, 0.75 + Math.random() * 0.15);
    if (m.hp <= 0) { this.knockDown(m); return; }
    if (m.hp < MATE_HP * 0.5) this.barkEv(m, m.hp < MATE_HP * 0.3 ? 'hurtBad' : 'hurt', 7);
    // Pinned: they want cover, and (with a little experience) they turn on whoever did it.
    m.suppress = 1.6;
    if (this.skill >= 0.15 && m.reloadT <= 0) {
      let shooter: Enemy | null = null;
      let bd = 26 * 26;
      for (const e of this.liveThreats()) {
        const d = (e.mesh.position.x - from.x) ** 2 + (e.mesh.position.z - from.z) ** 2;
        if (d < bd) { bd = d; shooter = e; }
      }
      if (shooter && shooter !== m.target) { m.target = shooter; m.aimHold = 0; m.retargetT = this.reaction; m.losT = 0; }
    }
    m.decideT = Math.min(m.decideT, 0.1); // re-think now
  }

  /** The downed Warden within reach of (x, z), if any (the player can revive them). */
  downedNear(x: number, z: number): ClassId | null {
    let best: Mate | null = null;
    let bd = REVIVE_RANGE * REVIVE_RANGE;
    for (const m of this.mates) {
      if (!m.downed) continue;
      const d = (m.x - x) ** 2 + (m.z - z) ** 2;
      if (d < bd) { bd = d; best = m; }
    }
    return best ? best.id : null;
  }

  /** The player is holding interact over a downed Warden. Returns progress 0…1. */
  playerReviveTick(id: ClassId, dt: number): number {
    const m = this.mates.find((x) => x.id === id && x.downed);
    if (!m) { this.playerRevive = null; return 0; }
    if (!this.playerRevive || this.playerRevive.id !== id) this.playerRevive = { id, t: 0 };
    this.playerRevive.t += dt;
    const p = clamp01(this.playerRevive.t / REVIVE_BY_PLAYER);
    if (p >= 1) { this.playerRevive = null; this.getUp(m, true); }
    return p;
  }

  /** The player let go of the interact key. */
  playerReviveCancel(): void { this.playerRevive = null; }

  /** Per-frame HUD rows (no allocation-heavy work — App diffs what it writes). */
  hudRows(out: { id: ClassId; hp: number; downed: boolean; bleed: number; reviving: boolean; aboard: boolean; ability: string; x: number; y: number; z: number }[]): number {
    let n = 0;
    for (const m of this.mates) {
      const row = out[n] ?? (out[n] = { id: m.id, hp: 0, downed: false, bleed: 0, reviving: false, aboard: false, ability: '', x: 0, y: 0, z: 0 });
      row.id = m.id;
      row.hp = m.hp / MATE_HP;
      row.downed = m.downed;
      row.bleed = m.bleedT;
      row.reviving = m.downed && (this.playerRevive?.id === m.id || this.mates.some((o) => o.reviveWho === m && o.reviveProg > 0));
      row.aboard = m.mode === 'seat';
      row.ability = m.abilityT > 0 || m.abilityFlash > 0 || m.dash || m.charge ? ABILITY[m.id].tag : '';
      row.x = m.x; row.y = m.y; row.z = m.z;
      n++;
    }
    return n;
  }

  private knockDown(m: Mate): void {
    this.endAbility(m);
    m.dash = null;
    m.downed = true;
    m.hp = 0;
    m.bleedT = this.bleed;
    m.target = null;
    m.crouch = false;
    m.reloadT = 0;
    m.vx = 0; m.vz = 0;
    m.proxy.dead = true;
    for (const o of this.mates) if (o.reviveWho === m) { o.reviveWho = null; o.reviveProg = 0; }
    this.host.rpm.setReload(m.rid, 0);
    this.host.rpm.setCrouch(m.rid, false);
    this.host.rpm.setDowned(m.rid, true);
    this.host.rpm.setVitals(m.rid, 0, MATE_HP);
    this.host.events.downed(m.id);
    m.barkT = 0;
    this.barkEv(m, 'downed', 4);
    // The others react — the nearest one says it (anger, fear, resolve — their own way).
    let near: Mate | null = null;
    let nd = Infinity;
    for (const o of this.mates) {
      if (o === m || o.downed || o.mode === 'seat' || o.mode === 'board' || o.mode === 'alight') continue;
      const d = Math.hypot(o.x - m.x, o.z - m.z);
      if (d < nd) { nd = d; near = o; }
    }
    if (near) { near.barkT = Math.min(near.barkT, this.time); this.barkEv(near, 'mateDown', 6, m); }
  }

  private getUp(m: Mate, byPlayer: boolean): void {
    if (!m.downed) return;
    m.downed = false;
    m.hp = MATE_HP * 0.4;
    m.sinceHurt = 0;
    m.bleedT = 0;
    m.reviveProg = 0;
    m.proxy.dead = false;
    m.decideT = 0.3;
    m.mode = 'fight';
    for (const o of this.mates) if (o.reviveWho === m) { o.reviveWho = null; o.reviveProg = 0; }
    this.host.rpm.setDowned(m.rid, false);
    this.host.rpm.setVitals(m.rid, m.hp, MATE_HP);
    this.host.events.revived(m.id, byPlayer);
    m.barkT = 0;
    this.barkEv(m, byPlayer ? 'revivedByPlayer' : 'revivedByMate', 5);
  }

  /** A Warden's own line for a moment (storyBarks), with the feeling it carries. */
  private barkEv(m: Mate, ev: BarkEvent, cooldown: number, about?: Mate): boolean {
    if (this.time < m.barkT) return false;
    m.barkT = this.time + cooldown + Math.random() * cooldown * 0.5;
    const b = barkFor(ev, m.id);
    this.host.bark(m.id, about ? b.text.replace(/\{mate\}/g, CAST[about.id].callsign) : b.text, b.mood);
    return true;
  }

  /** A one-off line (signature powers) with a mood. */
  private say(m: Mate, lines: string[], cooldown: number, mood: Mood = 'urgent'): void {
    if (this.time < m.barkT) return;
    m.barkT = this.time + cooldown + Math.random() * cooldown * 0.5;
    this.host.bark(m.id, pick(lines), mood);
  }

  // ── The Mule ───────────────────────────────────────────────────────────────
  /** The player climbs in: they walk to the door, step up and swing into the seat; the squad boards. */
  beginBoard(): void {
    const h = this.host;
    const jeep = h.jeep();
    if (!jeep) return;
    const feet = h.player.y - h.playerEyeHeight();
    jeep.entryPoint('driver', _a, h.groundY);
    this.selfAnim = { kind: 'board', t: 0, fx: h.player.x, fy: feet, fz: h.player.z, fyaw: h.playerHeading(), tx: _a.x, tz: _a.z };
    this.selfSeated = false;
    this.boarding = true;
    this.boardT = 0;
    this.mates.forEach((m, i) => this.startMateBoard(m, i, false));
  }

  private startMateBoard(m: Mate, i: number, instant: boolean): void {
    const jeep = this.host.jeep();
    if (!jeep) return;
    if (m.downed) this.getUp(m, false); // nobody is left lying in the road
    this.endAbility(m);
    m.dash = null;
    m.charge = null;
    const seat = SEAT_ORDER[i] ?? 'rear';
    const far = Math.hypot(m.x - jeep.x, m.z - jeep.z) > 45;
    m.mode = 'board';
    m.target = null;
    m.crouch = false;
    m.vx = 0; m.vz = 0;
    // A half-finished mag change is finished in the seat.
    if (m.reloadT > 0) { m.reloadT = 0; m.mag = (WEAPON[m.weapon] ?? WEAPON.pistol).mag; }
    this.host.rpm.setReload(m.rid, 0);
    this.host.rpm.setCrouch(m.rid, false);
    m.board = { seat, phase: instant || far ? 'done' : 'run', t: 0, fx: m.x, fy: m.y, fz: m.z };
    m.proxy.dead = true;
  }

  /** True once the driver is seated and the squad is aboard (or done waiting). */
  get boardReady(): boolean { return this.selfSeated && !this.boarding; }
  get selfIsSeated(): boolean { return this.selfSeated; }

  /** The player climbs out to (tx, tz); the squad hops out after them. */
  beginAlight(tx: number, tz: number): void {
    const h = this.host;
    const jeep = h.jeep();
    if (!jeep) return;
    jeep.seat('driver', _a);
    this.selfAnim = { kind: 'alight', t: 0, fx: _a.x, fy: _a.y, fz: _a.z, fyaw: jeep.heading, tx, tz };
    this.selfSeated = false;
    this.boarding = false;
    this.mates.forEach((m, i) => {
      if (m.mode !== 'seat' && m.mode !== 'board') return;
      jeep.seat(m.board?.seat ?? SEAT_ORDER[i] ?? 'rear', _a);
      m.mode = 'alight';
      m.board = { seat: m.board?.seat ?? SEAT_ORDER[i] ?? 'rear', phase: 'climb', t: -0.12 * (i + 1), fx: _a.x, fy: _a.y, fz: _a.z };
    });
  }

  /** The player's climb-out has finished. */
  get selfAlighted(): boolean { return this.selfAnim === null && !this.selfSeated; }

  // ── Per frame ─────────────────────────────────────────────────────────────
  /** `live` = the fight is on (false during cutscenes and decisions: nobody bleeds, nothing moves on). */
  update(dt: number, live: boolean): void {
    const h = this.host;
    this.time += dt;
    const jeep = h.jeep();
    const px = h.player.x, pz = h.player.z;
    this.trackFormation(dt);
    // The zone follows the player: snappy when they move away, settling when still.
    const da = Math.hypot(px - this.ax, pz - this.az);
    const k = da > 6 ? Math.min(1, dt * 2.6) : Math.min(1, dt * 0.6);
    this.ax += (px - this.ax) * k;
    this.az += (pz - this.az) * k;

    this.updateSelf(dt, jeep);
    if (this.boarding) this.boardT += dt;
    this.planBudget = 2;
    if (this.playerHurtT > 0) this.playerHurtT -= dt;

    for (let i = 0; i < this.mates.length; i++) {
      const m = this.mates[i];
      if (m.mode === 'board' || m.mode === 'seat' || m.mode === 'alight') { this.updateBoarding(m, i, dt, jeep); continue; }
      if (m.downed) { m.pend = null; this.updateDowned(m, dt, live); continue; }
      m.sinceHurt += dt;
      if (m.pend && live && this.time >= m.pend.at) {
        const ev = m.pend.ev;
        m.pend = null;
        m.barkT = Math.min(m.barkT, this.time);
        this.barkEv(m, ev, 12);
      }
      if (live) { this.think(m, i, dt); this.abilities(m, dt); }
      this.move(m, i, dt, live);
    }
    if (this.boarding && this.selfSeated) {
      const waiting = this.mates.some((m) => m.mode === 'board');
      if (!waiting || this.boardT > BOARD_WAIT) {
        // Stragglers hop on as the engine catches.
        for (let i = 0; i < this.mates.length; i++) if (this.mates[i].mode === 'board') this.seatNow(this.mates[i], i);
        this.boarding = false;
      }
    }
    this.separate(jeep);
    this.supportAndRevive(dt, live);
    this.countEngaged();
    for (const m of this.mates) {
      if (m.mode === 'board' || m.mode === 'seat' || m.mode === 'alight') continue;
      this.combat(m, dt, live);
      this.pose(m);
    }
    if (live) this.callouts(dt);
    // Seated gunner on the roll-bar gun.
    if (jeep && h.inJeep() && live) {
      for (let i = 0; i < this.mates.length; i++) {
        const m = this.mates[i];
        if (m.mode !== 'seat' || m.board?.seat !== 'gunner') continue;
        this.gunner(m, dt, jeep);
      }
    }
  }

  private trackFormation(dt: number): void {
    const px = this.host.player.x, pz = this.host.player.z;
    if (!Number.isNaN(this.lastPX) && dt > 0) {
      const vx = (px - this.lastPX) / dt, vz = (pz - this.lastPZ) / dt;
      const sp = Math.hypot(vx, vz);
      if (sp > 3 && sp < 220) this.formHd += shortAngle(Math.atan2(vx, vz) - this.formHd) * Math.min(1, dt * 2.2);
      // How long the player has been standing still (the squad posts up).
      this.stillT = sp < 1.5 ? this.stillT + dt : 0;
      // The player's pace (smoothed; a teleport or a jeep jump isn't a pace).
      if (sp < 60) {
        const k = Math.min(1, dt * 5);
        this.pvx += (vx - this.pvx) * k;
        this.pvz += (vz - this.pvz) * k;
      } else { this.pvx = 0; this.pvz = 0; }
    }
    this.lastPX = px;
    this.lastPZ = pz;
  }
  private stillT = 0;
  /** Smoothed player velocity (units/s): the squad matches it on the march. */
  private pvx = 0;
  private pvz = 0;

  // ── Squad voice: call-outs from what they actually see, one voice at a time ──
  private callT = 0;
  private hadThreats = false;
  private clearT = 0;
  /** Rounds the squad had fired when the current contact began, and when "Clear." was last called. */
  private fightShots = 0;
  private lastClear = -99;
  /** Last "charged unit" call (one every 40 s — late chapters bring several). */
  private lastCharged = -99;
  private readonly seen = new Set<Enemy>();
  private seenSweepT = 0;

  /** A squad-wide line (the nearest suitable Warden says it): fixed lines, or a moment from each Warden's own bank. */
  private callout(lines: string[] | BarkEvent, gap: number, near?: { x: number; z: number }, mood: Mood = 'urgent'): boolean {
    if (this.time < this.callT) return false;
    let who: Mate | null = null;
    let bd = Infinity;
    for (const m of this.mates) {
      if (m.downed || m.mode === 'board' || m.mode === 'alight' || m.cloaked || this.time < m.barkT) continue;
      const d = near ? (m.x - near.x) ** 2 + (m.z - near.z) ** 2 : Math.random();
      if (d < bd) { bd = d; who = m; }
    }
    if (!who) return false;
    this.callT = this.time + gap + Math.random() * gap * 0.4;
    who.barkT = this.time + 3;
    if (typeof lines === 'string') {
      const b = barkFor(lines, who.id);
      this.host.bark(who.id, b.text, b.mood);
    } else {
      this.host.bark(who.id, pick(lines), mood);
    }
    return true;
  }

  /** Where a robot is relative to the player's facing ("front", "left", "behind us"). */
  private bearingWord(x: number, z: number): 'front' | 'left' | 'right' | 'behind' {
    const h = this.host;
    const a = shortAngle(Math.atan2(x - h.player.x, z - h.player.z) - h.playerHeading());
    if (Math.abs(a) < 0.75) return 'front';
    if (Math.abs(a) > 2.35) return 'behind';
    // forward = (sin h, cos h); the camera's right is (−cos h, sin h) = bearing h − π/2,
    // so a positive offset is on the player's LEFT.
    return a > 0 ? 'left' : 'right';
  }

  private callouts(dt: number): void {
    const threats = this.liveThreats();
    // Forget the dead (pooled robots come back as new ones).
    this.seenSweepT -= dt;
    if (this.seenSweepT <= 0) {
      this.seenSweepT = 1;
      for (const e of this.seen) if (e.dead || e.health <= 0 || e.hijacked) this.seen.delete(e);
    }
    if (threats.length > 0) {
      if (!this.hadThreats) this.fightShots = this.shots;
      this.hadThreats = true;
      this.clearT = 0;
      // First sight of a robot within 55 u: name it and say where it is.
      for (const e of threats) {
        if (this.seen.has(e)) continue;
        const p = e.mesh.position;
        if ((p.x - this.host.player.x) ** 2 + (p.z - this.host.player.z) ** 2 > 55 * 55) continue;
        this.seen.add(e);
        if (this.time < this.callT) continue;
        const where = this.bearingWord(p.x, p.z);
        const kind = CALL_NAME[e.type as string] ?? '';
        const big = e.type === 'tank' || e.type === 'boss' || e.isMiniBoss === true;
        // A Howler shields everything round it: the squad calls to kill it first.
        if (e.type === 'howler' && this.callout('focusHowler', 4, p)) continue;
        // Something huge: fear or appetite, in each Warden's own words.
        if ((e.type === 'boss' || e.isMiniBoss === true) && this.callout('bigSighted', 4, p)) continue;
        // Relay-charged (the green shell): harder-hitting and quicker — kill it first.
        if (e.storyCharged === true && this.time - this.lastCharged > 40 && this.callout('chargedSighted', 4, p)) { this.lastCharged = this.time; continue; }
        if (!kind && !big && Math.random() < 0.45) continue; // not every grunt gets a call
        this.callout(contactLines(kind, where), big || kind ? 3.5 : 5, p, where === 'behind' || big ? 'alarmed' : 'urgent');
      }
      // The player is in a bad way: someone says so (their own way — worry, orders, a plea).
      if (this.playerHurtT <= 0 && this.host.ability.playerHealth() < 0.3) {
        this.callT = Math.min(this.callT, this.time);
        if (this.callout('playerHurt', 4)) this.playerHurtT = 30;
      }
      // A robot on top of the player: whoever is free shouts it.
      for (const e of threats) {
        const p = e.mesh.position;
        if ((p.x - this.host.player.x) ** 2 + (p.z - this.host.player.z) ** 2 > 6.5 * 6.5) continue;
        const where = this.bearingWord(p.x, p.z);
        this.callout(onYouLines(where), where === 'behind' ? 6 : 7, p, 'alarmed');
        break;
      }
    } else if (this.hadThreats) {
      // Quiet for a moment: someone calls it.
      // Only after a real fight (the squad actually shot), and not after every
      // trickle batch — a "Clear." every few seconds is noise, not a squad.
      this.clearT += dt;
      if (this.clearT > 2.2) {
        this.hadThreats = false;
        if (this.shots - this.fightShots >= 4 && this.time - this.lastClear > 25) {
          this.lastClear = this.time;
          this.callT = Math.min(this.callT, this.time);
          this.callout('clear', 4);
        }
      }
    }
  }

  /** App: one of this Warden's rounds struck a robot (and maybe killed it). */
  noteHit(shooter: string, killed: boolean, target?: Enemy): void {
    this.hits++;
    if (!killed) return;
    const m = this.mates.find((x) => x.id === shooter);
    if (!m) return;
    // A run of kills inside a few seconds is a streak.
    m.streak = this.time - m.streakT < 6 ? m.streak + 1 : 1;
    m.streakT = this.time;
    const big = !!target && (target.type === 'tank' || target.type === 'boss' || target.type === 'revenant' || target.isMiniBoss === true);
    if (big) {
      // Felling a giant always gets said — over anything but the script.
      m.barkT = Math.min(m.barkT, this.time);
      this.callT = this.time + 3;
      this.barkEv(m, 'bigKill', 5);
      return;
    }
    if (this.liveThreats().length === 0) return; // the last kill gets "Clear." instead
    if (m.streak === 3 && this.time >= this.callT) {
      m.barkT = Math.min(m.barkT, this.time);
      this.callT = this.time + 3;
      this.barkEv(m, 'killStreak', 5);
      return;
    }
    if (Math.random() < 0.4 && this.time >= m.barkT && this.time >= this.callT) {
      this.callT = this.time + 3;
      this.barkEv(m, 'kill', 4);
    }
  }

  /** How many Wardens are on each robot (fire is shared out — see pickTarget). */
  private readonly engaged = new Map<Enemy, number>();
  private countEngaged(): void {
    this.engaged.clear();
    for (const m of this.mates) {
      if (!m.target || m.downed) continue;
      this.engaged.set(m.target, (this.engaged.get(m.target) ?? 0) + 1);
    }
  }

  // ── Self (the player's body in third-person shots) ─────────────────────────
  private updateSelf(dt: number, jeep: StoryJeep | null): void {
    const h = this.host;
    const anim = this.selfAnim;
    if (anim && jeep) {
      anim.t += dt;
      if (anim.kind === 'board') {
        const T = anim.t;
        jeep.stepPoint('driver', _b);
        const seatYaw = jeep.seat('driver', _c);
        // Reach for the handle as they arrive; pull the door to once seated.
        if (T >= 0.2) jeep.setDoor('driver', T < SELF_BOARD - 0.14);
        let x: number, y: number, z: number, yaw: number, crouch = false, seated = false;
        if (T < 0.42) {
          // Walk to the door.
          const u = smooth(clamp01(T / 0.42));
          x = lerp(anim.fx, anim.tx, u); z = lerp(anim.fz, anim.tz, u);
          y = h.groundY(x, z);
          yaw = Math.atan2(anim.tx - anim.fx, anim.tz - anim.fz);
          if (Math.hypot(anim.tx - anim.fx, anim.tz - anim.fz) < 0.5) yaw = seatYaw;
        } else if (T < 0.8) {
          // Grab the windshield frame, step up onto the sill.
          if (!anim.clank) { anim.clank = true; h.sound('impact_metal', anim.tx, h.groundY(anim.tx, anim.tz) + 1.5, anim.tz, 0.16, 1.4); }
          const u = smooth(clamp01((T - 0.42) / 0.38));
          x = lerp(anim.tx, _b.x, u); z = lerp(anim.tz, _b.z, u);
          y = lerp(h.groundY(anim.tx, anim.tz), _b.y, u) + Math.sin(u * Math.PI) * 0.4;
          yaw = seatYaw;
          crouch = u > 0.3;
        } else {
          // Swing the legs in and drop into the seat.
          const u = smooth(clamp01((T - 0.8) / (SELF_BOARD - 0.8)));
          x = lerp(_b.x, _c.x, u); z = lerp(_b.z, _c.z, u);
          y = lerp(_b.y, _c.y, u) + Math.sin(u * Math.PI) * 0.35;
          yaw = seatYaw;
          seated = u > 0.55;
          crouch = !seated;
        }
        h.rpm.setCrouch(SELF_ID, crouch);
        h.rpm.setDirectPose(SELF_ID, x, y, z, yaw, 0, seated);
        if (T >= SELF_BOARD) {
          jeep.setDoor('driver', false);
          this.selfAnim = null;
          this.selfSeated = true;
          h.rpm.setCrouch(SELF_ID, false);
          h.rpm.setWeaponVisible(SELF_ID, false); // hands on the wheel
          h.sound('jeep_impact', _c.x, _c.y, _c.z, 0.18, 1.6); // the seat takes the weight
        }
        return;
      }
      // Alight: shove the door open, rise off the seat, over the sill, drop to
      // the ground behind the door and swing it shut.
      const T = anim.t;
      jeep.stepPoint('driver', _b);
      jeep.setDoor('driver', T < 0.86);
      const gy = h.groundY(anim.tx, anim.tz);
      const outYaw = Math.atan2(anim.tx - anim.fx, anim.tz - anim.fz);
      let x: number, y: number, z: number, yaw: number, crouch = false;
      h.rpm.setWeaponVisible(SELF_ID, true);
      if (T < 0.14) {
        // Still seated while the door swings out.
        jeep.seat('driver', _c);
        h.rpm.setCrouch(SELF_ID, false);
        h.rpm.setDirectPose(SELF_ID, _c.x, _c.y, _c.z, anim.fyaw, 0, true);
        return;
      } else if (T < 0.47) {
        const u = smooth(clamp01((T - 0.14) / 0.33));
        x = lerp(anim.fx, _b.x, u); z = lerp(anim.fz, _b.z, u);
        y = lerp(anim.fy, _b.y, u) + Math.sin(u * Math.PI) * 0.45;
        yaw = lerp(anim.fyaw, anim.fyaw + shortAngle(outYaw - anim.fyaw), u);
        crouch = true;
      } else if (T < 0.84) {
        const u = smooth(clamp01((T - 0.47) / 0.37));
        x = lerp(_b.x, anim.tx, u); z = lerp(_b.z, anim.tz, u);
        y = lerp(_b.y, gy, u) + Math.sin(u * Math.PI) * 0.6;
        yaw = outYaw;
        crouch = u > 0.75; // land soft
      } else {
        x = anim.tx; z = anim.tz; y = gy; yaw = outYaw;
        crouch = T < 0.98;
      }
      h.rpm.setCrouch(SELF_ID, crouch);
      h.rpm.setDirectPose(SELF_ID, x, y, z, yaw, 0, false);
      if (T >= SELF_ALIGHT) {
        this.selfAnim = null;
        h.rpm.setCrouch(SELF_ID, false);
        h.sound('footstep', x, y, z, 0.5, 0.8);
      }
      return;
    }
    if (!this.selfShown) return;
    h.rpm.setHeldWeapon(SELF_ID, h.playerWeapon());
    if (this.selfSeated && jeep) {
      const hd = jeep.seat('driver', _a);
      h.rpm.setDirectPose(SELF_ID, _a.x, _a.y, _a.z, hd, 0, true);
    } else {
      const feet = h.player.y - h.playerEyeHeight();
      h.rpm.setDirectPose(SELF_ID, h.player.x, feet, h.player.z, h.playerHeading(), 0, false);
    }
  }

  // ── Squad boarding / riding / climbing out ─────────────────────────────────
  private seatNow(m: Mate, i: number): void {
    m.mode = 'seat';
    if (!m.board) m.board = { seat: SEAT_ORDER[i] ?? 'rear', phase: 'done', t: 0, fx: m.x, fy: m.y, fz: m.z };
    m.board.phase = 'done';
    this.host.jeep()?.setDoor(m.board.seat, false); // pulled to behind them
  }

  private updateBoarding(m: Mate, i: number, dt: number, jeep: StoryJeep | null): void {
    const h = this.host;
    const b = m.board;
    if (!jeep || !b) { m.mode = 'follow'; m.board = null; m.proxy.dead = m.downed; return; }
    const seat = b.seat;
    const seatYaw = jeep.seat(seat, _c);
    if (m.mode === 'seat' || b.phase === 'done') {
      m.mode = 'seat';
      m.x = _c.x; m.z = _c.z; m.y = _c.y;
      if (seat !== 'gunner' || !m.target) m.yaw = seatYaw;
      h.rpm.setCrouch(m.rid, false);
      h.rpm.setDirectPose(m.rid, m.x, m.y, m.z, m.yaw, m.pitch, seat !== 'gunner');
      return;
    }
    if (m.mode === 'board') {
      if (b.phase === 'run') {
        jeep.entryPoint(seat, _a, h.groundY);
        const dx = _a.x - m.x, dz = _a.z - m.z;
        const d = Math.hypot(dx, dz);
        if (d < 5) jeep.setDoor(seat, true);
        if (d < 1.2) { b.phase = 'climb'; b.t = 0; b.wait = 0; b.fx = m.x; b.fy = m.y; b.fz = m.z; }
        else {
          const step = Math.min(d, (d > 18 ? SPRINT : RUN) * dt);
          m.x += (dx / d) * step; m.z += (dz / d) * step;
          m.y = h.groundY(m.x, m.z);
          m.yaw += shortAngle(Math.atan2(dx, dz) - m.yaw) * Math.min(1, dt * 10);
        }
        h.rpm.setDirectPose(m.rid, m.x, m.y, m.z, m.yaw, 0, false);
        return;
      }
      // Climb: through the door (or over the side / the tailgate), down into the seat.
      jeep.setDoor(seat, true);
      // Wait for the door to swing clear (never forever).
      if (b.t === 0 && jeep.doorOpen(seat) < 0.6 && (b.wait = (b.wait ?? 0) + dt) < 0.6) {
        h.rpm.setDirectPose(m.rid, m.x, m.y, m.z, m.yaw, 0, false);
        return;
      }
      b.t += dt;
      jeep.stepPoint(seat, _b);
      const u = clamp01(b.t / MATE_CLIMB);
      if (u < 0.5) {
        const v = smooth(u / 0.5);
        m.x = lerp(b.fx, _b.x, v); m.z = lerp(b.fz, _b.z, v);
        m.y = lerp(b.fy, _b.y, v) + Math.sin(v * Math.PI) * 0.4;
      } else {
        const v = smooth((u - 0.5) / 0.5);
        m.x = lerp(_b.x, _c.x, v); m.z = lerp(_b.z, _c.z, v);
        m.y = lerp(_b.y, _c.y, v) + Math.sin(v * Math.PI) * 0.3;
      }
      m.yaw += shortAngle(seatYaw - m.yaw) * Math.min(1, dt * 10);
      h.rpm.setCrouch(m.rid, u > 0.25 && u < 0.85);
      h.rpm.setDirectPose(m.rid, m.x, m.y, m.z, m.yaw, 0, u > 0.8 && seat !== 'gunner');
      if (u >= 1) { this.seatNow(m, i); h.rpm.setCrouch(m.rid, false); }
      return;
    }
    // Alight: door open, up onto the sill, hop down to the entry point, door shut.
    b.t += dt;
    if (b.t > -0.1) jeep.setDoor(seat, true);
    if (b.t < 0) { h.rpm.setDirectPose(m.rid, _c.x, _c.y, _c.z, seatYaw, 0, seat !== 'gunner'); return; }
    if (b.t < 0.2 && jeep.doorOpen(seat) < 0.55 && (b.wait = (b.wait ?? 0) + dt) < 0.5) {
      b.t = 0;
      h.rpm.setDirectPose(m.rid, _c.x, _c.y, _c.z, seatYaw, 0, seat !== 'gunner');
      return;
    }
    jeep.stepPoint(seat, _b);
    jeep.entryPoint(seat, _a, h.groundY);
    const u = clamp01(b.t / MATE_CLIMB);
    if (u < 0.45) {
      const v = smooth(u / 0.45);
      m.x = lerp(b.fx, _b.x, v); m.z = lerp(b.fz, _b.z, v);
      m.y = lerp(b.fy, _b.y, v) + Math.sin(v * Math.PI) * 0.4;
    } else {
      const v = smooth((u - 0.45) / 0.55);
      m.x = lerp(_b.x, _a.x, v); m.z = lerp(_b.z, _a.z, v);
      m.y = lerp(_b.y, _a.y, v) + Math.sin(v * Math.PI) * 0.55;
    }
    const outYaw = Math.atan2(_a.x - _c.x, _a.z - _c.z);
    m.yaw += shortAngle(outYaw - m.yaw) * Math.min(1, dt * 10);
    h.rpm.setCrouch(m.rid, u > 0.2 && u < 0.95);
    h.rpm.setDirectPose(m.rid, m.x, m.y, m.z, m.yaw, 0, false);
    if (u >= 0.9) jeep.setDoor(seat, false);
    if (u >= 1) {
      m.mode = 'follow';
      m.board = null;
      m.proxy.dead = false;
      m.decideT = 0.2 + i * 0.15;
      h.rpm.setCrouch(m.rid, false);
    }
  }

  // ── Downed ─────────────────────────────────────────────────────────────────
  private updateDowned(m: Mate, dt: number, live: boolean): void {
    if (live) {
      m.bleedT -= dt;
      if (m.bleedT <= 0) {
        m.bleedT = 0;
        this.host.events.bledOut(m.id);
        // Stop the clock (App fails the mission; the next launch rebuilds the squad).
        m.bleedT = 1e9;
      }
    }
    this.host.rpm.setDirectPose(m.rid, m.x, m.y, m.z, m.yaw, 0, false);
    m.proxy.mesh.position.set(m.x, m.y + PROXY_LIFT, m.z);
  }

  // ── The brain ──────────────────────────────────────────────────────────────
  private threats: Enemy[] = [];
  private threatsAt = -1;

  /** Robots that matter right now: alive, hostile, near the player. */
  private liveThreats(): Enemy[] {
    if (this.threatsAt === this.time) return this.threats;
    this.threatsAt = this.time;
    const out = this.threats;
    out.length = 0;
    const list = this.host.enemies();
    const px = this.host.player.x, pz = this.host.player.z;
    for (let k = 0; k < list.length; k++) {
      const e = list[k];
      if (e.dead || e.health <= 0 || e.hijacked) continue;
      const p = e.mesh.position;
      if ((p.x - px) ** 2 + (p.z - pz) ** 2 < 75 * 75) out.push(e);
    }
    return out;
  }

  private think(m: Mate, i: number, dt: number): void {
    m.decideT -= dt;
    if (m.decideT > 0) return;
    m.decideT = this.reaction * (0.7 + Math.random() * 0.5) + 0.25;
    const threats = this.liveThreats();
    // A downed squadmate needs someone — the medic first, then whoever is free.
    if (m.reviveWho && !m.reviveWho.downed) { m.reviveWho = null; m.reviveProg = 0; }
    if (m.reviveWho) { m.mode = 'revive'; return; }
    if (threats.length === 0) {
      m.mode = 'follow';
      // The player has stopped: post up round them — a spot with cover and a
      // view of this Warden's own arc, instead of standing in a queue.
      if (this.stillT > 2.5 && !this.host.inJeep()) {
        if (!m.spot || !m.spot.cover || Math.hypot(m.spot.x - this.host.player.x, m.spot.z - this.host.player.z) > 18) m.spot = this.postSpot(i);
      } else m.spot = null;
      return;
    }
    // Weapon range target.
    const w = WEAPON[m.weapon] ?? WEAPON.pistol;
    const next = this.pickTarget(m, threats, w.range * this.rangeMult);
    if (next && next !== m.target) { m.target = next; m.aimHold = 0; m.losT = 0; }
    if (m.hp < MATE_HP * 0.3) {
      // Badly hurt: fall back toward the player, away from the nearest robot.
      m.mode = 'fallback';
      const n = nearest(threats, m.x, m.z);
      const px = this.host.player.x, pz = this.host.player.z;
      let dx = px - (n ? n.mesh.position.x : m.x), dz = pz - (n ? n.mesh.position.z : m.z);
      const d = Math.hypot(dx, dz) || 1;
      dx /= d; dz /= d;
      m.spot = { x: px + dx * (PERSONAL + 4), z: pz + dz * (PERSONAL + 4), cover: false };
      return;
    }
    m.mode = 'fight';
    m.spot = this.chooseSpot(m, i, threats);
  }

  /**
   * Score candidate spots inside the zone: cover beside props, a clear line to
   * the target, the weapon's preferred range, out of the player's line of
   * fire, away from the robots' reach, spread from squadmates, and not a long
   * run from where they stand.
   */
  private chooseSpot(m: Mate, i: number, threats: Enemy[]): { x: number; z: number; cover: boolean } {
    const h = this.host;
    const w = WEAPON[m.weapon] ?? WEAPON.pistol;
    const t = m.target;
    let cx = 0, cz = 0;
    for (const e of threats) { cx += e.mesh.position.x; cz += e.mesh.position.z; }
    cx /= threats.length; cz /= threats.length;
    const tx = t ? t.mesh.position.x : cx, tz = t ? t.mesh.position.z : cz;
    const props = h.obstacles(this.ax, this.az, ZONE_R + 4);
    const px = h.player.x, pz = h.player.z;
    const hd = h.playerHeading();
    const fx = Math.sin(hd), fz = Math.cos(hd);
    const cands = this.cands;
    cands.length = 0;
    cands.push({ x: m.x, z: m.z, cover: !!m.spot?.cover && Math.hypot(m.spot.x - m.x, m.spot.z - m.z) < 2 });
    for (let k = 0; k < 10; k++) {
      const a = (k / 10) * Math.PI * 2 + i * 0.7;
      const r = 10 + (k % 3) * 5;
      cands.push({ x: this.ax + Math.sin(a) * r, z: this.az + Math.cos(a) * r, cover: false });
    }
    let nCover = 0;
    for (let k = 0; k < props.length && nCover < 10; k++) {
      const o = props[k];
      if (!o.collidable || o.type === 'bush' || o.type === 'water' || o.radius < 0.7) continue;
      // Stand behind the prop from the robots' side, shifted a step to peek past it.
      let dx = o.x - cx, dz = o.z - cz;
      const d = Math.hypot(dx, dz) || 1;
      dx /= d; dz /= d;
      const side = (i % 2 ? 1 : -1) * o.radius * 0.75;
      cands.push({ x: o.x + dx * (o.radius + 1.9) - dz * side, z: o.z + dz * (o.radius + 1.9) + dx * side, cover: true });
      nCover++;
    }
    const pref = Math.min(w.pref, w.range * this.rangeMult * 0.85);
    // Being shot at — or dry and changing mags in the open — cover is worth
    // far more, and a longer dash to reach it.
    const pinned = m.suppress > 0 || (m.reloadT > 0 && !m.spot?.cover);
    // A Bulwark's shield covers its front: veterans work round to its side.
    const shield = t && t.type === 'bulwark' ? t : null;
    const sfx = shield ? Math.sin(shield.mesh.rotation.y) : 0, sfz = shield ? Math.cos(shield.mesh.rotation.y) : 0;
    // The player is badly hurt: the squad closes in round them.
    const guard = h.ability.playerHealth() < 0.35;
    // No shot for a while: a spot with a line beats staying put.
    const blind = m.noLosT > 1.2;
    let best = cands[0];
    let bestS = -Infinity;
    for (const c of cands) {
      const dAnchor = Math.hypot(c.x - this.ax, c.z - this.az);
      if (dAnchor > ZONE_R) continue;
      const dPlayer = Math.hypot(c.x - px, c.z - pz);
      if (dPlayer < PERSONAL + 1.5) continue;
      // Never inside a relay field.
      if (this.host.safe(c.x, c.z, _safe)) continue;
      // Somewhere a body fits, and not a spot that already proved unreachable.
      if (c !== cands[0] && (this.isBad(c.x, c.z) || !this.nav.free(c.x, c.z, BODY))) continue;
      let s = 0;
      if (shield) {
        const ex = c.x - shield.mesh.position.x, ez = c.z - shield.mesh.position.z;
        const el = Math.hypot(ex, ez) || 1;
        const front = (ex * sfx + ez * sfz) / el; // 1 = dead ahead of the shield
        s += front < 0.35 ? (0.35 - front) * 18 * (0.4 + this.skill) : -(front - 0.35) * 14;
      }
      if (guard && dPlayer > 14) s -= (dPlayer - 14) * 1.6;
      // Spread from squadmates (their chosen spots, or where they stand).
      for (const o of this.mates) {
        if (o === m || o.downed) continue;
        const ox = o.spot ? o.spot.x : o.x, oz = o.spot ? o.spot.z : o.z;
        const d = Math.hypot(c.x - ox, c.z - oz);
        if (d < MATE_GAP + 1) s -= 40;
        else if (d < 10) s -= (10 - d) * 1.5;
      }
      const dT = Math.hypot(c.x - tx, c.z - tz);
      s -= Math.abs(dT - pref) * 0.55;
      // Robots in reach of the spot: a body in melee range is a body on the floor.
      for (const e of threats) {
        const d = Math.hypot(c.x - e.mesh.position.x, c.z - e.mesh.position.z);
        if (d < 9) s -= (9 - d) * 4;
      }
      if (c.cover) s += (10 + 8 * this.skill) * (pinned ? 2.2 : 1);
      if (!this.clearLine(props, c.x, c.z, tx, tz)) s -= blind ? 60 : 28;
      s -= Math.hypot(c.x - m.x, c.z - m.z) * (pinned ? 0.18 : 0.32);
      // Never in the player's line of fire.
      const rx = c.x - px, rz = c.z - pz;
      const along = rx * fx + rz * fz;
      const lat = Math.abs(rx * fz - rz * fx);
      if (along > 0 && along < 55 && lat < 3 + along * 0.12) s -= 35;
      // Crossfire: veterans spread off the player's axis to the target.
      const ang = Math.abs(shortAngle(Math.atan2(c.x - tx, c.z - tz) - Math.atan2(px - tx, pz - tz)));
      s += Math.sin(Math.min(ang, Math.PI / 2)) * 7 * this.skill;
      // Stability: don't twitch between equal spots (unless there's no shot from here).
      if (!blind && m.spot && Math.hypot(c.x - m.spot.x, c.z - m.spot.z) < 2.5) s += 5;
      if (s > bestS) { bestS = s; best = c; }
    }
    if (blind && Math.hypot(best.x - m.x, best.z - m.z) > 4) {
      m.noLosT = 0;
      this.barkEv(m, 'noShot', 12);
    } else if (shield && this.skill > 0.3 && Math.hypot(best.x - m.x, best.z - m.z) > 5) {
      this.barkEv(m, 'flank', 18);
    }
    return { x: best.x, z: best.z, cover: best.cover };
  }
  private cands: { x: number; z: number; cover: boolean }[] = [];

  /**
   * The player has stopped and nothing is shooting: a perimeter spot in this
   * Warden's own arc (front-left / front-right / rear) beside cover if there is
   * any, out of every relay field.
   */
  private postSpot(i: number): { x: number; z: number; cover: boolean } {
    const h = this.host;
    const px = h.player.x, pz = h.player.z;
    const arc = [0.85, -0.85, Math.PI][i % 3] + (i >= 3 ? 0.5 : 0);
    const a = this.formHd - arc;
    const ix = px + Math.sin(a) * 11, iz = pz + Math.cos(a) * 11;
    let best: { x: number; z: number; cover: boolean } = { x: ix, z: iz, cover: false };
    let bd = Infinity;
    const props = h.obstacles(ix, iz, 7);
    for (let k = 0; k < props.length; k++) {
      const o = props[k];
      if (!o.collidable || o.type === 'bush' || o.type === 'water' || o.radius < 0.7 || o.radius > 4) continue;
      // Kneel on the player's side of it, looking out past it.
      const dx = o.x - px, dz = o.z - pz;
      const d = Math.hypot(dx, dz) || 1;
      const cx = o.x - (dx / d) * (o.radius + 1.6), cz = o.z - (dz / d) * (o.radius + 1.6);
      const dp = Math.hypot(cx - px, cz - pz);
      if (dp < PERSONAL + 1.5 || dp > 17) continue;
      if (h.safe(cx, cz, _safe)) continue;
      if (this.isBad(cx, cz) || !this.nav.free(cx, cz, BODY)) continue;
      const score = Math.hypot(cx - ix, cz - iz);
      if (score < bd) { bd = score; best = { x: cx, z: cz, cover: true }; }
    }
    if (!best.cover && h.safe(best.x, best.z, _safe)) { best.x = _safe.x; best.z = _safe.z; }
    if (!best.cover && (!this.nav.free(best.x, best.z, BODY) || this.isBad(best.x, best.z)) && this.nav.nearestFree(best.x + 1.7, best.z, BODY, _free, 8)) {
      best.x = _free.x; best.z = _free.z;
    }
    return best;
  }

  /** Ground-plane line of sight against trunks and rocks. */
  private clearLine(props: JeepObstacle[], ax: number, az: number, bx: number, bz: number): boolean {
    const sx = bx - ax, sz = bz - az;
    const L2 = sx * sx + sz * sz;
    if (L2 < 1e-4) return true;
    for (let k = 0; k < props.length; k++) {
      const o = props[k];
      if (!o.collidable || o.type === 'bush' || o.type === 'water') continue;
      let u = ((o.x - ax) * sx + (o.z - az) * sz) / L2;
      if (u <= 0.04 || u >= 0.96) continue;
      u = u < 0 ? 0 : u > 1 ? 1 : u;
      const dx = ax + sx * u - o.x, dz = az + sz * u - o.z;
      const r = o.radius * 0.85;
      if (dx * dx + dz * dz < r * r) return false;
    }
    return true;
  }

  private move(m: Mate, i: number, dt: number, live: boolean): void {
    const h = this.host;
    const px = h.player.x, pz = h.player.z;
    if (m.dash) { this.dashStep(m, dt); m.vx = 0; m.vz = 0; return; }
    let tx: number, tz: number;
    let speed: number;
    /** The pace of the thing they're keeping up with (the player, on the march). */
    let pace = 0;
    // Posted up round a stopped player (see think / postSpot).
    const posted = m.mode === 'follow' && live && !!m.spot && this.stillT > 2.5;
    if ((m.mode === 'follow' || !live) && !posted) {
      const [bDeg, dist] = SLOTS[m.slot];
      // The formation breathes: each Warden drifts a little inside their slot.
      const a = this.formHd - (bDeg * Math.PI) / 180 + Math.sin(this.time * 0.13 + m.seed) * 0.21 + m.slotBias;
      const dd = dist + Math.sin(this.time * 0.09 + m.seed * 1.7) * 1.6;
      tx = px + Math.sin(a) * dd;
      tz = pz + Math.cos(a) * dd;
      const rx = m.x - px, rz = m.z - pz;
      const r = Math.hypot(rx, rz);
      if (r > 85) {
        // Left far behind (the Mule drove off, a long sprint): catch up out of sight.
        const back = this.formHd + Math.PI + (Math.random() - 0.5) * 0.8;
        const spot = this.clearAround(px + Math.sin(back) * 18, pz + Math.cos(back) * 18);
        if (h.safe(spot.x, spot.z, _safe)) { spot.x = _safe.x; spot.z = _safe.z; }
        m.x = spot.x; m.z = spot.z; m.vx = 0; m.vz = 0;
        return;
      }
      // The slot is on the far side of the player: walk AROUND them.
      const dAng = shortAngle(Math.atan2(tx - px, tz - pz) - Math.atan2(rx, rz));
      if (Math.abs(dAng) > 0.7 && r < dist + 8) {
        const ringR = Math.max(PERSONAL + 2.5, Math.min(r, dist));
        const wa = Math.atan2(rx, rz) + Math.sign(dAng) * Math.min(Math.abs(dAng), 0.75);
        tx = px + Math.sin(wa) * ringR;
        tz = pz + Math.cos(wa) * ringR;
      }
      const d = Math.hypot(tx - m.x, tz - m.z);
      // March at the player's pace, and close any gap on top of it — a walking
      // Warden (18 u/s) used to out-pace a jogging squad (17) until they were
      // 30 back. The slot moves with the player, so it's never "arrived at".
      pace = Math.hypot(this.pvx, this.pvz);
      // Well behind (a sprinting Warden is as fast as their own sprint): flat out —
      // they're behind the player, out of the shot, and the detours round trunks add up.
      const cap = d > 26 ? SPRINT * 1.25 : SPRINT;
      speed = Math.min(cap, Math.max(d > 7 ? RUN * 0.7 : WALK, pace * 1.08 + Math.max(0, d - 3) * 1.15));
    } else if (posted) {
      tx = m.spot!.x; tz = m.spot!.z;
      speed = Math.hypot(tx - m.x, tz - m.z) > 12 ? RUN : WALK;
    } else if (m.mode === 'revive' && m.reviveWho) {
      const v = m.reviveWho;
      tx = v.x + Math.sin(i * 2.1) * 2.6;
      tz = v.z + Math.cos(i * 2.1) * 2.6;
      speed = SPRINT;
    } else if (m.spot) {
      tx = m.spot.x; tz = m.spot.z;
      // In position and shooting: a step to the side now and then (no cover to hide behind).
      const there = Math.hypot(tx - m.x, tz - m.z) < 1.5;
      if (there && !m.spot.cover && m.target && this.skill > 0.15) {
        m.strafeT -= dt;
        if (m.strafeT <= 0) {
          m.strafeT = 1.3 + Math.random() * 1.6;
          const ex = m.target.mesh.position.x - m.x, ez = m.target.mesh.position.z - m.z;
          const el = Math.hypot(ex, ez) || 1;
          const sgn = Math.random() < 0.5 ? -1 : 1;
          m.strafeX = (-ez / el) * 2.6 * sgn;
          m.strafeZ = (ex / el) * 2.6 * sgn;
        }
        tx += m.strafeX; tz += m.strafeZ;
      }
      // A robot in their face: back off while shooting.
      const n = nearest(this.liveThreats(), m.x, m.z);
      if (n) {
        const ex = m.x - n.mesh.position.x, ez = m.z - n.mesh.position.z;
        const ed = Math.hypot(ex, ez);
        if (ed < 7 && ed > 1e-3) { tx = m.x + (ex / ed) * 6; tz = m.z + (ez / ed) * 6; }
      }
      const d = Math.hypot(tx - m.x, tz - m.z);
      speed = m.mode === 'fallback' ? SPRINT : d > 18 ? SPRINT : d > 3 ? RUN : WALK * 0.75;
    } else {
      tx = m.x; tz = m.z; speed = 0;
    }
    // Standing in the player's line of fire: get out of it (sideways, the way they already lean).
    if (live && m.mode !== 'revive' && !h.inJeep()) {
      const hd = h.playerHeading();
      const fx = Math.sin(hd), fz = Math.cos(hd);
      const rx = m.x - px, rz = m.z - pz;
      const along = rx * fx + rz * fz;
      const lat = rx * fz - rz * fx; // along (fz, −fx)
      if (along > 2 && along < 50 && Math.abs(lat) < 2.4 + along * 0.05) {
        const side = lat >= 0 ? 1 : -1;
        tx = m.x + fz * side * 5;
        tz = m.z - fx * side * 5;
        speed = Math.max(speed, RUN);
        if (this.liveThreats().length > 0) this.barkEv(m, 'outOfLine', 16);
      }
    }
    // Keep inside the zone that follows the player.
    const zx = tx - px, zz = tz - pz;
    const zd = Math.hypot(zx, zz);
    if (m.mode !== 'revive' && zd > ZONE_R + 4) { tx = px + (zx / zd) * (ZONE_R + 4); tz = pz + (zz / zd) * (ZONE_R + 4); }
    // Never walk into a relay field.
    if (h.safe(tx, tz, _safe)) { tx = _safe.x; tz = _safe.z; }
    // The goal has to be somewhere a body fits (a slot, a strafe step or a
    // back-off point inside a trunk is a spot they'd circle forever).
    if (speed > 0 && !this.nav.free(tx, tz, BODY) && this.nav.nearestFree(tx, tz, BODY, _free, 8)) { tx = _free.x; tz = _free.z; }
    if (m.slotBias !== 0) m.slotBias *= Math.exp(-dt / 14);
    // Slipping out of a pinch (the watchdog's last resort): a short slide.
    if (m.slip) {
      const sl = m.slip;
      sl.t += dt;
      const u = smooth(clamp01(sl.t / SLIP_S));
      m.x = lerp(sl.fx, sl.tx, u);
      m.z = lerp(sl.fz, sl.tz, u);
      m.vx = 0; m.vz = 0;
      m.yaw += shortAngle(Math.atan2(sl.tx - sl.fx, sl.tz - sl.fz) - m.yaw) * Math.min(1, dt * 10);
      if (sl.t >= SLIP_S) { m.slip = null; m.pathN = 0; }
      m.y = h.groundY(m.x, m.z);
      return;
    }
    const dx = tx - m.x, dz = tz - m.z;
    const d = Math.hypot(dx, dz);
    const goal = d > 1.2 && speed > 0;
    let wvx = 0, wvz = 0;
    let want = 0;
    if (goal) {
      // Reloading slows them to a walk; a stim does the opposite.
      // (On the march they reload on the move, keeping the player's pace.)
      if (m.reloadT > 0 && m.mode !== 'fallback') speed = Math.min(speed, Math.max(WALK, pace * 0.95));
      if (m.id === 'scout' && m.abilityT > 0) speed *= 1.75;
      // Arrive: ease off over the last few units instead of slamming to a stop.
      // (Relative to a moving slot: its own pace plus the closing speed.)
      want = Math.min(speed, Math.max(WALK * 0.45, pace + (d - 0.6) * 2.4));
      // Route: straight when the walk is clear, else along a planned path.
      let sx = tx, sz = tz;
      m.pathAge += dt;
      if (this.nav.lineFree(m.x, m.z, tx, tz, BODY)) {
        m.pathN = 0;
      } else {
        // The goal moves with the player: keep the route fresh (a stale one aims at
        // where the slot WAS — measured worse than replanning, which is cheap).
        const drift = Math.hypot(tx - m.pathGX, tz - m.pathGZ);
        if (m.pathN <= 0 || m.pathI >= m.pathN || drift > 3 || m.pathAge > 2.5) this.replan(m, tx, tz, PLAN_CLEAR);
        if (m.pathN > 0) {
          // Reached a corner, or the next one is already in clear view: on to the next leg.
          while (m.pathI < m.pathN - 1 && Math.hypot(m.path[m.pathI * 2] - m.x, m.path[m.pathI * 2 + 1] - m.z) < WAYPOINT_R) m.pathI++;
          m.pathSkipT -= dt;
          if (m.pathI < m.pathN - 1 && m.pathSkipT <= 0) {
            m.pathSkipT = 0.25;
            if (this.nav.lineFree(m.x, m.z, m.path[m.pathI * 2 + 2], m.path[m.pathI * 2 + 3], BODY)) m.pathI++;
          }
          sx = m.path[m.pathI * 2];
          sz = m.path[m.pathI * 2 + 1];
        }
      }
      const sdx = sx - m.x, sdz = sz - m.z;
      const sd = Math.hypot(sdx, sdz) || 1;
      wvx = (sdx / sd) * want;
      wvz = (sdz / sd) * want;
      // Off-plan (clear walk, or no plan possible): bend round a trunk in the way.
      if (m.pathN <= 0 && this.avoid(m, wvx, wvz, want)) { wvx = _steer.x; wvz = _steer.z; }
    }
    // Accelerate toward the wanted velocity (quicker to stop than to start).
    const brake = !goal || wvx * m.vx + wvz * m.vz < 0;
    const acc = (brake ? 75 : 46 + Math.min(24, pace)) * dt;
    let ax = wvx - m.vx, az = wvz - m.vz;
    const al = Math.hypot(ax, az);
    if (al > acc) { ax *= acc / al; az *= acc / al; }
    m.vx += ax; m.vz += az;
    m.x += m.vx * dt;
    m.z += m.vz * dt;
    if (live) this.watch(m, dt, goal ? d : 0, want, tx, tz);
    const sp = Math.hypot(m.vx, m.vz);
    const moving = sp > 2.5;
    if (!m.target) {
      if (sp > 2) {
        m.yaw += shortAngle(Math.atan2(m.vx, m.vz) - m.yaw) * Math.min(1, dt * 8);
      } else {
        // Idle: they watch their arc — sweeping the treeline, not staring at the player's back.
        m.scanT -= dt;
        if (m.scanT <= 0) {
          m.scanT = 2.2 + Math.random() * 3;
          const base = posted ? Math.atan2(m.x - px, m.z - pz) : this.formHd;
          m.scanYaw = base + (Math.random() - 0.5) * (posted ? 1.6 : 1.1);
        }
        m.yaw += shortAngle(m.scanYaw - m.yaw) * Math.min(1, dt * 2.2);
      }
    }
    if (moving && m.crouch) { m.crouch = false; h.rpm.setCrouch(m.rid, false); }
    // Kneel: in cover and fighting, posted at cover, reloading in position, or reviving.
    const wantCrouch = !moving && (
      (m.mode === 'fight' && !!m.spot?.cover && m.weapon !== 'shotgun' && this.skill > 0.2)
      || (posted && !!m.spot?.cover && this.skill > 0.3)
      || m.reloadT > 0 || (m.mode === 'revive' && m.reviveProg > 0));
    if (wantCrouch !== m.crouch) { m.crouch = wantCrouch; h.rpm.setCrouch(m.rid, wantCrouch); }
    m.y = h.groundY(m.x, m.z);
  }

  // ── Getting unstuck ───────────────────────────────────────────────────────
  /** Plan a route to (tx, tz) (budgeted per frame); a squeeze when the roomy plan fails. */
  private replan(m: Mate, tx: number, tz: number, clear: number): void {
    m.pathGX = tx; m.pathGZ = tz;
    m.pathAge = 0;
    if (this.planBudget <= 0) { m.pathAge = 2.2; return; } // try again in a frame or two
    this.planBudget--;
    let n = this.nav.plan(m.x, m.z, tx, tz, clear, m.path);
    if (n === -1 && clear > SQUEEZE_CLEAR) n = this.nav.plan(m.x, m.z, tx, tz, SQUEEZE_CLEAR, m.path);
    if (n > 0) { m.pathN = n; m.pathI = 0; m.pathFail = 0; m.pathSkipT = 0.25; return; }
    m.pathN = 0;
    if (n === -1) {
      // No way through to there: forget that spot and think again.
      m.pathFail++;
      if (m.pathFail >= 2) {
        this.markBad(tx, tz);
        m.pathFail = 0;
        m.decideT = Math.min(m.decideT, 0.05);
        m.slotBias += (m.seed % 2 < 1 ? 1 : -1) * 0.8;
      }
    }
  }

  /**
   * The watchdog: every half second, compare the last two seconds of travel
   * they WANTED with the ground they actually made toward the goal. Wedged
   * between trunks, or shuffling to and fro in a pocket, both read the same:
   * lots of wanting, no getting there.
   */
  private watch(m: Mate, dt: number, goalD: number, want: number, tx: number, tz: number): void {
    m.wantTravel += want * dt;
    m.watchT -= dt;
    if (m.watchT > 0) return;
    m.watchT = 0.5;
    const k = m.watchK = (m.watchK + 1) & 3;
    const ox = m.watchX[k], oz = m.watchZ[k], ogd = m.watchGD[k], ow = m.watchW[k];
    m.watchX[k] = m.x; m.watchZ[k] = m.z; m.watchGD[k] = goalD; m.watchW[k] = m.wantTravel;
    const wanted = m.wantTravel - ow;
    const net = Math.hypot(m.x - ox, m.z - oz);
    const closed = ogd - goalD;
    if (goalD > 2.5 && wanted > 7 && net < wanted * 0.22 && closed < 1.5) this.onStuck(m, tx, tz);
    else m.stuck = Math.max(0, m.stuck - 0.5);
  }

  private onStuck(m: Mate, tx: number, tz: number): void {
    m.stuck += 0.5;
    if (m.stuck === 0.5) this.stuckEvents++;
    if (m.stuck <= 0.5) { this.replan(m, tx, tz, PLAN_CLEAR); return; }      // 1: a fresh plan
    if (m.stuck <= 1.0) { this.replan(m, tx, tz, SQUEEZE_CLEAR); return; }   // 2: squeeze through
    if (m.stuck <= 2.0) {                                                     // 3: give that spot up
      this.markBad(tx, tz);
      m.slotBias += (m.seed % 2 < 1 ? 1 : -1) * 0.9;
      m.decideT = Math.min(m.decideT, 0.05);
      m.spot = null;
      m.pathN = 0;
      if (m.stuck === 1.5) this.barkEv(m, 'stuck', 25);
      return;
    }
    this.unstick(m, tx, tz);                                                  // 4: get them out
    m.stuck = 0;
  }

  /**
   * Last resort: a short slide to the nearest free ground on the way to the
   * goal (reads as squeezing past) — or, out of the player's sight, a clean
   * step to an open spot near them.
   */
  private unstick(m: Mate, tx: number, tz: number): void {
    const h = this.host;
    this.unsticks++;
    let dx = tx - m.x, dz = tz - m.z;
    const d = Math.hypot(dx, dz) || 1;
    dx /= d; dz /= d;
    let found = false;
    for (const step of UNSTICK_STEPS) {
      if (this.nav.nearestFree(m.x + dx * step, m.z + dz * step, PLAN_CLEAR, _free, 3)
        && this.nav.plan(_free.x, _free.z, tx, tz, PLAN_CLEAR, _probe) >= 0) { found = true; break; }
    }
    const seen = this.visibleToPlayer(m.x, m.z);
    if (!found || !seen) {
      // Somewhere open behind the player's track, out of every field.
      const back = this.formHd + Math.PI + (Math.random() - 0.5) * 1.2;
      const px = h.player.x + Math.sin(back) * 11, pz = h.player.z + Math.cos(back) * 11;
      if (!this.nav.nearestFree(px, pz, PLAN_CLEAR, _free, 9)) { _free.x = px; _free.z = pz; }
      if (h.safe(_free.x, _free.z, _safe)) { _free.x = _safe.x; _free.z = _safe.z; }
      if (!seen) {
        m.x = _free.x; m.z = _free.z; m.vx = 0; m.vz = 0; m.pathN = 0;
        m.y = h.groundY(m.x, m.z);
        return;
      }
    }
    m.slip = { fx: m.x, fz: m.z, tx: _free.x, tz: _free.z, t: 0 };
    m.pathN = 0;
  }

  /** Roughly: is (x, z) on the player's screen right now? */
  private visibleToPlayer(x: number, z: number): boolean {
    const h = this.host;
    const dx = x - h.player.x, dz = z - h.player.z;
    const d = Math.hypot(dx, dz);
    if (d < 4) return true;
    if (d > 70) return false;
    if (Math.abs(shortAngle(Math.atan2(dx, dz) - h.playerHeading())) > 1.05) return false;
    return this.nav.lineFree(h.player.x, h.player.z, x, z, 0.2);
  }

  private markBad(x: number, z: number): void {
    const until = this.time + 12;
    for (const b of this.bad) if (Math.hypot(b.x - x, b.z - z) < 2) { b.until = until; return; }
    if (this.bad.length >= 16) this.bad.shift();
    this.bad.push({ x, z, until });
  }

  private isBad(x: number, z: number): boolean {
    for (let k = 0; k < this.bad.length; k++) {
      const b = this.bad[k];
      if (b.until > this.time && (b.x - x) ** 2 + (b.z - z) ** 2 < 3.2 * 3.2) return true;
    }
    return false;
  }

  /**
   * Local steering: if a trunk or rock sits in the next few metres of the
   * wanted path, bend the velocity round it (to the side away from its
   * centre) — a curve round the tree instead of walking into it and being
   * shoved out. Writes the new velocity into `_steer`.
   */
  private avoid(m: Mate, vx: number, vz: number, sp: number): boolean {
    if (sp < 1e-3) return false;
    const ux = vx / sp, uz = vz / sp;
    const L = 4.5;
    const near = this.host.obstacles(m.x + ux * L * 0.5, m.z + uz * L * 0.5, L * 0.5 + 4);
    let hitAlong = Infinity, hitLat = 0, hitR = 0;
    for (let k = 0; k < near.length; k++) {
      const o = near[k];
      if (!o.collidable || o.type === 'bush') continue;
      const ox = o.x - m.x, oz = o.z - m.z;
      const along = ox * ux + oz * uz;
      if (along < 0 || along > L + o.radius) continue;
      const lat = ox * uz - oz * ux;
      if (Math.abs(lat) >= o.radius + 1.3) continue;
      if (along < hitAlong) { hitAlong = along; hitLat = lat; hitR = o.radius; }
    }
    if (hitAlong === Infinity) return false;
    const side = hitLat >= 0 ? -1 : 1;
    const k = 1 - Math.min(1, hitAlong / (L + hitR));
    let nx = ux * (1 - 0.7 * k) + uz * side * (0.45 + 0.6 * k);
    let nz = uz * (1 - 0.7 * k) - ux * side * (0.45 + 0.6 * k);
    const nl = Math.hypot(nx, nz) || 1;
    nx /= nl; nz /= nl;
    _steer.x = nx * sp;
    _steer.z = nz * sp;
    return true;
  }

  /** Squadmates apart, out of props and out of the player's personal space. */
  private separate(jeep: StoryJeep | null): void {
    const h = this.host;
    const px = h.player.x, pz = h.player.z;
    const onFoot = (m: Mate) => !m.downed && (m.mode === 'follow' || m.mode === 'fight' || m.mode === 'fallback' || m.mode === 'revive');
    for (let i = 0; i < this.mates.length; i++) {
      for (let j = i + 1; j < this.mates.length; j++) {
        const a = this.mates[i], b = this.mates[j];
        if (!onFoot(a) || !onFoot(b)) continue;
        const dx = b.x - a.x, dz = b.z - a.z;
        const d = Math.hypot(dx, dz);
        if (d >= MATE_GAP) continue;
        const ux = d > 1e-4 ? dx / d : 1, uz = d > 1e-4 ? dz / d : 0;
        const push = (MATE_GAP - d) * 0.5;
        a.x -= ux * push; a.z -= uz * push;
        b.x += ux * push; b.z += uz * push;
      }
    }
    const inJeep = h.inJeep();
    for (const m of this.mates) {
      if (!onFoot(m)) continue;
      // Out of props — twice, so a Warden pinched between two trunks settles
      // in the gap instead of being bounced from one into the other.
      if (!m.slip) {
        for (let pass = 0; pass < 2; pass++) {
          const near = h.obstacles(m.x, m.z, 7);
          let moved = false;
          for (let k = 0; k < near.length; k++) {
            const o = near[k];
            if (!o.collidable) continue;
            const ox = m.x - o.x, oz = m.z - o.z;
            const od = Math.hypot(ox, oz);
            const min = o.radius + BODY;
            if (od < min && od > 1e-4) { m.x += (ox / od) * (min - od); m.z += (oz / od) * (min - od); moved = true; }
          }
          if (!moved) break;
        }
      }
      // The Mule is solid.
      if (jeep && jeep.isPlaced) {
        const jx = m.x - jeep.x, jz = m.z - jeep.z;
        const jd = Math.hypot(jx, jz);
        if (jd < 4.2 && jd > 1e-4) { m.x = jeep.x + (jx / jd) * 4.2; m.z = jeep.z + (jz / jd) * 4.2; }
      }
      if (inJeep) continue;
      const rx = m.x - px, rz = m.z - pz;
      const r = Math.hypot(rx, rz);
      if (r < PERSONAL) {
        const ux = r > 1e-3 ? rx / r : Math.sin(this.formHd + Math.PI);
        const uz = r > 1e-3 ? rz / r : Math.cos(this.formHd + Math.PI);
        m.x = px + ux * PERSONAL;
        m.z = pz + uz * PERSONAL;
      }
      m.y = h.groundY(m.x, m.z);
    }
  }

  // ── Support: VOS patches people up; someone gets the downed back on their feet ──
  private supportAndRevive(dt: number, live: boolean): void {
    if (!live) return;
    const downed = this.mates.filter((m) => m.downed);
    // Natural recovery once out of the fire for a while.
    for (const m of this.mates) {
      if (m.downed || m.hp >= MATE_HP) continue;
      if (m.sinceHurt > 6) { m.hp = Math.min(MATE_HP, m.hp + 2.5 * dt); this.host.rpm.setVitals(m.rid, m.hp, MATE_HP); }
    }
    const medic = this.mates.find((m) => m.id === 'medic' && !m.downed && (m.mode === 'follow' || m.mode === 'fight' || m.mode === 'fallback' || m.mode === 'revive'));
    if (medic) {
      for (const o of this.mates) {
        if (o === medic || o.downed || o.hp >= MATE_HP) continue;
        if (Math.hypot(o.x - medic.x, o.z - medic.z) > 12) continue;
        o.hp = Math.min(MATE_HP, o.hp + (o.sinceHurt > 2 ? 6 : 2.5) * dt);
        this.host.rpm.setVitals(o.rid, o.hp, MATE_HP);
        if (o.hp < MATE_HP * 0.6) this.barkEv(medic, 'patchMate', 18, o);
      }
    }
    // Assign a reviver to each downed Warden the player isn't already on.
    for (const v of downed) {
      if (this.playerRevive?.id === v.id) continue;
      if (this.mates.some((o) => o.reviveWho === v)) continue;
      // Robots right on top of them? Nobody walks into that (except the medic, later).
      const hot = this.liveThreats().some((e) => Math.hypot(e.mesh.position.x - v.x, e.mesh.position.z - v.z) < 8);
      let best: Mate | null = null;
      let bd = Infinity;
      for (const o of this.mates) {
        if (o === v || o.downed || o.reviveWho || o.mode === 'seat' || o.mode === 'board' || o.mode === 'alight') continue;
        if (o.hp < MATE_HP * 0.3) continue;
        const isMedic = o.id === 'medic';
        if (!isMedic && (this.skill < 0.2 || hot)) continue;
        const d = Math.hypot(o.x - v.x, o.z - v.z) * (isMedic ? 0.4 : 1);
        if (d < bd) { bd = d; best = o; }
      }
      if (best) {
        best.reviveWho = v;
        best.reviveProg = 0;
        best.mode = 'revive';
        best.barkT = Math.min(best.barkT, this.time);
        this.barkEv(best, 'goingToRevive', 4, v);
      }
    }
    for (const o of this.mates) {
      const v = o.reviveWho;
      if (!v) continue;
      if (!v.downed || o.downed) { o.reviveWho = null; o.reviveProg = 0; continue; }
      if (Math.hypot(o.x - v.x, o.z - v.z) > 3.6) continue;
      o.reviveProg += dt / (o.id === 'medic' ? REVIVE_BY_MEDIC : REVIVE_BY_MATE);
      o.yaw += shortAngle(Math.atan2(v.x - o.x, v.z - o.z) - o.yaw) * Math.min(1, dt * 8);
      if (o.reviveProg >= 1) {
        o.reviveWho = null;
        o.reviveProg = 0;
        o.mode = 'fight';
        this.getUp(v, false);
      }
    }
  }

  // ── Gunplay ──────────────────────────────────────────────────────────────
  /**
   * Who to shoot. Rookies: whatever is closest to them. Veterans: whatever is
   * about to hurt the player, finishing damaged robots, sharing targets out so
   * two guns aren't on one robot while another walks up — except that anything
   * closing on the player, or a heavy, is everybody's business. A robot they
   * can't see costs a lot; the one they're already on costs a little less.
   */
  private pickTarget(m: Mate, threats: Enemy[], range: number): Enemy | null {
    const h = this.host;
    const s = this.skill;
    let best: Enemy | null = null;
    let bestCost = Infinity;
    const range2 = range * range;
    for (let k = 0; k < threats.length; k++) {
      const e = threats[k];
      const p = e.mesh.position;
      const dSelf2 = (p.x - m.x) ** 2 + (p.z - m.z) ** 2;
      if (dSelf2 >= range2) continue;
      const dSelf = Math.sqrt(dSelf2);
      const dPlayer = Math.hypot(p.x - h.player.x, p.z - h.player.z);
      const hurt = e.maxHealth > 0 ? e.health / e.maxHealth : 1;
      const big = e.type === 'tank' || e.type === 'boss' || e.isMiniBoss === true;
      let cost = dSelf * (1 - s * 0.6) + dPlayer * s * 0.7 - (1 - hurt) * 10 * s;
      // Closing on the player: protect them (veterans much more than rookies).
      if (dPlayer < 14) cost -= (14 - dPlayer) * (1.5 + 4 * s);
      if (big) cost -= 4 * s;
      // A Howler shields everything round it: it dies first.
      if (e.type === 'howler') cost -= 8 + 10 * s;
      // Shared out: another Warden is already on it.
      const others = (this.engaged.get(e) ?? 0) - (m.target === e ? 1 : 0);
      if (others > 0 && !big && dPlayer >= 14) cost += others * 9 * (0.4 + s);
      if (e.allyAggressor === m.proxy) cost -= 12;
      if (e === m.target) cost -= 4;
      // Can't see it from here (only checked for the few that are otherwise worth it).
      if (cost < bestCost + 25 && !this.lineTo(m, p.x, p.z, dSelf)) cost += 25;
      if (cost < bestCost) { bestCost = cost; best = e; }
    }
    return best;
  }

  private lineTo(m: Mate, x: number, z: number, d: number): boolean {
    return this.clearLine(this.host.obstacles((m.x + x) / 2, (m.z + z) / 2, d / 2 + 3), m.x, m.z, x, z);
  }

  /**
   * Aim, then fire one REAL round (or a shotgun's pellets) along it. The aim
   * point is the target's chest, led by its tracked velocity × the round's
   * flight time × this Warden's lead skill; the error is a bell curve whose
   * width depends on the gun, the shooter's skill, moving or kneeling, how
   * long they've held the aim (it settles) and the recoil bloom of the burst.
   */
  private shoot(m: Mate, t: Enemy, w: WeaponStats, weaponKey: string, from: THREE.Vector3, moving: boolean, mult: number, heavy: boolean): void {
    const h = this.host;
    const s = this.skill;
    const tp = t.mesh.position;
    const sc = h.enemyScale(t);
    _aim.set(tp.x, tp.y + 1.25 * sc, tp.z);
    const dist = _aim.distanceTo(from);
    const tof = dist / (ROUND_SPEED[weaponKey] ?? 180);
    const lead = lerp(0.15, 0.95, s);
    _aim.x += m.tvx * tof * lead;
    _aim.z += m.tvz * tof * lead;
    _dir.subVectors(_aim, from).normalize();
    _right.crossVectors(_dir, _UP);
    if (_right.lengthSq() < 1e-6) _right.set(1, 0, 0);
    _right.normalize();
    _upv.crossVectors(_right, _dir).normalize();
    const settleT = lerp(0.9, 0.3, s);
    const sigma = w.spread * lerp(0.07, 0.022, s)
      * (moving ? 1.45 : 1) * (m.crouch ? 0.85 : 1)
      * (1 + Math.exp(-m.aimHold / settleT))
      + m.bloom;
    const ex = gauss() * sigma, ey = gauss() * sigma * 0.75;
    _dir.addScaledVector(_right, ex).addScaledVector(_upv, ey).normalize();
    m.bloom = Math.min(0.08, m.bloom + w.recoil);
    // A cloaked Warden's hits don't give her away.
    const aggro = !m.cloaked && Math.random() < 0.35 ? m.proxy : null;
    h.report(from, weaponKey, heavy);
    const pellets = w.pellets ?? 1;
    if (pellets === 1) {
      h.round(from, _dir, weaponKey, w.damage * this.damageMult * mult, heavy, aggro, m.id);
    } else {
      const per = (w.damage * this.damageMult * mult * 1.1) / pellets;
      for (let k = 0; k < pellets; k++) {
        _pel.copy(_dir)
          .addScaledVector(_right, gauss() * PELLET_CONE)
          .addScaledVector(_upv, gauss() * PELLET_CONE * 0.7)
          .normalize();
        h.round(from, _pel, weaponKey, per, heavy, k === 0 ? aggro : null, m.id);
      }
    }
    this.shots++;
    if (w.kick > 0) h.rpm.kick(m.rid, w.kick);
  }

  /** Track the target's ground velocity (for the lead) and how long the aim has been on it. */
  private trackTarget(m: Mate, t: Enemy, dt: number): void {
    const p = t.mesh.position;
    if (m.lastT === t && dt > 0) {
      const vx = (p.x - m.lastTX) / dt, vz = (p.z - m.lastTZ) / dt;
      // A teleport (blink, respawn) is not a velocity.
      if (vx * vx + vz * vz < 60 * 60) {
        const k = Math.min(1, dt * 5);
        m.tvx += (vx - m.tvx) * k;
        m.tvz += (vz - m.tvz) * k;
      }
      m.aimHold += dt;
    } else {
      m.tvx = 0; m.tvz = 0;
      m.aimHold = 0;
    }
    m.lastT = t;
    m.lastTX = p.x;
    m.lastTZ = p.z;
  }

  private combat(m: Mate, dt: number, live: boolean): void {
    if (m.downed || !live) return;
    const h = this.host;
    const w = WEAPON[m.weapon] ?? WEAPON.pistol;
    m.bloom *= Math.exp(-dt * 4);
    if (m.suppress > 0) m.suppress -= dt;
    // Reloading: nothing else happens with the gun.
    if (m.reloadT > 0) {
      m.reloadT -= dt;
      if (m.reloadT <= 0) m.mag = w.mag;
      if (m.target) this.trackTarget(m, m.target, dt);
      return;
    }
    if (m.mode === 'revive' && m.reviveProg > 0) return; // hands busy
    const range = w.range * this.rangeMult;
    m.retargetT -= dt;
    if (m.retargetT <= 0 || (m.target && (m.target.dead || m.target.health <= 0 || m.target.hijacked))) {
      m.retargetT = this.reaction * (0.8 + Math.random() * 0.4);
      const next = this.pickTarget(m, this.liveThreats(), range);
      if (next && next !== m.target) {
        m.fireT = Math.max(m.fireT, this.settle * (0.7 + Math.random() * 0.6));
        m.losT = 0;
        // Something closing on the player: say so as they swing onto it.
        const dP = Math.hypot(next.mesh.position.x - h.player.x, next.mesh.position.z - h.player.z);
        if (dP < 9 && this.skill > 0.25) this.barkEv(m, 'coverPlayer', 10);
      }
      m.target = next;
    }
    const t = m.target;
    if (!t) { m.pitch *= Math.max(0, 1 - dt * 4); m.noLosT = 0; return; }
    this.trackTarget(m, t, dt);
    const tp = t.mesh.position;
    const dx = tp.x - m.x, dz = tp.z - m.z;
    const flat = Math.hypot(dx, dz);
    // Line of sight, re-checked a few times a second.
    m.losT -= dt;
    if (m.losT <= 0) {
      m.losT = 0.3 + Math.random() * 0.15;
      m.hasLos = this.lineTo(m, tp.x, tp.z, flat);
    }
    if (!m.hasLos) {
      m.noLosT += dt;
      if (m.noLosT > 1.2) m.decideT = Math.min(m.decideT, 0.05);
    } else m.noLosT = 0;
    // The gun has to swing onto the target.
    const want = Math.atan2(dx, dz);
    const err = shortAngle(want - m.yaw);
    m.yaw += THREE.MathUtils.clamp(err, -this.turnRate * dt, this.turnRate * dt);
    const sc = h.enemyScale(t);
    m.pitch = THREE.MathUtils.clamp(Math.atan2(tp.y + 1.25 * sc - (m.y + 4.4), flat), -0.6, 0.6);
    if (Math.abs(err) > 0.2 || !m.hasLos) { m.aimHold = Math.min(m.aimHold, 0.15); return; }
    // Never through the player: hold fire and step aside.
    const px = h.player.x, pz = h.player.z;
    const L2 = flat * flat;
    const u = ((px - m.x) * dx + (pz - m.z) * dz) / Math.max(1e-4, L2);
    if (u > 0 && u < 1) {
      const cx = m.x + dx * u - px, cz = m.z + dz * u - pz;
      if (cx * cx + cz * cz < 2.4 * 2.4) { m.strafeT = 0; m.decideT = Math.min(m.decideT, 0.15); return; }
    }
    if (m.restT > 0) { m.restT -= dt; return; }
    m.fireT -= dt;
    if (m.fireT > 0) return;
    const oc = m.id === 'operative' && m.abilityT > 0;
    m.fireT = w.cadence * this.cadenceMult * (oc ? 0.5 : 1) * (0.85 + Math.random() * 0.3);
    if (m.shotsLeft <= 0) m.shotsLeft = w.burst;
    m.shotsLeft--;
    if (m.shotsLeft <= 0) m.restT = (0.5 + Math.random() * 0.9) * this.restMult * (oc ? 0.4 : 1);
    if (!h.rpm.getMuzzle(m.rid, _from)) _from.set(m.x, m.y + 4.4, m.z);
    const moving = Math.hypot(m.vx, m.vz) > 3;
    const powerMult = (oc ? 1.4 : 1) * (m.cloaked ? 1.5 : 1);
    this.shoot(m, t, w, m.weapon, _from, moving, powerMult, w.damage >= 30 || oc);
    if (!oc) m.mag--;
    if (m.mag <= 0) {
      m.reloadT = w.reload * (1.25 - 0.25 * this.skill);
      h.rpm.setReload(m.rid, m.reloadT);
      if (this.liveThreats().length > 1) this.barkEv(m, 'reload', 10);
      // Dry in the open with robots about: find cover to reload behind.
      if (!m.spot?.cover && this.liveThreats().length > 0) m.decideT = Math.min(m.decideT, 0.1);
      h.sound('reload_magout', m.x, m.y + 3.5, m.z, 0.3, 1);
    }
  }

  private gunner(m: Mate, dt: number, jeep: StoryJeep): void {
    const w = MOUNTED_GUN;
    const range = w.range * this.rangeMult;
    m.bloom *= Math.exp(-dt * 4);
    m.retargetT -= dt;
    if (m.retargetT <= 0 || (m.target && (m.target.dead || m.target.health <= 0 || m.target.hijacked))) {
      m.retargetT = this.reaction * (0.8 + Math.random() * 0.4);
      m.target = this.pickTarget(m, this.liveThreats(), range);
    }
    const t = m.target;
    if (!t) return;
    this.trackTarget(m, t, dt);
    const tp = t.mesh.position;
    m.yaw = Math.atan2(tp.x - m.x, tp.z - m.z);
    jeep.aimGun(tp.x, tp.y + 1.5, tp.z, dt);
    if (m.restT > 0) { m.restT -= dt; return; }
    m.fireT -= dt;
    if (m.fireT > 0) return;
    m.fireT = w.cadence * this.cadenceMult * (0.85 + Math.random() * 0.3);
    if (m.shotsLeft <= 0) m.shotsLeft = w.burst;
    m.shotsLeft--;
    if (m.shotsLeft <= 0) m.restT = (0.5 + Math.random() * 0.9) * this.restMult;
    jeep.mgMuzzle(_from);
    // Bouncing over the sand: the mount is never as steady as the ground.
    this.shoot(m, t, w, 'mounted', _from, true, 1, true);
  }

  private pose(m: Mate): void {
    this.host.rpm.setDirectPose(m.rid, m.x, m.y, m.z, m.yaw, m.pitch, false);
    m.proxy.mesh.position.set(m.x, m.y + PROXY_LIFT, m.z);
    m.proxy.health = m.hp;
    m.proxy.dead = m.downed || m.cloaked;
  }

  // ── Signature abilities ────────────────────────────────────────────────────
  private abilities(m: Mate, dt: number): void {
    if (m.abilityFlash > 0) m.abilityFlash -= dt;
    if (m.abilityT > 0) {
      m.abilityT -= dt;
      if (m.abilityT <= 0) this.endAbility(m);
    }
    if (m.charge) this.tickCharge(m, dt);
    if (m.abilityCd > 0) { m.abilityCd -= dt; return; }
    if (m.abilityT > 0 || m.dash || m.charge || m.mode === 'seat' || m.mode === 'board' || m.mode === 'alight') return;
    if (this.tryAbility(m)) {
      // Rookies take longer to trust their kit.
      m.abilityCd = ABILITY[m.id].cd * lerp(1.6, 1.0, this.skill) * (0.9 + Math.random() * 0.25);
      m.abilityFlash = 1.6;
    } else {
      m.abilityCd = 0.4; // look again shortly
    }
  }

  private endAbility(m: Mate): void {
    m.abilityT = 0;
    if (m.cloaked) {
      m.cloaked = false;
      this.host.rpm.setAvatarVisible(m.rid, true);
      this.host.ability.burst(m.x, m.y + 2.5, m.z, ABILITY.phantom.color);
    }
  }

  private robotsWithin(r: number, x: number, z: number): Enemy[] {
    const out: Enemy[] = [];
    for (const e of this.liveThreats()) if (Math.hypot(e.mesh.position.x - x, e.mesh.position.z - z) < r) out.push(e);
    return out;
  }

  /** Read the fight and fire this Warden's power if it is the right moment. */
  private tryAbility(m: Mate): boolean {
    const h = this.host;
    const A = ABILITY[m.id];
    const threats = this.liveThreats();
    const px = h.player.x, pz = h.player.z;
    const flash = (x = m.x, y = m.y + 2.5, z = m.z) => h.ability.burst(x, y, z, A.color);
    switch (m.id) {
      case 'ranger': {
        // Dash: charge through the robots between RIDGE and the target.
        const t = m.target;
        if (!t || !m.hasLos) return false;
        const dx = t.mesh.position.x - m.x, dz = t.mesh.position.z - m.z;
        const d = Math.hypot(dx, dz);
        if (d < 6 || d > 22) return false;
        // Never through the player.
        const u = ((px - m.x) * dx + (pz - m.z) * dz) / (d * d);
        if (u > 0 && u < 1.2 && Math.hypot(m.x + dx * u - px, m.z + dz * u - pz) < 4) return false;
        m.dash = { dx: dx / d, dz: dz / d, t: Math.min(0.42, (d + 3) / 46), hit: new Set() };
        flash();
        h.sound('powerUp', m.x, m.y + 3, m.z, 0.35, 1.3);
        this.say(m, ABILITY_BARKS.ranger.lines, 6, ABILITY_BARKS.ranger.mood);
        return true;
      }
      case 'scout': {
        // Adrenaline: when there is ground to cover.
        const toSpot = m.spot ? Math.hypot(m.spot.x - m.x, m.spot.z - m.z) : 0;
        const behind = Math.hypot(px - m.x, pz - m.z) > 30;
        if (!(toSpot > 14 || m.mode === 'fallback' || m.mode === 'revive' || (behind && threats.length > 0))) return false;
        m.abilityT = A.dur;
        flash();
        this.say(m, ABILITY_BARKS.scout.lines, 8, ABILITY_BARKS.scout.mood);
        return true;
      }
      case 'heavy': {
        // Bulwark: under fire, swarmed, or covering a revive — and the robots come to him.
        const pressed = m.sinceHurt < 1.5 && m.hp < MATE_HP * 0.75;
        const crowd = this.robotsWithin(16, m.x, m.z).length >= 3;
        const v = m.reviveWho;
        const covering = !!v && this.robotsWithin(14, v.x, v.z).length > 0;
        if (!(pressed || crowd || covering)) return false;
        m.abilityT = A.dur;
        flash();
        for (const e of this.robotsWithin(18, m.x, m.z)) { e.allyAggressor = m.proxy; e.allyAggroUntil = Date.now() + TAUNT_MS; }
        this.say(m, ABILITY_BARKS.heavy.lines, 8, ABILITY_BARKS.heavy.mood);
        return true;
      }
      case 'operative': {
        // Overclock: against a crowd or a heavy.
        const t = m.target;
        const big = !!t && (t.type === 'tank' || t.type === 'boss' || t.isMiniBoss === true);
        if (!(big || this.robotsWithin(50, m.x, m.z).length >= 2)) return false;
        m.abilityT = A.dur;
        m.reloadT = 0;
        m.mag = (WEAPON[m.weapon] ?? WEAPON.pistol).mag;
        flash();
        this.say(m, ABILITY_BARKS.operative.lines, 8, ABILITY_BARKS.operative.mood);
        return true;
      }
      case 'pyro': {
        // Firestorm: everything around CINDER catches.
        const close = this.robotsWithin(14, m.x, m.z);
        const inFace = close.some((e) => Math.hypot(e.mesh.position.x - m.x, e.mesh.position.z - m.z) < 7);
        const heavyClose = close.some((e) => (e.type === 'tank' || e.type === 'boss') && Math.hypot(e.mesh.position.x - m.x, e.mesh.position.z - m.z) < 12);
        if (close.length < 2 && !heavyClose && !inFace) return false;
        _from.set(m.x, m.y + 2, m.z);
        for (const e of this.robotsWithin(15, m.x, m.z)) {
          h.ability.ignite(e, 4000, 14 + 10 * this.skill);
          h.ability.strike(e, 18 + 12 * this.skill, _from);
        }
        flash(m.x, m.y + 1, m.z);
        h.sound('explosion_small', m.x, m.y + 1, m.z, 0.5, 1.3);
        this.say(m, ABILITY_BARKS.pyro.lines, 7, ABILITY_BARKS.pyro.mood);
        return true;
      }
      case 'medic': {
        // Field Triage: whoever is worst off — a squadmate or the player.
        let best: Mate | null = null;
        let bestF = 0.55;
        for (const o of this.mates) {
          if (o === m || o.downed || o.mode === 'seat' || o.mode === 'board' || o.mode === 'alight') continue;
          if (Math.hypot(o.x - m.x, o.z - m.z) > 16) continue;
          const f = o.hp / MATE_HP;
          if (f < bestF) { bestF = f; best = o; }
        }
        const pf = h.ability.playerHealth();
        if (pf < Math.min(bestF, 0.5) && Math.hypot(px - m.x, pz - m.z) < 18) {
          if (h.ability.healPlayer(25) <= 0) return false;
          flash(px, h.player.y - 2.5, pz);
          m.barkT = Math.min(m.barkT, this.time);
          this.barkEv(m, 'patchPlayer', 6);
          return true;
        }
        if (!best) return false;
        best.hp = Math.min(MATE_HP, best.hp + 45);
        h.rpm.setVitals(best.rid, best.hp, MATE_HP);
        flash(best.x, best.y + 2.5, best.z);
        this.say(m, ABILITY_BARKS.medic.lines.map((l) => l.replace('{mate}', CAST[best.id].callsign)), 6, ABILITY_BARKS.medic.mood);
        // …and the patched one feels it.
        best.pend = { ev: 'healed', at: this.time + 1.7 };
        return true;
      }
      case 'engineer': {
        // Demolition: a charge in a cluster, well clear of the player and the squad.
        let best: Enemy | null = null;
        let bestN = 1;
        for (const a of threats) {
          const ax = a.mesh.position.x, az = a.mesh.position.z;
          if (Math.hypot(ax - px, az - pz) < 14 || Math.hypot(ax - m.x, az - m.z) > 50) continue;
          if (this.mates.some((o) => !o.downed && Math.hypot(o.x - ax, o.z - az) < 10)) continue;
          let n = 0;
          for (const b of threats) if (Math.hypot(b.mesh.position.x - ax, b.mesh.position.z - az) < 8) n++;
          if (a.type === 'tank' || a.type === 'boss') n += 2;
          if (n > bestN) { bestN = n; best = a; }
        }
        if (!best) return false;
        m.charge = { x: best.mesh.position.x, z: best.mesh.position.z, t: 1.3, hold: 0 };
        flash(m.charge.x, h.groundY(m.charge.x, m.charge.z) + 0.6, m.charge.z);
        h.sound('impact_metal', m.charge.x, h.groundY(m.charge.x, m.charge.z) + 1, m.charge.z, 0.4, 1.4);
        this.say(m, ABILITY_BARKS.engineer.lines, 6, ABILITY_BARKS.engineer.mood);
        return true;
      }
      case 'phantom': {
        // Cloak: out of trouble, or to get a downed squadmate up unseen.
        const pressed = m.sinceHurt < 2.5 && m.hp < MATE_HP * 0.7;
        const swarmed = this.robotsWithin(11, m.x, m.z).length >= 2;
        const hunted = threats.some((e) => e.allyAggressor === m.proxy && (e.allyAggroUntil ?? 0) > Date.now());
        const v = m.reviveWho;
        const covering = !!v && this.robotsWithin(12, v.x, v.z).length > 0;
        if (!(pressed || swarmed || hunted || covering)) return false;
        m.abilityT = A.dur;
        m.cloaked = true;
        flash();
        h.rpm.setAvatarVisible(m.rid, false);
        // The robots lose her.
        for (const e of threats) if (e.allyAggressor === m.proxy) e.allyAggroUntil = 0;
        this.say(m, ABILITY_BARKS.phantom.lines, 8, ABILITY_BARKS.phantom.mood);
        return true;
      }
    }
    return false;
  }

  /** RIDGE's Dash: a fast charge that tramples and shoves aside everything in the lane. */
  private dashStep(m: Mate, dt: number): void {
    const d = m.dash!;
    const step = 46 * dt;
    m.x += d.dx * step;
    m.z += d.dz * step;
    m.yaw = Math.atan2(d.dx, d.dz);
    m.y = this.host.groundY(m.x, m.z);
    _from.set(m.x, m.y + 2, m.z);
    for (const e of this.liveThreats()) {
      if (d.hit.has(e)) continue;
      const ex = e.mesh.position.x - m.x, ez = e.mesh.position.z - m.z;
      const ed = Math.hypot(ex, ez);
      if (ed > 3.4) continue;
      d.hit.add(e);
      this.host.ability.strike(e, 55 + 30 * this.skill, _from);
      // Shoved off the line, away from the charge.
      const side = ex * d.dz - ez * d.dx >= 0 ? 1 : -1;
      e.knockVX = (d.dx * 0.6 + d.dz * side) * 16;
      e.knockVZ = (d.dz * 0.6 - d.dx * side) * 16;
    }
    d.t -= dt;
    if (d.t <= 0) m.dash = null;
  }

  /** SPROCKET's charge: blows once the fuse runs out — never with the player standing on it. */
  private tickCharge(m: Mate, dt: number): void {
    const c = m.charge!;
    c.t -= dt;
    if (c.t > 0) return;
    if (this.host.ability.blast(c.x, c.z, 110 + 40 * this.skill)) { m.charge = null; return; }
    c.hold += dt;
    if (c.hold > 3) m.charge = null; // the player stayed on it — the charge is pulled
  }

  private clearAround(x: number, z: number): { x: number; z: number } {
    for (let k = 0; k < 8; k++) {
      const near = this.host.obstacles(x, z, 3);
      if (!near.some((o) => o.collidable && Math.hypot(o.x - x, o.z - z) < o.radius + 1.4)) return { x, z };
      const a = Math.random() * Math.PI * 2;
      x += Math.cos(a) * 3;
      z += Math.sin(a) * 3;
    }
    return { x, z };
  }

  /**
   * How a Warden sounds right now (StoryDirector overlays it on their lines):
   * bleeding out, hurt, swamped, or in a firefight. Null = nothing to add.
   */
  moodOf(id: ClassId): Mood | null {
    const m = this.mates.find((x) => x.id === id);
    if (!m) return null;
    if (m.downed) return 'critical';
    const f = m.hp / MATE_HP;
    if (f < 0.3) return 'critical';
    if (f < 0.6 && m.sinceHurt < 8) return 'hurt';
    const n = this.liveThreats().length;
    if (n >= 6) return 'alarmed';
    if (n > 0 && m.target) return 'urgent';
    return null;
  }

  /** Dev harness: navigation health (plans run, stuck episodes, last-resort recoveries). */
  navStats(): { plans: number; stuckEvents: number; unsticks: number; stuckNow: string[]; mates: { id: ClassId; path: number; stuck: number; v: number; slip: boolean }[] } {
    return {
      plans: this.nav.plans, stuckEvents: this.stuckEvents, unsticks: this.unsticks, stuckNow: this.mates.filter((m) => m.stuck > 0).map((m) => m.id),
      mates: this.mates.map((m) => ({ id: m.id, path: m.pathN > 0 ? m.pathN - m.pathI : 0, stuck: m.stuck, v: Math.round(Math.hypot(m.vx, m.vz) * 10) / 10, slip: !!m.slip })),
    };
  }

  /** Dev harness readout: where everyone stands, what they carry, how well they shoot, how hurt they are. */
  debug(): { skill: number; shots: number; hits: number; mates: { id: ClassId; weapon: string; x: number; z: number; hp: number; mode: Mode; downed: boolean; crouch: boolean; mag: number; ability: string; abilityCd: number }[] } {
    return {
      skill: this.skill, shots: this.shots, hits: this.hits,
      mates: this.mates.map((m) => ({ id: m.id, weapon: m.weapon, x: m.x, z: m.z, hp: Math.round(m.hp), mode: m.mode, downed: m.downed, crouch: m.crouch, mag: m.mag, ability: m.abilityT > 0 || m.abilityFlash > 0 || !!m.dash || !!m.charge ? ABILITY[m.id].tag : '', abilityCd: Math.round(m.abilityCd * 10) / 10 })),
    };
  }

  /** Dev harness: every squadmate's ability ready now (returns what fired over the next frames via debug()). */
  debugAbilitiesReady(): void { for (const m of this.mates) m.abilityCd = 0; }

  /** Dev harness: knock a squadmate down (or hurt them). */
  debugHurt(id: ClassId, dmg: number): void {
    const m = this.mates.find((x) => x.id === id);
    if (m) this.hurt(m.proxy, dmg / this.taken, _a.set(m.x + 5, m.y, m.z));
  }

  dispose(): void {
    for (const m of this.mates) { this.host.rpm.removePlayer(m.rid); m.proxy.dead = true; }
    this.mates.length = 0;
    this.proxyList.length = 0;
    this.host.rpm.removePlayer(SELF_ID);
  }
}

function nearest(list: Enemy[], x: number, z: number): Enemy | null {
  let best: Enemy | null = null;
  let bd = Infinity;
  for (const e of list) {
    const d = (e.mesh.position.x - x) ** 2 + (e.mesh.position.z - z) ** 2;
    if (d < bd) { bd = d; best = e; }
  }
  return best;
}

function pick<T>(list: T[]): T { return list[Math.floor(Math.random() * list.length)]; }

function shortAngle(a: number): number {
  return Math.atan2(Math.sin(a), Math.cos(a));
}
