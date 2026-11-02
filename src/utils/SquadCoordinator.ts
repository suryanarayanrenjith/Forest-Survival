/**
 * SQUAD COORDINATOR — who strikes, from where, and when to get out of the way.
 * ===========================================================================
 *
 * The per-robot brains (AIBehaviorSystem) and the swarm-wide read of the
 * player (TacticalDirector) decide HOW each robot hunts. What they never did is
 * coordinate the final engagement, so every robot in reach swung at once: a
 * crowd collapsed into one shoving blob in front of the player, attacks landed
 * as an unreadable pile-up, and the only "tactic" was mass. This adds the layer
 * shipped melee games use to make a mob read as a SQUAD:
 *
 *   • SURROUND SLOTS — robots inside the engagement radius are given approach
 *     bearings spread evenly around the player (full circle on Hard, a wide
 *     frontal arc on Easy), assigned in angular order with a circular-mean
 *     offset, so each one takes the nearest free side and nobody's path
 *     crosses through the player. Robots with no token circle the ring to
 *     their slot — the squad visibly fans out and closes the escape routes.
 *
 *   • ATTACK TOKENS (Doom 2016 / Batman Arkham "attack ticket" system) — only a
 *     few robots may press into striking range at once. The rest stalk a ring
 *     just outside their reach, side-stepping and feinting, and rotate in as a
 *     striker finishes its combo or its hold time runs out. Tokens favour
 *     robots the player ISN'T looking at, so the pressure comes from the blind
 *     side. Positional windup audio + the damage-direction indicator make that
 *     readable rather than cheap. A robot the player walks right into always
 *     defends itself (see App's point-blank override).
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
 * All of it is tuned per difficulty (Easy keeps the old forgiving feel) and
 * runs wherever the robots are simulated — solo, and the multiplayer HOST.
 * Robots are grouped by the player they hunt, so in multiplayer every player
 * gets their own surround, their own strikers and their own blind side (from
 * that player's synced heading). Cost: one small sort per engaged group per
 * frame — no per-robot planning, no allocation in the hot path.
 */

export type SquadDifficulty = 'easy' | 'medium' | 'hard' | 'adaptive';

interface SquadProfile {
  /** Robots allowed to press into striking range at once. */
  tokens: number;
  /** Arc (radians) the surround slots are spread over. */
  arc: number;
  /** Metres of "closeness" credit for standing outside the player's view. */
  blindBonus: number;
  /** A striker hands its token back after this long (ms) … */
  holdMs: number;
  /** … or after this many swings, once the last one has played out. */
  maxSwings: number;
  /** A robot that just struck waits this long (ms) before it may again. */
  cooldownMs: number;
  /** Seconds between a grenade landing and robots reacting to it. */
  dangerReact: number;
  /** Share of robots that notice grenades at all (0 = none). */
  dangerSkill: number;
  /** Fraction of the intercept lead shooters take (0 = aim at the player). */
  aimLead: number;
}

const TAU = Math.PI * 2;

const PROFILES: Record<SquadDifficulty, SquadProfile> = {
  easy:     { tokens: 2, arc: Math.PI * 0.9,  blindBonus: 0,   holdMs: 3000, maxSwings: 2, cooldownMs: 1900, dangerReact: 9,    dangerSkill: 0,    aimLead: 0 },
  medium:   { tokens: 3, arc: Math.PI * 1.2,  blindBonus: 0.5, holdMs: 3600, maxSwings: 2, cooldownMs: 1400, dangerReact: 0.55, dangerSkill: 0.5,  aimLead: 0.55 },
  hard:     { tokens: 4, arc: TAU,            blindBonus: 3.0, holdMs: 4200, maxSwings: 3, cooldownMs: 950,  dangerReact: 0.3,  dangerSkill: 0.85, aimLead: 0.9 },
  adaptive: { tokens: 3, arc: Math.PI * 1.75, blindBonus: 2.0, holdMs: 3800, maxSwings: 2, cooldownMs: 1200, dangerReact: 0.4,  dangerSkill: 0.7,  aimLead: 0.75 },
};

/** Robots further than this from the player hunt freely (AIBehaviorSystem). */
export const SQUAD_ENGAGE_RADIUS = 18;
/** How far outside its own strike reach a waiting robot stalks. */
const RING_MARGIN = 2.2;
/** Ring spacing (m) per robot before the overflow ring is used. */
const RING_SPACING = 2.3;
/** Extra radius of the overflow (second) ring. */
const OVERFLOW_STEP = 2.8;
/** Max slot-bearing change per steering target (rad) — robots walk AROUND. */
const MAX_ORBIT_STEP = 0.7;

/** One coordinated robot (state persists across frames, keyed by the enemy). */
export interface SquadOrder {
  /** May press in and strike right now. */
  token: boolean;
  /** Assigned approach bearing from the player (radians, atan2(z, x)). */
  slot: number;
  /** Radius of the ring this robot holds while it waits. */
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
  tokenSince: number;
  swings: number;
  lastSwingAt: number;
  cooldownUntil: number;
  waitingSince: number;
  strafe: number;
  strafeFlipAt: number;
}

/** The robots engaging one player this frame. */
interface Group {
  members: Member[];
  /** Player position + horizontal view direction. */
  px: number;
  pz: number;
  vx: number;
  vz: number;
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

export class SquadCoordinator {
  private profile: SquadProfile;
  private readonly members = new Map<object, Member>();
  private readonly groups = new Map<string, Group>();
  private readonly byBearing = (a: Member, b: Member) => a.bearing - b.bearing;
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
  //   update() at the top of the frame (resolves everyone registered LAST
  //   frame, then opens this one) → addDanger() per live explosive →
  //   register() each eligible robot inside the robot loop. Orders therefore
  //   lag one frame — invisible, and it means nothing has to hook the end of
  //   the robot loop.

  /** Resolve slots + tokens for every group registered last frame, then start a new frame. */
  update(nowMs: number): void {
    // Forget robots that left the fight (died, wandered out, got hacked…).
    for (const [key, m] of this.members) {
      if (m.seen !== this.frame) this.members.delete(key);
    }
    this.solveId++;
    for (const [id, g] of this.groups) {
      if (g.frame !== this.frame) { this.groups.delete(id); continue; }
      if (g.members.length > 0) this.solve(g, nowMs);
      g.members.length = 0;
    }
    this.frame++;
    this.dangerCount = 0;
  }

  /**
   * An engaged melee robot this frame. `reach` is its strike range; `target`
   * identifies the player it hunts, at (px, pz) looking along (viewX, viewZ).
   * Returns its standing order from the last solve, or null if it only just
   * joined (or just switched to a different player).
   */
  register(
    key: object, x: number, z: number, reach: number,
    target: string, px: number, pz: number, viewX: number, viewZ: number,
  ): SquadOrder | null {
    let g = this.groups.get(target);
    if (!g) {
      g = { members: [], px, pz, vx: viewX, vz: viewZ, frame: this.frame };
      this.groups.set(target, g);
    }
    g.px = px; g.pz = pz; g.vx = viewX; g.vz = viewZ; g.frame = this.frame;
    let m = this.members.get(key);
    if (!m) {
      m = {
        key, group: target, x, z, bearing: 0, dist: 0, reach, seen: 0, solved: -1,
        token: false, slot: 0, ring: reach + RING_MARGIN,
        tokenSince: 0, swings: 0, lastSwingAt: 0, cooldownUntil: 0, waitingSince: -1,
        strafe: Math.random() < 0.5 ? -1 : 1, strafeFlipAt: 0,
      };
      this.members.set(key, m);
    } else if (m.group !== target) {
      // Re-assigned to another player (multiplayer load balancing): its token
      // and slot belonged to the old squad.
      m.group = target;
      m.token = false;
      m.solved = -1;
      m.waitingSince = -1;
    }
    m.x = x;
    m.z = z;
    m.reach = reach;
    m.seen = this.frame;
    g.members.push(m);
    return m.solved === this.solveId ? m : null;
  }

  /** The robot just started a swing (counts toward handing the token back). */
  noteSwing(key: object, nowMs: number): void {
    const m = this.members.get(key);
    if (!m) return;
    m.swings++;
    m.lastSwingAt = nowMs;
  }

  private solve(g: Group, nowMs: number): void {
    const list = g.members;
    const n = list.length;
    const px = g.px, pz = g.pz;
    const p = this.profile;

    for (let i = 0; i < n; i++) {
      const m = list[i];
      const dx = m.x - px, dz = m.z - pz;
      m.bearing = Math.atan2(dz, dx);
      m.dist = Math.sqrt(dx * dx + dz * dz);
    }
    list.sort(this.byBearing);

    // ── Surround slots ──
    // Order is cyclic; start right after the widest empty gap so a partial
    // arc is laid over where the robots actually are.
    let start = 0;
    let widest = -1;
    for (let i = 0; i < n; i++) {
      const next = i + 1 < n ? list[i + 1].bearing : list[0].bearing + TAU;
      const gap = next - list[i].bearing;
      if (gap > widest) { widest = gap; start = (i + 1) % n; }
    }
    const fullCircle = p.arc >= TAU - 1e-3;
    const spacing = n === 1 ? 0 : fullCircle ? TAU / n : Math.min(TAU / n, p.arc / (n - 1));
    // Circular mean of (bearing − i·spacing) → the rotation that moves the
    // squad least to reach evenly spaced slots.
    let sx = 0, sz = 0, prev = list[start].bearing;
    for (let k = 0; k < n; k++) {
      const m = list[(start + k) % n];
      let b = m.bearing;
      while (b < prev) b += TAU; // unwrap so the run increases
      prev = b;
      const centred = b - (k - (fullCircle ? 0 : (n - 1) / 2)) * spacing;
      sx += Math.cos(centred);
      sz += Math.sin(centred);
    }
    const base = Math.atan2(sz, sx);
    // Big crowds don't fit one ring: alternate robots stand a step further out.
    const perRing = Math.max(3, Math.floor((TAU * 7) / RING_SPACING));
    const overflow = n > perRing;
    for (let k = 0; k < n; k++) {
      const m = list[(start + k) % n];
      m.slot = wrapAngle(base + (k - (fullCircle ? 0 : (n - 1) / 2)) * spacing);
      m.ring = m.reach + RING_MARGIN + (overflow && (k & 1) === 1 ? OVERFLOW_STEP : 0);
      m.solved = this.solveId;
      if (nowMs >= m.strafeFlipAt) {
        m.strafe = -m.strafe;
        m.strafeFlipAt = nowMs + 1200 + Math.random() * 1600;
      }
    }

    // ── Attack tokens ──
    let holders = 0;
    for (let i = 0; i < n; i++) {
      const m = list[i];
      if (!m.token) continue;
      const doneSwinging = m.swings >= p.maxSwings && nowMs - m.lastSwingAt > 650;
      if (nowMs - m.tokenSince > p.holdMs || doneSwinging) {
        m.token = false;
        m.cooldownUntil = nowMs + p.cooldownMs;
        m.waitingSince = nowMs;
      } else {
        holders++;
      }
    }
    const vl = Math.hypot(g.vx, g.vz) || 1;
    const vx = g.vx / vl, vz = g.vz / vl;
    for (let free = Math.min(p.tokens, n) - holders; free > 0; free--) {
      let best: Member | null = null;
      let bestScore = Infinity;
      for (let i = 0; i < n; i++) {
        const m = list[i];
        if (m.token || nowMs < m.cooldownUntil) continue;
        if (m.waitingSince < 0) m.waitingSince = nowMs;
        // Outside a ~110° view cone counts as the blind side.
        const facing = m.dist > 1e-3 ? ((m.x - px) * vx + (m.z - pz) * vz) / m.dist : 1;
        const blind = facing < 0.57 ? p.blindBonus : 0;
        const patience = Math.min(5, (nowMs - m.waitingSince) * 0.0012);
        const score = m.dist - blind - patience;
        if (score < bestScore) { bestScore = score; best = m; }
      }
      if (!best) break;
      best.token = true;
      best.tokenSince = nowMs;
      best.swings = 0;
      best.waitingSince = -1;
    }
  }

  /**
   * Where a WAITING robot should head this frame: around the ring toward its
   * slot (never through the player), with a side-step feint once it's there.
   * Returns the speed factor (stalking is slower than charging).
   */
  stalkTarget(
    order: SquadOrder, ex: number, ez: number, px: number, pz: number,
    out: { x: number; y: number; z: number },
  ): number {
    const m = order as Member;
    const bearing = Math.atan2(ez - pz, ex - px);
    let delta = wrapAngle(m.slot - bearing);
    if (delta > MAX_ORBIT_STEP) delta = MAX_ORBIT_STEP;
    else if (delta < -MAX_ORBIT_STEP) delta = -MAX_ORBIT_STEP;
    const settled = Math.abs(delta) < 0.25;
    const tb = bearing + delta + (settled ? m.strafe * 0.3 : 0);
    out.x = px + Math.cos(tb) * m.ring;
    out.z = pz + Math.sin(tb) * m.ring;
    const dist = Math.hypot(ex - px, ez - pz);
    // Prowling pace on the ring; full pace while still getting there.
    return Math.abs(dist - m.ring) < 1.6 ? (settled ? 0.5 : 0.75) : 1;
  }

  /**
   * Where a STRIKER should head: straight in onto the player from the side it
   * is already on (tokens favour the blind side, so that IS the attack angle),
   * stopping just short so it doesn't shove through the player.
   */
  strikeTarget(ex: number, ez: number, px: number, pz: number, out: { x: number; y: number; z: number }): void {
    const b = Math.atan2(ez - pz, ex - px);
    out.x = px + Math.cos(b) * 0.9;
    out.z = pz + Math.sin(b) * 0.9;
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
      const dist = Math.hypot(x - d.x, z - d.z);
      const pen = d.r - dist;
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
