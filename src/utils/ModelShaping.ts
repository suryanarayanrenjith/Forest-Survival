import * as THREE from 'three';

/**
 * MODEL SHAPING — anatomy for box-built characters.
 * ================================================
 *
 * The robots and player avatars are assembled from rounded boxes: readable
 * and cheap, but a box torso on box limbs is what makes a character read as a
 * toy. Real bodies TAPER — a V from chest to waist, limbs thinning to the
 * wrist and knee, a skull narrowing to the jaw. These two deformers add that
 * without touching a single joint, part size or UV:
 *
 *   • taperGeometry — reshapes ONE geometry by a height profile (used on the
 *     robots' shared part geometries, so every robot of every archetype gets
 *     it for free, once).
 *   • warpBand      — a lattice-style deformer over a whole joint SPACE: every
 *     mesh in the space (the torso AND the vest, pouches, belt, collar riding
 *     on it) is warped by the same profile, so gear stays glued to the
 *     surface it sits on. Sub-joints (limbs, head) are skipped — they have
 *     their own band.
 *
 * Both deform in XZ about the space's own vertical axis, so lengths, joint
 * positions, IK reach and hit volumes are unchanged; normals are corrected
 * with the deformation's inverse-transpose Jacobian (taper slopes light
 * correctly instead of keeping box-side normals).
 */

/** Width (x) and depth (z) scale at normalised height t (0 = y0, 1 = y1; may be outside 0..1). */
export type BandProfile = (t: number) => [sx: number, sz: number];

export const smooth01 = (e0: number, e1: number, x: number): number => {
  const t = Math.min(1, Math.max(0, (x - e0) / (e1 - e0)));
  return t * t * (3 - 2 * t);
};

const _v = new THREE.Vector3();
const _n = new THREE.Vector3();

/**
 * Deform positions `(x, y, z)` given in the deformer's space. Writes the new
 * position into `_v` and the corrected normal (if `hasN`) into `_n`.
 */
function deform(x: number, y: number, z: number, nx: number, ny: number, nz: number,
  hasN: boolean, y0: number, y1: number, prof: BandProfile): void {
  const h = y1 - y0 || 1;
  const t = (y - y0) / h;
  const [sx, sz] = prof(t);
  _v.set(x * sx, y, z * sz);
  if (!hasN) return;
  // Slopes of the profile along y (central difference).
  const e = 0.01;
  const [ax, az] = prof(t - e);
  const [bx, bz] = prof(t + e);
  const dsx = (bx - ax) / (2 * e * h);
  const dsz = (bz - az) / (2 * e * h);
  // n' ∝ J^-T n, J = [[sx, x·sx', 0], [0, 1, 0], [0, z·sz', sz]].
  _n.set(nx / sx, ny - (x * dsx / sx) * nx - (z * dsz / sz) * nz, nz / sz).normalize();
}

/** Taper one geometry over its own height (bounding box y range). In place. */
export function taperGeometry<T extends THREE.BufferGeometry>(g: T, prof: BandProfile): T {
  g.computeBoundingBox();
  const bb = g.boundingBox!;
  const y0 = bb.min.y, y1 = bb.max.y;
  const pos = g.getAttribute('position') as THREE.BufferAttribute;
  const nor = g.getAttribute('normal') as THREE.BufferAttribute | undefined;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i);
    if (nor) deform(x, y, z, nor.getX(i), nor.getY(i), nor.getZ(i), true, y0, y1, prof);
    else deform(x, y, z, 0, 0, 0, false, y0, y1, prof);
    pos.setXYZ(i, _v.x, _v.y, _v.z);
    if (nor) nor.setXYZ(i, _n.x, _n.y, _n.z);
  }
  pos.needsUpdate = true;
  if (nor) nor.needsUpdate = true;
  g.computeBoundingBox();
  g.computeBoundingSphere();
  return g;
}

const _toSpace = new THREE.Matrix4();
const _toMesh = new THREE.Matrix4();
const _spaceInv = new THREE.Matrix4();
const _nm = new THREE.Matrix3();
const _nmInv = new THREE.Matrix3();

/**
 * Warp every mesh under `space` (excluding the `stops` subtrees) by `prof`,
 * with t measured along `space`'s Y from `y0` to `y1`. Geometries met twice
 * (shared between meshes) are cloned first so nothing is warped twice; pass
 * the same `seen` set across the bands of one model.
 */
export function warpBand(
  space: THREE.Object3D, stops: ReadonlySet<THREE.Object3D>,
  y0: number, y1: number, prof: BandProfile, seen: Set<THREE.BufferGeometry>,
): void {
  space.updateMatrixWorld(true);
  _spaceInv.copy(space.matrixWorld).invert();
  const visit = (o: THREE.Object3D) => {
    for (const c of o.children) {
      if (stops.has(c)) continue;
      const mesh = c as THREE.Mesh;
      if (mesh.isMesh && mesh.geometry) {
        let g = mesh.geometry as THREE.BufferGeometry;
        if (seen.has(g)) { g = g.clone(); mesh.geometry = g; }
        seen.add(g);
        _toSpace.multiplyMatrices(_spaceInv, mesh.matrixWorld);
        _toMesh.copy(_toSpace).invert();
        _nm.getNormalMatrix(_toSpace);
        _nmInv.getNormalMatrix(_toMesh);
        const pos = g.getAttribute('position') as THREE.BufferAttribute;
        const nor = g.getAttribute('normal') as THREE.BufferAttribute | undefined;
        const p = new THREE.Vector3();
        const n = new THREE.Vector3();
        for (let i = 0; i < pos.count; i++) {
          p.fromBufferAttribute(pos, i).applyMatrix4(_toSpace);
          if (nor) {
            n.fromBufferAttribute(nor, i).applyMatrix3(_nm).normalize();
            deform(p.x, p.y, p.z, n.x, n.y, n.z, true, y0, y1, prof);
            n.copy(_n).applyMatrix3(_nmInv).normalize();
            nor.setXYZ(i, n.x, n.y, n.z);
          } else {
            deform(p.x, p.y, p.z, 0, 0, 0, false, y0, y1, prof);
          }
          p.copy(_v).applyMatrix4(_toMesh);
          pos.setXYZ(i, p.x, p.y, p.z);
        }
        pos.needsUpdate = true;
        if (nor) nor.needsUpdate = true;
        g.computeBoundingBox();
        g.computeBoundingSphere();
      }
      visit(c);
    }
  };
  visit(space);
}
