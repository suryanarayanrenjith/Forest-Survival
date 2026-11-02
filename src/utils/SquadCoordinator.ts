/**
 * SQUAD COORDINATOR — where each robot fights from, and when to get out of the way.
 * ================================================================================
 *
 * The per-robot brains (AIBehaviorSystem) and the swarm-wide read of the
 * player (TacticalDirector) decide HOW each robot hunts. On their own, every
 * robot drove at the same point — the player — so a crowd collapsed into one
 * shoving blob on one side, the back rows marched in place against the front
 * rows, and nobody ever came round the sides. This layer turns the last few
 * metres into a believable melee:
 *
 *   • SURROUND SLOTS — every robot inside the engagement radius gets its own
 *     striking position: a bearing around the player (a full circle on Hard,
 *     a wide frontal arc on Easy) at its real striking distance. Bearings are
 *     assigned in angular order with a circular-mean fit, so each robot takes
 *     the nearest free side and nobody's path crosses through the player.
 *     Robots SPIRAL IN to their slot (never orbit at a fixed ring) and then
 *     PLANT THEIR FEET and fight — small reshuffles as the crowd changes are
 *     ignored while a robot is engaged, so nothing marches on the spot.
 *
 *   • RANKS — the close ring only holds so many bodies. The nearest robots take
 *     it; the rest form a second rank just behind (realistically unable to
 *     reach), and step forward the moment a front-rank robot falls. Every robot
 *     that CAN reach the player attacks — there is no turn-taking.
 *
 *   • DANGER AWARENESS — robots that notice a live frag / C4 scramble out of
 *     its blast radius, after a human-like reaction delay. Not every robot
 *     notices, and the fuse rarely leaves time for those near the centre — the
 *     grenade still kills; it just reads as an enemy that SAW it coming.
 *
 *   • PREDICTIVE AIM — shooters solve the intercept for their bolt's travel
 *     time and fire at where the player WILL be. Holding a straight strafe
 *     gets you tagged; changing direction still slips the shot.
 *
 * Tuned per difficulty and run wherever robots are simulated — solo and the
 * multiplayer HOST, grouped by the player each robot hunts (every player gets
 * their own surround). Cost: two small sorts per engaged group per frame; no
 * per-robot planning, no allocation in the hot path.
 */

export type SquadDifficulty = 'easy' | 'medium' | 'hard' | 'adaptive';

interface SquadProfile {
  /** Arc (radians) the surround slots are spread over. */
  arc: number;
  /** Seconds between a grenade landing and robots reacting to it. */
  dangerReact: number;
  /** Share of robots that notice grenades at all (0 = none). */
  dangerSkill: number;
  /** Fraction of the intercept lead shooters take (0 = aim at the player). */
  aimLead: number;
}

const TAU = Math.PI * 2;

const PROFILES: Record<SquadDifficulty, SquadProfile> = {
  easy:     { arc: Math.PI * 1.1,  dangerReact: 9,    dangerSkill: 0,    aimLead: 0 },
  medium:   { arc: Math.PI * 1.6,  dangerReact: 0.55, dangerSkill: 0.5,  aimLead: 0.55 },
  hard:     { arc: TAU,            dangerReact: 0.3,  dangerSkill: 0.85, aimLead: 0.9 },
  adaptive: { arc: Math.PI * 1.8,  dangerReact: 0.4,  dangerSkill: 0.7,  aimLead: 0.75 },
};

/** Robots further than this from the player hunt freely (AIBehaviorSystem). */
export const SQUAD_ENGAGE_RADIUS = 18;
/**
 * A robot's fighting distance as a share of its HORIZONTAL strike reach …
 * (App passes √(reach² − height²): AttackSystem measures reach in 3D from the
 * robot's hips to the player's EYES, ~4 units up, so the flat distance a robot
 * can actually hit from is much shorter than its nominal reach. Planting at a
 * share of the nominal reach left normal robots just out of range — they
 * surrounded the player and never swung.)
 */
const STRIKE_SHARE = 0.75;
/** … clamped to a believable arm's-length band (m). */
const STRIKE_MIN = 1.2;
const STRIKE_MAX = 3.2;
/** Spacing (m) each body needs on the close ring. */
const BODY_SPACING = 1.9;
/** The second rank stands this far behind the first. */
const RANK_STEP = 2.3;
/** Max bearing change per steering target (rad) — robots come AROUND. */
const MAX_SWING = 0.6;
/** Arrival: within this of the slot (m / rad) a robot plants and fights … */
const ARRIVE_DIST = 0.35;
const ARRIVE_ANGLE = 0.35;
/** … and moves again once the player leaves its reach / its slot moved this much. */
const RELEASE_ANGLE = 1.0;
/** Planted robots re-close before the player is at the edge of their reach. */
const RELEASE_REACH = 0.92;

/** A robot's standing order (state persists across frames, keyed by the enemy). */
export interface SquadOrder {
  /** Assigned bearing from the player (radians, atan2(z, x)). */
  slot: number;
  /** Distance from the player this robot fights at. */
  ring: number;
}

interface Member extends SquadOrder {
  key: object;
  /** The player this robot is engaging (its squad group). */
  group: string;
  x: number;
  z: number;
  bearing: number;
  dist: number;
  reach: number;
  seen: number;
  solved: number;
  /** Planted at its slot (arrival hysteresis). */
  engaged: boolean;
}

/** The robots engaging one player this frame. */
interface Group {
  members: Member[];
  px: number;
  pz: number;
  frame: number;
}

interface Danger {
  x: number;
  z: number;
  r: number;
}

const wrapAngle = (a: number): number => {
  a %= TAU;
  if (a > Math.PI) a -= TAU;
  else if (a < -Math.PI) a += TAU;
  return a;
};

const strikeDistance = (reach: number): number =>
  Math.min(STRIKE_MAX, Math.max(STRIKE_MIN, reach * STRIKE_SHARE));

export class SquadCoordinator {
  private profile: SquadProfile;
  private readonly members = new Map<object, Member>();
  private readonly groups = new Map<string, Group>();
  private readonly byBearing = (a: Member, b: Member) => a.bearing - b.bearing;
  private readonly byDistance = (a: Member, b: Member) => a.dist - b.dist;
  private readonly front: Member[] = [];
  private readonly back: Member[] = [];
  private frame = 0;
  private solveId = 0;

  // Danger zones (live grenades) for this frame + who can perceive them.
  private readonly dangers: Danger[] = [];
  private dangerCount = 0;
  private readonly notices = new WeakMap<object, boolean>();

  constructor(difficulty: SquadDifficulty = 'medium') {
    this.profile = PROFILES[difficulty] ?? PROFILES.medium;
  }

  setDifficulty(difficulty: SquadDifficulty): void {
    this.profile = PROFILES[difficulty] ?? this.profile;
  }

  /** Seconds after a grenade lands before robots react (see Danger). */
  get dangerReact(): number {
    return this.profile.dangerReact;
  }

  /** 0..1 share of the intercept lead shooters take. */
  get aimLead(): number {
    return this.profile.aimLead;
  }

  // ── Per-frame protocol ────────────────────────────────────────────────────
  //   update() at the top of the frame (resolves every group registered LAST
  //   frame, then opens this one) → addDanger() per live explosive →
  //   register() each eligible robot inside the robot loop. Orders lag one
  //   frame — invisible, and nothing has to hook the end of the robot loop.

  /** Resolve slots for every group registered last frame, then start a new frame. */
  update(_nowMs: number): void {
    // Forget robots that left the fight (died, wandered out, got hacked…).
    for (const [key, m] of this.members) {
      if (m.seen !== this.frame) this.members.delete(key);
    }
    this.solveId++;
    for (const [id, g] of this.groups) {
      if (g.frame !== this.frame) { this.groups.delete(id); continue; }
      if (g.members.length > 0) this.solve(g);
      g.members.length = 0;
    }
    this.frame++;
    this.dangerCount = 0;
  }

  /**
   * An engaged melee robot this frame. `reach` is its strike range; `target`
   * identifies the player it hunts, at (px, pz). Returns its standing order
   * from the last solve, or null if it only just joined (or just switched to a
   * different player).
   */
  register(key: object, x: number, z: number, reach: number, target: string, px: number, pz: number): SquadOrder | null {
    let g = this.groups.get(target);
    if (!g) {
      g = { members: [], px, pz, frame: this.frame };
      this.groups.set(target, g);
    }
    g.px = px; g.pz = pz; g.frame = this.frame;
    let m = this.members.get(key);
    if (!m) {
      m = {
        key, group: target, x, z, bearing: 0, dist: 0, reach, seen: 0, solved: -1,
        slot: 0, ring: strikeDistance(reach), engaged: false,
      };
      this.members.set(key, m);
    } else if (m.group !== target) {
      // Re-assigned to another player (multiplayer load balancing).
      m.group = target;
      m.solved = -1;
      m.engaged = false;
    }
    m.x = x;
    m.z = z;
    m.reach = reach;
    m.seen = this.frame;
    g.members.push(m);
    return m.solved === this.solveId ? m : null;
  }

  private solve(g: Group): void {
    const list = g.members;
    const n = list.length;
    const p = this.profile;
    for (let i = 0; i < n; i++) {
      const m = list[i];
      const dx = m.x - g.px, dz = m.z - g.pz;
      m.bearing = Math.atan2(dz, dx);
      m.dist = Math.sqrt(dx * dx + dz * dz);
      m.solved = this.solveId;
    }
    // ── Ranks: the nearest robots get the close ring, the rest stand behind. ──
    let ringEst = STRIKE_MAX;
    for (let i = 0; i < n; i++) ringEst = Math.min(ringEst, strikeDistance(list[i].reach));
    const capacity = Math.max(3, Math.floor((p.arc * ringEst) / BODY_SPACING));
    const front = this.front, back = this.back;
    front.length = 0;
    back.length = 0;
    if (n <= capacity) {
      for (let i = 0; i < n; i++) front.push(list[i]);
    } else {
      list.sort(this.byDistance);
      for (let i = 0; i < n; i++) (i < capacity ? front : back).push(list[i]);
    }
    this.assignSlots(front, 0);
    this.assignSlots(back, RANK_STEP);
  }

  /** Evenly spaced bearings over the profile's arc, fitted to where the robots are. */
  private assignSlots(list: Member[], rankOffset: number): void {
    const n = list.length;
    if (n === 0) return;
    list.sort(this.byBearing);
    const arc = this.profile.arc;
    // Order is cyclic; start right after the widest empty gap so a partial
    // arc is laid over where the robots actually are.
    let start = 0;
    let widest = -1;
    for (let i = 0; i < n; i++) {
      const next = i + 1 < n ? list[i + 1].bearing : list[0].bearing + TAU;
      const gap = next - list[i].bearing;
      if (gap > widest) { widest = gap; start = (i + 1) % n; }
    }
    const fullCircle = arc >= TAU - 1e-3;
    const spacing = n === 1 ? 0 : fullCircle ? TAU / n : Math.min(TAU / n, arc / (n - 1));
    const centreK = fullCircle ? 0 : (n - 1) / 2;
    // Circular mean of (bearing − k·spacing) → the rotation that moves the
    // squad least to reach evenly spaced slots.
    let sx = 0, sz = 0, prev = list[start].bearing;
    for (let k = 0; k < n; k++) {
      let b = list[(start + k) % n].bearing;
      while (b < prev) b += TAU; // unwrap so the run increases
      prev = b;
      const centred = b - (k - centreK) * spacing;
      sx += Math.cos(centred);
      sz += Math.sin(centred);
    }
    const base = Math.atan2(sz, sx);
    for (let k = 0; k < n; k++) {
      const m = list[(start + k) % n];
      m.slot = wrapAngle(base + (k - centreK) * spacing);
      m.ring = strikeDistance(m.reach) + rankOffset;
    }
  }

  /**
   * Steering for a robot this frame. Writes its target into `out` and returns
   * the speed factor — 0 means "you're there: stand your ground and fight".
   * Robots spiral in toward their slot (coming round the sides rather than
   * through the player); once planted they hold until the player has really
   * moved away or the crowd has reshuffled them to a different side.
   */
  approach(order: SquadOrder, ex: number, ez: number, px: number, pz: number,
    out: { x: number; y: number; z: number }): number {
    const m = order as Member;
    const dx = ex - px, dz = ez - pz;
    const dist = Math.hypot(dx, dz);
    const bearing = Math.atan2(dz, dx);
    let delta = wrapAngle(m.slot - bearing);
    if (m.engaged) {
      // A planted robot must always be able to HIT: it re-closes as soon as the
      // player drifts toward the edge of its reach (second-rank robots, which
      // stand beyond reach by design, hold unless the player moves off).
      const release = Math.max(m.ring + 0.25, m.reach * RELEASE_REACH);
      if (dist > release || Math.abs(delta) > RELEASE_ANGLE) m.engaged = false;
      else return 0;
    }
    if (dist <= m.ring + ARRIVE_DIST && Math.abs(delta) < ARRIVE_ANGLE) {
      m.engaged = true;
      return 0;
    }
    if (delta > MAX_SWING) delta = MAX_SWING;
    else if (delta < -MAX_SWING) delta = -MAX_SWING;
    // Spiral in: the target radius shrinks with distance, never a fixed orbit.
    const r = Math.max(m.ring, dist * 0.6);
    out.x = px + Math.cos(bearing + delta) * r;
    out.z = pz + Math.sin(bearing + delta) * r;
    return 1;
  }

  // ── Danger awareness ──────────────────────────────────────────────────────

  /** A live explosive this frame (call after update(), before the robot loop). */
  addDanger(x: number, z: number, radius: number): void {
    let d = this.dangers[this.dangerCount];
    if (!d) { d = { x: 0, z: 0, r: 0 }; this.dangers[this.dangerCount] = d; }
    d.x = x; d.z = z; d.r = radius;
    this.dangerCount++;
  }

  /**
   * If this robot perceives a live explosive it is standing in, write the
   * escape point (straight out of the blast, a little past its edge) and
   * return true. Each robot's "does it notice grenades" roll is made once.
   */
  escapeFrom(key: object, x: number, z: number, out: { x: number; y: number; z: number }): boolean {
    if (this.dangerCount === 0 || this.profile.dangerSkill <= 0) return false;
    let aware = this.notices.get(key);
    if (aware === undefined) {
      aware = Math.random() < this.profile.dangerSkill;
      this.notices.set(key, aware);
    }
    if (!aware) return false;
    let best: Danger | null = null;
    let bestPen = 0;
    for (let i = 0; i < this.dangerCount; i++) {
      const d = this.dangers[i];
      const pen = d.r - Math.hypot(x - d.x, z - d.z);
      if (pen > bestPen) { bestPen = pen; best = d; }
    }
    if (!best) return false;
    let ax = x - best.x, az = z - best.z;
    const len = Math.hypot(ax, az);
    if (len < 0.05) { const a = Math.random() * TAU; ax = Math.cos(a); az = Math.sin(a); }
    else { ax /= len; az /= len; }
    out.x = x + ax * (bestPen + 2.5);
    out.z = z + az * (bestPen + 2.5);
    return true;
  }

  reset(): void {
    this.members.clear();
    this.groups.clear();
    this.dangerCount = 0;
    this.solveId++;
  }
}

/**
 * Lead a projectile onto a moving target: where to aim so a shot fired from
 * (ox, oz) at `speed` u/s meets a target at (tx, tz) moving at (vx, vz) u/s.
 * Two fixed-point refinements of the travel time are plenty at these speeds.
 * `fraction` scales the lead (0 = aim at the target), and the lead is capped
 * so a teleport-fast velocity spike can't throw the shot across the map.
 */
export function leadAim(
  ox: number, oz: number, tx: number, tz: number, vx: number, vz: number,
  speed: number, fraction: number, out: { x: number; z: number },
): void {
  out.x = tx;
  out.z = tz;
  if (fraction <= 0 || speed <= 0) return;
  let t = Math.hypot(tx - ox, tz - oz) / speed;
  for (let k = 0; k < 2; k++) {
    const ax = tx + vx * t, az = tz + vz * t;
    t = Math.hypot(ax - ox, az - oz) / speed;
  }
  let lx = vx * t * fraction, lz = vz * t * fraction;
  const ll = Math.hypot(lx, lz);
  if (ll > 12) { lx *= 12 / ll; lz *= 12 / ll; }
  out.x = tx + lx;
  out.z = tz + lz;
}
