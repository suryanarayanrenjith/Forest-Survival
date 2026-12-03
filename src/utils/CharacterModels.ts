/**
 * CharacterModels
 * ===============
 * Chamfered-block humanoid + 8 class builders. Each class layers a top
 * cap, chest emblem, helmet/mask, and accessories on top of a shared
 * rig so silhouettes read distinctly at distance while staying cheap.
 *
 * Geometry style: soft-edged ROUNDED boxes with smooth normals (every edge
 * catches a rim of light, the way stitched fabric and moulded kit do) and
 * world-scaled UVs, so the shared cloth/plate detail keeps one texel density
 * on a torso and a strap alike. The shared humanoid carries real field kit
 * — collar, cummerbund, belt pouches, gloves with cuffs, thumbs and knuckle
 * guards, elbow and knee pads, cargo pockets, boot soles and toe caps —
 * merged per joint + material so the extra detail costs a handful of draws.
 *
 * Returned bodies expose joint groups (leftShoulder, rightShoulder,
 * leftElbow, rightElbow, leftHip, rightHip, headJoint, leftHand, rightHand)
 * that the avatar animators (RemotePlayerManager, LocalPlayerShadow) drive
 * each frame — the arms through two-bone IK onto the held weapon (AvatarRig).
 *
 * Handedness: models face +Z, so the ANATOMICAL right side is −X. The
 * "right" arm / hip are built there (they used to sit at +X, which put the
 * gun in every avatar's left hand).
 */
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { applyRobotSurface, type RobotSurfaceKind } from './RobotSurface';
import { warpBand, smooth01 as sm } from './ModelShaping';

export type ClassId =
  | 'ranger' | 'scout' | 'heavy' | 'operative'
  | 'pyro'   | 'medic' | 'engineer' | 'phantom';

export const CLASS_IDS: ClassId[] = [
  'ranger', 'scout', 'heavy', 'operative',
  'pyro',   'medic', 'engineer', 'phantom',
];

export interface Palette {
  base: THREE.Color;
  shoulder: THREE.Color;
  accent: THREE.Color;
  dark: THREE.Color;
  pants: THREE.Color;
  neck: THREE.Color;
  skin: THREE.Color;
  head: THREE.Color;
  hand: THREE.Color;
  visor: THREE.Color;
  belt: THREE.Color;
  boot: THREE.Color;
  buckle: THREE.Color;
}

export interface HumanoidBody {
  root: THREE.Group;
  materials: THREE.Material[];
  palette: Palette;
  torso: THREE.Mesh;
  belt: THREE.Mesh;
  buckle: THREE.Mesh;
  emblem: THREE.Mesh | THREE.Object3D;
  headJoint: THREE.Group;
  defaultFace: {
    head: THREE.Mesh;
    eyeL: THREE.Mesh;
    eyeR: THREE.Mesh;
    pupilL: THREE.Mesh;
    pupilR: THREE.Mesh;
    mouth: THREE.Mesh;
  };
  leftShoulder: THREE.Group;
  rightShoulder: THREE.Group;
  leftElbow: THREE.Group;
  rightElbow: THREE.Group;
  leftHand: THREE.Mesh;
  rightHand: THREE.Mesh;
  leftHip: THREE.Group;
  rightHip: THREE.Group;
  leftKnee: THREE.Group;
  rightKnee: THREE.Group;
}

interface MatOpts {
  rough?: number;
  metal?: number;
  emissive?: THREE.Color | number;
  emissiveI?: number;
  /**
   * Which shared detail surface this part is made of, or `'none'` for a clean
   * unmapped material. Omitted → inferred (see `mat`), which is right for the
   * overwhelming majority of call sites; pass it explicitly for skin, glass,
   * lenses and anything whose emissive IS the effect.
   */
  surface?: RobotSurfaceKind | 'none';
}

export function mat(
  color: THREE.Color | number,
  opts: MatOpts = {},
  store?: THREE.Material[],
): THREE.MeshStandardMaterial {
  const m = new THREE.MeshStandardMaterial({
    color: color instanceof THREE.Color ? color.clone() : new THREE.Color(color),
    roughness: opts.rough ?? 0.78,
    metalness: opts.metal ?? 0.0,
    emissive: opts.emissive
      ? (opts.emissive instanceof THREE.Color ? opts.emissive.clone() : new THREE.Color(opts.emissive))
      : new THREE.Color(0x000000),
    emissiveIntensity: opts.emissiveI ?? 0,
    // Smooth: the rounded geometry's bevels carry the form now.
    flatShading: false,
  });
  // ── SURFACE DETAIL ────────────────────────────────────────────────────
  // These characters were flat-coloured chamfered blocks — no maps at all —
  // while the guns they hold have carried real micro-surface for a long time.
  // The shared bake gives fabric a twill weave and armour a machined panel
  // with bevelled rims and fasteners, at the cost of ONE program (see
  // RobotSurface: every armoured material in the game, enemies included,
  // resolves to a single cache key).
  //
  // Inference: a part that GLOWS is the effect and must stay clean; a part
  // with real metalness is hardware; everything else is kit and fabric.
  const inferred: RobotSurfaceKind | 'none' =
    (opts.emissiveI ?? 0) >= 0.8 ? 'none'
      : (opts.metal ?? 0) >= 0.3 ? 'plate'
        : 'cloth';
  const surface = opts.surface ?? inferred;
  if (surface !== 'none') applyRobotSurface(m, surface);
  if (store) store.push(m);
  return m;
}

/**
 * Soft-edged box: a RoundedBoxGeometry (smooth normals, so the bevel reads
 * as a moulded / stitched edge) with its per-face 0..1 UVs rescaled to WORLD
 * units — the surface maps then keep one density across every part, the way
 * the old extrudes' world-space UVs did. Large parts get a second bevel ring.
 */
function softBoxGeometry(w: number, h: number, d: number, bevel: number): THREE.BufferGeometry {
  const r = Math.max(0.004, Math.min(bevel, Math.min(w, h, d) / 2 - 0.004));
  const seg = Math.max(w, h, d) >= 0.9 ? 2 : 1;
  const geo = new RoundedBoxGeometry(w, h, d, seg, r);
  const uv = geo.getAttribute('uv') as THREE.BufferAttribute;
  const perFace = uv.count / 6;
  // Face order (BoxGeometry): +x, −x (u→depth, v→height), +y, −y (u→width,
  // v→depth), +z, −z (u→width, v→height).
  const du = [d, d, w, w, w, w];
  const dv = [h, h, d, d, h, h];
  for (let i = 0; i < uv.count; i++) {
    const f = Math.min(5, Math.floor(i / perFace));
    uv.setXY(i, uv.getX(i) * du[f], uv.getY(i) * dv[f]);
  }
  uv.needsUpdate = true;
  return geo;
}

/**
 * Rounded box part — the building block of every body part, helmet and
 * accessory ("chamfer" for history: these used to be octagonal extrudes).
 */
export function chamfer(
  w: number, h: number, d: number,
  material: THREE.Material,
  bevel: number | null = null,
  x = 0, y = 0, z = 0,
): THREE.Mesh {
  const b = bevel ?? Math.min(w, h, d) * 0.12;
  const geo = softBoxGeometry(w, h, d, b);
  const mesh = new THREE.Mesh(geo, material);
  mesh.position.set(x, y, z);
  mesh.castShadow = true;
  mesh.receiveShadow = false;
  return mesh;
}

export function box(
  w: number, h: number, d: number,
  material: THREE.Material,
  x = 0, y = 0, z = 0,
): THREE.Mesh {
  const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), material);
  m.position.set(x, y, z);
  m.castShadow = true;
  m.receiveShadow = false;
  return m;
}

export function group(name?: string): THREE.Group {
  const g = new THREE.Group();
  if (name) g.name = name;
  return g;
}

/** One detail piece for `kit`: size, position, optional rotation (radians). */
type KitPart = [w: number, h: number, d: number, x: number, y: number, z: number, rx?: number, ry?: number, rz?: number];

/**
 * Many small soft-edged pieces sharing one material, merged into ONE mesh on
 * `parent` — field kit (pads, pouches, cuffs, soles) at the cost of a single
 * draw per joint + material.
 */
function kit(parent: THREE.Object3D, material: THREE.Material, parts: KitPart[], bevel = 0.03): THREE.Mesh {
  const m4 = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const e = new THREE.Euler();
  const one = new THREE.Vector3(1, 1, 1);
  const geos = parts.map(([w, h, d, x, y, z, rx = 0, ry = 0, rz = 0]) => {
    const g = softBoxGeometry(w, h, d, bevel);
    g.clearGroups();
    q.setFromEuler(e.set(rx, ry, rz));
    g.applyMatrix4(m4.compose(new THREE.Vector3(x, y, z), q, one));
    return g;
  });
  const merged = mergeGeometries(geos, false) ?? geos[0];
  if (merged !== geos[0]) geos.forEach((g) => g.dispose());
  const mesh = new THREE.Mesh(merged, material);
  mesh.castShadow = true;
  mesh.receiveShadow = false;
  parent.add(mesh);
  return mesh;
}

interface Rig {
  bootW: number; bootH: number; bootD: number;
  thighW: number; thighH: number; thighD: number;
  beltH: number;
  torsoW: number; torsoH: number; torsoD: number;
  padW: number; padH: number; padD: number;
  upperArmW: number; upperArmH: number; upperArmD: number;
  foreArmH: number;
  handW: number; handH: number; handD: number;
  wristGap: number;
  neckW: number; neckH: number; neckD: number;
  headW: number; headH: number; headD: number;
  topCapW: number; topCapH: number; topCapD: number;
  // Computed Y heights
  bootTopY: number; thighTopY: number; beltTopY: number;
  torsoTopY: number; neckTopY: number; headTopY: number;
  shoulderY: number; hipY: number; headJointY: number;
}

const _R: Partial<Rig> = {
  bootW: 0.7, bootH: 0.55, bootD: 0.95,
  thighW: 0.65, thighH: 0.95, thighD: 0.75,
  beltH: 0.18,
  torsoW: 1.65, torsoH: 1.55, torsoD: 0.95,
  padW: 0.55, padH: 0.55, padD: 0.7,
  // Shoulder→elbow, elbow→wrist: long enough (fingertips at the upper thigh)
  // for both hands to meet on a shouldered weapon across the broad torso.
  upperArmW: 0.5, upperArmH: 0.68, upperArmD: 0.55,
  foreArmH: 0.62,
  // Fists trimmed ~20% (were 0.5 x 0.52 x 0.56 mitts that swallowed the
  // held guns); the IK forearm length reads handH, so reach stays exact.
  handW: 0.4, handH: 0.42, handD: 0.45,
  wristGap: 0.05,
  // Head trimmed from a 1.0 cube toward heroic proportions (about 1:5 of
  // the figure) on a slightly longer neck: the single biggest "toy to
  // soldier" cue. Every helmet / visor is built relative to these.
  neckW: 0.42, neckH: 0.26, neckD: 0.5,
  headW: 0.86, headH: 0.88, headD: 0.9,
  topCapW: 0.55, topCapH: 0.5, topCapD: 0.55,
};
_R.bootTopY  = _R.bootH!;
_R.thighTopY = _R.bootTopY! + _R.thighH!;
_R.beltTopY  = _R.thighTopY! + _R.beltH!;
_R.torsoTopY = _R.beltTopY! + _R.torsoH!;
_R.neckTopY  = _R.torsoTopY! + _R.neckH!;
_R.headTopY  = _R.neckTopY! + _R.headH!;
_R.shoulderY = _R.torsoTopY! - 0.12;
_R.hipY      = _R.thighTopY!;
_R.headJointY = _R.neckTopY!;
export const RIG = _R as Rig;

/** Shoulder joint rest position for an arm (+1 = anatomical right, at −X). */
export function shoulderRest(side: -1 | 1): THREE.Vector3 {
  return new THREE.Vector3(-side * (RIG.torsoW / 2 + RIG.upperArmW / 2 + 0.04), RIG.shoulderY, 0);
}

/** `side` +1 = anatomical right (built at −X), −1 = left. Shoulder → upper
 *  arm → ELBOW → forearm + hand, so the animator can bend the arm onto a
 *  grip. The segments overlap a touch past the elbow so a bent arm never
 *  opens a gap at the joint. */
function buildArm(side: -1 | 1, palette: Palette, materials: THREE.Material[]) {
  const joint = group(side === 1 ? 'rightShoulder' : 'leftShoulder');
  joint.position.copy(shoulderRest(side));

  const upperMat = mat(palette.base, { rough: 0.7 }, materials);
  const upper = chamfer(RIG.upperArmW, RIG.upperArmH + 0.1, RIG.upperArmD, upperMat, 0.06,
    0, -(RIG.upperArmH + 0.1) / 2, 0);
  joint.add(upper);

  const elbow = group(side === 1 ? 'rightElbow' : 'leftElbow');
  elbow.position.set(0, -RIG.upperArmH, 0);
  joint.add(elbow);

  const fore = chamfer(RIG.upperArmW * 0.92, RIG.foreArmH + 0.08, RIG.upperArmD * 0.92, upperMat, 0.06,
    0, -(RIG.foreArmH - 0.08) / 2, 0);
  elbow.add(fore);

  const handMat = mat(palette.hand ?? palette.dark, { rough: 0.8 }, materials);
  const handY = -RIG.foreArmH - RIG.wristGap - RIG.handH / 2;
  const hand = chamfer(RIG.handW, RIG.handH, RIG.handD, handMat, 0.07,
    0, handY, 0);
  elbow.add(hand);

  // Glove: a padded cuff over the wrist, a thumb on the inner side and the
  // finger roll across the front, all in the glove's own material.
  kit(elbow, handMat, [
    [RIG.upperArmW * 0.92 + 0.07, 0.13, RIG.upperArmD * 0.92 + 0.07, 0, -RIG.foreArmH + 0.05, 0],
    [0.15, 0.27, 0.2, side * (RIG.handW / 2 + 0.03), handY + 0.05, RIG.handD * 0.16, 0, 0, side * -0.22],
    [RIG.handW * 0.94, 0.17, 0.1, 0, handY - RIG.handH * 0.3, RIG.handD / 2 - 0.01],
  ], 0.035);
  // Hard parts: knuckle guard across the back of the fist and a moulded
  // elbow pad at the point of the elbow.
  const padMat = mat(0x1b1d21, { rough: 0.62, metal: 0.05, surface: 'plate' }, materials);
  kit(elbow, padMat, [
    [RIG.handW * 0.8, 0.12, 0.09, 0, handY + RIG.handH * 0.12, RIG.handD / 2 + 0.03],
    [RIG.upperArmW * 0.74, 0.26, 0.1, 0, -0.03, -(RIG.upperArmD * 0.92) / 2 - 0.03],
  ], 0.035);

  return { joint, elbow, upper, hand };
}

/** Knee height below the hip joint (model units) — thigh ≈ shin, like a person. */
export const KNEE_DROP = 0.72;

function buildLeg(side: -1 | 1, palette: Palette, materials: THREE.Material[]) {
  // +1 = anatomical right, at −X (matches the arms).
  const joint = group(side === 1 ? 'rightHip' : 'leftHip');
  joint.position.set(
    -side * (RIG.thighW / 2 + 0.04),
    RIG.hipY, 0,
  );

  // THIGH (hip → knee) and a KNEE pivot carrying the shin + boot, so a stride
  // bends the leg and a crouch folds it instead of squashing the body. The two
  // trouser segments overlap a touch across the joint so a bent knee never
  // opens a gap.
  const thighMat = mat(palette.pants ?? palette.dark, { rough: 0.78 }, materials);
  const upperH = KNEE_DROP + 0.02;
  const thigh = chamfer(RIG.thighW, upperH, RIG.thighD, thighMat, 0.08,
    0, -upperH / 2, 0);
  joint.add(thigh);

  const knee = group(side === 1 ? 'rightKnee' : 'leftKnee');
  knee.position.set(0, -KNEE_DROP, 0);
  joint.add(knee);
  const shinH = RIG.thighH - KNEE_DROP;          // trouser below the knee
  const shin = chamfer(RIG.thighW * 0.94, shinH + 0.08, RIG.thighD * 0.94, thighMat, 0.07,
    0, -(shinH + 0.08) / 2 + 0.04, 0);
  knee.add(shin);

  const bootMat = mat(palette.boot ?? new THREE.Color(0x141518), { rough: 0.82 }, materials);
  const boot = chamfer(RIG.bootW, RIG.bootH, RIG.bootD, bootMat, 0.08,
    0, -shinH - RIG.bootH / 2, 0.05);
  knee.add(boot);

  // Trouser detail: a cargo pocket on the OUTER thigh (−X is outward for the
  // right leg); a padded boot collar where the trouser tucks in.
  kit(joint, thighMat, [
    [0.07, 0.38, RIG.thighD * 0.5, -side * (RIG.thighW / 2 + 0.03), -RIG.thighH * 0.48, 0.02],
  ], 0.03);
  kit(knee, thighMat, [
    [RIG.bootW + 0.05, 0.11, RIG.bootD * 0.74, 0, -shinH - 0.05, 0.0],
  ], 0.03);
  // Rubber: knee pad over the joint, a sole that lips past the upper, toe
  // cap, heel counter — all riding the shin.
  const footY = -shinH - RIG.bootH;
  const rubberMat = mat(0x111214, { rough: 0.88, surface: 'plate' }, materials);
  kit(knee, rubberMat, [
    [RIG.thighW * 0.78, 0.32, 0.1, 0, -0.04, RIG.thighD / 2 + 0.03],
    [RIG.bootW + 0.07, 0.1, RIG.bootD + 0.07, 0, footY + 0.05, 0.07],
    [RIG.bootW * 0.88, RIG.bootH * 0.42, 0.13, 0, footY + RIG.bootH * 0.3, 0.05 + RIG.bootD / 2 + 0.01],
    [RIG.bootW * 0.8, RIG.bootH * 0.38, 0.1, 0, footY + RIG.bootH * 0.3, 0.05 - RIG.bootD / 2 - 0.01],
  ], 0.035);

  return { joint, knee, thigh, boot };
}

export function buildHumanoid(palette: Palette): HumanoidBody {
  const root = group('Body');
  const materials: THREE.Material[] = [];

  const torsoMat = mat(palette.base, { rough: 0.7 }, materials);
  const torsoY = RIG.beltTopY + RIG.torsoH / 2;
  const torso = chamfer(RIG.torsoW, RIG.torsoH, RIG.torsoD, torsoMat, 0.1, 0, torsoY, 0);
  root.add(torso);

  const beltMat = mat(palette.belt ?? new THREE.Color(0x1a1c20), { rough: 0.7, metal: 0.15 }, materials);
  const belt = chamfer(RIG.torsoW + 0.06, RIG.beltH, RIG.torsoD + 0.06, beltMat, 0.04,
    0, RIG.thighTopY + RIG.beltH / 2, 0);
  root.add(belt);

  const buckleMat = mat(palette.buckle ?? new THREE.Color(0xb89058), { rough: 0.4, metal: 0.7 }, materials);
  const buckle = box(0.24, 0.16, 0.05, buckleMat,
    0, RIG.thighTopY + RIG.beltH / 2, RIG.torsoD / 2 + 0.06);
  root.add(buckle);

  // Shoulder pads (chunky cubes ON TOP of shoulders, outside torso)
  const padMat = mat(palette.shoulder ?? palette.base, { rough: 0.7 }, materials);
  const makePad = (side: -1 | 1) => chamfer(RIG.padW, RIG.padH, RIG.padD, padMat, 0.07,
    side * (RIG.torsoW / 2 + RIG.padW / 2 + 0.02),
    RIG.torsoTopY - RIG.padH / 2 + 0.08, 0);
  root.add(makePad(-1), makePad(1));

  // Default chest emblem (overwritten by class builders)
  const emblemMat = mat(palette.visor ?? palette.accent, {
    emissive: (palette.visor ?? palette.accent).clone(),
    emissiveI: 1.8, rough: 0.3,
  }, materials);
  const emblem = box(0.3, 0.3, 0.04, emblemMat,
    0, RIG.beltTopY + RIG.torsoH * 0.62, RIG.torsoD / 2 + 0.045);
  emblem.rotation.z = Math.PI / 4;
  root.add(emblem);

  const leftArm = buildArm(-1, palette, materials);
  const rightArm = buildArm(+1, palette, materials);
  root.add(leftArm.joint, rightArm.joint);

  const leftLeg = buildLeg(-1, palette, materials);
  const rightLeg = buildLeg(+1, palette, materials);
  root.add(leftLeg.joint, rightLeg.joint);

  const neckMat = mat(palette.neck ?? palette.dark, { rough: 0.85 }, materials);
  const neck = chamfer(RIG.neckW, RIG.neckH, RIG.neckD, neckMat, 0.04,
    0, RIG.torsoTopY + RIG.neckH / 2, 0);
  root.add(neck);

  // Load-bearing kit in nylon: a padded collar, cummerbund panels down the
  // flanks (inside the arms' swing) and two pouches riding the rear belt —
  // placed clear of the chest, where each class wears its own identity.
  const gearMat = mat((palette.belt ?? palette.dark).clone().lerp(palette.base, 0.18), { rough: 0.86 }, materials);
  kit(root, gearMat, [
    [RIG.neckW + 0.26, 0.14, RIG.neckD + 0.26, 0, RIG.torsoTopY + 0.04, 0],
    [0.045, RIG.torsoH * 0.55, RIG.torsoD * 0.8, RIG.torsoW / 2 + 0.012, RIG.beltTopY + RIG.torsoH * 0.32, 0],
    [0.045, RIG.torsoH * 0.55, RIG.torsoD * 0.8, -(RIG.torsoW / 2 + 0.012), RIG.beltTopY + RIG.torsoH * 0.32, 0],
    [0.28, 0.32, 0.2, 0.6, RIG.thighTopY + RIG.beltH / 2 - 0.06, -RIG.torsoD / 2 + 0.06],
    [0.28, 0.32, 0.2, -0.6, RIG.thighTopY + RIG.beltH / 2 - 0.06, -RIG.torsoD / 2 + 0.06],
  ], 0.035);

  // Head joint (head + visor + top cap attach here)
  const headJoint = group('headJoint');
  headJoint.position.set(0, RIG.neckTopY, 0);
  root.add(headJoint);

  // Skin and eyes stay CLEAN — a fabric weave across a face reads as a rash.
  const headMat = mat(palette.head ?? palette.skin, { rough: 0.78, surface: 'none' }, materials);
  const head = chamfer(RIG.headW, RIG.headH, RIG.headD, headMat, 0.1,
    0, RIG.headH / 2, 0);
  head.name = 'defaultHead';
  headJoint.add(head);

  const eyeMat = mat(0xf2f4f8, { rough: 0.6, surface: 'none' }, materials);
  const pupilMat = mat(0x14181d, { rough: 0.85, surface: 'none' }, materials);
  const eyeY = RIG.headH * 0.62;
  const eyeZ = RIG.headD / 2 + 0.001;
  const eyeL = box(0.16, 0.14, 0.02, eyeMat, -0.22, eyeY, eyeZ);
  const eyeR = box(0.16, 0.14, 0.02, eyeMat,  0.22, eyeY, eyeZ);
  const pupilL = box(0.07, 0.1, 0.02, pupilMat, -0.22, eyeY, eyeZ + 0.005);
  const pupilR = box(0.07, 0.1, 0.02, pupilMat,  0.22, eyeY, eyeZ + 0.005);
  const mouth = box(0.3, 0.04, 0.02, pupilMat, 0, RIG.headH * 0.28, eyeZ);
  headJoint.add(eyeL, eyeR, pupilL, pupilR, mouth);

  return {
    root,
    materials,
    palette,
    torso, belt, buckle, emblem,
    headJoint,
    defaultFace: { head, eyeL, eyeR, pupilL, pupilR, mouth },
    leftShoulder: leftArm.joint,
    rightShoulder: rightArm.joint,
    leftElbow: leftArm.elbow,
    rightElbow: rightArm.elbow,
    leftHand: leftArm.hand,
    rightHand: rightArm.hand,
    leftHip: leftLeg.joint,
    rightHip: rightLeg.joint,
    leftKnee: leftLeg.knee,
    rightKnee: rightLeg.knee,
  };
}

export function hideFace(body: HumanoidBody): void {
  const f = body.defaultFace;
  f.eyeL.visible = false;
  f.eyeR.visible = false;
  f.pupilL.visible = false;
  f.pupilR.visible = false;
  f.mouth.visible = false;
}

export type EmblemShape = 'triangle' | 'square' | 'diamond' | 'plus' | 'bar' | 'circle';

export function setChestEmblem(body: HumanoidBody, shape: EmblemShape, materials: THREE.Material[]): THREE.Object3D {
  body.emblem.removeFromParent();
  const color = body.palette.visor ?? body.palette.accent;
  const emissive = color.clone();
  const m = mat(color, { emissive, emissiveI: 2.4, rough: 0.25 }, materials);

  let mesh: THREE.Object3D;
  const baseY = RIG.beltTopY + RIG.torsoH * 0.6;
  const baseZ = RIG.torsoD / 2 + 0.045;
  if (shape === 'triangle' || shape === 'diamond') {
    const m1 = box(0.32, 0.32, 0.05, m, 0, baseY, baseZ);
    m1.rotation.z = Math.PI / 4;
    mesh = m1;
  } else if (shape === 'square') {
    mesh = box(0.3, 0.3, 0.05, m, 0, baseY, baseZ);
  } else if (shape === 'plus') {
    const g = group();
    const h = box(0.34, 0.1, 0.05, m, 0, baseY, baseZ);
    const v = box(0.1, 0.34, 0.05, m, 0, baseY, baseZ);
    g.add(h, v);
    mesh = g;
  } else if (shape === 'bar') {
    mesh = box(0.38, 0.1, 0.05, m, 0, baseY, baseZ);
  } else if (shape === 'circle') {
    const cyl = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.16, 0.05, 16), m);
    cyl.rotation.x = Math.PI / 2;
    cyl.position.set(0, baseY, baseZ);
    cyl.castShadow = true;
    mesh = cyl;
  } else {
    const def = box(0.3, 0.3, 0.05, m, 0, baseY, baseZ);
    def.rotation.z = Math.PI / 4;
    mesh = def;
  }
  body.root.add(mesh);
  body.emblem = mesh as THREE.Mesh;
  return mesh;
}

/**
 * Per-class palette presets. The player's network color is folded into the
 * accent so two same-class players still differentiate, while the rest of
 * the palette gives each class its identity.
 */
export function derivePalette(playerColor: number, classId: ClassId): Palette {
  const playerTint = new THREE.Color(playerColor);
  const presets: Record<ClassId, Palette> = {
    ranger: {
      base: new THREE.Color(0x3f7a2a),
      shoulder: new THREE.Color(0x4a8a34),
      accent: new THREE.Color(0x6a4824),
      dark: new THREE.Color(0x2a1f12),
      pants: new THREE.Color(0x4a3a26),
      neck: new THREE.Color(0x2a1f12),
      skin: new THREE.Color(0xd9a983),
      head: new THREE.Color(0xd9a983),
      hand: new THREE.Color(0x3a2614),
      visor: new THREE.Color(0xcce06b),
      belt: new THREE.Color(0x3a2614),
      boot: new THREE.Color(0x1a1208),
      buckle: new THREE.Color(0xb89058),
    },
    scout: {
      base: new THREE.Color(0xf6b53b),
      shoulder: new THREE.Color(0xffc44a),
      accent: new THREE.Color(0xd6822a),
      dark: new THREE.Color(0x3a2a18),
      pants: new THREE.Color(0x4a3520),
      neck: new THREE.Color(0xe5b693),
      skin: new THREE.Color(0xe5b693),
      head: new THREE.Color(0xe5b693),
      hand: new THREE.Color(0x1a1a1f),
      visor: new THREE.Color(0xffd24a),
      belt: new THREE.Color(0x2a1c10),
      boot: new THREE.Color(0x111114),
      buckle: new THREE.Color(0xb89058),
    },
    heavy: {
      base: new THREE.Color(0xb02b2b),
      shoulder: new THREE.Color(0xc63838),
      accent: new THREE.Color(0x4a4f5a),
      dark: new THREE.Color(0x14141a),
      pants: new THREE.Color(0x363a44),
      neck: new THREE.Color(0x14141a),
      skin: new THREE.Color(0xd9a07c),
      head: new THREE.Color(0xb02b2b),
      hand: new THREE.Color(0x2a2a32),
      visor: new THREE.Color(0xff7050),
      belt: new THREE.Color(0x1a1a22),
      boot: new THREE.Color(0x0c0c10),
      buckle: new THREE.Color(0xb89058),
    },
    operative: {
      base: new THREE.Color(0x3a3f4a),
      shoulder: new THREE.Color(0x4a505c),
      accent: new THREE.Color(0x1a1c22),
      dark: new THREE.Color(0x101218),
      pants: new THREE.Color(0x24272f),
      neck: new THREE.Color(0x0e1014),
      skin: new THREE.Color(0xd9a983),
      head: new THREE.Color(0x0e1014),
      hand: new THREE.Color(0x0a0b0e),
      visor: new THREE.Color(0xff5252),
      belt: new THREE.Color(0x14171c),
      boot: new THREE.Color(0x05060a),
      buckle: new THREE.Color(0x44464c),
    },
    pyro: {
      base: new THREE.Color(0xd96528),
      shoulder: new THREE.Color(0xea7a3a),
      accent: new THREE.Color(0x8a3a1a),
      dark: new THREE.Color(0x2a1408),
      pants: new THREE.Color(0x5a3a20),
      neck: new THREE.Color(0x2a1408),
      skin: new THREE.Color(0xd9a983),
      head: new THREE.Color(0xb04a1a),
      hand: new THREE.Color(0x1a0a04),
      visor: new THREE.Color(0xfff2a8),
      belt: new THREE.Color(0x1a0a04),
      boot: new THREE.Color(0x12080a),
      buckle: new THREE.Color(0xb89058),
    },
    medic: {
      base: new THREE.Color(0xeaecf0),
      shoulder: new THREE.Color(0xffffff),
      accent: new THREE.Color(0xc91a1a),
      dark: new THREE.Color(0x2a3034),
      pants: new THREE.Color(0x3a4046),
      neck: new THREE.Color(0xd9a983),
      skin: new THREE.Color(0xd9a983),
      head: new THREE.Color(0xd9a983),
      hand: new THREE.Color(0xf2f4f8),
      visor: new THREE.Color(0xc91a1a),
      belt: new THREE.Color(0x1c2024),
      boot: new THREE.Color(0x14181c),
      buckle: new THREE.Color(0xb8b8c0),
    },
    engineer: {
      base: new THREE.Color(0xc78a2a),
      shoulder: new THREE.Color(0xd89a3a),
      accent: new THREE.Color(0x5a3a14),
      dark: new THREE.Color(0x2a1c08),
      pants: new THREE.Color(0x4a3a24),
      neck: new THREE.Color(0xd9a983),
      skin: new THREE.Color(0xd9a983),
      head: new THREE.Color(0xd9a983),
      hand: new THREE.Color(0x14141a),
      visor: new THREE.Color(0x5cf0d2),
      belt: new THREE.Color(0x3a2a14),
      boot: new THREE.Color(0x0c0a06),
      buckle: new THREE.Color(0xb89058),
    },
    phantom: {
      base: new THREE.Color(0x14101c),
      shoulder: new THREE.Color(0x231730),
      accent: new THREE.Color(0x7c33ff),
      dark: new THREE.Color(0x05060a),
      pants: new THREE.Color(0x1a1726),
      neck: new THREE.Color(0x05060a),
      skin: new THREE.Color(0xc0a0c0),
      head: new THREE.Color(0x14101c),
      hand: new THREE.Color(0x231730),
      visor: new THREE.Color(0xc060ff),
      belt: new THREE.Color(0x14101c),
      boot: new THREE.Color(0x02030a),
      buckle: new THREE.Color(0x7c33ff),
    },
  };

  // Blend a touch of the player tint into the buckle so two same-class
  // players still pop apart in a crowd. Buckle is centered + bright →
  // small, focal differentiator.
  const p = presets[classId];
  p.buckle = p.buckle.clone().lerp(playerTint, 0.45);
  return p;
}

export function buildRanger(palette: Palette, materials: THREE.Material[]): THREE.Group {
  const body = buildHumanoid(palette);
  body.materials.forEach((m) => materials.push(m));
  const root = body.root;

  // Hood replaces head visibility
  hideFace(body);
  const hoodMat = mat(palette.base.clone().multiplyScalar(0.55), { rough: 0.92 }, materials);
  const hood = chamfer(RIG.headW + 0.22, RIG.headH + 0.22, RIG.headD + 0.22, hoodMat, 0.1,
    0, RIG.headH / 2 + 0.06, -0.02);
  body.headJoint.add(hood);

  const shadowMat = mat(0x05060a, { rough: 1, surface: 'none' }, materials);
  const inner = box(RIG.headW - 0.1, RIG.headH - 0.4, 0.04, shadowMat,
    0, RIG.headH * 0.5, RIG.headD / 2 + 0.08);
  body.headJoint.add(inner);
  const eyeBandMat = mat(palette.visor, {
    emissive: palette.visor.clone(), emissiveI: 2.6, rough: 0.2,
  }, materials);
  const eyeBand = box(RIG.headW - 0.25, 0.1, 0.03, eyeBandMat,
    0, RIG.headH * 0.55, RIG.headD / 2 + 0.105);
  body.headJoint.add(eyeBand);

  const plumeMat = mat(palette.base.clone().multiplyScalar(0.5), {}, materials);
  const plume = chamfer(0.42, 0.45, 0.42, plumeMat, 0.1,
    0, RIG.headH + 0.5, -0.02);
  body.headJoint.add(plume);
  const plumeTip = chamfer(0.22, 0.32, 0.22, plumeMat, 0.06,
    0, RIG.headH + 0.88, -0.02);
  body.headJoint.add(plumeTip);

  setChestEmblem(body, 'triangle', materials);

  const quiverMat = mat(palette.accent.clone().multiplyScalar(0.7), { rough: 0.9 }, materials);
  const quiver = chamfer(0.55, 1.2, 0.4, quiverMat, 0.07,
    0.32, RIG.beltTopY + RIG.torsoH * 0.55, -RIG.torsoD / 2 - 0.22);
  quiver.rotation.z = 0.15;
  root.add(quiver);
  const arrowMat = mat(0xcfa770, {}, materials);
  const fletchMat = mat(0xd84a30, { emissive: new THREE.Color(0xd84a30), emissiveI: 0.5 }, materials);
  for (let i = 0; i < 3; i++) {
    const ox = -0.1 + i * 0.1;
    const shaft = box(0.06, 0.55, 0.06, arrowMat,
      0.32 + ox, RIG.beltTopY + RIG.torsoH * 1.15, -RIG.torsoD / 2 - 0.22);
    root.add(shaft);
    const fletch = box(0.1, 0.18, 0.1, fletchMat,
      0.32 + ox, RIG.beltTopY + RIG.torsoH * 1.35, -RIG.torsoD / 2 - 0.22);
    root.add(fletch);
  }

  const harnessMat = mat(palette.accent, { rough: 0.85 }, materials);
  [-1, 1].forEach((side) => {
    const strap = box(0.14, 1.5, 0.05, harnessMat,
      side * 0.32, RIG.beltTopY + RIG.torsoH * 0.55, RIG.torsoD / 2 + 0.045);
    strap.rotation.z = -side * 0.18;
    root.add(strap);
  });

  attachJoints(root, body);
  return root;
}

// ─── 2. SCOUT ───────────────────────────────────────────────────────────────

export function buildScout(palette: Palette, materials: THREE.Material[]): THREE.Group {
  const body = buildHumanoid(palette);
  body.materials.forEach((m) => materials.push(m));
  const root = body.root;

  hideFace(body);
  const visorBlackMat = mat(0x14181d, { surface: 'none' }, materials);
  const visorBlack = box(RIG.headW - 0.08, 0.2, 0.05, visorBlackMat,
    0, RIG.headH * 0.6, RIG.headD / 2 + 0.025);
  body.headJoint.add(visorBlack);
  const visorMat = mat(palette.visor, {
    emissive: palette.visor.clone(), emissiveI: 1.6, rough: 0.2,
  }, materials);
  const visor = box(RIG.headW - 0.18, 0.1, 0.04, visorMat,
    0, RIG.headH * 0.6, RIG.headD / 2 + 0.05);
  body.headJoint.add(visor);
  const mouth = box(0.2, 0.04, 0.02, mat(0x2a2018, {}, materials),
    0, RIG.headH * 0.28, RIG.headD / 2 + 0.001);
  body.headJoint.add(mouth);

  // Backwards cap
  const capMat = mat(palette.base, { rough: 0.7 }, materials);
  const capDome = chamfer(RIG.headW + 0.1, 0.55, RIG.headD + 0.1, capMat, 0.07,
    0, RIG.headH + 0.18, 0);
  body.headJoint.add(capDome);
  const brim = chamfer(RIG.headW + 0.08, 0.1, 0.4, capMat, 0.04,
    0, RIG.headH + 0.0, -RIG.headD / 2 - 0.18);
  body.headJoint.add(brim);
  const button = box(0.12, 0.1, 0.12, mat(palette.accent, {}, materials),
    0, RIG.headH + 0.5, 0);
  body.headJoint.add(button);

  setChestEmblem(body, 'bar', materials);

  // Backpack
  const packMat = mat(palette.accent, { rough: 0.78 }, materials);
  const pack = chamfer(1.0, 1.25, 0.45, packMat, 0.08,
    0, RIG.beltTopY + RIG.torsoH * 0.55, -RIG.torsoD / 2 - 0.28);
  root.add(pack);
  const roll = chamfer(1.05, 0.22, 0.22, mat(0x6a4824, { rough: 0.95 }, materials), 0.05,
    0, RIG.beltTopY + RIG.torsoH + 0.18, -RIG.torsoD / 2 - 0.34);
  root.add(roll);
  const bottle = chamfer(0.2, 0.42, 0.2, mat(0x2a4a6a, { rough: 0.5, metal: 0.4 }, materials), 0.05,
    -0.7, RIG.beltTopY + RIG.torsoH * 0.55, -RIG.torsoD / 2 - 0.2);
  root.add(bottle);
  [-0.32, 0.32].forEach((x) => {
    const s = box(0.12, RIG.torsoH - 0.1, 0.04, mat(palette.dark, {}, materials),
      x, RIG.beltTopY + RIG.torsoH * 0.55, RIG.torsoD / 2 + 0.04);
    root.add(s);
  });

  attachJoints(root, body);
  return root;
}

// ─── 3. HEAVY ───────────────────────────────────────────────────────────────

export function buildHeavy(palette: Palette, materials: THREE.Material[]): THREE.Group {
  const body = buildHumanoid(palette);
  body.materials.forEach((m) => materials.push(m));
  const root = body.root;

  // Extra oversized pauldrons
  const pauldronMat = mat(palette.base.clone().multiplyScalar(0.85), { rough: 0.55, metal: 0.25 }, materials);
  [-1, 1].forEach((side) => {
    const pauldron = chamfer(0.85, 0.45, 0.85, pauldronMat, 0.1,
      side * (RIG.torsoW / 2 + 0.42),
      RIG.torsoTopY + 0.05, 0);
    root.add(pauldron);
    [-0.22, 0.22].forEach((sz) => {
      const stud = box(0.12, 0.16, 0.12, mat(0xb8a050, { rough: 0.3, metal: 0.85 }, materials),
        side * (RIG.torsoW / 2 + 0.42), RIG.torsoTopY + 0.32, sz);
      root.add(stud);
    });
  });

  // Armoured helmet
  hideFace(body);
  const helmMat = mat(palette.base.clone().multiplyScalar(0.95), { rough: 0.5, metal: 0.25 }, materials);
  const helm = chamfer(RIG.headW + 0.16, RIG.headH + 0.18, RIG.headD + 0.16, helmMat, 0.12,
    0, RIG.headH / 2 + 0.04, 0);
  body.headJoint.add(helm);
  const crest = chamfer(0.2, 0.55, RIG.headD + 0.18, mat(palette.accent, {}, materials), 0.05,
    0, RIG.headH + 0.4, 0);
  body.headJoint.add(crest);

  const visorBlackMat = mat(0x07080a, { surface: 'none' }, materials);
  const visorBlack = chamfer(RIG.headW + 0.04, 0.3, 0.08, visorBlackMat, 0.03,
    0, RIG.headH * 0.62, RIG.headD / 2 + 0.06);
  body.headJoint.add(visorBlack);
  const visorMat = mat(palette.visor, {
    emissive: palette.visor.clone(), emissiveI: 2.6, rough: 0.15, metal: 0.4,
  }, materials);
  const visor = box(RIG.headW - 0.08, 0.14, 0.04, visorMat,
    0, RIG.headH * 0.62, RIG.headD / 2 + 0.11);
  body.headJoint.add(visor);

  const jaw = chamfer(RIG.headW - 0.05, 0.35, 0.22, mat(palette.accent, { rough: 0.55 }, materials), 0.05,
    0, RIG.headH * 0.22, RIG.headD / 2 + 0.07);
  body.headJoint.add(jaw);
  for (let i = -1; i <= 1; i++) {
    const dot = box(0.07, 0.07, 0.02, mat(0x05060a, {}, materials),
      i * 0.18, RIG.headH * 0.22, RIG.headD / 2 + 0.18);
    body.headJoint.add(dot);
  }

  setChestEmblem(body, 'square', materials);

  // Ammo sash
  const sashMat = mat(0x3a2a18, { rough: 0.85 }, materials);
  const sash = box(0.3, 2.0, 0.06, sashMat,
    -0.2, RIG.beltTopY + RIG.torsoH * 0.55, RIG.torsoD / 2 + 0.05);
  sash.rotation.z = -0.32;
  root.add(sash);
  const bulletMat = mat(0xc8a040, { rough: 0.3, metal: 0.85 }, materials);
  for (let i = 0; i < 5; i++) {
    const t = i / 4;
    const bx = -0.65 + t * 0.9;
    const by = RIG.beltTopY + RIG.torsoH * 1.0 - t * 1.5;
    const bullet = box(0.2, 0.1, 0.06, bulletMat, bx, by, RIG.torsoD / 2 + 0.09);
    bullet.rotation.z = Math.PI / 2 - 0.32;
    root.add(bullet);
  }

  attachJoints(root, body);
  return root;
}

// ─── 4. OPERATIVE ───────────────────────────────────────────────────────────

export function buildOperative(palette: Palette, materials: THREE.Material[]): THREE.Group {
  const body = buildHumanoid(palette);
  body.materials.forEach((m) => materials.push(m));
  const root = body.root;

  hideFace(body);
  const skinSlit = box(0.7, 0.16, 0.02, mat(palette.skin, { surface: 'none' }, materials),
    0, RIG.headH * 0.62, RIG.headD / 2 + 0.001);
  body.headJoint.add(skinSlit);
  const pupilMat = mat(0x141518, { surface: 'none' }, materials);
  const pupL = box(0.1, 0.08, 0.02, pupilMat, -0.18, RIG.headH * 0.62, RIG.headD / 2 + 0.012);
  const pupR = box(0.1, 0.08, 0.02, pupilMat,  0.18, RIG.headH * 0.62, RIG.headD / 2 + 0.012);
  body.headJoint.add(pupL, pupR);

  // Bump helmet
  const helmMat = mat(palette.accent.clone().multiplyScalar(1.5), { rough: 0.55 }, materials);
  const helm = chamfer(RIG.headW + 0.1, 0.6, RIG.headD + 0.1, helmMat, 0.08,
    0, RIG.headH + 0.2, 0);
  body.headJoint.add(helm);
  const ant = box(0.06, 0.4, 0.06, mat(0x0a0c10, {}, materials),
    -0.32, RIG.headH + 0.65, -0.15);
  body.headJoint.add(ant);

  // Quad-tube NVGs
  const mountMat = mat(0x14171c, { rough: 0.55 }, materials);
  const mount = chamfer(0.4, 0.2, 0.22, mountMat, 0.04,
    0, RIG.headH + 0.18, RIG.headD / 2 + 0.16);
  body.headJoint.add(mount);
  const tubeMat = mat(0x14181d, { rough: 0.4, metal: 0.55 }, materials);
  const lensMat = mat(0x0e3a2a, {
    rough: 0.2, metal: 0.55,
    emissive: new THREE.Color(0x4ae89a), emissiveI: 1.8,
  }, materials);
  [-0.27, -0.09, 0.09, 0.27].forEach((tx) => {
    const tube = chamfer(0.15, 0.34, 0.18, tubeMat, 0.03,
      tx, RIG.headH + 0.05, RIG.headD / 2 + 0.34);
    body.headJoint.add(tube);
    const lens = box(0.11, 0.13, 0.02, lensMat,
      tx, RIG.headH + 0.05, RIG.headD / 2 + 0.46);
    body.headJoint.add(lens);
  });

  setChestEmblem(body, 'square', materials);

  // Plate carrier + mag pouches
  const carrierMat = mat(palette.base.clone().multiplyScalar(1.15), { rough: 0.7 }, materials);
  const carrier = chamfer(RIG.torsoW + 0.02, RIG.torsoH - 0.4, 0.18, carrierMat, 0.06,
    0, RIG.beltTopY + RIG.torsoH / 2 + 0.05, RIG.torsoD / 2 + 0.06);
  root.add(carrier);
  const pouchMat = mat(palette.dark, { rough: 0.8 }, materials);
  for (let i = -1; i <= 1; i++) {
    for (let j = 0; j < 2; j++) {
      const pouch = chamfer(0.32, 0.34, 0.16, pouchMat, 0.04,
        i * 0.42, RIG.beltTopY + RIG.torsoH * 0.55 - j * 0.42, RIG.torsoD / 2 + 0.2);
      root.add(pouch);
    }
  }

  attachJoints(root, body);
  return root;
}

// ─── 5. PYRO ────────────────────────────────────────────────────────────────

export function buildPyro(palette: Palette, materials: THREE.Material[]): THREE.Group {
  const body = buildHumanoid(palette);
  body.materials.forEach((m) => materials.push(m));
  const root = body.root;

  hideFace(body);
  const lensBezelMat = mat(0x0a0a0c, { surface: 'none' }, materials);
  const bezel = chamfer(RIG.headW - 0.1, 0.38, 0.06, lensBezelMat, 0.04,
    0, RIG.headH * 0.65, RIG.headD / 2 + 0.04);
  body.headJoint.add(bezel);
  const lensMat = mat(palette.visor, {
    emissive: palette.visor.clone(), emissiveI: 1.6, rough: 0.15, metal: 0.5,
  }, materials);
  [-0.22, 0.22].forEach((x) => {
    const lens = box(0.26, 0.26, 0.04, lensMat, x, RIG.headH * 0.65, RIG.headD / 2 + 0.075);
    body.headJoint.add(lens);
  });

  const filterMat = mat(0x303338, { rough: 0.5, metal: 0.5 }, materials);
  [-1, 1].forEach((side) => {
    const f = chamfer(0.25, 0.35, 0.35, filterMat, 0.05,
      side * (RIG.headW / 2 + 0.18), RIG.headH * 0.35, RIG.headD / 2 - 0.02);
    body.headJoint.add(f);
    const cap = box(0.07, 0.36, 0.36, mat(0x14161a, {}, materials),
      side * (RIG.headW / 2 + 0.32), RIG.headH * 0.35, RIG.headD / 2 - 0.02);
    body.headJoint.add(cap);
  });
  const valve = box(0.18, 0.16, 0.08, mat(0x14161a, {}, materials),
    0, RIG.headH * 0.22, RIG.headD / 2 + 0.06);
  body.headJoint.add(valve);

  // Hood
  const hoodMat = mat(palette.dark, { rough: 0.95 }, materials);
  const hood = chamfer(RIG.headW + 0.2, 0.4, RIG.headD + 0.2, hoodMat, 0.08,
    0, RIG.headH + 0.18, -0.02);
  body.headJoint.add(hood);

  setChestEmblem(body, 'triangle', materials);

  // Apron + hazard square
  const apronMat = mat(palette.base.clone().multiplyScalar(0.85), { rough: 0.85 }, materials);
  const apron = chamfer(RIG.torsoW + 0.02, RIG.torsoH * 0.7, 0.1, apronMat, 0.06,
    0, RIG.beltTopY + RIG.torsoH * 0.4, RIG.torsoD / 2 + 0.04);
  root.add(apron);
  const haz = box(0.36, 0.36, 0.02, mat(0xffd24a, {
    emissive: new THREE.Color(0xffd24a), emissiveI: 0.35, rough: 0.5,
  }, materials),
    -0.42, RIG.beltTopY + RIG.torsoH * 0.4, RIG.torsoD / 2 + 0.105);
  root.add(haz);

  // Twin fuel tanks
  const tankMat = mat(0x8a1a1a, { rough: 0.6, metal: 0.35 }, materials);
  const stripeMat = mat(0xf2e2a8, { rough: 0.6 }, materials);
  [-0.32, 0.32].forEach((tx) => {
    const tank = chamfer(0.42, 1.6, 0.42, tankMat, 0.08,
      tx, RIG.beltTopY + RIG.torsoH * 0.55, -RIG.torsoD / 2 - 0.3);
    root.add(tank);
    const stripe = box(0.44, 0.14, 0.44, stripeMat,
      tx, RIG.beltTopY + RIG.torsoH * 0.55, -RIG.torsoD / 2 - 0.3);
    root.add(stripe);
    const v = box(0.18, 0.22, 0.18, mat(0xc8a040, { rough: 0.4, metal: 0.7 }, materials),
      tx, RIG.beltTopY + RIG.torsoH * 1.05 + 0.16, -RIG.torsoD / 2 - 0.3);
    root.add(v);
  });

  attachJoints(root, body);
  return root;
}

// ─── 6. MEDIC ───────────────────────────────────────────────────────────────

export function buildMedic(palette: Palette, materials: THREE.Material[]): THREE.Group {
  const body = buildHumanoid(palette);
  body.materials.forEach((m) => materials.push(m));
  const root = body.root;

  body.defaultFace.mouth.visible = false;
  const maskMat = mat(0xc9d4dc, { rough: 0.85 }, materials);
  const fmask = chamfer(RIG.headW - 0.04, 0.4, 0.06, maskMat, 0.03,
    0, RIG.headH * 0.3, RIG.headD / 2 + 0.02);
  body.headJoint.add(fmask);

  // Surgical cap + cross
  const capMat = mat(0xf2f4f8, { rough: 0.8 }, materials);
  const cap = chamfer(RIG.headW + 0.06, 0.42, RIG.headD + 0.06, capMat, 0.06,
    0, RIG.headH + 0.12, 0);
  body.headJoint.add(cap);
  const fold = box(RIG.headW + 0.08, 0.06, 0.04, mat(0xc8c8d0, {}, materials),
    0, RIG.headH + 0.0, RIG.headD / 2 + 0.04);
  body.headJoint.add(fold);
  const crossMat = mat(palette.accent, {
    emissive: palette.accent.clone(), emissiveI: 0.6, rough: 0.4,
  }, materials);
  const crossH = box(0.34, 0.1, 0.02, crossMat, 0, RIG.headH + 0.12, RIG.headD / 2 + 0.06);
  const crossV = box(0.1, 0.34, 0.02, crossMat, 0, RIG.headH + 0.12, RIG.headD / 2 + 0.06);
  body.headJoint.add(crossH, crossV);

  setChestEmblem(body, 'plus', materials);

  // Coat skirt
  const coatMat = mat(palette.base, { rough: 0.78 }, materials);
  const coatLower = chamfer(RIG.torsoW + 0.18, 1.15, RIG.torsoD + 0.18, coatMat, 0.08,
    0, RIG.thighTopY - 0.1, 0);
  root.add(coatLower);
  [-1, 1].forEach((side) => {
    const lapel = box(0.28, RIG.torsoH * 0.75, 0.04, coatMat,
      side * 0.28, RIG.beltTopY + RIG.torsoH * 0.6, RIG.torsoD / 2 + 0.03);
    lapel.rotation.z = -side * 0.16;
    root.add(lapel);
  });
  for (let i = 0; i < 3; i++) {
    const btn = box(0.07, 0.07, 0.02, mat(0x6a4a30, { rough: 0.4, metal: 0.5 }, materials),
      0, RIG.beltTopY + RIG.torsoH * 0.32 + i * 0.36, RIG.torsoD / 2 + 0.04);
    root.add(btn);
  }

  // Satchel
  const satchelMat = mat(0xf6f4ea, { rough: 0.8 }, materials);
  const satchel = chamfer(0.6, 0.5, 0.28, satchelMat, 0.04,
    0.55, RIG.beltTopY + RIG.torsoH * 0.2, 0.18);
  root.add(satchel);
  const sCrossH = box(0.3, 0.08, 0.02, crossMat,
    0.55, RIG.beltTopY + RIG.torsoH * 0.2, 0.34);
  const sCrossV = box(0.08, 0.3, 0.02, crossMat,
    0.55, RIG.beltTopY + RIG.torsoH * 0.2, 0.34);
  root.add(sCrossH, sCrossV);
  const strap = box(0.1, 1.8, 0.04, satchelMat,
    0.05, RIG.beltTopY + RIG.torsoH * 0.65, RIG.torsoD / 2 + 0.07);
  strap.rotation.z = 0.45;
  root.add(strap);

  attachJoints(root, body);
  return root;
}

// ─── 7. ENGINEER ────────────────────────────────────────────────────────────

export function buildEngineer(palette: Palette, materials: THREE.Material[]): THREE.Group {
  const body = buildHumanoid(palette);
  body.materials.forEach((m) => materials.push(m));
  const root = body.root;

  body.defaultFace.eyeL.visible = false;
  body.defaultFace.eyeR.visible = false;
  body.defaultFace.pupilL.visible = false;
  body.defaultFace.pupilR.visible = false;
  const goggleBand = box(RIG.headW + 0.04, 0.12, 0.05, mat(0x14181d, {}, materials),
    0, RIG.headH * 0.66, RIG.headD / 2 + 0.02);
  body.headJoint.add(goggleBand);
  const darkLensMat = mat(0x0a1418, {
    rough: 0.15, metal: 0.85,
    emissive: palette.visor.clone(), emissiveI: 0.6,
  }, materials);
  [-0.22, 0.22].forEach((x) => {
    const lens = box(0.24, 0.18, 0.05, darkLensMat,
      x, RIG.headH * 0.66, RIG.headD / 2 + 0.045);
    body.headJoint.add(lens);
  });

  // Hard hat
  const hatMat = mat(0xf2b41a, { rough: 0.55 }, materials);
  const hat = chamfer(RIG.headW + 0.18, 0.42, RIG.headD + 0.18, hatMat, 0.08,
    0, RIG.headH + 0.22, 0);
  body.headJoint.add(hat);
  const brim = chamfer(RIG.headW + 0.24, 0.08, 0.26, mat(0xc6921a, {}, materials), 0.04,
    0, RIG.headH + 0.02, RIG.headD / 2 + 0.08);
  body.headJoint.add(brim);
  const ridge = box(0.16, 0.16, RIG.headD + 0.22, mat(0xc6921a, {}, materials),
    0, RIG.headH + 0.48, 0);
  body.headJoint.add(ridge);
  const lampHousing = chamfer(0.24, 0.2, 0.18, mat(0x14181d, { rough: 0.5 }, materials), 0.04,
    0, RIG.headH + 0.26, RIG.headD / 2 + 0.16);
  body.headJoint.add(lampHousing);
  const lampLens = box(0.18, 0.14, 0.04, mat(0xfff8d0, {
    emissive: new THREE.Color(0xfff8d0), emissiveI: 2.4, rough: 0.2,
  }, materials),
    0, RIG.headH + 0.26, RIG.headD / 2 + 0.27);
  body.headJoint.add(lampLens);

  setChestEmblem(body, 'circle', materials);

  // Hydraulic exo on right shoulder
  const exoMat = mat(0x7a8390, { rough: 0.3, metal: 0.85 }, materials);
  const exoBlock = chamfer(0.5, 0.5, 0.5, exoMat, 0.06, -0.18, 0.2, 0);
  body.rightShoulder.add(exoBlock);
  const piston = box(0.18, 0.16, 0.5, exoMat,
    -0.08, -0.0, 0.32);
  body.rightShoulder.add(piston);
  const exoGlow = box(0.36, 0.06, 0.04, mat(palette.visor, {
    emissive: palette.visor.clone(), emissiveI: 1.6, rough: 0.3,
  }, materials), -0.18, 0.4, 0.25);
  body.rightShoulder.add(exoGlow);

  // Backpack power unit
  const power = chamfer(0.95, 1.05, 0.4, mat(palette.dark, { rough: 0.6 }, materials), 0.07,
    0, RIG.beltTopY + RIG.torsoH * 0.55, -RIG.torsoD / 2 - 0.25);
  root.add(power);
  for (let i = -1; i <= 1; i++) {
    const vent = box(0.06, 0.55, 0.04, mat(palette.visor, {
      emissive: palette.visor.clone(), emissiveI: 1.3, rough: 0.3,
    }, materials),
      i * 0.22, RIG.beltTopY + RIG.torsoH * 0.55, -RIG.torsoD / 2 - 0.46);
    root.add(vent);
  }

  // Tool belt pouches in front
  [-0.5, 0.5].forEach((x) => {
    const pouch = chamfer(0.28, 0.34, 0.18, mat(0x5a3a14, { rough: 0.85 }, materials), 0.05,
      x, RIG.thighTopY - 0.05, RIG.torsoD / 2 + 0.08);
    root.add(pouch);
  });

  attachJoints(root, body);
  return root;
}

// ─── 8. PHANTOM ─────────────────────────────────────────────────────────────

export function buildPhantom(palette: Palette, materials: THREE.Material[]): THREE.Group {
  const body = buildHumanoid(palette);
  body.materials.forEach((m) => materials.push(m));
  const root = body.root;

  hideFace(body);
  const visorBlackMat = mat(0x05060a, {}, materials);
  const visorBlack = chamfer(RIG.headW + 0.02, 0.18, 0.06, visorBlackMat, 0.03,
    0, RIG.headH * 0.62, RIG.headD / 2 + 0.04);
  body.headJoint.add(visorBlack);
  const visor = box(RIG.headW - 0.08, 0.08, 0.04, mat(palette.visor, {
    emissive: palette.visor.clone(), emissiveI: 3.2, rough: 0.1, metal: 0.5,
  }, materials),
    0, RIG.headH * 0.62, RIG.headD / 2 + 0.08);
  body.headJoint.add(visor);

  const runeMat = mat(palette.accent, {
    emissive: palette.accent.clone(), emissiveI: 1.5, rough: 0.4,
  }, materials);
  [-1, 1].forEach((side) => {
    for (let i = 0; i < 2; i++) {
      const r = box(0.08, 0.08, 0.02, runeMat,
        side * 0.36, RIG.headH * 0.3 - i * 0.16, RIG.headD / 2 + 0.005);
      body.headJoint.add(r);
    }
  });

  // Hood + finial
  const hoodMat = mat(palette.dark.clone().multiplyScalar(1.5), { rough: 0.95 }, materials);
  const hood = chamfer(RIG.headW + 0.18, 0.5, RIG.headD + 0.18, hoodMat, 0.08,
    0, RIG.headH + 0.22, -0.04);
  body.headJoint.add(hood);
  const finial = chamfer(0.22, 0.4, 0.22, hoodMat, 0.05,
    0, RIG.headH + 0.65, -0.06);
  body.headJoint.add(finial);

  const phantomEmblem = setChestEmblem(body, 'diamond', materials) as THREE.Mesh;
  if (phantomEmblem.material && !Array.isArray(phantomEmblem.material)) {
    (phantomEmblem.material as THREE.MeshStandardMaterial).emissiveIntensity = 3.0;
  }

  // Tattered cloak
  const cloakMat = mat(palette.dark, { rough: 0.98 }, materials);
  const cloak = chamfer(RIG.torsoW + 0.2, RIG.torsoH + 1.6, 0.1, cloakMat, 0.06,
    0, RIG.beltTopY + RIG.torsoH / 2 - 0.4, -RIG.torsoD / 2 - 0.1);
  root.add(cloak);
  for (let i = 0; i < 7; i++) {
    const x = (i - 3) * 0.22;
    const len = 0.4 + Math.sin(i * 1.7) * 0.22;
    const strip = box(0.18, len, 0.08, cloakMat,
      x, RIG.beltTopY + RIG.torsoH / 2 - 1.25 - len / 2, -RIG.torsoD / 2 - 0.14);
    root.add(strip);
  }
  for (let i = 0; i < 5; i++) {
    const x = (i - 2) * 0.32;
    const r = box(0.06, 0.06, 0.02, runeMat,
      x, RIG.beltTopY + RIG.torsoH / 2 + 0.4, -RIG.torsoD / 2 - 0.06);
    root.add(r);
  }

  const collar = chamfer(RIG.torsoW + 0.12, 0.25, RIG.torsoD + 0.12, hoodMat, 0.05,
    0, RIG.torsoTopY - 0.05, 0);
  root.add(collar);

  attachJoints(root, body);
  return root;
}

// ─── ATTACHING JOINTS to root.userData for animator access ─────────────────

/**
 * Stash joint refs on the returned root so the animator can grab them
 * without re-importing every class builder. RemotePlayerManager only
 * receives the root group from build*() — these userData entries are
 * the bridge.
 */
/**
 * ANATOMY PASS — call once on a finished class model (after attachJoints).
 *
 * The figures were stacked boxes: a slab torso, uniform limbs, a cube head.
 * This warps each body REGION as a whole (ModelShaping.warpBand) so the vest,
 * pouches, belt, pads and helmets riding on it bend with the surface:
 *   • torso  — a V: full chest and shoulders narrowing to a fitted waist, a
 *              touch of depth through the chest; long coats below the belt
 *              ease back to full width so they still clear the legs.
 *   • head   — skull rounding toward the crown, narrowing to the jaw.
 *   • arms   — deltoid to elbow, forearm thinning to the wrist (fists intact).
 *   • thighs — hip to knee.
 * Joints, segment lengths and the shoulder/hip spacing are untouched, so the
 * IK holds, the gait, the collapse and every hit volume are exactly as before.
 */
export function sculptHumanoid(root: THREE.Object3D): void {
  type J = Record<string, THREE.Object3D | undefined>;
  const j = root.userData.joints as J | undefined;
  if (!j || root.userData.sculpted) return;
  root.userData.sculpted = true;
  const seen = new Set<THREE.BufferGeometry>();
  const lerp = THREE.MathUtils.lerp;
  const only = (...o: (THREE.Object3D | undefined)[]) => new Set(o.filter((x): x is THREE.Object3D => !!x));

  // Torso band: belt bottom → shoulder line.
  const y0 = RIG.thighTopY, y1 = RIG.torsoTopY, h = y1 - y0;
  const torso = (t: number): [number, number] => [
    0.83 + 0.17 * sm(0.12, 0.72, t) - 0.03 * sm(0.9, 1, t),
    0.9 + 0.1 * sm(0.15, 0.65, t),
  ];
  warpBand(root, only(j.leftShoulder, j.rightShoulder, j.leftHip, j.rightHip, j.headJoint), y0, y1, (t) => {
    if (t >= 0) return torso(Math.min(1, t));
    const k = sm(0, 1, (-t * h) / 0.55);
    const b = torso(0);
    return [lerp(b[0], 1, k), lerp(b[1], 1, k)];
  }, seen);

  // Head (helmets, hoods, visors and the face all ride it).
  if (j.headJoint) {
    warpBand(j.headJoint, only(), 0, RIG.headH, (t) => [
      0.88 + 0.12 * sm(0.06, 0.5, t) - 0.04 * sm(0.82, 1, t),
      0.92 + 0.08 * sm(0.06, 0.5, t) - 0.03 * sm(0.85, 1, t),
    ], seen);
  }

  // Arms: upper arm in shoulder space, forearm in elbow space (the fist below
  // the wrist eases back to full size).
  for (const [sh, el] of [[j.leftShoulder, j.leftElbow], [j.rightShoulder, j.rightElbow]] as const) {
    if (sh) warpBand(sh, only(el), -RIG.upperArmH, 0, (t) => { const s = 0.86 + 0.14 * sm(0, 0.85, t); return [s, s]; }, seen);
    if (el) {
      warpBand(el, only(), -RIG.foreArmH, 0, (t) => {
        if (t < 0) { const s = lerp(0.8, 1, sm(0, 1, (-t * RIG.foreArmH) / 0.09)); return [s, s]; }
        const s = 0.8 + 0.2 * sm(0.05, 0.9, t);
        return [s, s];
      }, seen);
    }
  }

  // Thighs (hip → knee; the knee space — shin + boot — keeps its shape).
  for (const [hip, knee] of [[j.leftHip, j.leftKnee], [j.rightHip, j.rightKnee]] as const) {
    if (hip) warpBand(hip, only(knee), -KNEE_DROP, 0, (t) => [0.88 + 0.12 * sm(0, 0.9, t), 0.9 + 0.1 * sm(0, 0.9, t)], seen);
  }

  // ── FIT: how far this class's kit actually stands off the body ──
  // A plate carrier + chest pouches stand ~0.3 proud of the chest; the hold
  // rig (AvatarRig) pushes the shoulder pocket and the arms' clearance volume
  // out by exactly this much, so guns and arms clear THIS model's gear.
  const torsoStops = only(j.leftShoulder, j.rightShoulder, j.leftHip, j.rightHip, j.headJoint);
  const fit: AvatarFit = { chestFront: RIG.torsoD / 2, waistFront: RIG.torsoD / 2, halfW: RIG.torsoW / 2 };
  root.updateMatrixWorld(true);
  const inv = new THREE.Matrix4().copy(root.matrixWorld).invert();
  const bb = new THREE.Box3();
  const m4 = new THREE.Matrix4();
  const chestY0 = RIG.beltTopY + 0.7, waistY1 = RIG.beltTopY + 0.9;
  const visit = (o: THREE.Object3D) => {
    for (const c of o.children) {
      if (torsoStops.has(c)) continue;
      const mesh = c as THREE.Mesh;
      if (mesh.isMesh && mesh.geometry) {
        if (!mesh.geometry.boundingBox) mesh.geometry.computeBoundingBox();
        bb.copy(mesh.geometry.boundingBox!).applyMatrix4(m4.multiplyMatrices(inv, mesh.matrixWorld));
        // Front-facing kit only (backpacks / quivers don't block the arms).
        if (bb.max.z > 0 && bb.min.z > -0.2) {
          if (bb.max.y > chestY0 && bb.min.y < RIG.torsoTopY) fit.chestFront = Math.max(fit.chestFront, bb.max.z);
          if (bb.max.y > RIG.beltTopY && bb.min.y < waistY1) fit.waistFront = Math.max(fit.waistFront, bb.max.z);
        }
        if (bb.max.y > chestY0 && bb.min.y < RIG.torsoTopY - 0.1 && bb.max.x - bb.min.x < RIG.torsoW + 0.4) {
          fit.halfW = Math.max(fit.halfW, Math.abs(bb.max.x), Math.abs(bb.min.x));
        }
      }
      visit(c);
    }
  };
  visit(root);
  fit.halfW = Math.min(fit.halfW, RIG.torsoW / 2 + 0.12);
  (j as Record<string, unknown>).fit = fit;
}

/** Measured stand-off of a built class model's front kit (model units). */
export interface AvatarFit { chestFront: number; waistFront: number; halfW: number }

function attachJoints(root: THREE.Group, body: HumanoidBody): void {
  root.userData.joints = {
    leftShoulder: body.leftShoulder,
    rightShoulder: body.rightShoulder,
    leftElbow: body.leftElbow,
    rightElbow: body.rightElbow,
    leftHip: body.leftHip,
    rightHip: body.rightHip,
    leftKnee: body.leftKnee,
    rightKnee: body.rightKnee,
    leftHand: body.leftHand,
    rightHand: body.rightHand,
    headJoint: body.headJoint,
    materials: body.materials,
    palette: body.palette,
  };
}

// ─── HELD-WEAPON BUILDERS ──────────────────────────────────────────────────
//
// Every weapon is built so its LOCAL origin sits at the trigger / pistol
// grip, which is the strong hand's IK target. The per-weapon HOLD (stance, pivot, support-
// hand grip — two-handed rifles, isosceles pistol, shouldered launcher, hip
// minigun) lives in AvatarRig.

export type WeaponType =
  | 'pistol' | 'rifle' | 'shotgun' | 'smg'
  | 'sniper' | 'minigun' | 'launcher';

/**
 * Build the held-in-hand mesh for any weapon. Local origin is at the
 * trigger / pistol grip. AvatarRig places it and solves the hands onto it.
 */
export function buildHeldWeapon(type: WeaponType, materials: THREE.Material[]): THREE.Group {
  switch (type) {
    case 'pistol':   return buildPistol(materials);
    case 'shotgun':  return buildShotgun(materials);
    case 'smg':      return buildSmg(materials);
    case 'sniper':   return buildSniper(materials);
    case 'minigun':  return buildMinigun(materials);
    case 'launcher': return buildLauncher(materials);
    case 'rifle':
    default:         return buildHeldRifle(materials);
  }
}

// Standard tactical rifle (default) ----------------------------------------
export function buildHeldRifle(materials: THREE.Material[]): THREE.Group {
  const g = group('HeldRifle');
  const metal = mat(new THREE.Color(0x1c1f25), { rough: 0.45, metal: 0.75 }, materials);
  const accent = mat(new THREE.Color(0x2a2f38), { rough: 0.55, metal: 0.55 }, materials);
  const grip = mat(new THREE.Color(0x141518), { rough: 0.85 }, materials);

  g.add(chamfer(0.22, 0.26, 0.95, metal,  0.04, 0,  0,    0.25));   // receiver
  g.add(chamfer(0.2,  0.24, 0.65, accent, 0.04, 0, -0.02, -0.4));   // stock
  const pgripMesh = chamfer(0.18, 0.42, 0.18, grip, 0.03, 0, -0.28, 0.0);
  pgripMesh.rotation.x = 0.25; g.add(pgripMesh);                     // pistol grip
  g.add(chamfer(0.16, 0.32, 0.16, grip,   0.03, 0, -0.22, 0.55));   // foregrip
  g.add(chamfer(0.16, 0.36, 0.22, accent, 0.03, 0, -0.28, 0.18));   // magazine
  g.add(chamfer(0.1,  0.1,  0.7,  metal,  0.02, 0,  0.04, 0.95));   // barrel
  g.add(chamfer(0.14, 0.14, 0.18, metal,  0.03, 0,  0.04, 1.36));   // muzzle
  g.add(chamfer(0.06, 0.1,  0.16, metal,  0.02, 0,  0.2,  0.05));   // iron sight
  g.add(box(0.06, 0.04, 0.06, mat(0x6cf2ff, {
    emissive: new THREE.Color(0x6cf2ff), emissiveI: 1.8, rough: 0.3,
  }, materials), 0, 0.18, 0.45));                                    // rail dot
  return g;
}

// Pistol — small, single-handed ---------------------------------------------
function buildPistol(materials: THREE.Material[]): THREE.Group {
  const g = group('HeldPistol');
  const metal = mat(new THREE.Color(0x1a1d22), { rough: 0.45, metal: 0.75 }, materials);
  const accent = mat(new THREE.Color(0x2a2f38), { rough: 0.55, metal: 0.55 }, materials);
  const grip = mat(new THREE.Color(0x141518), { rough: 0.85 }, materials);

  g.add(chamfer(0.18, 0.2, 0.45, metal, 0.03, 0, 0.05, 0.18));     // slide
  const pgripMesh = chamfer(0.16, 0.34, 0.16, grip, 0.03, 0, -0.18, 0);
  pgripMesh.rotation.x = 0.28; g.add(pgripMesh);                   // grip
  g.add(chamfer(0.14, 0.18, 0.14, accent, 0.03, 0, -0.2, 0.02));   // magazine base
  g.add(chamfer(0.06, 0.1, 0.12, metal, 0.02, 0, 0.16, -0.05));    // rear sight
  g.add(chamfer(0.06, 0.06, 0.06, metal, 0.02, 0, 0.16, 0.32));    // front sight
  g.add(chamfer(0.05, 0.05, 0.06, metal, 0.02, 0, 0.05, 0.45));    // muzzle
  return g;
}

// Shotgun — chunky, pump-action --------------------------------------------
function buildShotgun(materials: THREE.Material[]): THREE.Group {
  const g = group('HeldShotgun');
  const metal = mat(new THREE.Color(0x1d201f), { rough: 0.55, metal: 0.6 }, materials);
  const wood  = mat(new THREE.Color(0x4a2e1a), { rough: 0.85 }, materials);
  const accent = mat(new THREE.Color(0xb8a050), { rough: 0.3, metal: 0.85 }, materials);

  g.add(chamfer(0.22, 0.22, 1.4, metal, 0.04, 0, 0.04, 0.5));      // receiver+barrel
  g.add(chamfer(0.24, 0.2, 0.18, accent, 0.03, 0, 0.04, 1.25));    // bead choke
  g.add(chamfer(0.2, 0.22, 0.62, wood, 0.04, 0, -0.04, -0.4));     // wood stock
  const pgripMesh = chamfer(0.18, 0.34, 0.18, wood, 0.03, 0, -0.2, 0);
  pgripMesh.rotation.x = 0.2; g.add(pgripMesh);                    // grip
  g.add(chamfer(0.16, 0.22, 0.4, wood, 0.04, 0, -0.18, 0.5));      // pump foregrip
  g.add(box(0.04, 0.06, 0.12, mat(0xf0e0c0, {}, materials), 0, 0.18, -0.05)); // bead
  return g;
}

// SMG — compact, magazine forward ------------------------------------------
function buildSmg(materials: THREE.Material[]): THREE.Group {
  const g = group('HeldSmg');
  const metal = mat(new THREE.Color(0x232830), { rough: 0.5, metal: 0.65 }, materials);
  const grip  = mat(new THREE.Color(0x141518), { rough: 0.85 }, materials);
  const accent = mat(new THREE.Color(0x3da8c4), {
    emissive: new THREE.Color(0x3da8c4), emissiveI: 1.4, rough: 0.3,
  }, materials);

  g.add(chamfer(0.2, 0.2, 0.7, metal, 0.04, 0, 0.02, 0.25));       // receiver
  g.add(chamfer(0.18, 0.18, 0.5, metal, 0.03, 0, 0.02, -0.32));    // collapsing stock
  const pgripMesh = chamfer(0.16, 0.38, 0.16, grip, 0.03, 0, -0.22, 0);
  pgripMesh.rotation.x = 0.22; g.add(pgripMesh);                   // grip
  g.add(chamfer(0.14, 0.4, 0.18, metal, 0.03, 0, -0.26, 0.2));     // mag
  g.add(chamfer(0.08, 0.08, 0.4, metal, 0.02, 0, 0.04, 0.78));     // barrel
  g.add(box(0.04, 0.03, 0.4, accent, 0, 0.13, 0.3));               // rail accent strip
  return g;
}

// Sniper — long with scope --------------------------------------------------
function buildSniper(materials: THREE.Material[]): THREE.Group {
  const g = group('HeldSniper');
  const metal = mat(new THREE.Color(0x1a1d22), { rough: 0.4, metal: 0.8 }, materials);
  const wood  = mat(new THREE.Color(0x3a2818), { rough: 0.85 }, materials);
  const scopeMetal = mat(new THREE.Color(0x141519), { rough: 0.3, metal: 0.85 }, materials);
  const lens = mat(new THREE.Color(0x6cf2ff), {
    emissive: new THREE.Color(0x6cf2ff), emissiveI: 1.6, rough: 0.1,
  }, materials);

  g.add(chamfer(0.18, 0.2, 1.2, metal, 0.03, 0, 0.02, 0.45));      // receiver+barrel
  g.add(chamfer(0.16, 0.16, 0.32, metal, 0.03, 0, 0.02, 1.2));     // muzzle brake
  g.add(chamfer(0.2, 0.24, 0.7, wood, 0.04, 0, -0.05, -0.45));     // long stock
  const pgripMesh = chamfer(0.16, 0.38, 0.16, wood, 0.03, 0, -0.22, -0.05);
  pgripMesh.rotation.x = 0.22; g.add(pgripMesh);                   // grip
  g.add(chamfer(0.18, 0.18, 0.25, scopeMetal, 0.03, 0, 0.22, 0.1));// scope body
  g.add(chamfer(0.22, 0.22, 0.16, scopeMetal, 0.03, 0, 0.22, 0.2));// eye piece
  g.add(box(0.16, 0.16, 0.02, lens, 0, 0.22, 0.29));               // eye lens
  // Bipod legs folded down
  [-1, 1].forEach((s) => {
    const leg = chamfer(0.04, 0.32, 0.04, metal, 0.01, s * 0.06, -0.18, 0.85);
    leg.rotation.z = s * 0.4;
    g.add(leg);
  });
  return g;
}

// Minigun — 6-barrel cluster with drum -------------------------------------
function buildMinigun(materials: THREE.Material[]): THREE.Group {
  const g = group('HeldMinigun');
  const metal = mat(new THREE.Color(0x2a2c33), { rough: 0.4, metal: 0.8 }, materials);
  const drumMat = mat(new THREE.Color(0x8c1a1a), { rough: 0.4, metal: 0.5 }, materials);

  g.add(chamfer(0.32, 0.36, 0.95, metal, 0.05, 0, 0.04, 0.25));    // bulky body
  // Rotating barrel cluster
  const cluster = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.16, 0.55, 14), metal);
  cluster.rotation.x = Math.PI / 2;
  cluster.position.set(0, 0.04, 0.75);
  cluster.castShadow = true;
  g.add(cluster);
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2;
    const barrel = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.04, 0.6, 8), metal);
    barrel.rotation.x = Math.PI / 2;
    barrel.position.set(Math.cos(a) * 0.11, 0.04 + Math.sin(a) * 0.11, 0.75);
    barrel.castShadow = true;
    g.add(barrel);
  }
  // Drum mag underneath
  const drum = new THREE.Mesh(new THREE.CylinderGeometry(0.28, 0.28, 0.2, 16), drumMat);
  drum.position.set(0, -0.24, 0.05);
  drum.castShadow = true;
  g.add(drum);
  // Pistol grip
  const pgripMesh = chamfer(0.16, 0.34, 0.16, mat(0x141518, { rough: 0.85 }, materials), 0.03, 0, -0.22, -0.25);
  pgripMesh.rotation.x = 0.22; g.add(pgripMesh);
  // Side handle (for left hand)
  const sideHandle = chamfer(0.12, 0.34, 0.12, mat(0x141518, { rough: 0.85 }, materials), 0.03, 0.0, -0.22, 0.3);
  sideHandle.rotation.x = 0.1;
  g.add(sideHandle);
  return g;
}

// Rocket launcher — shouldered tube ----------------------------------------
function buildLauncher(materials: THREE.Material[]): THREE.Group {
  const g = group('HeldLauncher');
  const metal = mat(new THREE.Color(0x3a4030), { rough: 0.65, metal: 0.4 }, materials);
  const accent = mat(new THREE.Color(0x141518), { rough: 0.85 }, materials);
  const warhead = mat(new THREE.Color(0xa83a1a), { rough: 0.5, metal: 0.3 }, materials);

  g.add(chamfer(0.28, 0.28, 1.7, metal, 0.04, 0, 0.05, 0.5));      // tube
  g.add(chamfer(0.34, 0.34, 0.22, accent, 0.04, 0, 0.05, -0.35));  // rear flare
  // Warhead cone peeking out the front
  const cone = new THREE.Mesh(new THREE.ConeGeometry(0.13, 0.32, 12), warhead);
  cone.rotation.x = Math.PI / 2;
  cone.position.set(0, 0.05, 1.5);
  cone.castShadow = true;
  g.add(cone);
  // Sight on top
  const sight = chamfer(0.06, 0.18, 0.16, accent, 0.02, 0, 0.22, 0.0);
  g.add(sight);
  // Grip
  const pgripMesh = chamfer(0.16, 0.36, 0.16, accent, 0.03, 0, -0.2, -0.05);
  pgripMesh.rotation.x = 0.22; g.add(pgripMesh);
  // Foregrip near barrel
  const fgrip = chamfer(0.14, 0.3, 0.14, accent, 0.03, 0, -0.18, 0.55);
  g.add(fgrip);
  return g;
}
