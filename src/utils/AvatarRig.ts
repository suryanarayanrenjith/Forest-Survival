import * as THREE from 'three';
import { RIG, shoulderRest, type WeaponType, type AvatarFit } from './CharacterModels';
import { smooth01 as sm } from './ModelShaping';

/**
 * AVATAR RIG — how a third-person humanoid actually HOLDS its weapon.
 *
 * Used by every body the player can see or shadow: remote players in
 * multiplayer and the local player's shadow caster.
 *
 *   1. SHOULDERED, NOT FLOATING. A long gun's stock BUTT is pinned to a
 *      shoulder pocket on the chest surface and the gun pivots about it with
 *      the aim — so it can never sink into the torso, aiming up or down. (The
 *      old pivot sat inside the chest; the stock and receiver were buried.)
 *      The pistol is held out in a two-hand isosceles, the minigun on the hip,
 *      the launcher's tube on top of the shoulder.
 *   2. HANDS ON THE GRIPS. Each hand's centre is placed on the real grip of the
 *      model — strong hand round the pistol grip, support hand on the foregrip
 *      / pump / handle — so the fists wrap the grips and the receiver stays
 *      visible above them. Third-person guns are scaled up to read against
 *      the chunky hands.
 *   3. ALWAYS HOLDING. If the support grip is out of reach (a long gun on a
 *      short reach, an extreme pitch), the support hand slides back along the
 *      handguard to the furthest point it CAN reach — it never lets go or
 *      floats beside the gun.
 *   4. ARMS CLEAR OF THE BODY. Two-bone IK chooses its elbow swivel by search:
 *      candidates around the shoulder→hand axis are scored for how deep the
 *      upper-arm / forearm capsules cut into the (tapered) torso, and the
 *      cleanest one nearest the natural "elbow down and out" pose wins.
 *
 * All maths are in the model's native (unscaled, pre-yaw) frame: +Z forward,
 * +Y up, anatomical right = −X. Allocation-free per frame.
 */

export interface ArmJoints {
  leftShoulder: THREE.Group;
  rightShoulder: THREE.Group;
  leftElbow: THREE.Group;
  rightElbow: THREE.Group;
  headJoint: THREE.Group;
  /** Measured kit stand-off (CharacterModels.sculptHumanoid). */
  fit?: AvatarFit;
}

interface Hold {
  /** Body yaw toward the strong side while holding (rad, applied by caller). */
  turn: number;
  /** 'shoulder': the butt point is pinned at `anchor`. 'free': the strong-hand
   *  grip sits `reach` along the bore from `anchor` (pistol). */
  mode: 'shoulder' | 'free';
  /** Model-space anchor (shoulder pocket / hip / pivot). */
  anchor: readonly [number, number, number];
  /** Weapon-space point that rests on the anchor (shoulder mode). */
  butt: readonly [number, number, number];
  /** Free mode: grip distance along the bore from the anchor. */
  reach: number;
  /** Weapon-space hand centres (unscaled): strong hand, support hand. */
  grip: readonly [number, number, number];
  support: readonly [number, number, number];
  /** Furthest the support hand may slide back toward the strong hand (weapon units). */
  slide: number;
  /** Third-person display scale of the held gun. */
  scale: number;
  /** Share of the aim pitch the weapon follows (a hip-carried minigun less). */
  pitchScale: number;
  /** Lowest weapon pitch (rad) — a shoulder-fired tube can't point at your boots. */
  pitchMin?: number;
}

// Chest front surface (model z) — the sculpted torso keeps ~0.97 of its depth there.
const CHEST_Z = RIG.torsoD / 2 * 0.97;
const POCKET_Y = RIG.shoulderY - 0.2;

const HOLDS: Record<WeaponType, Hold> = {
  rifle: {
    turn: 0.42, mode: 'shoulder', anchor: [-0.46, POCKET_Y, CHEST_Z + 0.04], reach: 0,
    butt: [0, -0.02, -0.72], grip: [0, -0.27, -0.03], support: [0, -0.24, 0.55], slide: 0.5,
    scale: 1.2, pitchScale: 1,
  },
  smg: {
    turn: 0.38, mode: 'shoulder', anchor: [-0.44, POCKET_Y, CHEST_Z + 0.04], reach: 0,
    butt: [0, 0.02, -0.56], grip: [0, -0.24, -0.02], support: [0, -0.2, 0.42], slide: 0.35,
    scale: 1.25, pitchScale: 1,
  },
  shotgun: {
    turn: 0.42, mode: 'shoulder', anchor: [-0.46, POCKET_Y, CHEST_Z + 0.04], reach: 0,
    butt: [0, -0.04, -0.7], grip: [0, -0.22, -0.02], support: [0, -0.2, 0.5], slide: 0.45,
    scale: 1.2, pitchScale: 1,
  },
  sniper: {
    turn: 0.46, mode: 'shoulder', anchor: [-0.46, POCKET_Y + 0.02, CHEST_Z + 0.04], reach: 0,
    butt: [0, -0.05, -0.79], grip: [0, -0.24, -0.07], support: [0, -0.16, 0.6], slide: 0.6,
    scale: 1.15, pitchScale: 1,
  },
  // Tube on top of the FRONT of the right shoulder pad (the rear flare's
  // underside rests on it), so the grip hand sits in front of the pad and the
  // forearm rises clear of it instead of folding through the shoulder.
  launcher: {
    turn: 0.3, mode: 'shoulder', anchor: [-0.95, RIG.torsoTopY + 0.26, 0.62], reach: 0,
    butt: [0, -0.12, -0.3], grip: [0, -0.24, -0.05], support: [0, -0.22, 0.55], slide: 0.45,
    scale: 1.1, pitchScale: 0.85, pitchMin: -0.3,
  },
  // Hip carry — the bulk sits low and well OUT in front of the waist (hands
  // clear of the belly, elbows at the sides), only partly following the aim.
  minigun: {
    turn: 0.36, mode: 'shoulder', anchor: [-0.52, RIG.beltTopY + 0.5, 0.88], reach: 0,
    butt: [0, -0.1, -0.24], grip: [0, -0.24, -0.25], support: [0, -0.26, 0.3], slide: 0.3,
    scale: 1.15, pitchScale: 0.55,
  },
  // Two-handed isosceles: arms out, support hand cupping the strong hand.
  pistol: {
    turn: 0.14, mode: 'free', anchor: [-0.26, POCKET_Y + 0.06, CHEST_Z * 0.5], reach: 1.02,
    butt: [0, 0, 0], grip: [0, -0.2, -0.02], support: [0.19, -0.23, 0.03], slide: 0,
    scale: 1.25, pitchScale: 1,
  },
};

export function getHold(type: WeaponType): Hold {
  return HOLDS[type] ?? HOLDS.pistol;
}

// Upper arm: shoulder → elbow. Forearm: elbow → hand centre.
const L1 = RIG.upperArmH;
const L2 = RIG.foreArmH + RIG.wristGap + RIG.handH / 2;
const MAX_PROTRACT = 0.32;
const MAX_REACH = L1 + L2 - 0.02;
/** Capsule radius of the arm for the clearance test (sleeve + a little gear). */
const ARM_R = RIG.upperArmW * 0.42;

// ── Torso clearance volume (model space) ────────────────────────────────────
// The sculpted torso's half-extents at height y, plus a margin for the vest /
// chest kit the class builders strap on.
const T_Y0 = RIG.thighTopY - 0.1;
const T_Y1 = RIG.torsoTopY + 0.04;
const KIT = 0.06;
// The model being posed (set per call): its kit's measured stand-off.
let _fitChest = RIG.torsoD / 2;
let _fitWaist = RIG.torsoD / 2;
let _fitHalfW = RIG.torsoW / 2;
function torsoHalf(y: number, out: { x: number; z: number }): boolean {
  if (y < T_Y0 || y > T_Y1) return false;
  const t = (y - RIG.thighTopY) / (RIG.torsoTopY - RIG.thighTopY);
  const w = 0.83 + 0.17 * sm(0.12, 0.72, t);
  out.x = Math.max((RIG.torsoW / 2) * w, _fitHalfW * w) + KIT;
  const front = y > RIG.beltTopY + 0.7 ? _fitChest : _fitWaist;
  out.z = Math.max((RIG.torsoD / 2) * (0.9 + 0.1 * sm(0.15, 0.65, t)), front) + KIT;
  return true;
}
const _half = { x: 0, z: 0 };
/** How deep a capsule of radius r centred at (x, y, z) cuts into the torso. */
function torsoPen(x: number, y: number, z: number, r: number): number {
  if (!torsoHalf(y, _half)) return 0;
  const dx = Math.abs(x) - _half.x;
  const dz = Math.abs(z) - _half.z;
  // Signed distance to the box's XZ rectangle.
  const ox = Math.max(dx, 0), oz = Math.max(dz, 0);
  const sd = ox > 0 || oz > 0 ? Math.hypot(ox, oz) : Math.max(dx, dz);
  return Math.max(0, r - sd);
}
// Shoulder pads (CharacterModels.buildHumanoid makePad): centre x, y range, half extents.
const PAD_X = RIG.torsoW / 2 + RIG.padW / 2 + 0.02;
const PAD_Y0 = RIG.torsoTopY - RIG.padH + 0.08;
const PAD_Y1 = RIG.torsoTopY + 0.08;
const PAD_HX = RIG.padW / 2 + KIT;
const PAD_HZ = RIG.padD / 2 + KIT;
function padPen(x: number, y: number, z: number, r: number): number {
  if (y < PAD_Y0 - r || y > PAD_Y1 + r) return 0;
  const dx = Math.abs(Math.abs(x) - PAD_X) - PAD_HX;
  const dz = Math.abs(z) - PAD_HZ;
  const ox = Math.max(dx, 0), oz = Math.max(dz, 0);
  const sd = ox > 0 || oz > 0 ? Math.hypot(ox, oz) : Math.max(dx, dz);
  return Math.max(0, r - sd);
}
function segmentPen(a: THREE.Vector3, b: THREE.Vector3, r: number, skipStart: number, pads: boolean): number {
  let pen = 0;
  for (let i = 0; i <= 5; i++) {
    const t = skipStart + (1 - skipStart) * (i / 5);
    const x = a.x + (b.x - a.x) * t, y = a.y + (b.y - a.y) * t, z = a.z + (b.z - a.z) * t;
    pen += torsoPen(x, y, z, r);
    if (pads) pen += padPen(x, y, z, r);
  }
  return pen;
}

const _S = new THREE.Vector3();
const _T = new THREE.Vector3();
const _E = new THREE.Vector3();
const _d = new THREE.Vector3();
const _p = new THREE.Vector3();
const _pc = new THREE.Vector3();
const _best = new THREE.Vector3();
const _x = new THREE.Vector3();
const _y = new THREE.Vector3();
const _z = new THREE.Vector3();
const _v = new THREE.Vector3();
const _m = new THREE.Matrix4();
const _qi = new THREE.Quaternion();
const _qa = new THREE.Quaternion();
const _down = new THREE.Vector3(0, -1, 0);
const _restR = shoulderRest(1);
const _restL = shoulderRest(-1);
const _poleR = new THREE.Vector3(-0.75, -1, -0.35).normalize();
const _poleL = new THREE.Vector3(0.6, -1, -0.15).normalize();
// Swivel candidates (rad about the shoulder→hand axis), natural pose first.
const SWIVELS = [0, 0.3, -0.3, 0.6, -0.6, 0.9, -0.9, 1.2, -1.2];

/** Two-bone IK: put the hand centre on `target` (model space), elbow clear of the torso. */
function solveArm(
  shoulder: THREE.Group, elbow: THREE.Group, rest: THREE.Vector3,
  target: THREE.Vector3, pole: THREE.Vector3, side: 1 | -1,
): void {
  _S.copy(rest);
  _d.subVectors(target, _S);
  let dist = _d.length();
  if (dist > MAX_REACH) {
    // Scapula protraction: the shoulder slides toward a far grip.
    const slide = Math.min(MAX_PROTRACT, dist - MAX_REACH);
    _S.addScaledVector(_d, slide / dist);
    _d.subVectors(target, _S);
    dist = _d.length();
  }
  dist = THREE.MathUtils.clamp(dist, Math.abs(L1 - L2) + 0.02, MAX_REACH);
  _d.normalize();
  _T.copy(_S).addScaledVector(_d, dist);
  // Elbow circle: where the two segments meet.
  const a = (L1 * L1 - L2 * L2 + dist * dist) / (2 * dist);
  const h = Math.sqrt(Math.max(0, L1 * L1 - a * a));
  // Natural pole projected onto the circle's plane.
  _p.copy(pole).addScaledVector(_d, -pole.dot(_d));
  if (_p.lengthSq() < 1e-6) _p.set(0, -1, 0).addScaledVector(_d, _d.y);
  _p.normalize();
  // Swivel search — the cleanest elbow nearest the natural one. Positive
  // swivel turns the elbow further OUT (away from the body's midline).
  let bestCost = Infinity;
  for (let k = 0; k < SWIVELS.length; k++) {
    const ang = SWIVELS[k] * side;
    _qa.setFromAxisAngle(_d, ang);
    _pc.copy(_p).applyQuaternion(_qa);
    _E.copy(_S).addScaledVector(_d, a).addScaledVector(_pc, h);
    // Skip the first 25% of the upper arm (it lives under the shoulder pad).
    const pen = segmentPen(_S, _E, ARM_R, 0.25, false) + segmentPen(_E, _T, ARM_R * 0.9, 0.15, true);
    const cost = pen * 10 + Math.abs(SWIVELS[k]) * 0.05;
    if (cost < bestCost) { bestCost = cost; _best.copy(_pc); }
    if (pen === 0 && k === 0) break; // natural pose already clear
  }
  _E.copy(_S).addScaledVector(_d, a).addScaledVector(_best, h);

  // Shoulder frame: −Y along the upper arm, X = the elbow's hinge axis —
  // normal to the arm's plane (reach direction × pole).
  _y.subVectors(_S, _E).normalize();
  _x.crossVectors(_d, _best).normalize();
  _z.crossVectors(_x, _y);
  _m.makeBasis(_x, _y, _z);
  shoulder.position.copy(_S);
  shoulder.quaternion.setFromRotationMatrix(_m);

  // Elbow: forearm direction in the shoulder frame — a rotation about the hinge.
  _qi.copy(shoulder.quaternion).invert();
  _v.subVectors(_T, _E).normalize().applyQuaternion(_qi);
  elbow.quaternion.setFromUnitVectors(_down, _v);
}

const _origin = new THREE.Vector3();
const _hand = new THREE.Vector3();
const _support = new THREE.Vector3();
const _grip2 = new THREE.Vector3();
const _mag = new THREE.Vector3();
const _pouch = new THREE.Vector3();
const _cantQ = new THREE.Quaternion();
const _wx = new THREE.Vector3();
const _wy = new THREE.Vector3();
const _wz = new THREE.Vector3();
const _up = new THREE.Vector3(0, 1, 0);

/** Weapon-space point → model space (weapon origin + basis, scaled). */
function toModel(out: THREE.Vector3, px: number, py: number, pz: number, s: number): THREE.Vector3 {
  return out.copy(_origin)
    .addScaledVector(_wx, px * s)
    .addScaledVector(_wy, py * s)
    .addScaledVector(_wz, pz * s);
}

/**
 * Pose the weapon + both arms + head for this frame.
 * `pitch` = aim pitch (rad, + = looking up). `sway` adds the walk's carry
 * motion (small, 0..1 scale), `phase` the stride phase, `crouch` 0..1.
 * `kick` (0..1, decaying) is a shot's recoil: the gun drives back into the
 * shoulder and the muzzle climbs, the arms riding it. `reload` (0..1 through
 * a magazine change, 0 = not reloading): the gun cants and drops, the support
 * hand strips the mag, goes to the belt pouch, seats a fresh one and returns.
 * The caller must yaw the model by −hold.turn relative to the aim.
 */
export function poseAvatarHold(
  joints: ArmJoints, weapon: THREE.Object3D | null, type: WeaponType,
  pitch: number, sway: number, phase: number, crouch: number,
  kick = 0, reload = 0,
): void {
  const hold = getHold(type);
  const s = hold.scale;
  const fit = joints.fit;
  _fitChest = fit ? fit.chestFront : RIG.torsoD / 2;
  _fitWaist = fit ? fit.waistFront : RIG.torsoD / 2;
  _fitHalfW = fit ? fit.halfW : RIG.torsoW / 2;
  // Push the anchor out past THIS model's front kit (vests, pouches).
  const standOff = type === 'launcher' ? 0
    : type === 'minigun' ? Math.max(0, _fitWaist - RIG.torsoD / 2 * 0.95)
      : Math.max(0, _fitChest - CHEST_Z);
  const free = hold.mode === 'free';
  // Reload envelope: in over the first 15 %, out over the last 15 %.
  const rl = reload > 0 && reload < 1 ? reload : 0;
  const env = rl > 0 ? sm(0, 0.15, rl) * (1 - sm(0.85, 1, rl)) : 0;
  const aim = pitch + kick * (free ? 0.2 : 0.1) - env * (type === 'minigun' ? 0.15 : 0.5);
  const p = Math.max(hold.pitchMin ?? -2, THREE.MathUtils.clamp(aim, -1.1, 1.1) * hold.pitchScale);
  // Bore direction in model space: counter-rotated by the stance turn.
  const cp = Math.cos(p);
  _wz.set(Math.sin(hold.turn) * cp, Math.sin(p), Math.cos(hold.turn) * cp);
  _wx.crossVectors(_up, _wz).normalize();          // weapon +X (support side)
  _wy.crossVectors(_wz, _wx);
  if (env > 0) {
    // Cant the magwell toward the support hand.
    _cantQ.setFromAxisAngle(_wz, env * 0.55);
    _wx.applyQuaternion(_cantQ);
    _wy.applyQuaternion(_cantQ);
  }
  // Carry bob with the stride (muted so the muzzle stays on target), and a
  // crouch settles the gun a touch lower into the shoulder.
  const bobY = Math.sin(phase * 2) * 0.03 * sway - crouch * 0.04;
  const bobX = Math.sin(phase) * 0.02 * sway;
  const ax = hold.anchor[0] + bobX, ay = hold.anchor[1] + bobY, az = hold.anchor[2] + standOff;
  if (!free) {
    // Origin such that the BUTT lands on the anchor — driven back by the kick.
    _origin.set(ax, ay, az)
      .addScaledVector(_wx, -hold.butt[0] * s)
      .addScaledVector(_wy, -hold.butt[1] * s)
      .addScaledVector(_wz, -hold.butt[2] * s - kick * 0.08);
  } else {
    // Arms out: the recoil folds the elbows a little; a reload draws it in.
    _origin.set(ax, ay, az).addScaledVector(_wz, hold.reach - kick * 0.14 - env * 0.3);
  }
  if (weapon) {
    weapon.position.copy(_origin);
    _m.makeBasis(_wx, _wy, _wz);
    weapon.quaternion.setFromRotationMatrix(_m);
    weapon.scale.setScalar(s);
  }

  // Strong hand round the pistol grip.
  toModel(_hand, hold.grip[0], hold.grip[1], hold.grip[2], s);
  solveArm(joints.rightShoulder, joints.rightElbow, _restR, _hand, _poleR, 1);

  // Support hand on its grip — slid back along the bore if out of reach.
  toModel(_support, hold.support[0], hold.support[1], hold.support[2], s);
  if (hold.slide > 0) {
    const reachMax = MAX_REACH + MAX_PROTRACT - 0.04;
    _v.subVectors(_support, _restL);
    const c = _v.lengthSq() - reachMax * reachMax;
    if (c > 0) {
      const b = _v.dot(_wz);
      const disc = b * b - c;
      const back = disc >= 0 ? b - Math.sqrt(disc) : b;
      _support.addScaledVector(_wz, -THREE.MathUtils.clamp(back, 0, hold.slide * s));
    }
  }
  if (rl > 0) {
    // The magazine change: grip → magwell (strip) → belt pouch → magwell
    // (seat) → back on the grip. Magwell just ahead of the strong hand.
    _grip2.copy(_support);
    if (free) toModel(_mag, 0, hold.grip[1] - 0.2, hold.grip[2], s);
    else toModel(_mag, 0, hold.grip[1] - 0.12, hold.grip[2] + (type === 'minigun' ? 0.25 : 0.22), s);
    _pouch.set(_fitHalfW * 0.78, RIG.beltTopY + 0.12, _fitWaist + 0.14);
    if (rl < 0.3) _support.lerpVectors(_grip2, _mag, sm(0.08, 0.3, rl));
    else if (rl < 0.52) _support.lerpVectors(_mag, _pouch, sm(0.3, 0.52, rl));
    else if (rl < 0.76) _support.lerpVectors(_pouch, _mag, sm(0.52, 0.76, rl));
    else _support.lerpVectors(_mag, _grip2, sm(0.76, 0.94, rl));
  }
  solveArm(joints.leftShoulder, joints.leftElbow, _restL, _support, _poleL, -1);

  // Head looks down the sights (undo the stance turn, follow the pitch) —
  // and down at the gun while the hands work a reload.
  joints.headJoint.rotation.set(-THREE.MathUtils.clamp(pitch, -0.8, 0.8) * 0.85 + env * 0.32, hold.turn * 0.85 * (1 - env * 0.4), 0, 'YXZ');
}
