// Types only — erased at build time. The engine itself is dynamic-import()ed
// inside init(), so the ~1 MB physics WASM never touches the menu / first paint.
import type * as RAPIER from '@dimforge/rapier3d-compat';

/**
 * PhysicsWorld — the ONE Rapier world every rigid-body system shares.
 * ===================================================================
 *
 * Ragdolls (RagdollSystem), throwables (GrenadeSystem) and loose debris
 * (RigidDebris) all live in this world, so a rolling grenade knocks into a
 * corpse, a severed robot head bounces off a tree trunk, and a blast shoves
 * all of them at once.
 *
 * WHAT IT OWNS
 *   • The ground. A HEIGHTFIELD that matches the visual terrain — the game's
 *     gameplay plane is y = 0 inside a flat disc that FOLLOWS THE PLAYER and
 *     the GPU raises the visible ground beyond it, so the field is re-centred
 *     on the player and resampled from the CPU replica of the terrain shader
 *     whenever they've moved far enough. Bodies settle on the ground you can
 *     see, not on a hidden plane underneath it. A deep safety floor catches
 *     anything that leaves the field.
 *   • The props. Tree trunks and rocks STREAM IN as colliders around awake
 *     bodies only (terrain itself streams by chunk, and a static collider for
 *     every prop on the map would be thousands of shapes for nothing). Each
 *     one ages out a couple of seconds after the last body near it settles.
 *   • The clock. A fixed-ceiling sub-step: every frame advances the world by
 *     exactly the (slow-mo scaled) frame delta, split into ≤ 1/60 s steps so
 *     a 30 FPS frame or a 144 Hz frame solve the same, stable contacts —
 *     never one huge step that blows a joint apart.
 *   • Cost. The world steps ONLY while a dynamic body exists; settled bodies
 *     sleep (≈ free); an empty field costs literally nothing.
 *
 * Until the WASM is ready (or if it fails to load) `ready` is false and every
 * caller falls back to its own lightweight integrator — nothing hard-depends
 * on Rapier being there.
 */

/** Collision-group bits (membership << 16 | filter). */
export const GROUP_WORLD = 0x0001;   // ground + props
export const GROUP_RAGDOLL = 0x0002; // corpses — never tangle with each other
export const GROUP_THROWN = 0x0004;  // live throwables
export const GROUP_DEBRIS = 0x0008;  // gibs / severed parts
export const GROUP_PLAYER = 0x0010;  // players' kinematic bodies (kick debris; corpses via the weighted shove)
export const groups = (member: number, filter: number): number => (member << 16) | filter;

/** A collidable prop as the terrain grid reports it (a vertical cylinder). */
export interface PhysicsProp {
  x: number;
  z: number;
  radius: number;
  height?: number;
}
/** Visit every collidable prop within `r` of (x, z). */
export type PropQuery = (x: number, z: number, r: number, visit: (prop: PhysicsProp) => void) => void;
/** Visual ground height under (x, z). */
export type GroundHeight = (x: number, z: number) => number;

interface PropEntry { collider: RAPIER.Collider; lastNeeded: number; }

/**
 * Ties every body of ONE corpse together (set as each body's `userData`), so a
 * shove moves the whole wreck by its whole mass — not one arm like paper.
 */
export interface CorpseTag {
  bodies: RAPIER.RigidBody[];
  /** Total mass in kg (lazily summed from the bodies; 0 = not yet). */
  kg: number;
  /** Probe de-dup stamp. */
  stamp: number;
}

/** A player's capsule: kicks heads / debris (kinematic), shoves corpses by weight. */
interface Pusher {
  body: RAPIER.RigidBody;
  collider: RAPIER.Collider;
  /** Where the capsule CENTRE should be this frame, and where it was last step. */
  tx: number; ty: number; tz: number;
  px: number; py: number; pz: number;
  feetY: number; height: number; radius: number;
  /** Its own movement already obeys the weight cap (the local player). */
  capped: boolean;
  seen: number;
}
/** A jump this large in one frame is a teleport (respawn), not a shove. */
const PUSHER_TELEPORT = 6;
// Kinematic (infinite-mass) contact is ONLY for loose debris: a severed head
// should roll away like a kicked ball. Corpses are NOT in this filter — an
// infinite-mass shove is exactly what made them move "like paper". They get
// the momentum-shared shove below instead.
const PUSHER_GROUPS = groups(GROUP_PLAYER, GROUP_DEBRIS);

// ── Weighted corpse shove ─────────────────────────────────────────────────
// Walking into a dead robot is a perfectly inelastic push between two masses:
// the wreck moves at share = m_player / (m_player + m_corpse) of the pace you
// drive into it, and you can't go faster than it along the contact normal —
// so a scout's shell slides away, a standard chassis drags at a third of
// walking pace, and a tank hull barely shifts. Sideways you slip past freely.
/** What a player brings to a shove: body + kit + leg drive (kg). */
const PUSH_KG = 140;
/** Rapier mass → kg for corpse bodies. */
export const CORPSE_KG_PER_MASS = 60;
/** You can always plough through, however big the wreck (fraction of pace). */
const PUSH_SHARE_MIN = 0.12;
/** Probe a hair wider than the body so the push leads the visual overlap. */
const PUSH_REACH = 0.12;
/** Make up for the ground friction the corpse loses inside the step. */
const PUSH_FRICTION_COMP = 1.1;
/** Wade-out rate: a body found overlapping is eased out at this × depth (u/s). */
const PUSH_DEPEN = 3;
const MAX_BLOCKERS = 8;
/** Floats per `blockers` entry: nx, nz, share, depth. */
export const BLOCKER_STRIDE = 4;
const PROBE_GROUPS = groups(GROUP_PLAYER, GROUP_RAGDOLL);

// ── Storm wind on loose debris ────────────────────────────────────────────
// A gale (sandstorm, blizzard, a rain front) drags light debris — severed
// heads, gibs — along downwind: it only ever ACCELERATES them toward a slow
// drift, never brakes them, and corpses / live throwables are untouched (a
// grenade's flight must stay the player's aim).
/** Wind strength (0..1) below which nothing drifts. */
const WIND_MIN = 0.35;
/** Downwind drift speed at a full gale (u/s). */
const WIND_SPEED = 3.2;
/** How quickly debris picks up the drift (1/s). */
const WIND_GRIP = 0.55;
const IDENTITY_ROT = { x: 0, y: 0, z: 0, w: 1 };

/** Heightfield footprint: (CELLS × CELL) metres square, centred on the player. */
const HF_CELLS = 48;
const HF_CELL = 2;
/** Resample the field once the player is this far from its centre. */
const HF_RECENTRE = 6;
/** Props are streamed in within this distance of an awake body. */
const PROP_REACH = 4.5;
/** A prop collider no body has needed for this long is dropped (s). */
const PROP_TTL = 2.5;
const MAX_SUBSTEP = 1 / 60;
/** A body this far under the visible ground has gone through it (m). */
const RESCUE_DEPTH = 0.6;

export class PhysicsWorld {
  R: typeof RAPIER | null = null;
  world: RAPIER.World | null = null;
  private _ready = false;
  private _initStarted = false;
  readonly gravityY: number;

  private dynamicCount = 0;
  private clock = 0;

  // Ground
  private ground: GroundHeight | null = null;
  private heightfield: RAPIER.Collider | null = null;
  private hfCx = Infinity;
  private hfCz = Infinity;
  private centreX = 0;
  private centreZ = 0;
  private readonly hfHeights = new Float32Array((HF_CELLS + 1) * (HF_CELLS + 1));

  // Props
  private propQuery: PropQuery | null = null;
  private readonly props = new Map<PhysicsProp, PropEntry>();
  private propSweepAt = 0;
  private readonly _visitProp = (p: PhysicsProp) => this.needProp(p);

  // Players as kinematic pushers (see setPusher).
  private readonly pushers = new Map<string, Pusher>();
  private pusherFrame = 0;

  // Corpse probe results (see corpseBlockers): per corpse touched, the unit
  // contact normal (player → corpse) and the share of pace it moves at.
  /** [nx, nz, share, depth] × count (BLOCKER_STRIDE), valid until the next probe. */
  readonly blockers = new Float32Array(MAX_BLOCKERS * BLOCKER_STRIDE);
  private readonly blockerTags: (CorpseTag | null)[] = new Array(MAX_BLOCKERS).fill(null);
  private probeN = 0;
  private probeStamp = 0;
  private probeX = 0;
  private probeZ = 0;
  private probeShape: RAPIER.Shape | null = null;
  private readonly probeShapes = new Map<number, RAPIER.Shape>();
  private readonly _probeHit = (c: RAPIER.Collider): boolean => {
    const tag = c.parent()?.userData as CorpseTag | undefined;
    if (!tag || tag.stamp === this.probeStamp) return true;
    // The TRUE contact normal (a long chassis lying across your path must
    // block along its face, not toward its far-off centre — that let you
    // slide straight through it).
    const hit = this.probeShape ? c.contactShape(this.probeShape, this._v, IDENTITY_ROT, 0) : null;
    let nx: number, nz: number, depth = 0;
    if (hit) {
      nx = -hit.normal1.x; nz = -hit.normal1.z;
      const h = Math.hypot(nx, nz);
      // Mostly-vertical contact: it's under your boots (you're stepping on
      // it, or a jump is carrying you over it) — not in your way.
      if (h < 0.3 * Math.hypot(nx, hit.normal1.y, nz)) return true;
      nx /= h; nz /= h;
      // Overlap past the probe's lead margin = real interpenetration.
      depth = Math.max(0, -hit.distance - PUSH_REACH);
    } else {
      const t = c.translation();
      nx = t.x - this.probeX; nz = t.z - this.probeZ;
      const d = Math.hypot(nx, nz);
      if (d < 1e-4) return true;
      nx /= d; nz /= d;
    }
    tag.stamp = this.probeStamp;
    const i = this.probeN * BLOCKER_STRIDE;
    this.blockers[i] = nx;
    this.blockers[i + 1] = nz;
    this.blockers[i + 2] = this.shareOf(tag);
    this.blockers[i + 3] = depth;
    this.blockerTags[this.probeN] = tag;
    this.probeN++;
    return this.probeN < MAX_BLOCKERS;
  };

  // Storm wind (world x/z × 0..1 strength — see setWind).
  private windX = 0;
  private windZ = 0;

  // Radial-impulse scratch (allocation-free blasts).
  private readonly _v = { x: 0, y: 0, z: 0 };
  private readonly _w = { x: 0, y: 0, z: 0 };

  constructor(gravityY = 18) {
    this.gravityY = gravityY;
  }

  get ready(): boolean { return this._ready; }

  /** Load the WASM and build the world. Idempotent; never throws. */
  async init(): Promise<void> {
    if (this._initStarted) return;
    this._initStarted = true;
    try {
      const R = await import('@dimforge/rapier3d-compat');
      await R.init();
      const world = new R.World({ x: 0, y: -this.gravityY, z: 0 });
      // Safety floor well below any valley the terrain can carve: nothing
      // that slips off the heightfield's edge falls forever.
      world.createCollider(R.ColliderDesc.cuboid(2000, 1, 2000)
        .setTranslation(0, -60, 0)
        .setCollisionGroups(groups(GROUP_WORLD, 0xffff)));
      this.R = R;
      this.world = world;
      this._ready = true;
      this.rebuildGround(this.centreX, this.centreZ);
    } catch (err) {
      this._ready = false;
      console.warn('[PhysicsWorld] Rapier failed to initialise — using lightweight physics.', err);
    }
  }

  /** The visual-ground sampler (CPU replica of the terrain displacement). */
  setGround(fn: GroundHeight): void {
    this.ground = fn;
    this.hfCx = Infinity; // force a resample
  }

  /** Where the flat gameplay disc is centred (the player) — call per frame. */
  setCentre(x: number, z: number): void {
    this.centreX = x;
    this.centreZ = z;
  }

  /** The collidable-prop query (trees, rocks, structures). */
  setPropQuery(fn: PropQuery): void {
    this.propQuery = fn;
  }

  // ── Body bookkeeping ──────────────────────────────────────────────────

  /** Create a DYNAMIC body that keeps the world stepping while it lives. */
  createDynamic(desc: RAPIER.RigidBodyDesc): RAPIER.RigidBody | null {
    if (!this.world) return null;
    this.dynamicCount++;
    return this.world.createRigidBody(desc);
  }

  /** Remove a body made by createDynamic (its colliders + joints go with it). */
  removeDynamic(body: RAPIER.RigidBody): void {
    if (!this.world) return;
    this.world.removeRigidBody(body);
    this.dynamicCount = Math.max(0, this.dynamicCount - 1);
  }

  // ── Ground ────────────────────────────────────────────────────────────

  private rebuildGround(cx: number, cz: number): void {
    const R = this.R, world = this.world;
    if (!R || !world) return;
    // Snap to the cell grid so successive fields line up sample-for-sample.
    cx = Math.round(cx / HF_CELL) * HF_CELL;
    cz = Math.round(cz / HF_CELL) * HF_CELL;
    const n = HF_CELLS;
    const half = (n * HF_CELL) / 2;
    const h = this.hfHeights;
    const g = this.ground;
    // Column-major: heights[col * (n+1) + row]; columns run along +X, rows
    // along +Z, and the field is centred on the collider's translation.
    for (let col = 0; col <= n; col++) {
      const x = cx - half + col * HF_CELL;
      for (let row = 0; row <= n; row++) {
        h[col * (n + 1) + row] = g ? g(x, cz - half + row * HF_CELL) : 0;
      }
    }
    if (this.heightfield) world.removeCollider(this.heightfield, true); // wakes resting bodies
    this.heightfield = world.createCollider(
      R.ColliderDesc.heightfield(n, n, h, { x: n * HF_CELL, y: 1, z: n * HF_CELL })
        .setTranslation(cx, 0, cz)
        .setFriction(0.85)
        .setRestitution(0.25)
        .setCollisionGroups(groups(GROUP_WORLD, 0xffff)),
    );
    this.hfCx = cx;
    this.hfCz = cz;
  }

  // ── Players (kinematic pushers) ─────────────────────────────────────────

  /**
   * Place a player's body this frame: a capsule from `feetY` up `height`
   * metres. It is kinematic — infinite mass, moved exactly where the player
   * is — so Rapier shoves anything it walks into with the player's real
   * velocity: corpses are pushed aside instead of walked through, and a
   * severed head rolls away like a kicked ball. Throwables are deliberately
   * excluded (you'd bat your own grenade out of the air as you throw it).
   * Call once per frame per player, then endPusherFrame().
   */
  setPusher(id: string, x: number, feetY: number, z: number, height: number, radius: number, capped = false): void {
    const R = this.R, world = this.world;
    if (!R || !world || !this._ready) return;
    const cy = feetY + height / 2;
    let p = this.pushers.get(id);
    if (!p) {
      const body = world.createRigidBody(R.RigidBodyDesc.kinematicPositionBased().setTranslation(x, cy, z));
      const collider = world.createCollider(
        R.ColliderDesc.capsule(Math.max(0.05, height / 2 - radius), radius)
          .setFriction(0.5)
          .setCollisionGroups(PUSHER_GROUPS),
        body,
      );
      p = { body, collider, tx: x, ty: cy, tz: z, px: x, py: cy, pz: z, feetY, height, radius, capped, seen: 0 };
      this.pushers.set(id, p);
    }
    p.tx = x; p.ty = cy; p.tz = z;
    p.feetY = feetY; p.height = height; p.radius = radius; p.capped = capped;
    p.seen = this.pusherFrame;
  }

  /** Drop the bodies of players not placed this frame (left / died). */
  endPusherFrame(): void {
    const world = this.world;
    for (const [id, p] of this.pushers) {
      if (p.seen !== this.pusherFrame) {
        world?.removeRigidBody(p.body);
        this.pushers.delete(id);
      }
    }
    this.pusherFrame++;
  }

  /** The share of a player's pace a corpse moves at when shoved (see PUSH_KG). */
  private shareOf(tag: CorpseTag): number {
    if (tag.kg <= 0) {
      let m = 0;
      for (const b of tag.bodies) m += b.mass();
      // Mass properties land with the colliders; a body that somehow reads 0
      // still gets a believable standard-chassis weight.
      tag.kg = m > 0 ? m * CORPSE_KG_PER_MASS : 320;
    }
    return Math.max(PUSH_SHARE_MIN, PUSH_KG / (PUSH_KG + tag.kg));
  }

  /**
   * Which corpses a player capsule (feet at `feetY`, `height` tall) is leaning
   * on: fills `blockers` with one [nx, nz, share] per corpse and returns the
   * count. The caller caps its own move along each normal to `share` of the
   * approach (that IS the corpse's weight); step() then shoves the corpse at
   * that same pace. Jumping clears a body (the capsule rides the feet).
   */
  corpseBlockers(x: number, feetY: number, z: number, height: number, radius: number): number {
    const R = this.R, world = this.world;
    if (!R || !world || !this._ready || this.dynamicCount === 0) return 0;
    const r = radius + PUSH_REACH;
    const half = Math.max(0.05, height / 2 - r);
    // Quantised so a crouch transition doesn't mint a shape per frame.
    const key = Math.round(half * 8) * 64 + Math.round(r * 16);
    let shape = this.probeShapes.get(key);
    if (!shape) {
      shape = new R.Capsule(Math.round(half * 8) / 8 || 0.05, Math.round(r * 16) / 16);
      this.probeShapes.set(key, shape);
    }
    this.probeStamp++;
    this.probeN = 0;
    this.probeX = x;
    this.probeZ = z;
    this.probeShape = shape;
    this._v.x = x; this._v.y = feetY + height / 2; this._v.z = z;
    world.intersectionsWithShape(this._v, IDENTITY_ROT, shape, this._probeHit, undefined, PROBE_GROUPS);
    this.probeShape = null;
    return this.probeN;
  }

  /**
   * Move every corpse this pusher drove into along its contact normal, at the
   * pusher's own pace (if its movement is already capped) or at its share of
   * it (remote players — their client caps them against ITS copy of the
   * corpse; ours only knows their motion). The whole corpse moves together.
   */
  private shoveCorpses(p: Pusher, frame: number): void {
    const jx = p.tx - p.px, jz = p.tz - p.pz;
    if (jx * jx + jz * jz < 1e-8) return;
    const n = this.corpseBlockers(p.tx, p.feetY, p.tz, p.height, p.radius);
    if (n === 0) return;
    const vx = jx / frame, vz = jz / frame;
    for (let i = 0; i < n; i++) {
      const o = i * BLOCKER_STRIDE;
      const nx = this.blockers[o], nz = this.blockers[o + 1];
      const vn = vx * nx + vz * nz;
      if (vn <= 0) continue; // stepping away / sliding past
      // Driven at the pace the push allows, plus a gentle ease-out of any
      // overlap the last frames built up (never a pop).
      const target = (p.capped ? vn : vn * this.blockers[o + 2]) * PUSH_FRICTION_COMP
        + this.blockers[o + 3] * PUSH_DEPEN;
      const tag = this.blockerTags[i];
      if (!tag) continue;
      for (const b of tag.bodies) {
        const lv = b.linvel();
        const cur = lv.x * nx + lv.z * nz;
        if (cur >= target) continue;
        const add = target - cur;
        this._w.x = lv.x + nx * add; this._w.y = lv.y; this._w.z = lv.z + nz * add;
        b.setLinvel(this._w, true);
      }
    }
    for (let i = 0; i < n; i++) this.blockerTags[i] = null;
  }

  /** Move pushers with the world idle: snap (nothing to shove, no velocity). */
  private snapPushers(): void {
    for (const p of this.pushers.values()) {
      p.body.setTranslation({ x: p.tx, y: p.ty, z: p.tz }, false);
      p.px = p.tx; p.py = p.ty; p.pz = p.tz;
    }
  }

  // ── Props ─────────────────────────────────────────────────────────────

  private needProp(p: PhysicsProp): void {
    const e = this.props.get(p);
    if (e) { e.lastNeeded = this.clock; return; }
    const R = this.R, world = this.world;
    if (!R || !world) return;
    // Matches the gameplay obstacle test (0.8 × radius, up to its height).
    const r = Math.max(0.15, p.radius * 0.8);
    const height = Math.min(12, Math.max(0.6, p.height ?? 4));
    const base = this.ground ? this.ground(p.x, p.z) : 0;
    const collider = world.createCollider(R.ColliderDesc.cylinder(height / 2, r)
      .setTranslation(p.x, base + height / 2 - 0.05, p.z)
      .setFriction(0.7)
      .setRestitution(0.2)
      .setCollisionGroups(groups(GROUP_WORLD, 0xffff)));
    this.props.set(p, { collider, lastNeeded: this.clock });
  }

  private syncProps(): void {
    const world = this.world;
    const q = this.propQuery;
    if (!world || !q) return;
    world.forEachActiveRigidBody((b) => {
      const t = b.translation();
      q(t.x, t.z, PROP_REACH, this._visitProp);
    });
    if (this.clock >= this.propSweepAt) {
      this.propSweepAt = this.clock + 0.5;
      for (const [p, e] of this.props) {
        if (this.clock - e.lastNeeded > PROP_TTL) {
          world.removeCollider(e.collider, true);
          this.props.delete(p);
        }
      }
    }
  }

  // ── Forces ────────────────────────────────────────────────────────────

  /** The storm's wind: direction (world x/z) scaled by its 0..1 strength. Per frame. */
  setWind(x: number, z: number): void {
    this.windX = x;
    this.windZ = z;
  }

  private applyWind(frame: number): void {
    const world = this.world;
    const s = Math.hypot(this.windX, this.windZ);
    if (!world || s <= WIND_MIN) return;
    const target = ((s - WIND_MIN) / (1 - WIND_MIN)) * WIND_SPEED;
    const wx = this.windX / s, wz = this.windZ / s;
    const k = 1 - Math.exp(-frame * WIND_GRIP);
    world.forEachRigidBody((b) => {
      if (!b.isDynamic() || b.numColliders() === 0) return;
      if (!((b.collider(0).collisionGroups() >>> 16) & GROUP_DEBRIS)) return;
      const v = b.linvel();
      const along = v.x * wx + v.z * wz;
      if (along >= target) return;
      const add = (target - along) * k;
      this._w.x = v.x + wx * add; this._w.y = v.y; this._w.z = v.z + wz * add;
      b.setLinvel(this._w, true);
    });
  }

  /**
   * Shove every dynamic body near a blast outward + upward — corpses, gibs and
   * loose throwables alike. Velocity-based (mass-independent) with a smooth
   * falloff past the kill radius so the edge never reads as a wall. Returns
   * how many bodies were moved.
   */
  applyRadialImpulse(cx: number, cy: number, cz: number, radius: number, strength = 1): number {
    const world = this.world;
    if (!world || !this._ready || this.dynamicCount === 0) return 0;
    const reach = radius * 1.6;
    const reachSq = reach * reach;
    let affected = 0;
    world.forEachRigidBody((rb) => {
      if (!rb.isDynamic()) return;
      const t = rb.translation();
      const dx = t.x - cx, dy = t.y - cy, dz = t.z - cz;
      const horizSq = dx * dx + dz * dz;
      if (horizSq > reachSq) return;
      const d = Math.sqrt(horizSq);
      const f = 1 - d / reach;
      const ease = f * f;
      let nx: number, nz: number;
      if (d > 0.01) { nx = dx / d; nz = dz / d; }
      else { const a = Math.random() * Math.PI * 2; nx = Math.cos(a); nz = Math.sin(a); }
      const lift = dy < 0 ? 1.15 : 1.0;
      const speed = (6 + 15 * ease) * strength;
      const up = (5 + 9 * ease) * strength * lift;
      const v = rb.linvel();
      this._v.x = v.x + nx * speed;
      this._v.y = v.y + up;
      this._v.z = v.z + nz * speed;
      rb.setLinvel(this._v, true);
      const av = rb.angvel();
      const spin = 9 * ease * strength;
      this._w.x = av.x + (Math.random() - 0.5) * spin;
      this._w.y = av.y + (Math.random() - 0.5) * spin;
      this._w.z = av.z + (Math.random() - 0.5) * spin;
      rb.setAngvel(this._w, true);
      affected++;
    });
    return affected;
  }

  // ── Clock ─────────────────────────────────────────────────────────────

  /**
   * Advance by the game's frame delta (already slow-mo scaled, so bodies
   * dilate in bullet-time like everything else). No-op with no dynamic body.
   */
  step(dt: number): void {
    const world = this.world;
    if (!world || !this._ready) return;
    if (this.dynamicCount === 0 || dt <= 0) { this.snapPushers(); return; }
    // A stall/GC spike can't explode the solver: cap the frame, then split it
    // into equal sub-steps no longer than 1/60 s.
    const frame = dt > 0.05 ? 0.05 : dt;
    const n = Math.max(1, Math.ceil(frame / MAX_SUBSTEP - 1e-6));
    this.clock += frame;
    if (Math.abs(this.centreX - this.hfCx) > HF_RECENTRE || Math.abs(this.centreZ - this.hfCz) > HF_RECENTRE) {
      this.rebuildGround(this.centreX, this.centreZ);
    }
    this.syncProps();
    this.applyWind(frame);
    world.timestep = frame / n;
    // Pushers glide to this frame's pose across the sub-steps (so a kicked
    // head carries the player's true velocity); a respawn-sized jump
    // teleports. Corpses they leaned on take the weighted shove first.
    for (const p of this.pushers.values()) {
      if (Math.hypot(p.tx - p.px, p.tz - p.pz) > PUSHER_TELEPORT) {
        p.body.setTranslation({ x: p.tx, y: p.ty, z: p.tz }, true);
        p.px = p.tx; p.py = p.ty; p.pz = p.tz;
      } else {
        this.shoveCorpses(p, frame);
      }
    }
    for (let i = 0; i < n; i++) {
      const k = (i + 1) / n;
      for (const p of this.pushers.values()) {
        this._v.x = p.px + (p.tx - p.px) * k;
        this._v.y = p.py + (p.ty - p.py) * k;
        this._v.z = p.pz + (p.tz - p.pz) * k;
        p.body.setNextKinematicTranslation(this._v);
      }
      world.step();
    }
    for (const p of this.pushers.values()) { p.px = p.tx; p.py = p.ty; p.pz = p.tz; }
    this.rescueSunken();
  }

  /**
   * Safety net: an awake body found well under the visible ground (the field
   * is a zero-thickness surface, so anything driven through it would fall
   * forever) is lifted back onto it with its vertical speed killed. Also
   * covers the ground shifting under a body as the flat disc follows the
   * player between heightfield resamples.
   */
  private rescueSunken(): void {
    const world = this.world;
    if (!world) return;
    const g = this.ground;
    world.forEachActiveRigidBody((b) => {
      if (!b.isDynamic()) return; // players' kinematic bodies place themselves
      const t = b.translation();
      const gy = g ? g(t.x, t.z) : 0;
      if (t.y >= gy - RESCUE_DEPTH) return;
      this._v.x = t.x; this._v.y = gy + 0.25; this._v.z = t.z;
      b.setTranslation(this._v, true);
      const v = b.linvel();
      this._w.x = v.x * 0.3; this._w.y = 0; this._w.z = v.z * 0.3;
      b.setLinvel(this._w, true);
    });
  }

  /** Dev/diagnostic snapshot. */
  debugInfo(): { hf: [number, number]; centre: [number, number]; dynamic: number; props: number } {
    return { hf: [this.hfCx, this.hfCz], centre: [this.centreX, this.centreZ], dynamic: this.dynamicCount, props: this.props.size };
  }

  /** Free everything (scene teardown). Callers must drop their bodies first. */
  dispose(): void {
    if (this.world) this.world.free();
    this.world = null;
    this.R = null;
    this.heightfield = null;
    this.props.clear();
    this.pushers.clear();
    this.probeShapes.clear();
    this.blockerTags.fill(null);
    this.dynamicCount = 0;
    this._ready = false;
    this._initStarted = false;
    this.hfCx = Infinity;
    this.hfCz = Infinity;
  }
}
