/**
 * THE MULE — the squad's jeep (story mode).
 *
 * An arcade car on the game's own terrain: bicycle-model steering, lateral
 * grip with a handbrake slide, slope gravity, four-wheel suspension that reads
 * the visual ground (and leaves it over a crest), and circle-vs-prop
 * collisions. Robots are rammed by App.tsx (which owns damage); the jeep only
 * reports where its nose is and how fast it is going.
 *
 * Look: built from the same soft chamfered parts and `mat()` surface as the
 * characters, so it shares their programs (no new shader to link) and sits in
 * the same "chunky, worn, readable" style. No real lights — the headlamps are
 * emissive lenses plus additive light cones (adding a light mid-run would
 * recompile every lit material).
 *
 * Suspension is a sprung, damped body on four contact patches with real
 * weight transfer — it squats under throttle, dives under braking, leans out
 * of corners and bounces off landings — with visible shocks tracking each
 * wheel. The steering wheel turns with the front wheels and the whip aerial
 * sways with every change of speed. Boarding uses per-seat door and sill
 * points so bodies walk up, step on and swing in.
 *
 * Units: the world uses ~3 units per metre (a Warden is ~5.4 tall).
 * Heading convention matches the director: forward = (sin h, cos h).
 */
import * as THREE from 'three';
import { mat, chamfer } from '../utils/CharacterModels';

export interface JeepInput {
  /** -1 (reverse / brake) … 1 (throttle). */
  throttle: number;
  /** -1 (left) … 1 (right). */
  steer: number;
  handbrake: boolean;
}

export interface JeepObstacle { x: number; z: number; radius: number; collidable: boolean; type?: string }

// ── Tuning (units, seconds) ─────────────────────────────────────────────────
export const JEEP_MAX_SPEED = 56;
const REVERSE_MAX = 18;
const ACCEL = 24;
const REVERSE_ACCEL = 14;
const BRAKE = 62;
const COAST = 5;
const AIR_DRAG = 0.0028;
const WHEELBASE = 6.6;
const TRACK = 4.3;
const WHEEL_R = 1.0;
const GRIP = 7.5;
const HANDBRAKE_GRIP = 1.6;
const GRAVITY = 42;
const BODY_RADIUS = 2.55;
/** Local seat positions (feet). +X = the driver's (left) side, +Z = forward. */
export const SEATS = {
  driver: new THREE.Vector3(1.05, 1.25, 0.15),
  passenger: new THREE.Vector3(-1.05, 1.25, 0.15),
  gunner: new THREE.Vector3(0, 1.55, -2.55),
  rear: new THREE.Vector3(-1.1, 1.25, -2.9),
} as const;
export type SeatName = keyof typeof SEATS;
/** Where each rider stands to climb aboard (local, at the ground). */
// The front riders stand just BEHIND their door's swing (hinge at z 1.0,
// 2.0 long, 70° open → its trailing edge reaches x ±4.2, z 0.3) so the door
// never sweeps through them.
const ENTRY: Record<SeatName, THREE.Vector3> = {
  driver: new THREE.Vector3(3.75, 0, -1.15),
  passenger: new THREE.Vector3(-3.75, 0, -1.15),
  rear: new THREE.Vector3(-4.0, 0, -2.9),
  gunner: new THREE.Vector3(0.6, 0, -7.0),
};
/** The door sill / side / tailgate they step on on the way in or out (local, feet). */
const STEP: Record<SeatName, THREE.Vector3> = {
  driver: new THREE.Vector3(2.0, 1.8, -0.15),
  passenger: new THREE.Vector3(-2.0, 1.8, -0.15),
  rear: new THREE.Vector3(-2.45, 2.55, -2.9),
  gunner: new THREE.Vector3(0.4, 2.6, -5.3),
};
/** Door swing when wide open (rad) — the check strap stops it a little past. */
const DOOR_SWING = 1.22;
/** Suspension spring / damper (pitch + roll, per second²). */
const SPRING = 110;
const DAMP = 13;
/** Weight transfer: body rad per (unit/s²) of acceleration. */
const SQUAT = 0.0042;
const LEAN = 0.0034;

/** Driver eye (camera) position, local. */
const DRIVER_EYE = new THREE.Vector3(1.05, 4.3, 0.2);
/** Where the driver lands climbing out — behind the open door, clear of its swing. */
const EXIT_SIDE = new THREE.Vector3(3.9, 0, -1.5);

/** A front half-door: hinge pivot + sprung swing state (0 shut … 1 wide). */
interface JeepDoor { seat: SeatName; pivot: THREE.Group; sign: number; open: number; vel: number; target: number }

const _v = new THREE.Vector3();
const _v2 = new THREE.Vector3();
const _up = new THREE.Vector3(0, 1, 0);
const _q = new THREE.Quaternion();

export class StoryJeep {
  readonly group = new THREE.Group();
  /** Visual body (pitches/rolls on the suspension). */
  private readonly body = new THREE.Group();
  private readonly wheels: THREE.Group[] = [];
  private readonly steerPivots: THREE.Group[] = [];
  private readonly mgYaw = new THREE.Group();
  private readonly steeringWheel = new THREE.Group();
  private readonly antenna = new THREE.Group();
  private readonly shocks: THREE.Mesh[] = [];
  private readonly shockTops: THREE.Vector3[] = [];
  private readonly mgPitch = new THREE.Group();
  private readonly coneMat: THREE.MeshBasicMaterial;
  private readonly lampMat: THREE.MeshStandardMaterial;
  private readonly brakeMat: THREE.MeshStandardMaterial;
  private readonly materials: THREE.Material[] = [];
  private readonly geos: THREE.BufferGeometry[] = [];
  /** Front half-doors: hinged at the leading edge, sprung, stopped by a check strap. */
  private readonly doors: JeepDoor[] = [];
  /** Door latch / slam (App plays the sound at the door). `strength` 0…1. */
  onDoor: ((kind: 'open' | 'shut', x: number, y: number, z: number, strength: number) => void) | null = null;

  x = 0;
  z = 0;
  y = 0;
  heading = 0;
  /** Velocity (world). */
  vx = 0;
  vz = 0;
  private vy = 0;
  private steerAngle = 0;
  private pitch = 0;
  private roll = 0;
  private pitchVel = 0;
  private rollVel = 0;
  private prevSpeed = 0;
  private yawRate = 0;
  private accF = 0;
  private accR = 0;
  private swayX = 0;
  private swayZ = 0;
  private swayVX = 0;
  private swayVZ = 0;
  private spin = 0;
  private airborne = 0;
  private lastGround = 0;
  private placed = false;
  /** Signed forward speed (units/s). */
  speed = 0;
  /** Strongest prop impact this frame (units/s) — App shakes the camera on it. */
  impact = 0;

  constructor(scene: THREE.Scene) {
    this.group.name = 'storyJeep';
    this.group.userData.kind = 'props';
    this.group.add(this.body);
    this.build();
    // Lamps.
    this.coneMat = new THREE.MeshBasicMaterial({
      color: 0xfff1c9, transparent: true, opacity: 0.0, blending: THREE.AdditiveBlending,
      depthWrite: false, toneMapped: false, fog: false, side: THREE.DoubleSide,
    });
    this.materials.push(this.coneMat);
    const coneGeo = new THREE.ConeGeometry(4.2, 22, 18, 1, true);
    coneGeo.translate(0, -11, 0);
    coneGeo.rotateX(-Math.PI / 2);
    this.geos.push(coneGeo);
    for (const sx of [1.55, -1.55]) {
      const cone = new THREE.Mesh(coneGeo, this.coneMat);
      cone.position.set(sx, 2.45, 4.9);
      cone.renderOrder = 21;
      cone.frustumCulled = false;
      this.body.add(cone);
    }
    this.lampMat = this.lampMatRef!;
    this.brakeMat = this.brakeMatRef!;
    this.group.visible = false;
    scene.add(this.group);
  }

  private lampMatRef: THREE.MeshStandardMaterial | null = null;
  private brakeMatRef: THREE.MeshStandardMaterial | null = null;

  private build(): void {
    const M = this.materials;
    const olive = mat(0x55633a, { rough: 0.72, metal: 0.35 }, M);
    const oliveDark = mat(0x3c4729, { rough: 0.78, metal: 0.3 }, M);
    const steel = mat(0x2b2f33, { rough: 0.5, metal: 0.7 }, M);
    const canvas = mat(0x2f2a22, { rough: 0.95 }, M);
    const rubber = mat(0x151616, { rough: 0.95, surface: 'none' }, M);
    const hub = mat(0x4a5130, { rough: 0.6, metal: 0.45 }, M);
    this.lampMatRef = mat(0xfff3d0, { emissive: 0xffe2a8, emissiveI: 1.4, rough: 0.2 }, M);
    this.brakeMatRef = mat(0x5a0b0b, { emissive: 0xff2a2a, emissiveI: 0.9, rough: 0.3 }, M);
    const b = this.body;

    // Tub — cut open beside the front seats for the doors: front and rear
    // sections, a floor pan with sills between them, the transmission tunnel.
    b.add(chamfer(4.6, 1.5, 3.6, olive, 0.22, 0, 2.0, 2.8));
    b.add(chamfer(4.6, 1.5, 3.8, olive, 0.22, 0, 2.0, -2.9));
    b.add(chamfer(4.6, 0.5, 2.2, oliveDark, 0.1, 0, 1.5, 0.0));
    b.add(chamfer(0.9, 0.9, 2.1, oliveDark, 0.14, 0, 2.1, 0.0));
    // Hood, grille, fenders.
    b.add(chamfer(4.3, 0.95, 3.3, olive, 0.18, 0, 2.95, 3.05));
    b.add(chamfer(3.7, 1.55, 0.35, oliveDark, 0.08, 0, 2.4, 4.75));
    for (let k = -3; k <= 3; k++) b.add(chamfer(0.16, 1.1, 0.12, steel, 0.03, k * 0.42, 2.45, 4.95));
    for (const sx of [2.5, -2.5]) {
      b.add(chamfer(1.05, 0.32, 2.7, oliveDark, 0.1, sx, 2.72, 3.3));
      b.add(chamfer(1.05, 0.32, 2.5, oliveDark, 0.1, sx, 2.72, -3.15));
      // Mirror + step.
      b.add(chamfer(0.12, 0.9, 0.12, steel, 0.03, sx * 0.96, 3.6, 1.9));
      b.add(chamfer(0.5, 0.36, 0.08, steel, 0.04, sx * 1.05, 4.1, 1.9));
    }
    // Bumpers + winch.
    b.add(chamfer(4.9, 0.42, 0.5, steel, 0.12, 0, 1.45, 5.0));
    b.add(chamfer(1.4, 0.6, 0.6, steel, 0.12, 0, 1.55, 5.3));
    b.add(chamfer(4.7, 0.42, 0.45, steel, 0.12, 0, 1.45, -4.95));
    // Windshield frame (folded up, glassless).
    const frame = new THREE.Group();
    frame.position.set(0, 3.35, 1.45);
    frame.rotation.x = -0.18;
    frame.add(chamfer(4.3, 0.2, 0.2, oliveDark, 0.06, 0, 1.75, 0));
    frame.add(chamfer(0.2, 1.9, 0.2, oliveDark, 0.06, 2.05, 0.85, 0));
    frame.add(chamfer(0.2, 1.9, 0.2, oliveDark, 0.06, -2.05, 0.85, 0));
    b.add(frame);
    // Dash, gauges, steering column + wheel (turns with the front wheels).
    b.add(chamfer(4.1, 0.55, 0.6, oliveDark, 0.1, 0, 3.0, 1.25));
    for (const gx of [0.75, 1.35]) b.add(chamfer(0.34, 0.34, 0.1, steel, 0.05, gx, 3.12, 0.93));
    const column = new THREE.Group();
    column.position.set(1.05, 3.3, 0.95);
    column.rotation.x = -1.05;
    b.add(column);
    column.add(chamfer(0.16, 0.16, 0.6, steel, 0.04, 0, 0, -0.32));
    column.add(this.steeringWheel);
    const rim = new THREE.Mesh(new THREE.TorusGeometry(0.48, 0.07, 8, 20), steel);
    this.geos.push(rim.geometry);
    this.steeringWheel.add(rim);
    for (let k = 0; k < 3; k++) {
      const spoke = chamfer(0.06, 0.46, 0.05, steel, 0.02, 0, 0, 0);
      spoke.geometry.translate(0, 0.23, 0);
      spoke.rotation.z = (k / 3) * Math.PI * 2;
      this.steeringWheel.add(spoke);
    }
    // Gear stick + handbrake lever between the seats.
    b.add(chamfer(0.12, 0.9, 0.12, steel, 0.03, 0, 2.95, 0.35));
    b.add(chamfer(0.26, 0.2, 0.26, rubber, 0.08, 0, 3.42, 0.35));
    b.add(chamfer(0.1, 0.5, 0.5, steel, 0.03, 0.32, 2.75, -0.1));
    // Seats (with lap straps) + grab handles for climbing in.
    const strap = mat(0x6b5a3a, { rough: 0.9 }, M);
    for (const sx of [1.05, -1.05]) {
      b.add(chamfer(1.1, 0.7, 1.1, oliveDark, 0.08, sx, 2.05, 0.0)); // pedestal
      b.add(chamfer(1.45, 0.42, 1.4, canvas, 0.14, sx, 2.6, 0.0));
      b.add(chamfer(1.45, 1.5, 0.36, canvas, 0.14, sx, 3.3, -0.75));
      b.add(chamfer(0.14, 1.35, 0.06, strap, 0.02, sx + 0.45, 3.25, -0.55));
      b.add(chamfer(0.12, 0.12, 0.7, steel, 0.04, sx * 1.95, 3.55, 1.05));
    }
    b.add(chamfer(4.0, 0.42, 1.3, canvas, 0.14, 0, 2.6, -2.9));
    // Half-doors, hinged at their leading edge (z 1.0): pressed steel skin,
    // top rail, canvas inner trim, paddle handle, two hinge knuckles. They
    // swing OUT — rotation.y = sign × open × DOOR_SWING.
    for (const [seat, sx] of [['driver', 1], ['passenger', -1]] as const) {
      const pivot = new THREE.Group();
      pivot.position.set(sx * 2.33, 0, 1.0);
      b.add(pivot);
      pivot.add(chamfer(0.16, 1.46, 1.96, olive, 0.06, 0, 2.0, -1.0));
      pivot.add(chamfer(0.22, 0.16, 1.98, oliveDark, 0.06, 0, 2.78, -1.0));
      pivot.add(chamfer(0.06, 1.0, 1.6, canvas, 0.03, -sx * 0.1, 2.05, -1.02));
      pivot.add(chamfer(0.05, 0.1, 1.62, oliveDark, 0.02, sx * 0.09, 1.72, -1.0));
      pivot.add(chamfer(0.1, 0.1, 0.42, steel, 0.03, sx * 0.13, 2.42, -1.55));
      pivot.add(chamfer(0.06, 0.16, 0.08, steel, 0.02, sx * 0.1, 2.42, -1.3));
      for (const hy of [1.65, 2.4]) pivot.add(chamfer(0.24, 0.32, 0.24, steel, 0.06, sx * 0.04, hy, 0.0));
      this.doors.push({ seat, pivot, sign: -sx, open: 0, vel: 0, target: 0 });
    }
    // Roll bar + mounted gun.
    for (const sx of [2.05, -2.05]) b.add(chamfer(0.28, 3.6, 0.28, steel, 0.08, sx, 4.4, -1.55));
    b.add(chamfer(4.38, 0.28, 0.28, steel, 0.08, 0, 6.15, -1.55));
    this.mgYaw.position.set(0, 6.45, -1.55);
    b.add(this.mgYaw);
    this.mgYaw.add(chamfer(0.5, 0.5, 0.5, steel, 0.1, 0, 0, 0));
    this.mgPitch.position.set(0, 0.32, 0);
    this.mgYaw.add(this.mgPitch);
    this.mgPitch.add(chamfer(0.46, 0.5, 2.0, steel, 0.08, 0, 0.1, 0.5));
    this.mgPitch.add(chamfer(0.16, 0.16, 1.8, steel, 0.04, 0, 0.18, 2.3));
    this.mgPitch.add(chamfer(0.36, 0.42, 0.5, oliveDark, 0.08, 0.32, -0.06, 0.4));
    // Spare tyre, jerry cans, shovel.
    const spare = new THREE.Mesh(new THREE.CylinderGeometry(1.0, 1.0, 0.55, 18), rubber);
    this.geos.push(spare.geometry);
    spare.rotation.x = Math.PI / 2;
    spare.position.set(0, 2.6, -5.25);
    b.add(spare);
    b.add(chamfer(0.85, 1.15, 0.55, oliveDark, 0.08, 1.75, 2.55, -5.05));
    b.add(chamfer(0.85, 1.15, 0.55, oliveDark, 0.08, -1.75, 2.55, -5.05));
    b.add(chamfer(0.14, 0.14, 2.8, steel, 0.03, 2.38, 2.25, -2.8));
    // Lamps (with wire guards), tail lamps, tow hooks, exhaust.
    for (const sx of [1.55, -1.55]) {
      const lamp = new THREE.Mesh(new THREE.CylinderGeometry(0.38, 0.42, 0.25, 14), this.lampMatRef);
      this.geos.push(lamp.geometry);
      lamp.rotation.x = Math.PI / 2;
      lamp.position.set(sx, 2.45, 4.78);
      b.add(lamp);
      for (const gy of [-0.18, 0.18]) b.add(chamfer(0.86, 0.05, 0.05, steel, 0.015, sx, 2.45 + gy, 4.95));
      b.add(chamfer(0.05, 0.8, 0.05, steel, 0.015, sx, 2.45, 4.96));
      b.add(chamfer(0.5, 0.3, 0.12, this.brakeMatRef, 0.04, sx * 1.2, 2.2, -5.0));
      b.add(chamfer(0.22, 0.5, 0.22, steel, 0.06, sx * 1.15, 1.25, 5.35));
    }
    b.add(chamfer(0.22, 0.22, 1.1, steel, 0.08, 1.7, 1.2, -5.0));
    // Whip aerial on the rear quarter (sways with the ride).
    this.antenna.position.set(-2.1, 3.0, -4.6);
    b.add(this.antenna);
    this.antenna.add(chamfer(0.3, 0.3, 0.3, steel, 0.08, 0, 0, 0));
    const whip = new THREE.Mesh(new THREE.CylinderGeometry(0.025, 0.05, 6.5, 5), steel);
    this.geos.push(whip.geometry);
    whip.position.y = 3.3;
    this.antenna.add(whip);
    // Wheels (outside the body so they don't pitch with it): tyre, sidewall
    // bead, dished rim, hub cap and five lug nuts.
    const tyreGeo = new THREE.CylinderGeometry(WHEEL_R, WHEEL_R, 0.85, 22);
    tyreGeo.rotateZ(Math.PI / 2);
    const hubGeo = new THREE.CylinderGeometry(0.48, 0.48, 0.9, 10);
    hubGeo.rotateZ(Math.PI / 2);
    const beadGeo = new THREE.TorusGeometry(0.74, 0.07, 6, 20);
    beadGeo.rotateY(Math.PI / 2);
    const capGeo = new THREE.CylinderGeometry(0.2, 0.24, 0.96, 10);
    capGeo.rotateZ(Math.PI / 2);
    const lugGeo = new THREE.CylinderGeometry(0.055, 0.055, 0.97, 6);
    lugGeo.rotateZ(Math.PI / 2);
    this.geos.push(tyreGeo, hubGeo, beadGeo, capGeo, lugGeo);
    const pos: [number, number][] = [[TRACK / 2, WHEELBASE / 2], [-TRACK / 2, WHEELBASE / 2], [TRACK / 2, -WHEELBASE / 2], [-TRACK / 2, -WHEELBASE / 2]];
    for (let i = 0; i < 4; i++) {
      const pivot = new THREE.Group();
      pivot.position.set(pos[i][0], WHEEL_R, pos[i][1]);
      const w = new THREE.Group();
      const tyre = new THREE.Mesh(tyreGeo, rubber);
      tyre.castShadow = true;
      const h = new THREE.Mesh(hubGeo, hub);
      w.add(tyre, h);
      for (const side of [0.43, -0.43]) {
        const bead = new THREE.Mesh(beadGeo, rubber);
        bead.position.x = side;
        w.add(bead);
      }
      w.add(new THREE.Mesh(capGeo, steel));
      for (let k = 0; k < 5; k++) {
        const a = (k / 5) * Math.PI * 2;
        const lugNut = new THREE.Mesh(lugGeo, steel);
        lugNut.position.set(0, Math.cos(a) * 0.32, Math.sin(a) * 0.32);
        w.add(lugNut);
      }
      // Tread blocks so the spin reads.
      for (let k = 0; k < 8; k++) {
        const a = (k / 8) * Math.PI * 2;
        const lug = chamfer(0.88, 0.14, 0.3, rubber, 0.04, 0, Math.cos(a) * 0.98, Math.sin(a) * 0.98);
        lug.rotation.x = -a;
        w.add(lug);
      }
      pivot.add(w);
      this.group.add(pivot);
      this.wheels.push(w);
      this.steerPivots.push(pivot);
      // Shock absorber: from the body's spring tower down to the hub
      // (re-fitted every frame as the body moves on its springs).
      const shock = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.2, 1, 8), steel);
      this.geos.push(shock.geometry);
      shock.castShadow = false;
      this.group.add(shock);
      this.shocks.push(shock);
      this.shockTops.push(new THREE.Vector3(pos[i][0] * 0.86, 2.4, pos[i][1]));
    }
    this.group.traverse((o) => {
      if (o instanceof THREE.Mesh) { o.castShadow = true; o.userData.storyJeep = true; }
    });
  }

  get visible(): boolean { return this.group.visible; }
  get isPlaced(): boolean { return this.placed; }
  get speedAbs(): number { return Math.abs(this.speed); }

  place(x: number, z: number, heading: number, groundY: (x: number, z: number) => number): void {
    this.x = x; this.z = z; this.heading = heading;
    this.vx = this.vz = this.vy = 0;
    this.speed = 0;
    this.y = groundY(x, z);
    this.lastGround = this.y;
    this.placed = true;
    this.group.visible = true;
    this.shutDoorsNow();
    this.syncTransform(0, groundY);
  }

  hide(): void {
    this.group.visible = false;
    this.placed = false;
    this.shutDoorsNow();
  }

  // ── Doors ─────────────────────────────────────────────────────────────────
  /**
   * Swing a front door open or shut. Only the driver's and passenger's seats
   * have doors — the rear rider and the gunner climb over the side/tailgate,
   * so the call is a no-op for them. Idempotent: safe to call every frame.
   */
  setDoor(seat: SeatName, open: boolean): void {
    const d = this.door(seat);
    if (!d) return;
    const t = open ? 1 : 0;
    if (t === d.target) return;
    d.target = t;
    if (open && d.open < 0.05) {
      // The latch pops and the hand throws it.
      d.vel = Math.max(d.vel, 1.4);
      this.emitDoor('open', d, 1);
    }
  }

  /** How far a seat's door stands open (0 shut … ~1 wide); 1 for seats without a door. */
  doorOpen(seat: SeatName): number {
    const d = this.door(seat);
    return d ? d.open : 1;
  }

  private door(seat: SeatName): JeepDoor | null {
    for (const d of this.doors) if (d.seat === seat) return d;
    return null;
  }

  private shutDoorsNow(): void {
    for (const d of this.doors) {
      d.open = d.vel = d.target = 0;
      d.pivot.rotation.y = 0;
    }
  }

  private emitDoor(kind: 'open' | 'shut', d: JeepDoor, strength: number): void {
    if (!this.onDoor || !this.group.visible) return;
    d.pivot.updateWorldMatrix(true, false);
    _v.set(0, 2.2, -1.0).applyMatrix4(d.pivot.matrixWorld);
    this.onDoor(kind, _v.x, _v.y, _v.z, strength);
  }

  /**
   * Door dynamics: an underdamped spring toward open/shut. Opening overshoots
   * into the check strap and bounces back a touch; closing swings through and
   * SLAMS on the striker (the latch holds — no rebound). An open door feels
   * the body's surge (braking swings it wider) and anything faster than a
   * crawl pulls it shut.
   */
  private updateDoors(dt: number): void {
    const h = Math.min(dt, 1 / 30);
    const rolling = Math.abs(this.speed) > 12;
    for (const d of this.doors) {
      if (rolling) d.target = 0;
      if (d.target === 0 && d.open === 0 && d.vel === 0) continue;
      const k = d.target > d.open ? 42 : 54;
      const surge = d.open > 0.02 ? -this.accF * 0.02 : 0;
      d.vel += ((d.target - d.open) * k - d.vel * 6.5 + surge) * h;
      d.open += d.vel * h;
      if (d.open <= 0) {
        if (d.vel < -0.8) this.emitDoor('shut', d, Math.min(1, -d.vel / 6));
        d.open = 0;
        d.vel = 0;
      } else if (d.open > 1.12) {
        d.open = 1.12;
        if (d.vel > 0) d.vel *= -0.25;
      }
      d.pivot.rotation.y = d.sign * d.open * DOOR_SWING;
    }
  }

  /** Is (x, z) within reach of the driver's door? */
  canEnterFrom(x: number, z: number): boolean {
    return this.placed && Math.hypot(x - this.x, z - this.z) < 7.5;
  }

  driverEye(out: THREE.Vector3): THREE.Vector3 {
    return this.group.localToWorld(out.copy(DRIVER_EYE));
  }

  /** World feet position of a seat; returns the seat's facing heading. */
  seat(which: keyof typeof SEATS, out: THREE.Vector3): number {
    this.body.updateWorldMatrix(true, false);
    out.copy(SEATS[which]).applyMatrix4(this.body.matrixWorld);
    return this.heading;
  }

  exitSpot(out: THREE.Vector3): THREE.Vector3 {
    return this.group.localToWorld(out.copy(EXIT_SIDE));
  }

  /** Where a rider stands to climb aboard `seat` (world, on the ground). */
  entryPoint(seat: SeatName, out: THREE.Vector3, groundY: (x: number, z: number) => number): THREE.Vector3 {
    this.group.updateWorldMatrix(true, false);
    this.group.localToWorld(out.copy(ENTRY[seat]));
    out.y = groundY(out.x, out.z);
    return out;
  }

  /** The sill / tailgate a rider steps on for `seat` (world feet; rides the suspension). */
  stepPoint(seat: SeatName, out: THREE.Vector3): THREE.Vector3 {
    this.body.updateWorldMatrix(true, false);
    return out.copy(STEP[seat]).applyMatrix4(this.body.matrixWorld);
  }

  /** Exhaust tip (world) — App puffs smoke here under throttle. */
  exhaustPoint(out: THREE.Vector3): THREE.Vector3 {
    this.body.updateWorldMatrix(true, false);
    return out.set(1.7, 1.2, -5.6).applyMatrix4(this.body.matrixWorld);
  }

  /** A wheel's contact patch (world): 0 FL, 1 FR, 2 RL, 3 RR. */
  wheelContact(i: number, out: THREE.Vector3): THREE.Vector3 {
    const p = this.steerPivots[i];
    this.group.updateWorldMatrix(true, false);
    return this.group.localToWorld(out.set(p.position.x, p.position.y - WHEEL_R, p.position.z));
  }

  /** True when the tyres are on the ground. */
  get grounded(): boolean { return this.airborne <= 0; }

  /** World position of the mounted gun's muzzle. */
  mgMuzzle(out: THREE.Vector3): THREE.Vector3 {
    this.mgPitch.updateWorldMatrix(true, false);
    return out.set(0, 0.18, 3.2).applyMatrix4(this.mgPitch.matrixWorld);
  }

  /** Swing the mounted gun toward a world point. */
  aimGun(tx: number, ty: number, tz: number, dt: number): void {
    this.mgYaw.updateWorldMatrix(true, false);
    _v.set(tx, ty, tz);
    this.mgYaw.parent!.worldToLocal(_v);
    _v.sub(this.mgYaw.position);
    const yaw = Math.atan2(_v.x, _v.z);
    const pitch = -Math.atan2(_v.y, Math.hypot(_v.x, _v.z));
    const k = Math.min(1, dt * 7);
    this.mgYaw.rotation.y += shortAngle(yaw - this.mgYaw.rotation.y) * k;
    this.mgPitch.rotation.x += (THREE.MathUtils.clamp(pitch, -0.5, 0.35) - this.mgPitch.rotation.x) * k;
  }

  /** A heavy hit (rammed tank, wall) bleeds speed. */
  slow(factor: number): void {
    this.vx *= factor;
    this.vz *= factor;
  }

  /** Headlamp cone strength 0 (noon) … 1 (night). */
  setLamps(night: number, braking: boolean): void {
    this.coneMat.opacity = 0.02 + night * 0.16;
    this.lampMat.emissiveIntensity = 0.8 + night * 1.6;
    this.brakeMat.emissiveIntensity = braking ? 2.2 : 0.7;
  }

  update(
    dt: number, input: JeepInput, groundY: (x: number, z: number) => number,
    obstacles: (x: number, z: number, r: number) => JeepObstacle[],
  ): void {
    if (!this.placed) return;
    dt = Math.min(dt, 1 / 20);
    this.impact = 0;
    const s = Math.sin(this.heading), c = Math.cos(this.heading);
    // forward = (s, c); right = (-c, s)
    let vF = this.vx * s + this.vz * c;
    let vR = this.vx * -c + this.vz * s;
    const grounded = this.airborne <= 0;

    if (grounded) {
      // Engine / brakes.
      const t = input.throttle;
      let a = 0;
      if (t > 0.05) {
        a = vF < -0.8 ? BRAKE * t : ACCEL * t * Math.max(0.15, 1 - Math.max(0, vF) / JEEP_MAX_SPEED);
      } else if (t < -0.05) {
        a = vF > 0.8 ? -BRAKE * -t : -REVERSE_ACCEL * -t * Math.max(0, 1 - Math.max(0, -vF) / REVERSE_MAX);
      }
      vF += a * dt;
      // Rolling resistance + air drag.
      const drag = (t === 0 || Math.abs(t) < 0.05 ? COAST * 2.2 : COAST) + AIR_DRAG * vF * vF;
      if (Math.abs(vF) <= drag * dt) vF = 0;
      else vF -= Math.sign(vF) * drag * dt;
      if (input.handbrake) vF *= Math.max(0, 1 - dt * 1.4);
      // Slope: the hill pulls the jeep back (or rolls it forward).
      const hf = groundY(this.x + s * WHEELBASE / 2, this.z + c * WHEELBASE / 2);
      const hb = groundY(this.x - s * WHEELBASE / 2, this.z - c * WHEELBASE / 2);
      vF -= GRAVITY * 0.55 * Math.sin(Math.atan2(hf - hb, WHEELBASE)) * dt;
      vF = THREE.MathUtils.clamp(vF, -REVERSE_MAX, JEEP_MAX_SPEED * 1.08);
      // Lateral grip (a handbrake lets the rear step out).
      const grip = input.handbrake ? HANDBRAKE_GRIP : GRIP;
      vR *= Math.exp(-grip * dt);
      // Steering (less lock at speed).
      const maxSteer = 0.62 * (1 - 0.58 * Math.min(1, Math.abs(vF) / JEEP_MAX_SPEED));
      const target = THREE.MathUtils.clamp(input.steer, -1, 1) * maxSteer;
      this.steerAngle += THREE.MathUtils.clamp(target - this.steerAngle, -3.2 * dt, 3.2 * dt);
      let yawRate = (vF * Math.tan(this.steerAngle)) / WHEELBASE;
      if (input.handbrake) yawRate *= 1.4;
      this.heading -= yawRate * dt; // right = heading decreasing
      this.yawRate = yawRate;
    } else {
      vR *= Math.exp(-0.4 * dt);
    }

    const s2 = Math.sin(this.heading), c2 = Math.cos(this.heading);
    this.vx = s2 * vF + -c2 * vR;
    this.vz = c2 * vF + s2 * vR;
    this.x += this.vx * dt;
    this.z += this.vz * dt;

    // Props: three circles along the body.
    for (const off of [3.3, 0, -3.3]) {
      const cx = this.x + s2 * off, cz = this.z + c2 * off;
      const near = obstacles(cx, cz, BODY_RADIUS + 3);
      for (let k = 0; k < near.length; k++) {
        const o = near[k];
        if (!o.collidable || o.type === 'bush' || o.type === 'water') continue;
        const dx = cx - o.x, dz = cz - o.z;
        const d = Math.hypot(dx, dz);
        const minD = BODY_RADIUS + o.radius * 0.85;
        if (d >= minD || d < 1e-4) continue;
        const nx = dx / d, nz = dz / d;
        const pen = minD - d;
        this.x += nx * pen;
        this.z += nz * pen;
        const vn = this.vx * nx + this.vz * nz;
        if (vn < 0) {
          this.vx -= 1.3 * vn * nx;
          this.vz -= 1.3 * vn * nz;
          this.impact = Math.max(this.impact, -vn);
        }
      }
    }
    this.speed = this.vx * Math.sin(this.heading) + this.vz * Math.cos(this.heading);
    // Accelerations felt by the body (smoothed so a single bump doesn't spike them).
    const aF = (this.speed - this.prevSpeed) / Math.max(dt, 1e-3);
    this.prevSpeed = this.speed;
    const aR = this.speed * this.yawRate;
    const ka = Math.min(1, dt * 10);
    this.accF += (THREE.MathUtils.clamp(aF, -80, 80) - this.accF) * ka;
    this.accR += (THREE.MathUtils.clamp(aR, -90, 90) - this.accR) * ka;

    // Ground + suspension.
    const ground = groundY(this.x, this.z);
    if (this.airborne > 0 || this.y > ground + 0.6) {
      this.vy -= GRAVITY * dt;
      this.y += this.vy * dt;
      if (this.y <= ground) {
        if (this.vy < -14) this.impact = Math.max(this.impact, -this.vy * 0.6);
        // Landing: the springs take it (nose-heavy, so it pitches forward).
        this.pitchVel += Math.min(3, -this.vy * 0.06);
        this.y = ground;
        this.vy = 0;
        this.airborne = 0;
      } else {
        this.airborne += dt;
      }
    } else {
      // Following the ground; launch off a crest when it falls away faster
      // than the jeep is climbing.
      const rise = (ground - this.lastGround) / Math.max(dt, 1e-3);
      if (rise < -18 && Math.abs(this.speed) > 26) {
        this.vy = Math.max(this.vy, 0) + Math.min(8, Math.abs(this.speed) * 0.12);
        this.airborne = dt;
        this.y += this.vy * dt;
      } else {
        this.y = ground;
        this.vy = rise;
      }
    }
    this.lastGround = ground;
    this.syncTransform(dt, groundY);
  }

  private syncTransform(dt: number, groundY: (x: number, z: number) => number): void {
    const s = Math.sin(this.heading), c = Math.cos(this.heading);
    this.group.position.set(this.x, this.y, this.z);
    this.group.rotation.set(0, this.heading, 0);
    // Body attitude from the four contact patches (smoothed = suspension).
    const fl = groundY(this.x + s * WHEELBASE / 2 + c * TRACK / 2, this.z + c * WHEELBASE / 2 - s * TRACK / 2);
    const fr = groundY(this.x + s * WHEELBASE / 2 - c * TRACK / 2, this.z + c * WHEELBASE / 2 + s * TRACK / 2);
    const bl = groundY(this.x - s * WHEELBASE / 2 + c * TRACK / 2, this.z - c * WHEELBASE / 2 - s * TRACK / 2);
    const br = groundY(this.x - s * WHEELBASE / 2 - c * TRACK / 2, this.z - c * WHEELBASE / 2 + s * TRACK / 2);
    // Terrain attitude + weight transfer (squat on the throttle, dive on the
    // brakes, lean out of a turn), carried by a sprung, damped body.
    const targetPitch = -Math.atan2((fl + fr) / 2 - (bl + br) / 2, WHEELBASE)
      - THREE.MathUtils.clamp(this.accF * SQUAT, -0.09, 0.09);
    const targetRoll = Math.atan2((fl + bl) / 2 - (fr + br) / 2, TRACK)
      - THREE.MathUtils.clamp(this.accR * LEAN, -0.1, 0.1);
    if (dt > 0) {
      const h = Math.min(dt, 1 / 30);
      this.pitchVel += ((targetPitch - this.pitch) * SPRING - this.pitchVel * DAMP) * h;
      this.rollVel += ((targetRoll - this.roll) * SPRING - this.rollVel * DAMP) * h;
      this.pitch += this.pitchVel * h;
      this.roll += this.rollVel * h;
    } else {
      this.pitch = targetPitch;
      this.roll = targetRoll;
      this.pitchVel = this.rollVel = 0;
    }
    this.body.rotation.set(this.pitch, 0, this.roll, 'YXZ');
    // The steering wheel turns with the front wheels (≈ 3 turns lock-to-lock).
    this.steeringWheel.rotation.z = this.steerAngle * 5.5;
    if (dt > 0) this.updateDoors(dt);
    // The whip aerial: a damped spring pushed by the body's accelerations.
    if (dt > 0) {
      const h = Math.min(dt, 1 / 30);
      this.swayVX += ((-this.accF * 0.006 - this.swayX) * 60 - this.swayVX * 5) * h;
      this.swayVZ += ((this.accR * 0.005 - this.swayZ) * 60 - this.swayVZ * 5) * h;
      this.swayX = THREE.MathUtils.clamp(this.swayX + this.swayVX * h, -0.6, 0.6);
      this.swayZ = THREE.MathUtils.clamp(this.swayZ + this.swayVZ * h, -0.6, 0.6);
      this.antenna.rotation.set(this.swayX, 0, this.swayZ);
    }
    // Wheels: spin with distance, steer the fronts, sit each on its own patch.
    this.spin += (this.speed * dt) / WHEEL_R;
    const heights = [fl, fr, bl, br];
    for (let i = 0; i < 4; i++) {
      this.wheels[i].rotation.x = this.spin;
      if (i < 2) this.steerPivots[i].rotation.y = -this.steerAngle;
      const local = heights[i] - this.y;
      this.steerPivots[i].position.y = WHEEL_R + THREE.MathUtils.clamp(local, -0.9, 0.9) * (this.airborne > 0 ? 0 : 1);
      // Shock: body spring tower → wheel hub.
      _v.copy(this.shockTops[i]).applyEuler(this.body.rotation);
      const pv = this.steerPivots[i].position;
      const bx = pv.x * 0.86, by = pv.y, bz = pv.z;
      const sx = _v.x - bx, sy = _v.y - by, sz = _v.z - bz;
      const len = Math.max(0.3, Math.hypot(sx, sy, sz));
      const shock = this.shocks[i];
      shock.position.set((_v.x + bx) / 2, (_v.y + by) / 2, (_v.z + bz) / 2);
      shock.quaternion.setFromUnitVectors(_up, _v2.set(sx / len, sy / len, sz / len));
      shock.scale.set(1, len, 1);
    }
  }

  /**
   * Chase camera: behind and above, swung by `orbit` (radians, from mouse /
   * swipe look), easing back behind the car. FOV opens up with speed.
   */
  chaseCamera(pos: THREE.Vector3, look: THREE.Vector3, orbit: number, groundY: (x: number, z: number) => number): number {
    const a = this.heading + Math.PI + orbit;
    const speedK = Math.min(1, Math.abs(this.speed) / JEEP_MAX_SPEED);
    const dist = 14 + speedK * 3;
    const tx = this.x + Math.sin(a) * dist;
    const tz = this.z + Math.cos(a) * dist;
    const ty = Math.max(groundY(tx, tz) + 2.5, this.y + 6.2 + speedK * 0.8);
    pos.set(tx, ty, tz);
    _q.setFromAxisAngle(_v.set(0, 1, 0), this.heading);
    look.set(this.x + Math.sin(this.heading) * 5, this.y + 3.4, this.z + Math.cos(this.heading) * 5);
    return 62 + speedK * 14;
  }

  dispose(): void {
    this.group.removeFromParent();
    this.geos.forEach((g) => g.dispose());
    this.materials.forEach((m) => m.dispose());
    this.group.traverse((o) => {
      if (o instanceof THREE.Mesh) o.geometry.dispose();
    });
  }
}

function shortAngle(a: number): number {
  return Math.atan2(Math.sin(a), Math.cos(a));
}
