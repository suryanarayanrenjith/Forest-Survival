/**
 * THE CONVOY ROAD — a chapter's driveable mud track (story mode only).
 *
 * The desert chapters hand you the Mule on open ground the world generator
 * had scattered with sandstone pillars, rocks, arches and cacti, so every
 * drive was a slalom of bumps. A chapter can now lay a ROAD: a smooth
 * centreline (Catmull-Rom through authored points in the chapter's start
 * frame). For that chapter only:
 *   • the chunk streamer keeps every scattered prop, the random relay masts,
 *     barrels and sentinel turrets out of a corridor along it (`blocks`), and
 *   • the ground shader paints a packed-mud track (wheel ruts, ragged
 *     shoulders, damp puddles in the ruts) from a small world-space mask
 *     texture holding the signed distance from the centreline, the road's
 *     lateral axis and an end fade (TerrainSystem's uRoad* uniforms).
 *
 * Pure and deterministic: built from the same start point and heading the
 * director resolves its anchors from, so the road always meets the Mule, the
 * objectives and a checkpoint resume. Chapters without a road pay nothing
 * (one uniform flag test in the ground shader).
 */
import * as THREE from 'three';
import type { RoadSpec } from './storyTypes';

/** Mask reach either side of the centreline (units). Past it the shader reads "far". */
const SPAN = 24;
/** Mask texel (units). The distance field is linear across the road, so bilinear filtering reconstructs it exactly. */
const TEXEL = 1;
/** Centreline sample spacing (units). */
const STEP = 4;
/** Segment index cell (units). */
const CELL = 24;
/** The track fades in/out over this distance at either end (units). */
const END_FADE = 22;

export interface RoadPoint { x: number; z: number; heading: number; dist: number; along: number }

/** The ground shader's road uniforms (a subset of TerrainSystem's). */
type Uniforms = Record<string, { value: unknown }>;

export class StoryRoad {
  /** Half-width of the visible track (units). */
  readonly half: number;
  /** Half-width of the prop-free corridor, measured to a prop's edge (units). */
  readonly clear: number;
  private readonly color: number;
  private readonly wet: number;
  private readonly xs: number[] = [];
  private readonly zs: number[] = [];
  /** Arc length at each centreline sample. */
  private readonly arc: number[] = [];
  private readonly cells = new Map<number, number[]>();
  private readonly reach: number;
  private minX = Infinity;
  private maxX = -Infinity;
  private minZ = Infinity;
  private maxZ = -Infinity;
  private tex: THREE.DataTexture | null = null;

  constructor(spec: RoadSpec, start: { x: number; z: number }, heading: number) {
    this.half = spec.half ?? 7.5;
    this.clear = spec.clear ?? 15;
    this.color = spec.color ?? 0x6a4a32;
    this.wet = spec.wet ?? 0.55;
    // Start frame: forward = (sin h, cos h), right = (−cos h, sin h) — the
    // director's convention (StoryDirector.polar, the Mule's 'here' spot).
    const fx = Math.sin(heading), fz = Math.cos(heading);
    const rx = -Math.cos(heading), rz = Math.sin(heading);
    const ctrl = spec.pts.map(([f, r]) => ({ x: start.x + fx * f + rx * r, z: start.z + fz * f + rz * r }));
    this.sample(ctrl);
    this.reach = Math.max(SPAN, this.clear + 14);
    this.index();
  }

  /** Uniform Catmull-Rom through the control points, sampled every ~STEP units. */
  private sample(p: { x: number; z: number }[]): void {
    const at = (i: number) => p[Math.max(0, Math.min(p.length - 1, i))];
    for (let i = 0; i < p.length - 1; i++) {
      const p0 = at(i - 1), p1 = at(i), p2 = at(i + 1), p3 = at(i + 2);
      const n = Math.max(1, Math.ceil(Math.hypot(p2.x - p1.x, p2.z - p1.z) / STEP));
      for (let k = i === 0 ? 0 : 1; k <= n; k++) {
        const t = k / n, t2 = t * t, t3 = t2 * t;
        const cr = (a: number, b: number, c: number, d: number) =>
          0.5 * (2 * b + (-a + c) * t + (2 * a - 5 * b + 4 * c - d) * t2 + (-a + 3 * b - 3 * c + d) * t3);
        const x = cr(p0.x, p1.x, p2.x, p3.x), z = cr(p0.z, p1.z, p2.z, p3.z);
        const last = this.xs.length - 1;
        this.arc.push(last < 0 ? 0 : this.arc[last] + Math.hypot(x - this.xs[last], z - this.zs[last]));
        this.xs.push(x);
        this.zs.push(z);
        if (x < this.minX) this.minX = x;
        if (x > this.maxX) this.maxX = x;
        if (z < this.minZ) this.minZ = z;
        if (z > this.maxZ) this.maxZ = z;
      }
    }
  }

  private key(cx: number, cz: number): number { return (cx + 4096) * 8192 + (cz + 4096); }

  /** Each segment goes into every cell its reach-expanded box touches. */
  private index(): void {
    const R = this.reach;
    for (let k = 0; k < this.xs.length - 1; k++) {
      const x0 = Math.min(this.xs[k], this.xs[k + 1]) - R, x1 = Math.max(this.xs[k], this.xs[k + 1]) + R;
      const z0 = Math.min(this.zs[k], this.zs[k + 1]) - R, z1 = Math.max(this.zs[k], this.zs[k + 1]) + R;
      for (let cx = Math.floor(x0 / CELL); cx <= Math.floor(x1 / CELL); cx++) {
        for (let cz = Math.floor(z0 / CELL); cz <= Math.floor(z1 / CELL); cz++) {
          const id = this.key(cx, cz);
          let list = this.cells.get(id);
          if (!list) { list = []; this.cells.set(id, list); }
          list.push(k);
        }
      }
    }
  }

  /** Distance from (x, z) to the centreline; Infinity when it is beyond the corridor's reach. */
  dist(x: number, z: number): number {
    const list = this.cells.get(this.key(Math.floor(x / CELL), Math.floor(z / CELL)));
    if (!list) return Infinity;
    let best = Infinity;
    for (let i = 0; i < list.length; i++) {
      const k = list[i];
      const d = segDist(x, z, this.xs[k], this.zs[k], this.xs[k + 1], this.zs[k + 1]);
      if (d < best) best = d;
    }
    return best;
  }

  /** Would a prop of radius `r` at (x, z) stand in the cleared corridor? */
  blocks(x: number, z: number, r: number): boolean {
    return this.dist(x, z) < this.clear + r;
  }

  /** Is (x, z) on the visible track (+ `pad` units of shoulder)? */
  onTrack(x: number, z: number, pad = 0): boolean {
    return this.dist(x, z) < this.half + pad;
  }

  /** The nearest point on the centreline, with the road's heading there (forward = (sin h, cos h)). */
  nearest(x: number, z: number): RoadPoint {
    let best = Infinity, bk = 0, bt = 0;
    for (let k = 0; k < this.xs.length - 1; k++) {
      const ax = this.xs[k], az = this.zs[k];
      const dx = this.xs[k + 1] - ax, dz = this.zs[k + 1] - az;
      const L2 = dx * dx + dz * dz;
      const t = L2 > 1e-9 ? Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / L2)) : 0;
      const px = ax + dx * t - x, pz = az + dz * t - z;
      const d = px * px + pz * pz;
      if (d < best) { best = d; bk = k; bt = t; }
    }
    const dx = this.xs[bk + 1] - this.xs[bk], dz = this.zs[bk + 1] - this.zs[bk];
    return {
      x: this.xs[bk] + dx * bt, z: this.zs[bk] + dz * bt,
      heading: Math.atan2(dx, dz), dist: Math.sqrt(best),
      along: this.arc[bk] + (this.arc[bk + 1] - this.arc[bk]) * bt,
    };
  }

  /** A point `along` units down the road from its start (clamped to the ends). */
  pointAt(along: number): RoadPoint {
    const a = Math.max(0, Math.min(this.arc[this.arc.length - 1], along));
    let k = 0;
    while (k < this.arc.length - 2 && this.arc[k + 1] < a) k++;
    const seg = this.arc[k + 1] - this.arc[k];
    const t = seg > 1e-6 ? (a - this.arc[k]) / seg : 0;
    const dx = this.xs[k + 1] - this.xs[k], dz = this.zs[k + 1] - this.zs[k];
    return { x: this.xs[k] + dx * t, z: this.zs[k] + dz * t, heading: Math.atan2(dx, dz), dist: 0, along: a };
  }

  /** Total length of the centreline (units). */
  get length(): number { return this.arc[this.arc.length - 1] ?? 0; }

  /**
   * The ground shader's mask: RGBA half-float, one texel per unit, world
   * aligned. R = signed distance from the centreline (+ = the road's right),
   * GB = the road's lateral axis (world XZ), A = end fade (0 at the ends).
   */
  texture(): { tex: THREE.DataTexture; box: [number, number, number, number] } {
    const x0 = Math.floor(this.minX - SPAN), z0 = Math.floor(this.minZ - SPAN);
    const W = Math.ceil((this.maxX + SPAN - x0) / TEXEL);
    const H = Math.ceil((this.maxZ + SPAN - z0) / TEXEL);
    const box: [number, number, number, number] = [x0, z0, 1 / (W * TEXEL), 1 / (H * TEXEL)];
    if (this.tex) return { tex: this.tex, box };
    const best = new Float32Array(W * H).fill(SPAN + 1);
    const sd = new Float32Array(W * H).fill(SPAN);
    const ax4 = new Float32Array(W * H);
    const az4 = new Float32Array(W * H);
    const fade = new Float32Array(W * H);
    const total = this.length;
    for (let k = 0; k < this.xs.length - 1; k++) {
      const ax = this.xs[k], az = this.zs[k];
      const dx = this.xs[k + 1] - ax, dz = this.zs[k + 1] - az;
      const L = Math.hypot(dx, dz);
      if (L < 1e-6) continue;
      const tx = dx / L, tz = dz / L;
      const rx = -tz, rz = tx; // the road's right, matching the start frame
      const i0 = Math.max(0, Math.floor((Math.min(ax, ax + dx) - SPAN - x0) / TEXEL));
      const i1 = Math.min(W - 1, Math.ceil((Math.max(ax, ax + dx) + SPAN - x0) / TEXEL));
      const j0 = Math.max(0, Math.floor((Math.min(az, az + dz) - SPAN - z0) / TEXEL));
      const j1 = Math.min(H - 1, Math.ceil((Math.max(az, az + dz) + SPAN - z0) / TEXEL));
      for (let j = j0; j <= j1; j++) {
        const pz = z0 + (j + 0.5) * TEXEL;
        for (let i = i0; i <= i1; i++) {
          const px = x0 + (i + 0.5) * TEXEL;
          const u = Math.max(0, Math.min(L, (px - ax) * tx + (pz - az) * tz));
          const cx = ax + tx * u, cz = az + tz * u;
          const d = Math.hypot(px - cx, pz - cz);
          const o = j * W + i;
          if (d >= best[o]) continue;
          best[o] = d;
          sd[o] = (px - ax) * rx + (pz - az) * rz >= 0 ? d : -d;
          ax4[o] = rx;
          az4[o] = rz;
          const s = this.arc[k] + u;
          fade[o] = Math.min(1, Math.min(s, total - s) / END_FADE);
        }
      }
    }
    const data = new Uint16Array(W * H * 4);
    const h = THREE.DataUtils.toHalfFloat;
    for (let o = 0; o < W * H; o++) {
      data[o * 4] = h(Math.max(-SPAN, Math.min(SPAN, sd[o])));
      data[o * 4 + 1] = h(ax4[o]);
      data[o * 4 + 2] = h(az4[o]);
      data[o * 4 + 3] = h(fade[o]);
    }
    const tex = new THREE.DataTexture(data, W, H, THREE.RGBAFormat, THREE.HalfFloatType);
    tex.minFilter = THREE.LinearFilter;
    tex.magFilter = THREE.LinearFilter;
    tex.wrapS = tex.wrapT = THREE.ClampToEdgeWrapping;
    tex.generateMipmaps = false;
    tex.colorSpace = THREE.NoColorSpace;
    tex.needsUpdate = true;
    this.tex = tex;
    return { tex, box };
  }

  /** Switch the ground shader's road layer on (TerrainSystem's uRoad* uniforms). */
  applyTo(u: Uniforms): void {
    const { tex, box } = this.texture();
    u.uRoadOn.value = 1;
    u.uRoadTex.value = tex;
    (u.uRoadBox.value as THREE.Vector4).set(box[0], box[1], box[2], box[3]);
    u.uRoadHalf.value = this.half;
    (u.uRoadCol.value as THREE.Color).setHex(this.color);
    u.uRoadWet.value = this.wet;
  }

  dispose(): void {
    this.tex?.dispose();
    this.tex = null;
  }
}

function segDist(px: number, pz: number, ax: number, az: number, bx: number, bz: number): number {
  const dx = bx - ax, dz = bz - az;
  const L2 = dx * dx + dz * dz;
  const t = L2 > 1e-9 ? Math.max(0, Math.min(1, ((px - ax) * dx + (pz - az) * dz) / L2)) : 0;
  return Math.hypot(ax + dx * t - px, az + dz * t - pz);
}
