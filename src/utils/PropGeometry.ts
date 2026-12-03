import * as THREE from 'three';
import { mergeGeometries, mergeVertices, toCreasedNormals } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

/**
 * PROP GEOMETRY — organic shapes for the world's trees, rocks and brush.
 * =====================================================================
 *
 * The biome props used to be raw primitives: 7-sided cones stacked into a
 * "tree", a dodecahedron as a rock, 4×3-segment spheres as bushes — all flat
 * shaded. Up close they read as a toy world. These generators build the same
 * props as natural forms:
 *
 *   • ROCKS / BOULDERS — an icosphere chiselled by random fracture planes,
 *     rounded by 3D noise, squashed into strata, with a flattened base that
 *     sits in the ground; normals creased along the fracture edges (crisp
 *     ledges, soft weathered faces); a baked shade darkens crevices + foot.
 *   • CONIFER LAYERS — a branch skirt instead of a cone: a jagged rim of
 *     drooping branch tips, a bulging mid-ring, a closed underside.
 *   • FOLIAGE CLUMPS — four to six displaced lobes merged into one crown or
 *     bush, shaded darker toward the core (self-occlusion).
 *   • MOUNDS — soft wind-shaped heaps for snow drifts, dunes and mud.
 *   • TRUNKS — tapered, slightly bent, root-flared bark columns.
 *
 * Every generator is DETERMINISTIC per (kind, variant, detail) and the callers
 * pool the results (BiomeSystem.geo), so a map holds only a handful of
 * variants of each — the GPU instancer still batches them into a few draws.
 * Unit sized like the primitives they replace (radius / height 1), so the
 * builders keep scaling meshes exactly as before. All carry a `color`
 * attribute (a grey shade) for materials built with `vertexColors: true`.
 */

// ── Deterministic 3D value noise ─────────────────────────────────────────────
function hash3(x: number, y: number, z: number, s: number): number {
  let h = Math.imul(x | 0, 374761393) ^ Math.imul(y | 0, 668265263) ^ Math.imul(z | 0, 2147483647) ^ Math.imul(s | 0, 1274126177);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}
function vnoise(x: number, y: number, z: number, s: number): number {
  const ix = Math.floor(x), iy = Math.floor(y), iz = Math.floor(z);
  let fx = x - ix, fy = y - iy, fz = z - iz;
  fx = fx * fx * (3 - 2 * fx); fy = fy * fy * (3 - 2 * fy); fz = fz * fz * (3 - 2 * fz);
  const l = (a: number, b: number, t: number) => a + (b - a) * t;
  const c = (dx: number, dy: number, dz: number) => hash3(ix + dx, iy + dy, iz + dz, s);
  return l(
    l(l(c(0, 0, 0), c(1, 0, 0), fx), l(c(0, 1, 0), c(1, 1, 0), fx), fy),
    l(l(c(0, 0, 1), c(1, 0, 1), fx), l(c(0, 1, 1), c(1, 1, 1), fx), fy),
    fz,
  );
}
function fbm(x: number, y: number, z: number, s: number, oct = 3): number {
  let sum = 0, amp = 0.5, f = 1, norm = 0;
  for (let o = 0; o < oct; o++) {
    sum += vnoise(x * f, y * f, z * f, s + o * 17) * amp;
    norm += amp; amp *= 0.5; f *= 2.03;
  }
  return sum / norm;
}
function rng(seed: number): () => number {
  let a = (seed * 2654435761) >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const smooth = (e0: number, e1: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - e0) / (e1 - e0)));
  return t * t * (3 - 2 * t);
};

/** Indexed icosphere (shared vertices → smooth normals after displacement). */
function icosphere(detail: number): THREE.BufferGeometry {
  const g = mergeVertices(new THREE.IcosahedronGeometry(1, detail).deleteAttribute('normal').deleteAttribute('uv'));
  return g;
}

function setShade(g: THREE.BufferGeometry, shade: (i: number, x: number, y: number, z: number) => number): void {
  const p = g.getAttribute('position') as THREE.BufferAttribute;
  const col = new Float32Array(p.count * 3);
  for (let i = 0; i < p.count; i++) {
    const v = Math.max(0, Math.min(1.25, shade(i, p.getX(i), p.getY(i), p.getZ(i))));
    col[i * 3] = v; col[i * 3 + 1] = v; col[i * 3 + 2] = v;
  }
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
}

/**
 * A rock: an icosphere CHISELLED by 5–8 random fracture planes (the flat
 * split faces and edges of real weathered stone), rounded by three octaves of
 * 3D noise, squashed into faint sedimentary strata, with a flattened foot.
 *
 * Normalised so the horizontal half-extent is 1 and the foot sits at y = -0.4
 * (callers place it at ~0.34 × size so the foot beds slightly into the soil).
 * `crease` splits the normals along the fracture edges (crisp ledges, soft
 * weathered faces) — non-indexed afterwards, so the vertex count triples;
 * rocks are few, so it is affordable everywhere but the smallest detail.
 */
export function organicRock(variant: number, detail = 2, crease = true): THREE.BufferGeometry {
  let g = icosphere(detail);
  const r = rng(variant * 7919 + 13);
  const sx = 1 + r() * 0.3, sz = 0.8 + r() * 0.25, sy = 0.78 + r() * 0.3;
  const off = r() * 50;
  // Fracture planes (unit normal + distance), biased toward the sides and top
  // — the underside is buried, cutting it would be wasted silhouette.
  const np = 7 + Math.floor(r() * 5);
  const planes: number[] = [];
  for (let k = 0; k < np; k++) {
    // Spread the cut directions round the stone (golden-angle walk + jitter)
    // so faces tile the surface instead of clustering on one side.
    const a = k * 2.39996 + r() * 0.9, e = (r() - 0.25) * 1.3;
    planes.push(Math.cos(a) * Math.cos(e), Math.sin(e), Math.sin(a) * Math.cos(e), 0.52 + r() * 0.26);
  }
  const p = g.getAttribute('position') as THREE.BufferAttribute;
  const n = new Float32Array(p.count);
  const fresh = new Float32Array(p.count);
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
    const big = fbm(x * 1.3 + off, y * 1.3, z * 1.3 - off, variant, 3);
    const fine = vnoise(x * 4.6 + off, y * 4.6, z * 4.6, variant + 99);
    n[i] = big;
    let rad = 0.95 + (big - 0.5) * 0.22;
    for (let k = 0; k < planes.length; k += 4) {
      const d = x * planes[k] + y * planes[k + 1] + z * planes[k + 2];
      if (d > 0.08) {
        const cut = planes[k + 3] / d;
        if (cut < rad) { rad = cut; fresh[i] = 1; }
      }
    }
    rad = Math.max(0.45, rad + (fine - 0.5) * 0.035);
    const px = x * sx * rad, pz = z * sz * rad;
    let py = y * sy * rad;
    // Strata: a faint terracing along y gives sedimentary planes.
    const terr = Math.round(py * 6) / 6;
    py += (terr - py) * 0.2;
    // Flatten the foot into the ground.
    if (py < -0.34) py = -0.34 + (py + 0.34) * 0.1;
    p.setXYZ(i, px, py, pz);
  }
  // Normalise: horizontal half-extent 1, centred in XZ, foot at y = -0.4.
  g.computeBoundingBox();
  const bb = g.boundingBox!;
  const cx = (bb.min.x + bb.max.x) / 2, cz = (bb.min.z + bb.max.z) / 2;
  const k = 1 / Math.max(0.01, Math.max(bb.max.x - cx, bb.max.z - cz));
  g.translate(-cx, 0, -cz).scale(k, k, k);
  g.translate(0, -0.4 - bb.min.y * k, 0);
  g.boundingBox = null;
  g.computeVertexNormals();
  // Baked shade: crevices (low noise) and the soil-stained foot darker, fresh
  // fracture faces a touch paler than the weathered rind.
  setShade(g, (i, _x, y) => 0.64 + 0.36 * smooth(-0.4, 0.45, y) - (0.5 - n[i]) * 0.32 + fresh[i] * 0.06);
  if (crease) {
    const c = toCreasedNormals(g, 0.8);
    if (c !== g) g.dispose();
    g = c;
  }
  g.computeBoundingSphere();
  return g;
}

/**
 * One conifer branch layer (replaces a cone): apex at y = +0.5, a jagged rim
 * of drooping branch tips at y ≈ -0.5, radius ≈ 1, a closed underside.
 */
export function coniferLayer(variant: number, radial = 14): THREE.BufferGeometry {
  const r = rng(variant * 104729 + 7);
  const pos: number[] = [];
  const shade: number[] = [];
  const idx: number[] = [];
  const add = (x: number, y: number, z: number, s: number) => { pos.push(x, y, z); shade.push(s); return pos.length / 3 - 1; };
  const apex = add(0, 0.5, 0, 1.05);
  const mid: number[] = [], rim: number[] = [], under: number[] = [];
  const twist = r() * Math.PI * 2;
  for (let i = 0; i < radial; i++) {
    const a = twist + (i / radial) * Math.PI * 2;
    // Alternate long tips and short notches — the branch-tip silhouette.
    const tip = i % 2 === 0;
    const rr = (tip ? 0.92 + r() * 0.16 : 0.62 + r() * 0.12);
    const droop = tip ? 0.08 + r() * 0.12 : -0.02;
    const am = a + (r() - 0.5) * 0.12;
    mid.push(add(Math.cos(am) * (0.5 + r() * 0.08), 0.02 + (r() - 0.5) * 0.06, Math.sin(am) * (0.5 + r() * 0.08), 0.92));
    rim.push(add(Math.cos(a) * rr, -0.5 - droop, Math.sin(a) * rr, tip ? 1.0 : 0.82));
    under.push(add(Math.cos(a) * rr * 0.42, -0.36, Math.sin(a) * rr * 0.42, 0.55));
  }
  const hub = add(0, -0.3, 0, 0.5);
  for (let i = 0; i < radial; i++) {
    const j = (i + 1) % radial;
    idx.push(apex, mid[j], mid[i]);
    idx.push(mid[i], mid[j], rim[i]);
    idx.push(mid[j], rim[j], rim[i]);
    idx.push(rim[i], rim[j], under[i]);
    idx.push(rim[j], under[j], under[i]);
    idx.push(under[i], under[j], hub);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  const col = new Float32Array(shade.length * 3);
  for (let i = 0; i < shade.length; i++) { col[i * 3] = col[i * 3 + 1] = col[i * 3 + 2] = shade[i]; }
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  return g;
}

/**
 * A foliage clump (crown / bush): 4–6 displaced lobes merged, fitted to a
 * unit sphere, shaded darker toward the core.
 */
export function foliageClump(variant: number, detail = 1): THREE.BufferGeometry {
  const r = rng(variant * 15485863 + 3);
  // Cheap lobes (detail 0 = 20 tris) get more of them: the silhouette comes
  // from the lobe count, not the lobe tessellation.
  const lobes = detail === 0 ? 6 + Math.floor(r() * 3) : 4 + Math.floor(r() * 3);
  const parts: THREE.BufferGeometry[] = [];
  for (let k = 0; k < lobes; k++) {
    const g = icosphere(detail);
    const lr = 0.42 + r() * 0.24;
    const a = r() * Math.PI * 2, e = (r() - 0.35) * 1.1, d = k === 0 ? 0 : 0.32 + r() * 0.2;
    const cx = Math.cos(a) * Math.cos(e) * d, cy = Math.sin(e) * d * 0.7 + (k === 0 ? 0.08 : 0), cz = Math.sin(a) * Math.cos(e) * d;
    const off = r() * 40;
    const p = g.getAttribute('position') as THREE.BufferAttribute;
    for (let i = 0; i < p.count; i++) {
      const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
      const n = fbm(x * 2.2 + off, y * 2.2, z * 2.2, variant * 31 + k, 2);
      const rad = lr * (0.82 + n * 0.36);
      p.setXYZ(i, cx + x * rad, cy + y * rad * 0.86, cz + z * rad);
    }
    parts.push(g);
  }
  const merged = mergeGeometries(parts, false)!;
  for (const pg of parts) pg.dispose();
  merged.computeBoundingSphere();
  const s = 1 / Math.max(0.01, merged.boundingSphere!.radius);
  const c = merged.boundingSphere!.center;
  merged.translate(-c.x, -c.y, -c.z).scale(s, s, s);
  merged.computeVertexNormals();
  setShade(merged, (_i, x, y, z) => {
    const out = Math.min(1, Math.hypot(x, y, z));
    return 0.66 + 0.4 * smooth(0.4, 0.95, out) + y * 0.1;
  });
  return merged;
}

/** A soft heap (snow drift / dune / mud): unit radius, base at y = 0, height ≈ 1. */
export function mound(variant: number): THREE.BufferGeometry {
  const r = rng(variant * 32452843 + 11);
  const g = new THREE.SphereGeometry(1, 18, 9, 0, Math.PI * 2, 0, Math.PI / 2);
  g.deleteAttribute('uv');
  const off = r() * 30, lean = (r() - 0.5) * 0.5;
  const p = g.getAttribute('position') as THREE.BufferAttribute;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
    const n = fbm(x * 1.6 + off, y * 1.6, z * 1.6, variant + 5, 2);
    const rad = 0.85 + n * 0.3;
    // Wind lean: the crest drifts to one side.
    p.setXYZ(i, x * rad + lean * y * 0.6, y * rad, z * rad);
  }
  const m = mergeVertices(g);
  g.dispose();
  m.computeVertexNormals();
  setShade(m, (_i, _x, y) => 0.8 + 0.2 * smooth(0, 0.8, y));
  return m;
}

/**
 * A bark trunk (replaces a cylinder of height 1): radii like CylinderGeometry
 * (top, bottom), a gentle bend, bark bulges and a flared foot.
 */
export function organicTrunk(rTop: number, rBot: number, variant: number, radial = 9): THREE.BufferGeometry {
  const r = rng(variant * 49979687 + 17);
  const g = new THREE.CylinderGeometry(rTop, rBot, 1, radial, 6, true);
  g.deleteAttribute('uv');
  const bendX = (r() - 0.5) * 0.12, bendZ = (r() - 0.5) * 0.12, off = r() * 20;
  const p = g.getAttribute('position') as THREE.BufferAttribute;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
    const t = y + 0.5; // 0 at the foot, 1 at the top
    const a = Math.atan2(z, x);
    const bulge = 1 + (fbm(Math.cos(a) * 2 + off, t * 3, Math.sin(a) * 2, variant, 2) - 0.5) * 0.35;
    const flare = 1 + Math.pow(Math.max(0, 1 - t / 0.16), 2) * 0.55;
    const bend = Math.sin(t * Math.PI) ;
    p.setXYZ(i, x * bulge * flare + bendX * bend, y, z * bulge * flare + bendZ * bend);
  }
  const m = mergeVertices(g);
  g.dispose();
  m.computeVertexNormals();
  setShade(m, (_i, _x, y) => 0.7 + 0.3 * smooth(-0.5, -0.1, y));
  return m;
}
