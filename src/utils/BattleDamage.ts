import * as THREE from 'three';

/**
 * BattleDamageSystem — persistent, accumulating PHYSICAL damage on robot armour.
 * ===========================================================================
 * Every hit that deals real damage punches a mark INTO the plating exactly where
 * it landed: bullet breaches with torn metal folded inward, heavy blunt dents,
 * long gouges, shotgun peppering. Marks accumulate, ride the body as it walks,
 * tumble with the ragdoll and fade with the corpse.
 *
 * WHY IT LOOKS INDENTED (and the old one looked like a raised sticker):
 *   • The old decal was an UNLIT quad with a fixed top-left light painted into
 *     its texture. Whenever the real sun came from anywhere else the painted
 *     highlight sat on the wrong rim and the eye read a bump. Its quads were
 *     also dished so the centre stood proud of the armour.
 *   • These marks are lit by the scene's ACTUAL sun + sky every frame, through
 *     a baked normal map of the damage's height field, so every wall of a dent
 *     faces the light the way a real cavity would.
 *   • PARALLAX OCCLUSION MAPPING marches the view ray down into the height
 *     field, so the inside of a breach shifts with the viewing angle like real
 *     depth, and a light-ray march self-shadows the wall facing away from the
 *     sun.
 *   • The decal doesn't paint over the armour — it RE-LIGHTS it. Output is
 *     `rgb + framebuffer × a` (custom blend): `a` is the ratio of lighting
 *     inside the dent to lighting on flat plating (so a red robot's dent stays
 *     red, just shaded), and `rgb` adds what genuinely replaces the paint —
 *     bare scraped steel with its own specular, and the black of a breach.
 *     Soot from a hit chars the paint around it.
 *
 *   • The mark is CUT FROM THE STRUCK PART'S OWN TRIANGLES (a conformal,
 *     box-projected decal), not a flat quad laid against it: it bends over
 *     chamfers and curves, ends where the plate ends, never floats past an
 *     edge, and as a child of that part it rides every gait swing, recoil and
 *     ragdoll tumble. The plating's own normal drives its lighting frame.
 *   • Lit in the SAME units as the armour's standard material (Lambert 1/π,
 *     a rough normalised highlight) with the lighting ratio capped — the HDR
 *     target never clamps a blend factor, which is what made a bright sun
 *     turn the old gouge motif into a glowing white stripe.
 *   • The motif follows the hit: a round arriving square punches a breach, a
 *     grazing one ploughs a gouge ALONG its own path, blasts and melee leave
 *     heavy dents and shrapnel peppering.
 *
 * PERF: ONE shared atlas pair + ONE ShaderMaterial → a single WebGL program,
 * linked in the loader warmup (`prewarm`). Pooled meshes, hard caps per enemy
 * and in total (scaled by particle density by the caller). Cutting a mark is
 * per HIT (a few hundred triangles, slab-rejected), never per frame; the only
 * per-frame cost is the lighting uniform copy in `setLighting`.
 */
export interface BattleDamageOptions {
  /** Max marks kept on a single enemy (oldest recycled past this). */
  maxPerEnemy?: number;
  /** Hard ceiling on live marks across the whole field. */
  maxTotal?: number;
}

const ATLAS_CELLS = 2;          // 2×2 motifs
const CELL_PX = 256;
const ATLAS_PX = CELL_PX * ATLAS_CELLS;

let _atlas: { data: THREE.DataTexture; normal: THREE.DataTexture } | null = null;

// ── Procedural damage atlas ─────────────────────────────────────────────────
// Per texel: R = surface height (0.5 = untouched plating, lower = pushed IN,
// higher = a raised burr), G = bare-metal mask, B = soot / char, A = coverage.
// A second texture holds the tangent-space normal of that height field. Rows
// run with +v (DataTexture, flipY false), so the normal's green is −∂h/∂v.

function hash(n: number): number {
  const s = Math.sin(n * 127.1) * 43758.5453;
  return s - Math.floor(s);
}
/** Smooth periodic noise over an angle (~k lobes). Whole-number lobe counts
 * only — a fractional one left a seam at a = ±π (a line out of every mark). */
function angNoise(a: number, seed: number, k = 9): number {
  let v = 0;
  for (let i = 1; i <= 3; i++) v += Math.sin(a * Math.max(1, Math.round(k * i * 0.5)) + hash(seed + i) * 6.283) / i;
  return v * 0.5;
}
const sstep = (e0: number, e1: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - e0) / (e1 - e0)));
  return t * t * (3 - 2 * t);
};

interface Texel { depth: number; metal: number; soot: number; cover: number }

/** A bullet breach: jagged hole, petals folded inward, funnel dent, char ring, radial cracks. */
function breach(x: number, y: number, scale: number, seed: number, out: Texel): void {
  const r = Math.hypot(x, y) / scale;
  const a = Math.atan2(y, x);
  const holeR = 0.075 + 0.014 * angNoise(a, seed, 11);
  const petalR = 0.135 + 0.022 * angNoise(a, seed + 7, 7);
  const funnelR = 0.36;
  let depth = 0;
  if (r < holeR) depth = 1;
  else if (r < petalR) {
    const t = (r - holeR) / (petalR - holeR);
    const petal = 0.5 + 0.5 * Math.cos(a * 7 + hash(seed) * 6.28);
    depth = (0.88 - 0.5 * t) * (0.7 + 0.3 * petal);
  } else if (r < funnelR) {
    // Smooth dish the round pushed in round its hole (C1 at both rims, so it
    // shades as a soft bowl, never a faceted cone).
    const t = (r - petalR) / (funnelR - petalR);
    depth = 0.24 * sstep(1, 0, t) * (1 - 0.35 * t);
  }
  // Torn edges expose dull, part-charred steel — a thin bright lip at the
  // tear, duller further out (fresh bare metal, not polished chrome).
  let metal = r > holeR * 0.9 && r < petalR * 1.1
    ? 0.62 * (1 - 0.55 * (r - holeR) / Math.max(1e-3, petalR - holeR)) : 0;
  // Radial stress cracks running out through the paint.
  let crack = 0;
  for (let k = 0; k < 5; k++) {
    const ca = hash(seed * 3 + k) * 6.283;
    const len = 0.24 + hash(seed * 5 + k) * 0.2;
    // Shortest angular distance (a is in [-π, π], ca in [0, 2π): a single
    // "2π − d" fold went NEGATIVE for ca > π and filled a whole quadrant).
    const da = Math.abs(((a - ca) % 6.2832 + 6.2832 * 1.5) % 6.2832 - 3.1416);
    if (r > petalR && r < len) {
      const c = sstep(0.011 * (1.4 - r / len), 0.003, da * r) * (1 - r / len);
      crack = Math.max(crack, c);
    }
  }
  depth = Math.max(depth, crack * 0.1);
  metal = Math.max(metal, crack * 0.35);
  // Muzzle-hot round: the paint chars in a ring, the torn petals smoked too.
  const soot = r > holeR ? Math.max(sstep(0.42, 0.13, r) * (0.55 + 0.45 * hash(Math.floor(x * 900) + Math.floor(y * 900) * 57 + seed)),
    r < petalR ? 0.45 : 0) : 0;
  out.depth = Math.max(out.depth, depth);
  out.metal = Math.max(out.metal, metal);
  out.soot = Math.max(out.soot, soot);
  out.cover = Math.max(out.cover, Math.max(sstep(0.48, 0.3, r), crack > 0 ? 0.9 : 0));
}

function buildCell(cell: number, x: number, y: number, out: Texel): void {
  out.depth = 0; out.metal = 0; out.soot = 0; out.cover = 0;
  const r = Math.hypot(x, y);
  if (cell === 0) {
    breach(x, y, 1, 11, out);
  } else if (cell === 1) {
    // Heavy blunt dent: a smooth cup pressed into the plate, the paint crazed
    // and flaked round its rim, scraped to steel where it struck.
    const a = Math.atan2(y, x);
    const R = 0.4 + 0.025 * angNoise(a, 21, 5);
    if (r < R) {
      const q = r / R;
      out.depth = 0.5 * Math.pow(1 - q * q, 1.6);
    }
    // Crazing: a soft, continuous crack ring with jittered radius.
    const ringR = 0.34 + 0.035 * angNoise(a, 23, 9);
    const ring = sstep(0.014, 0.003, Math.abs(r - ringR)) * Math.max(0, 0.35 + 0.65 * angNoise(a, 29, 17));
    if (ring > 0) {
      out.metal = Math.max(out.metal, ring * 0.2);
      out.depth += ring * 0.025;
    }
    // Paint flaked off in soft-edged chips just outside the ring.
    const ca = Math.round(a * 14 / 6.283);
    const chipC = hash(ca * 13 + 7);
    const chipR = ringR + 0.03 + 0.03 * hash(ca * 17 + 3);
    const chipD = Math.hypot(r - chipR, (a - ca * 6.283 / 14) * r) / (0.012 + 0.014 * chipC);
    if (chipC > 0.45 && chipD < 1) out.metal = Math.max(out.metal, 0.14 * sstep(1, 0.5, chipD));
    const ex = x / 0.12, ey = (y + 0.02) / 0.08;
    const scrape = sstep(1, 0.35, Math.hypot(ex, ey)) * (0.6 + 0.4 * hash(Math.floor(x * 300) * 31 + Math.floor(y * 300) + 9));
    out.metal = Math.max(out.metal, scrape * 0.34);
    out.soot = Math.max(out.soot, scrape * 0.2);
    out.soot = Math.max(out.soot, 0.16 * sstep(0.46, 0.18, r));
    out.cover = sstep(0.48, 0.38, r);
  } else if (cell === 2) {
    // Ricochet gouge: enters shallow and narrow, ploughs wider and deeper,
    // and tears out at the far end over a lip of piled-up metal.
    const th = 0.35;
    const u = x * Math.cos(th) + y * Math.sin(th);
    const w = -x * Math.sin(th) + y * Math.cos(th);
    const s = (u + 0.4) / 0.8; // 0 at entry → 1 at exit
    if (s > 0 && s < 1.08) {
      const grow = Math.pow(Math.min(1, s), 0.7);
      const exitCut = sstep(1.06, 0.93, s);
      const width = 0.012 + 0.052 * grow;
      const t = Math.abs(w) / width;
      if (t < 1) {
        out.depth = 0.44 * grow * exitCut * (1 - t * t);
        out.metal = (0.22 + 0.2 * grow) * (1 - 0.4 * t) * (0.75 + 0.25 * hash(Math.floor(u * 160) + 5)) * exitCut;
        out.soot = 0.55 * grow * (1 - t * 0.6) * exitCut;
      } else if (t < 1.8) {
        // Burrs thrown up along both lips.
        const lip = (1 - (t - 1) / 0.8) * grow * exitCut;
        out.depth = -0.07 * lip;
        out.metal = 0.22 * lip;
        out.soot = 0.2 * lip;
      }
      // The exit lip: metal shoved up and curled over at the far end.
      const exitD = Math.hypot((s - 1.0) / 0.06, w / (width * 1.25));
      if (exitD < 1) {
        out.depth = Math.min(out.depth, -0.12 * (1 - exitD * exitD));
        out.metal = Math.max(out.metal, 0.4 * (1 - exitD));
      }
      out.cover = sstep(width * 2.4, width * 1.6, Math.abs(w)) * sstep(1.1, 1.02, s) * sstep(-0.02, 0.06, s);
    }
    // A few soft paint scuffs alongside (no hairlines — they alias).
    for (let k = 0; k < 3; k++) {
      const off = (hash(40 + k) - 0.5) * 0.3;
      const len = 0.08 + hash(50 + k) * 0.14;
      const c0 = (hash(60 + k) - 0.5) * 0.3;
      const sc = sstep(0.014, 0.004, Math.abs(w - off)) * sstep(len, len * 0.6, Math.abs(u - c0));
      if (sc > 0) {
        out.metal = Math.max(out.metal, 0.22 * sc);
        out.cover = Math.max(out.cover, 0.6 * sc);
      }
    }
  } else {
    // Shotgun / SMG peppering: a cluster of small breaches.
    for (let k = 0; k < 6; k++) {
      const a = hash(70 + k) * 6.283;
      const d = 0.06 + hash(80 + k) * 0.25;
      const s = 0.2 + hash(90 + k) * 0.12;
      const cx = Math.cos(a) * d, cy = Math.sin(a) * d;
      if (Math.abs(x - cx) < s * 0.5 && Math.abs(y - cy) < s * 0.5) breach(x - cx, y - cy, s, 100 + k, out);
    }
  }
}

function getAtlas(): { data: THREE.DataTexture; normal: THREE.DataTexture } {
  if (_atlas) return _atlas;
  const N = ATLAS_PX;
  const height = new Float32Array(N * N);
  const data = new Uint8Array(N * N * 4);
  const t: Texel = { depth: 0, metal: 0, soot: 0, cover: 0 };
  for (let py = 0; py < N; py++) {
    for (let px = 0; px < N; px++) {
      const col = Math.floor(px / CELL_PX), row = Math.floor(py / CELL_PX);
      const x = (px % CELL_PX + 0.5) / CELL_PX - 0.5;
      const y = (py % CELL_PX + 0.5) / CELL_PX - 0.5;
      buildCell(row * ATLAS_CELLS + col, x, y, t);
      const i = py * N + px;
      height[i] = -t.depth;
      const o = i * 4;
      data[o] = Math.max(0, Math.min(255, Math.round((0.5 - t.depth * 0.5) * 255)));
      data[o + 1] = Math.round(Math.min(1, t.metal) * 255);
      data[o + 2] = Math.round(Math.min(1, t.soot) * 255);
      data[o + 3] = Math.round(Math.min(1, t.cover) * 255);
    }
  }
  // Tangent-space normals of the height field (central differences, clamped
  // inside each cell so motifs never bleed into their neighbours).
  const nrm = new Uint8Array(N * N * 4);
  const RELIEF = 34; // texel-slope → normal tilt
  for (let py = 0; py < N; py++) {
    const cy0 = Math.floor(py / CELL_PX) * CELL_PX;
    for (let px = 0; px < N; px++) {
      const cx0 = Math.floor(px / CELL_PX) * CELL_PX;
      const xl = Math.max(cx0, px - 1), xr = Math.min(cx0 + CELL_PX - 1, px + 1);
      const yd = Math.max(cy0, py - 1), yu = Math.min(cy0 + CELL_PX - 1, py + 1);
      const dhdx = (height[py * N + xr] - height[py * N + xl]) / Math.max(1, xr - xl);
      const dhdy = (height[yu * N + px] - height[yd * N + px]) / Math.max(1, yu - yd);
      let nx = -dhdx * RELIEF, ny = -dhdy * RELIEF;
      const inv = 1 / Math.hypot(nx, ny, 1);
      nx *= inv; ny *= inv;
      const o = (py * N + px) * 4;
      nrm[o] = Math.round((nx * 0.5 + 0.5) * 255);
      nrm[o + 1] = Math.round((ny * 0.5 + 0.5) * 255);
      nrm[o + 2] = Math.round((inv * 0.5 + 0.5) * 255);
      nrm[o + 3] = 255;
    }
  }
  const make = (buf: Uint8Array, name: string) => {
    const tex = new THREE.DataTexture(buf, N, N, THREE.RGBAFormat, THREE.UnsignedByteType);
    tex.colorSpace = THREE.NoColorSpace; // data, not colour
    tex.generateMipmaps = true;
    tex.minFilter = THREE.LinearMipmapLinearFilter;
    tex.magFilter = THREE.LinearFilter;
    tex.anisotropy = 4;
    tex.name = name;
    tex.needsUpdate = true;
    return tex;
  };
  _atlas = { data: make(data, 'battleDamage'), normal: make(nrm, 'battleDamageNormal') };
  return _atlas;
}

const VERT = /* glsl */ `
attribute vec4 aTangent;
varying vec2 vUv;
varying vec3 vWorld;
varying vec3 vTw;
varying vec3 vNw;
varying float vFacing;
varying float vViewDepth;
void main() {
  vUv = uv;
  vFacing = aTangent.w;
  vec4 wp = modelMatrix * vec4(position, 1.0);
  vWorld = wp.xyz;
  // The plating's own (interpolated) normal: the mark is the surface's skin,
  // so it bends round every chamfer and curve exactly as the armour does.
  vNw = normalize((vec4(normalMatrix * normal, 0.0) * viewMatrix).xyz);
  vTw = normalize(mat3(modelMatrix) * aTangent.xyz);
  vec4 mv = viewMatrix * wp;
  vViewDepth = -mv.z;
  gl_Position = projectionMatrix * mv;
}
`;

const FRAG = /* glsl */ `
uniform sampler2D tDamage;
uniform sampler2D tNormal;
uniform vec3 uSunDir;
uniform vec3 uSunColor;
uniform vec3 uSkyColor;
uniform vec3 uGroundColor;
uniform float uFogDensity;
uniform float uDepthScale;
varying vec2 vUv;
varying vec3 vWorld;
varying vec3 vTw;
varying vec3 vNw;
varying float vFacing;
varying float vViewDepth;

const float INV_PI = 0.3183099;
float depthAt(vec2 uv) { return clamp((0.5 - textureLod(tDamage, uv, 0.0).r) * 2.0, 0.0, 1.0); }
float luma(vec3 c) { return dot(c, vec3(0.2126, 0.7152, 0.0722)); }
float hemi(vec3 n) { return luma(mix(uGroundColor, uSkyColor, 0.5 * n.y + 0.5)); }

void main() {
  // Surface frame at THIS fragment: the plating normal, with the projector's
  // tangent re-orthogonalised onto it (so the frame follows the curvature).
  vec3 N0 = normalize(vNw);
  vec3 T = normalize(vTw - N0 * dot(N0, vTw));
  vec3 B = cross(N0, T);

  // Keep every lookup inside this mark's atlas cell.
  vec2 cellMin = floor(vUv * 2.0) * 0.5 + 0.004;
  vec2 cellMax = cellMin + 0.492;
  vec3 toEye = cameraPosition - vWorld;
  vec3 V = normalize(vec3(dot(toEye, T), dot(toEye, B), dot(toEye, N0)));

  // ── Parallax occlusion: march the view ray down into the height field ──
  float steps = mix(22.0, 8.0, clamp(V.z, 0.0, 1.0));
  float layer = 1.0 / steps;
  vec2 dUv = -V.xy / max(V.z, 0.3) * uDepthScale * layer;
  vec2 uv = vUv;
  float rayD = 0.0;
  float mapD = depthAt(uv);
  for (int i = 0; i < 22; i++) {
    if (float(i) >= steps || rayD >= mapD) break;
    uv += dUv;
    rayD += layer;
    mapD = depthAt(uv);
  }
  vec2 prevUv = uv - dUv;
  float after = mapD - rayD;
  float before = depthAt(prevUv) - rayD + layer;
  uv = mix(uv, prevUv, clamp(after / (after - before + 1e-5), 0.0, 1.0));
  uv = clamp(uv, cellMin, cellMax);

  vec4 d = texture2D(tDamage, uv);
  // Where the mark wraps round a curve or chamfer it fades out (its uv
  // stretches there) instead of smearing down the side.
  float cover = d.a * smoothstep(0.34, 0.66, vFacing);
  if (cover < 0.004) discard;
  float depth = clamp((0.5 - d.r) * 2.0, 0.0, 1.0);
  vec3 nTS = texture2D(tNormal, uv).xyz * 2.0 - 1.0;
  vec3 N = normalize(T * nTS.x + B * nTS.y + N0 * nTS.z);
  vec3 L = normalize(uSunDir);

  // Self-shadow: march toward the sun; the wall facing away falls into shade.
  float sh = 1.0;
  vec3 Lts = vec3(dot(L, T), dot(L, B), dot(L, N0));
  if (Lts.z > 0.02 && depth > 0.02) {
    vec2 sUv = Lts.xy / max(Lts.z, 0.15) * uDepthScale * depth * 0.25;
    for (int k = 1; k <= 4; k++) {
      float rd = depth * (1.0 - float(k) * 0.25);
      float h = depthAt(clamp(uv + sUv * float(k), cellMin, cellMax));
      if (h < rd) sh = min(sh, 1.0 - clamp((rd - h) * 5.0, 0.0, 0.85));
    }
  }

  // Re-light the plating: ratio of light inside the damage to light on the
  // untouched surface (cavity occlusion deepens with depth). Capped: a dent
  // wall turned to a grazing sun is brighter than the flat plate, but the
  // ratio must never blow up into a glowing streak (the HDR target doesn't
  // clamp the blend factor — that was the white band).
  float sun = luma(uSunColor);
  float ao = 1.0 - depth * 0.6;
  float flatLight = hemi(N0) + sun * max(dot(N0, L), 0.0);
  float dentLight = hemi(N) * ao + sun * max(dot(N, L), 0.0) * sh;
  float ratio = dentLight / max(flatLight, 1e-3);
  ratio = ratio > 1.0 ? 1.0 + (ratio - 1.0) / (1.0 + (ratio - 1.0) * 4.0) : ratio;  // soft shoulder → < 1.25
  float m = ratio * (1.0 - d.b * 0.72);                 // soot chars the paint
  m *= mix(1.0, 0.05, smoothstep(0.82, 0.98, depth));   // the breach itself is black
  float metal = d.g;

  // Bare, dull scraped steel replaces the paint: Lambert (1/pi, exactly as
  // the armour's own standard material) + a rough normalised highlight —
  // a glint when the sun catches it, never a lit-up stripe.
  float ndl = max(dot(N, L), 0.0);
  vec3 H = normalize(L + normalize(toEye));
  float spec = pow(max(dot(N, H), 0.0), 24.0) * (32.0 / 25.13) * 0.45 * ndl * sh;
  vec3 steel = vec3(0.31, 0.32, 0.335) * (1.0 - d.b * 0.65);  // dull, soot-streaked
  vec3 steelLit = (steel * (mix(uGroundColor, uSkyColor, 0.5 * N.y + 0.5) + uSunColor * ndl * sh) * INV_PI
    + uSunColor * spec * (1.0 - d.b)) * ao;
  steelLit = min(steelLit, vec3(1.5));
  float a = mix(1.0, m, cover) * (1.0 - metal * cover);
  vec3 rgb = steelLit * metal * cover;

  // Fade into the fog like the armour around it.
  float f = 1.0 - exp(-uFogDensity * uFogDensity * vViewDepth * vViewDepth);
  a = mix(a, 1.0, f);
  rgb *= 1.0 - f;
  gl_FragColor = vec4(rgb, a);
}
`;

/** How a mark was made — picks the motif (and for a gouge, its direction). */
export interface ImpactStyle {
  /** World direction the round travelled (bullets). Grazing → a gouge along it. */
  shotDir?: THREE.Vector3;
  /** A blunt / blast / melee hit: heavy dent or shrapnel peppering. */
  blunt?: boolean;
}

// Motif cells in the atlas (row-major, see buildCell).
const CELL_BREACH = 0;
const CELL_DENT = 1;
const CELL_GOUGE = 2;
const CELL_PEPPER = 3;
/** The gouge motif's trench axis in its cell (buildCell, `th`). */
const GOUGE_AXIS = 0.35;
/** |cos| of the incidence below which a round skips across the plate. */
const GRAZE_COS = 0.42;
/** Triangles turned further than this from the mark's axis aren't painted
 * (no smearing down a side face, never through to the back of a limb). */
const FACING_MIN = 0.22;
/** Lift off the plating (world units) — depth bias does the rest. */
const SURFACE_LIFT = 0.0035;

// ── Conformal projection (shared scratch, allocation-light) ────────────────
// A mark is a box-projected decal CUT FROM THE STRUCK MESH'S OWN TRIANGLES:
// every triangle of that part inside the projector box (and facing it) is
// clipped to the box, so the mark is the plating's skin — it wraps over
// chamfers and curves, ends where the plate ends, and as a child of that mesh
// it rides the arm / head / chassis through every gait, swing and ragdoll.
const _toProj = new THREE.Matrix4();
const _toLocal = new THREE.Matrix4();
const _projWorld = new THREE.Matrix4();
const _projNrm = new THREE.Matrix3();
const _e = new Float64Array(16);
const _ne = new Float64Array(9);
type Vert = number[]; // [px, py, pz (projector space), nx, ny, nz (mesh local), facing]

function lerpVert(a: Vert, b: Vert, t: number): Vert {
  return [
    a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t,
    a[3] + (b[3] - a[3]) * t, a[4] + (b[4] - a[4]) * t, a[5] + (b[5] - a[5]) * t,
    a[6] + (b[6] - a[6]) * t,
  ];
}
/** Sutherland–Hodgman against one slab face: keep sign·coord ≤ limit. */
function clipPoly(poly: Vert[], axis: number, sign: number, limit: number): Vert[] {
  const out: Vert[] = [];
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i], b = poly[(i + 1) % poly.length];
    const da = sign * a[axis] - limit, db = sign * b[axis] - limit;
    if (da <= 0) out.push(a);
    if ((da <= 0) !== (db <= 0)) out.push(lerpVert(a, b, da / (da - db)));
  }
  return out;
}

/**
 * Cut a mark out of `mesh` (geometry in its local space). `projWorld` is the
 * projector (rotation + position, +Z = outward surface normal). Returns a
 * geometry in the mesh's LOCAL space (parent it to the mesh with an identity
 * transform), or null when nothing faced the projector.
 */
function projectConformal(mesh: THREE.Mesh, projWorld: THREE.Matrix4, half: number, halfDepth: number, cell: number): THREE.BufferGeometry | null {
  const geo = mesh.geometry as THREE.BufferGeometry;
  const posAttr = geo.getAttribute('position') as THREE.BufferAttribute | undefined;
  if (!posAttr) return null;
  const nrmAttr = geo.getAttribute('normal') as THREE.BufferAttribute | undefined;
  const index = geo.getIndex();
  mesh.updateWorldMatrix(true, false);
  _toLocal.copy(mesh.matrixWorld).invert().multiply(projWorld);  // projector → local
  _toProj.copy(_toLocal).invert();                                // local → projector
  _projNrm.getNormalMatrix(_toProj);
  _e.set(_toProj.elements);
  _ne.set(_projNrm.elements);
  const e = _e, ne = _ne;

  // The projector's +X in local space (shader tangent) and its lift vector.
  const le = _toLocal.elements;
  let tx = le[0], ty = le[1], tz = le[2];
  const tl = Math.hypot(tx, ty, tz) || 1;
  tx /= tl; ty /= tl; tz /= tl;
  const lift = SURFACE_LIFT;

  const positions: number[] = [];
  const normals: number[] = [];
  const uvs: number[] = [];
  const tangents: number[] = [];
  const col = cell % ATLAS_CELLS, row = (cell / ATLAS_CELLS) | 0;
  const inv2h = 1 / (2 * half);
  const emit = (v: Vert) => {
    // Back to mesh-local, lifted a hair along the projector axis.
    const px = v[0], py = v[1], pz = v[2] + lift;
    positions.push(
      le[0] * px + le[4] * py + le[8] * pz + le[12],
      le[1] * px + le[5] * py + le[9] * pz + le[13],
      le[2] * px + le[6] * py + le[10] * pz + le[14],
    );
    const nl = Math.hypot(v[3], v[4], v[5]) || 1;
    normals.push(v[3] / nl, v[4] / nl, v[5] / nl);
    const u = Math.min(0.997, Math.max(0.003, px * inv2h + 0.5));
    const w = Math.min(0.997, Math.max(0.003, py * inv2h + 0.5));
    uvs.push((col + u) / ATLAS_CELLS, (row + w) / ATLAS_CELLS);
    tangents.push(tx, ty, tz, v[6]);
  };
  const nzLen = Math.hypot(ne[2], ne[5], ne[8]) || 1;

  const triCount = index ? index.count / 3 : posAttr.count / 3;
  const P = posAttr, Nn = nrmAttr;
  const tri: Vert[] = [[], [], []] as unknown as Vert[];
  for (let t = 0; t < triCount; t++) {
    let facing = 0;
    let rejectMask = 0x3f; // bit per slab face: all three verts outside it
    for (let k = 0; k < 3; k++) {
      const vi = index ? index.getX(t * 3 + k) : t * 3 + k;
      const x = P.getX(vi), y = P.getY(vi), z = P.getZ(vi);
      const qx = e[0] * x + e[4] * y + e[8] * z + e[12];
      const qy = e[1] * x + e[5] * y + e[9] * z + e[13];
      const qz = e[2] * x + e[6] * y + e[10] * z + e[14];
      let m = 0;
      if (qx > -half) m |= 1; if (qx < half) m |= 2;
      if (qy > -half) m |= 4; if (qy < half) m |= 8;
      if (qz > -halfDepth) m |= 16; if (qz < halfDepth) m |= 32;
      rejectMask &= ~m;
      let nx = 0, ny = 0, nz = 1, f = 1;
      if (Nn) {
        nx = Nn.getX(vi); ny = Nn.getY(vi); nz = Nn.getZ(vi);
        // Projector-space normal .z = how squarely this vertex faces the hit.
        f = (ne[2] * nx + ne[5] * ny + ne[8] * nz) / (nzLen * (Math.hypot(nx, ny, nz) || 1));
        facing += f;
      }
      const v = tri[k];
      v[0] = qx; v[1] = qy; v[2] = qz; v[3] = nx; v[4] = ny; v[5] = nz; v[6] = f;
    }
    if (rejectMask) continue; // wholly outside one face of the box
    if (Nn) {
      if (facing / 3 < FACING_MIN) continue;
    } else {
      // No normals: use the winding (projector-space face normal .z).
      const a = tri[0], b = tri[1], c = tri[2];
      const fz = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
      if (fz <= 0) continue;
    }
    let poly: Vert[] = [tri[0].slice(), tri[1].slice(), tri[2].slice()];
    poly = clipPoly(poly, 0, 1, half);
    if (poly.length >= 3) poly = clipPoly(poly, 0, -1, half);
    if (poly.length >= 3) poly = clipPoly(poly, 1, 1, half);
    if (poly.length >= 3) poly = clipPoly(poly, 1, -1, half);
    if (poly.length >= 3) poly = clipPoly(poly, 2, 1, halfDepth);
    if (poly.length >= 3) poly = clipPoly(poly, 2, -1, halfDepth);
    if (poly.length < 3) continue;
    for (let k = 1; k < poly.length - 1; k++) { emit(poly[0]); emit(poly[k]); emit(poly[k + 1]); }
  }
  if (positions.length === 0) return null;
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  out.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  out.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  out.setAttribute('aTangent', new THREE.Float32BufferAttribute(tangents, 4));
  out.computeBoundingSphere();
  return out;
}

export class BattleDamageSystem {
  private readonly scene: THREE.Scene;
  /** Flat quad used only to link the program in the loader warmup. */
  private readonly warmGeo: THREE.PlaneGeometry;
  private readonly mat: THREE.ShaderMaterial;
  private readonly pool: THREE.Mesh[] = [];
  private readonly active = new Map<THREE.Object3D, THREE.Mesh[]>();
  private readonly maxPerEnemy: number;
  private readonly maxTotal: number;
  private liveCount = 0;

  // Scratch — addImpact must never retain a caller's vector, so it copies in.
  private readonly _nrm = new THREE.Vector3();
  private readonly _up = new THREE.Vector3();
  private readonly _x = new THREE.Vector3();
  private readonly _y = new THREE.Vector3();
  private readonly _t = new THREE.Vector3();
  private static readonly _WORLD_UP = new THREE.Vector3(0, 1, 0);
  private static readonly _WORLD_FWD = new THREE.Vector3(0, 0, 1);

  constructor(scene: THREE.Scene, opts: BattleDamageOptions = {}) {
    this.scene = scene;
    this.maxPerEnemy = Math.max(1, opts.maxPerEnemy ?? 12);
    this.maxTotal = Math.max(this.maxPerEnemy, opts.maxTotal ?? 180);

    this.warmGeo = new THREE.PlaneGeometry(0.5, 0.5);
    const n = this.warmGeo.getAttribute('position').count;
    const tan = new Float32Array(n * 4);
    for (let i = 0; i < n; i++) { tan[i * 4] = 1; tan[i * 4 + 3] = 1; }
    this.warmGeo.setAttribute('aTangent', new THREE.BufferAttribute(tan, 4));

    const atlas = getAtlas();
    this.mat = new THREE.ShaderMaterial({
      uniforms: {
        tDamage: { value: atlas.data },
        tNormal: { value: atlas.normal },
        uSunDir: { value: new THREE.Vector3(0.4, 0.8, 0.3) },
        uSunColor: { value: new THREE.Color(2.4, 2.3, 2.1) },
        uSkyColor: { value: new THREE.Color(0.5, 0.55, 0.65) },
        uGroundColor: { value: new THREE.Color(0.25, 0.22, 0.18) },
        uFogDensity: { value: 0 },
        // Breach depth in atlas-uv per unit of height (a cell is 0.5 uv wide).
        uDepthScale: { value: 0.07 },
      },
      vertexShader: VERT,
      fragmentShader: FRAG,
      transparent: true,
      depthWrite: false,
      depthTest: true,
      // out = rgb + framebuffer × a  (re-light the paint, add bare steel)
      blending: THREE.CustomBlending,
      blendEquation: THREE.AddEquation,
      blendSrc: THREE.OneFactor,
      blendDst: THREE.SrcAlphaFactor,
      // Leave the target's alpha alone (the post chain owns it).
      blendSrcAlpha: THREE.ZeroFactor,
      blendDstAlpha: THREE.OneFactor,
      // The mark lies ON the plating's own triangles: a small depth bias is
      // all it needs to win the depth test cleanly.
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
      side: THREE.FrontSide,
      toneMapped: false,
      fog: false,
    });
    this.mat.name = 'battleDamage';
  }

  /**
   * Feed the scene's live key + sky light (call once per frame). The marks
   * shade themselves with exactly the light the armour around them gets.
   */
  setLighting(
    sunDir: THREE.Vector3, sunColor: THREE.Color, sunIntensity: number,
    skyColor: THREE.Color, groundColor: THREE.Color, skyIntensity: number, fogDensity: number,
  ): void {
    const u = this.mat.uniforms;
    (u.uSunDir.value as THREE.Vector3).copy(sunDir);
    (u.uSunColor.value as THREE.Color).copy(sunColor).multiplyScalar(sunIntensity);
    (u.uSkyColor.value as THREE.Color).copy(skyColor).multiplyScalar(skyIntensity);
    (u.uGroundColor.value as THREE.Color).copy(groundColor).multiplyScalar(skyIntensity);
    u.uFogDensity.value = fogDensity;
  }

  // Free the oldest live mark from any enemy (used when the global cap is hit so
  // a fresh hit can always leave a mark). Returns it detached, ready to reuse;
  // liveCount is unchanged because the caller re-uses it immediately.
  private stealOldest(): THREE.Mesh | undefined {
    for (const [, l] of this.active) {
      if (l.length > 0) {
        const d = l.shift()!;
        d.removeFromParent();
        return d;
      }
    }
    return undefined;
  }

  private obtain(): THREE.Mesh {
    const m = this.pool.pop();
    if (m) { m.visible = true; return m; }
    const mesh = new THREE.Mesh(new THREE.BufferGeometry(), this.mat);
    mesh.renderOrder = 4; // after the body shell
    mesh.userData.isBattleDamage = true;
    mesh.castShadow = false;
    mesh.receiveShadow = false;
    mesh.matrixAutoUpdate = false; // identity under its plate, forever
    return mesh;
  }

  /** Which motif a hit leaves, and the roll that orients it. */
  private pickStyle(nrm: THREE.Vector3, style: ImpactStyle | undefined): { cell: number; tangent: THREE.Vector3 | null } {
    const sd = style?.shotDir;
    if (sd && sd.lengthSq() > 1e-8) {
      this._t.copy(sd).normalize();
      const cosI = -this._t.dot(nrm);
      if (cosI < GRAZE_COS) {
        // A skipping round ploughs a trench ALONG its own path.
        this._t.addScaledVector(nrm, -this._t.dot(nrm));
        if (this._t.lengthSq() > 1e-6) return { cell: CELL_GOUGE, tangent: this._t.normalize() };
      }
      return { cell: Math.random() < 0.85 ? CELL_BREACH : CELL_PEPPER, tangent: null };
    }
    if (style?.blunt) return { cell: Math.random() < 0.65 ? CELL_DENT : CELL_PEPPER, tangent: null };
    return { cell: (Math.random() * 4) | 0, tangent: null };
  }

  /**
   * Stamp a mark on `host` (the enemy group) where a hit struck `target` (the
   * visible armour mesh the hit-test found) at world `worldPos`, square to its
   * world `outwardNormal`. `size` is the mark's world diameter. The mark is
   * cut from `target`'s own triangles and parented to it. Returns false when
   * no armour faced the projector (no mark — never a floating sticker).
   */
  addImpact(
    host: THREE.Object3D, target: THREE.Mesh, worldPos: THREE.Vector3, outwardNormal: THREE.Vector3,
    size = 0.7, style?: ImpactStyle,
  ): boolean {
    if (!host || !target || (target as THREE.InstancedMesh).isInstancedMesh) return false;
    this._nrm.copy(outwardNormal);
    if (this._nrm.lengthSq() < 1e-6) this._nrm.set(0, 0, 1);
    this._nrm.normalize();

    const { cell, tangent } = this.pickStyle(this._nrm, style);
    // Projector basis: +Z out of the plate; X/Y in it. A gouge's X is set so
    // the motif's trench axis lands on the round's path; everything else
    // takes a random roll (the lighting is live, so any roll is valid).
    const z = this._nrm;
    if (tangent) {
      const c = Math.cos(GOUGE_AXIS), s = Math.sin(GOUGE_AXIS);
      this._y.crossVectors(z, tangent); // Y0
      this._x.copy(tangent).multiplyScalar(c).addScaledVector(this._y, -s);
    } else {
      this._up.copy(BattleDamageSystem._WORLD_UP);
      if (Math.abs(this._up.dot(z)) > 0.985) this._up.copy(BattleDamageSystem._WORLD_FWD);
      this._x.crossVectors(this._up, z).normalize();
      this._y.crossVectors(z, this._x);
      const roll = Math.random() * Math.PI * 2, c = Math.cos(roll), s = Math.sin(roll);
      this._x.multiplyScalar(c).addScaledVector(this._y, s);
    }
    this._x.normalize();
    this._y.crossVectors(z, this._x).normalize();
    _projWorld.makeBasis(this._x, this._y, z).setPosition(worldPos);

    const half = size * (0.85 + Math.random() * 0.4) * 0.5;
    const geo = projectConformal(target, _projWorld, half, half * 0.8 + 0.05, cell);
    if (!geo) return false;

    let list = this.active.get(host);
    if (!list) { list = []; this.active.set(host, list); }
    let decal: THREE.Mesh | undefined;
    if (list.length >= this.maxPerEnemy) {
      decal = list.shift();             // oldest mark on THIS enemy
      decal?.removeFromParent();
    } else if (this.liveCount >= this.maxTotal) {
      decal = this.stealOldest();       // free one globally (liveCount unchanged)
    }
    if (!decal) {
      decal = this.obtain();
      this.liveCount++;
    }
    decal.geometry.dispose();
    decal.geometry = geo;
    decal.matrix.identity();
    target.add(decal);
    decal.updateMatrixWorld(true);
    list.push(decal);
    return true;
  }

  /** Return all of a host's marks to the pool (enemy death / respawn / cleanup). */
  clearFor(host: THREE.Object3D): void {
    const list = this.active.get(host);
    if (!list) return;
    for (const decal of list) {
      decal.removeFromParent();
      decal.visible = false;
      this.pool.push(decal);
    }
    this.liveCount -= list.length;
    if (this.liveCount < 0) this.liveCount = 0;
    list.length = 0;
    this.active.delete(host);
  }

  /**
   * Render one throwaway mark during the loader so the shared program links
   * there, never on the first real hit mid-fight.
   */
  prewarm(worldPos: THREE.Vector3): THREE.Mesh {
    const m = new THREE.Mesh(this.warmGeo, this.mat);
    m.position.copy(worldPos);
    m.renderOrder = 4;
    this.scene.add(m);
    return m;
  }

  /** Drop every live mark (scene reset). Keeps the pool for reuse. */
  reset(): void {
    for (const [, list] of this.active) {
      for (const decal of list) { decal.removeFromParent(); decal.visible = false; this.pool.push(decal); }
      list.length = 0;
    }
    this.active.clear();
    this.liveCount = 0;
  }

  /** Free GPU resources (scene teardown). */
  dispose(): void {
    this.reset();
    for (const decal of this.pool) { decal.removeFromParent(); decal.geometry.dispose(); }
    this.pool.length = 0;
    this.warmGeo.dispose();
    this.mat.dispose();
    if (_atlas) { _atlas.data.dispose(); _atlas.normal.dispose(); _atlas = null; }
  }
}
