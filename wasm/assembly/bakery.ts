/**
 * BAKERY — WebAssembly kernels for the game's load-time procedural generation.
 * ===========================================================================
 *
 * AssemblyScript, compiled by the Vite plugin in vite.config.ts (every
 * `build`, and in dev whenever a source changes — so Vercel compiles it from
 * source with the rest of the app) into TWO modules from this one file:
 *   • src/wasm/bakery.wasm      — with SIMD (the Sobel runs two texels a lane)
 *   • src/wasm/bakery-mvp.wasm  — pure WebAssembly 1.0 (every post-MVP feature
 *     off), for engines without SIMD: older iOS / Android WebViews etc.
 * `ASC_FEATURE_SIMD` picks the Sobel path at compile time; everything else is
 * shared. The JS side (src/wasm/bakeryCore.ts) loads whichever the browser
 * validates, and falls back to plain JS when neither will run.
 *
 * Every kernel is a PORT of an existing JS function and must stay
 * byte-identical to it at scale 1 — the JS versions remain the fallback (and
 * the reference the verification harness compares against). That is why the
 * code below is fussier than it looks:
 *
 *   • Typed-array semantics are reproduced exactly: values the JS stores into a
 *     Float32Array are rounded to f32 here at the same points, and all the
 *     arithmetic between those points is f64, like JS.
 *   • The PRNG is the same mulberry32, consumed in the same order (JS argument
 *     evaluation order is left-to-right; the call sites below spell it out).
 *   • Math.round and Math.hypot follow V8 to the bit (see jsRound / v8Hypot3).
 *
 * Memory is a simple arena: JS calls arenaReset(), arenaAlloc()s its in/out
 * buffers, runs ONE kernel, then copies the results out. Kernels allocate their
 * own scratch from the same arena. Nothing is ever freed individually.
 */

// ── arena ───────────────────────────────────────────────────────────────────

let arenaTop: usize = 0;

export function arenaReset(): void {
  arenaTop = (__heap_base + 15) & ~(<usize>15);
}

/** Bump-allocate `bytes` (16-byte aligned), growing memory as needed. */
export function arenaAlloc(bytes: usize): usize {
  if (arenaTop == 0) arenaReset();
  const ptr = arenaTop;
  arenaTop = (ptr + bytes + 15) & ~(<usize>15);
  const need = <i32>((arenaTop + 0xffff) >>> 16);
  const have = memory.size();
  if (need > have) {
    if (memory.grow(need - have) < 0) unreachable();
  }
  return ptr;
}

/**
 * Scoped release: kernels free a temporary by rolling the arena back to a mark
 * taken before it. WebAssembly memory never shrinks, so this is what keeps the
 * high-water mark (and so the page's memory) to the buffers live at once.
 */
// @ts-ignore: decorator
@inline function arenaMark(): usize {
  return arenaTop;
}
// @ts-ignore: decorator
@inline function arenaRelease(mark: usize): void {
  arenaTop = mark;
}

/** arenaAlloc + zero fill (Float32Array / Uint8Array start at 0 in JS). */
function calloc(bytes: usize): usize {
  const p = arenaAlloc(bytes);
  memory.fill(p, 0, bytes);
  return p;
}

// ── JS-exact helpers ────────────────────────────────────────────────────────

/** mulberry32 — identical to detailRng / rng / mulberry in the JS sources. */
let rState: u32 = 0;

function seedRng(seed: u32): void {
  rState = seed;
}

function rnd(): f64 {
  rState += 0x6d2b79f5;
  let t: u32 = rState;
  t = (t ^ (t >>> 15)) * (t | 1);
  t ^= t + (t ^ (t >>> 7)) * (t | 61);
  return <f64>(t ^ (t >>> 14)) / 4294967296.0;
}

/** JS Math.round: nearest integer, ties toward +∞. */
// @ts-ignore: decorator
@inline function jsRound(x: f64): f64 {
  const r = Math.ceil(x);
  return r - 0.5 > x ? r - 1.0 : r;
}

/** Math.max(0, Math.min(255, Math.round(v * 255))) */
// @ts-ignore: decorator
@inline function q255(v: f64): u8 {
  const r = jsRound(v * 255.0);
  return <u8><i32>(r < 0.0 ? 0.0 : r > 255.0 ? 255.0 : r);
}

/**
 * V8's Math.hypot(a, b, 1) (math.tq): max-normalised Kahan summation, then
 * sqrt × max. Using musl's hypot instead would differ by an ulp now and then,
 * and one ulp at a .5 rounding boundary flips a normal-map byte.
 *
 * Fast path: when the 1 is the largest term (every gentle slope), V8 divides
 * each term by exactly 1.0 — a no-op — so those three divisions are skipped.
 */
// @ts-ignore: decorator
@inline function v8HypotXY1(a: f64, b: f64): f64 {
  const x = Math.abs(a), y = Math.abs(b);
  let max = 1.0;
  if (x > max) max = x;
  if (y > max) max = y;
  if (max == Infinity) return Infinity;
  let nx = x, ny = y, nz = 1.0;
  if (max != 1.0) {
    nx = x / max;
    ny = y / max;
    nz = 1.0 / max;
  }
  // Kahan summation in V8's order (the first step's compensation is 0).
  let sum = nx * nx;
  let summand = ny * ny;
  let pre = sum + summand;
  const comp = (pre - sum) - summand;
  sum = pre;
  summand = nz * nz - comp;
  sum = sum + summand;
  return Math.sqrt(sum) * max;
}

// f32 typed-array accessors (index → byte address).
// @ts-ignore: decorator
@inline function lf(base: usize, i: i32): f64 {
  return <f64>load<f32>(base + (<usize>i << 2));
}
// @ts-ignore: decorator
@inline function sf(base: usize, i: i32, v: f64): void {
  store<f32>(base + (<usize>i << 2), <f32>v);
}

// ══════════════════════════════════════════════════════════════════════════
// 1. NORMAL MAP FROM HEIGHT — ProceduralSurface.heightToNormal
// ══════════════════════════════════════════════════════════════════════════

const INV255: usize = memory.data(256 * 8, 8);
let inv255Ready = false;

/** Height byte (R of an RGBA8 texel) → v / 255, via a table. */
// @ts-ignore: decorator
@inline function hAt(row: usize, x: i32): f64 {
  return load<f64>(INV255 + (<usize>load<u8>(row + (<usize>x << 2)) << 3));
}

/** JS Math.round on both lanes: ceil, minus one where ceil − 0.5 > v. */
// @ts-ignore: decorator
@inline function jsRound2(v: v128): v128 {
  const r = f64x2.ceil(v);
  const down = f64x2.gt(f64x2.sub(r, f64x2.splat(0.5)), v);
  return v128.bitselect(f64x2.sub(r, f64x2.splat(1.0)), r, down);
}

// @ts-ignore: decorator
@inline function storeByte2(o: usize, v: v128): void {
  const q = i32x4.trunc_sat_f64x2_s_zero(jsRound2(v));
  store<u8>(o, <u8>i32x4.extract_lane(q, 0));
  store<u8>(o + 4, <u8>i32x4.extract_lane(q, 1));
}

/**
 * Wrapped 3×3 Sobel of the R channel of an RGBA8 height image into a
 * tangent-space normal map (RGB) with the height kept in A.
 *
 * Two texels per iteration in f64x2 lanes. Every lane runs exactly the
 * scalar IEEE operations (V8's Math.hypot normalise-and-Kahan, then
 * Math.round), so the bytes match the JS. The hypot's divide-by-max is done
 * unconditionally — when max is 1.0 it is an exact no-op — which keeps the
 * loop branch-free. A sliding window loads only the two new columns.
 */
export function sobelNormal(src: usize, dst: usize, s: i32, strength: f64): void {
  if (!inv255Ready) {
    for (let v = 0; v < 256; v++) store<f64>(INV255 + (<usize>v << 3), <f64>v / 255.0);
    inv255Ready = true;
  }
  // The SIMD kernel exists only in the SIMD build (a constant branch: the
  // MVP build never even compiles sobelNormalSimd or its v128 helpers).
  if (ASC_FEATURE_SIMD) {
    if (!(s & 1)) {
      sobelNormalSimd(src, dst, s, strength);
      return;
    }
  }
  sobelNormalScalar(src, dst, s, strength);
}

function sobelNormalSimd(src: usize, dst: usize, s: i32, strength: f64): void {
  const one = f64x2.splat(1.0);
  const two = f64x2.splat(2.0);
  const half = f64x2.splat(0.5);
  const k255 = f64x2.splat(255.0);
  const negStrength = f64x2.splat(-strength);
  const posStrength = f64x2.splat(strength);
  for (let y = 0; y < s; y++) {
    const ym = y == 0 ? s - 1 : y - 1;
    const yp = y == s - 1 ? 0 : y + 1;
    const r0 = src + (<usize>(ym * s) << 2);
    const r1 = src + (<usize>(y * s) << 2);
    const r2 = src + (<usize>(yp * s) << 2);
    const out = dst + (<usize>(y * s) << 2);
    // Columns x-1 (a) and x (b) of the current pair.
    let aT = hAt(r0, s - 1), aM = hAt(r1, s - 1), aB = hAt(r2, s - 1);
    let bT = hAt(r0, 0), bM = hAt(r1, 0), bB = hAt(r2, 0);
    for (let x = 0; x < s; x += 2) {
      // Columns x+1 (d) and x+2 (e); x+1 never wraps for even s.
      const xe = x + 2 == s ? 0 : x + 2;
      const dT = hAt(r0, x + 1), dM = hAt(r1, x + 1), dB = hAt(r2, x + 1);
      const eT = hAt(r0, xe), eM = hAt(r1, xe), eB = hAt(r2, xe);
      // Lane 0 = texel x (left a, centre b, right d); lane 1 = texel x+1.
      const LT = f64x2(aT, bT), LM = f64x2(aM, bM), LB = f64x2(aB, bB);
      const CT = f64x2(bT, dT), CM = f64x2(bM, dM), CB = f64x2(bB, dB);
      const RT = f64x2(dT, eT), RM = f64x2(dM, eM), RB = f64x2(dB, eB);
      // dx = (tr + 2r + br) − (tl + 2l + bl);  dy = (bl + 2b + br) − (tl + 2t + tr)
      const dx = f64x2.sub(
        f64x2.add(f64x2.add(RT, f64x2.mul(two, RM)), RB),
        f64x2.add(f64x2.add(LT, f64x2.mul(two, LM)), LB));
      const dy = f64x2.sub(
        f64x2.add(f64x2.add(LB, f64x2.mul(two, CB)), RB),
        f64x2.add(f64x2.add(LT, f64x2.mul(two, CT)), RT));
      // nx = -dx * strength (sign-symmetric, so (-strength) * dx is identical);
      // ny = +dy * strength — canvas y runs down, texture v up (see the JS).
      let nx = f64x2.mul(dx, negStrength);
      let ny = f64x2.mul(dy, posStrength);
      // ── V8 Math.hypot(nx, ny, 1) ──
      const ax = f64x2.abs(nx), ay = f64x2.abs(ny);
      const max = f64x2.max(f64x2.max(one, ax), ay);
      const qx = f64x2.div(ax, max), qy = f64x2.div(ay, max), qz = f64x2.div(one, max);
      let sum = f64x2.mul(qx, qx);
      let summand = f64x2.mul(qy, qy);
      const pre = f64x2.add(sum, summand);
      const comp = f64x2.sub(f64x2.sub(pre, sum), summand);
      sum = f64x2.add(pre, f64x2.sub(f64x2.mul(qz, qz), comp));
      const hyp = f64x2.mul(f64x2.sqrt(sum), max);
      const inv = f64x2.div(one, hyp);
      nx = f64x2.mul(nx, inv);
      ny = f64x2.mul(ny, inv);
      const o = out + (<usize>x << 2);
      storeByte2(o, f64x2.mul(f64x2.add(f64x2.mul(nx, half), half), k255));
      storeByte2(o + 1, f64x2.mul(f64x2.add(f64x2.mul(ny, half), half), k255));
      storeByte2(o + 2, f64x2.mul(f64x2.add(f64x2.mul(inv, half), half), k255));
      storeByte2(o + 3, f64x2.mul(CM, k255));
      aT = dT; aM = dM; aB = dB;
      bT = eT; bM = eM; bB = eB;
    }
  }
}

/** Scalar Sobel: the MVP build's path, and odd sizes in the SIMD build. */
function sobelNormalScalar(src: usize, dst: usize, s: i32, strength: f64): void {
  for (let y = 0; y < s; y++) {
    const ym = y == 0 ? s - 1 : y - 1;
    const yp = y == s - 1 ? 0 : y + 1;
    const r0 = src + (<usize>(ym * s) << 2);
    const r1 = src + (<usize>(y * s) << 2);
    const r2 = src + (<usize>(yp * s) << 2);
    const out = dst + (<usize>(y * s) << 2);
    // Window columns: a = x-1, b = x, c = x+1 (wrapping).
    let aT = hAt(r0, s - 1), aM = hAt(r1, s - 1), aB = hAt(r2, s - 1);
    let bT = hAt(r0, 0), bM = hAt(r1, 0), bB = hAt(r2, 0);
    for (let x = 0; x < s; x++) {
      const xp = x == s - 1 ? 0 : x + 1;
      const cT = hAt(r0, xp), cM = hAt(r1, xp), cB = hAt(r2, xp);
      const dx = (cT + 2.0 * cM + cB) - (aT + 2.0 * aM + aB);
      const dy = (aB + 2.0 * bB + cB) - (aT + 2.0 * bT + cT);
      let nx = -dx * strength;
      let ny = dy * strength;
      const inv = 1.0 / v8HypotXY1(nx, ny);
      nx *= inv;
      ny *= inv;
      const o = out + (<usize>x << 2);
      store<u8>(o, <u8><i32>jsRound((nx * 0.5 + 0.5) * 255.0));
      store<u8>(o + 1, <u8><i32>jsRound((ny * 0.5 + 0.5) * 255.0));
      store<u8>(o + 2, <u8><i32>jsRound((inv * 0.5 + 0.5) * 255.0));
      store<u8>(o + 3, <u8><i32>jsRound(bM * 255.0));
      aT = bT; aM = bM; aB = bB;
      bT = cT; bM = cM; bB = cB;
    }
  }
}

// ══════════════════════════════════════════════════════════════════════════
// 2. BAKED NOISE — NoiseTextures.build
// ══════════════════════════════════════════════════════════════════════════

function makeLattice(cells: i32): usize {
  const n = cells * cells;
  const p = arenaAlloc(<usize>n << 2);
  for (let i = 0; i < n; i++) sf(p, i, rnd());
  return p;
}

/**
 * `cells` is always a power of two and x, y are never negative here, so the
 * JS's `((i % c) + c) % c` wrap is exactly `i & (c - 1)` — without the four
 * integer divisions per sample.
 */
function valueNoise(l: usize, cells: i32, x: f64, y: f64): f64 {
  const xi = Math.floor(x), yi = Math.floor(y);
  let fx = x - xi, fy = y - yi;
  fx = fx * fx * (3.0 - 2.0 * fx);
  fy = fy * fy * (3.0 - 2.0 * fy);
  const cm = cells - 1;
  const x0 = <i32>xi & cm, y0 = <i32>yi & cm;
  const x1 = (x0 + 1) & cm, y1 = (y0 + 1) & cm;
  const a = lf(l, y0 * cells + x0), b = lf(l, y0 * cells + x1);
  const c = lf(l, y1 * cells + x0), d = lf(l, y1 * cells + x1);
  return a + (b - a) * fx + (c - a) * fy * (1.0 - fx) + (d - b) * fx * fy;
}

function fbm3(o0: usize, o1: usize, o2: usize, base: i32, x: f64, y: f64): f64 {
  return 0.5 * valueNoise(o0, base, x, y)
    + 0.25 * valueNoise(o1, base * 2, x * 2.0, y * 2.0)
    + 0.125 * valueNoise(o2, base * 4, x * 4.0, y * 4.0);
}

// @ts-ignore: decorator
@inline function encGrad(d: f64): u8 {
  return q255(0.5 + d * 0.2);
}

/** Fill the 256² baked-noise texture and its gradient texture (RGBA8 each). */
export function bakedNoise(noise: usize, grad: usize): void {
  const BASE = 8;
  const SIZE = 256;
  seedRng(0x51ed);
  const r0 = makeLattice(BASE), r1 = makeLattice(BASE * 2), r2 = makeLattice(BASE * 4);
  seedRng(0x7a31);
  const g0 = makeLattice(BASE), g1 = makeLattice(BASE * 2), g2 = makeLattice(BASE * 4);
  seedRng(0x3c97);
  const a0 = makeLattice(BASE), a1 = makeLattice(BASE * 2), a2 = makeLattice(BASE * 4);
  seedRng(0x1f2e);
  const fine = makeLattice(32);
  const k = <f64>BASE / <f64>SIZE;
  const kf = 32.0 / <f64>SIZE;
  for (let y = 0; y < SIZE; y++) {
    for (let x = 0; x < SIZE; x++) {
      const px = <f64>x * k, py = <f64>y * k;
      const i = <usize>((y * SIZE + x) << 2);
      const fR = fbm3(r0, r1, r2, BASE, px, py);
      store<u8>(noise + i, q255(fR));
      store<u8>(noise + i + 1, q255(fbm3(g0, g1, g2, BASE, px, py)));
      store<u8>(noise + i + 2, q255(valueNoise(fine, 32, <f64>x * kf, <f64>y * kf)));
      store<u8>(noise + i + 3, q255(fbm3(a0, a1, a2, BASE, px, py)));
      const g9x = (fbm3(r0, r1, r2, BASE, px + 0.9, py) - fR) / 0.9;
      const g9y = (fbm3(r0, r1, r2, BASE, px, py + 0.9) - fR) / 0.9;
      const g4x = (fbm3(r0, r1, r2, BASE, px + 0.45, py) - fR) / 0.45;
      const g4y = (fbm3(r0, r1, r2, BASE, px, py + 0.45) - fR) / 0.45;
      store<u8>(grad + i, encGrad(g9x));
      store<u8>(grad + i + 1, encGrad(g9y));
      store<u8>(grad + i + 2, encGrad(g4x));
      store<u8>(grad + i + 3, encGrad(g4y));
    }
  }
}

// ══════════════════════════════════════════════════════════════════════════
// 3. GROUND DETAIL TILE — TerrainSystem.getGroundDetailTexture
// ══════════════════════════════════════════════════════════════════════════
//
// `scale` supersamples the tile: n = 512 × scale with every texel-space length
// (blade/leaf/pebble size, rib width, blur radius) multiplied by `scale`, so the
// SAME surface is drawn at a finer resolution. Scale 1 is byte-identical to the
// JS. Counts and positions come from the same RNG stream, so the layout matches
// too (except sand, whose per-texel pass runs before its pebbles).

const KIND_TURF = 0, KIND_LITTER = 1, KIND_GRIT = 2, KIND_SAND = 3;

let gN: i32 = 0;       // tile size
let gM: i32 = 0;       // n - 1 (wrap mask)
let gH: usize = 0;     // height (f32)
let gAlb: usize = 0;   // signed albedo modulation (f32)
let gMat: usize = 0;   // secondary-material mask (f32)
let gLat: usize = 0;   // lattice scratch (f64 holding f32-rounded values, ≤128²)
let gColC0: usize = 0; // per-column lattice index (i32), n entries
let gColTx: usize = 0; // per-column smoothstepped fraction (f64), n entries

/**
 * Tileable value-noise fBm in 0..1 (lattice wraps every `cells`).
 *
 * The horizontal lattice cell + smoothstep weight of a column is the same on
 * every row, so it is computed once per column instead of once per texel, and
 * the power-of-two wraps are masks. The lattice is widened to f64 up front
 * (exact: it holds f32-rounded values, as the JS Float32Array does).
 */
function periodicFbm(n: i32, baseCells: i32, octaves: i32): usize {
  const out = calloc(<usize>(n * n) << 2);
  let amp = 0.5;
  let norm = 0.0;
  let cells = baseCells;
  for (let o = 0; o < octaves; o++) {
    const lat = gLat;
    const cc = cells * cells;
    for (let i = 0; i < cc; i++) store<f64>(lat + (<usize>i << 3), <f64><f32>rnd());
    const cm = cells - 1;
    const s = <f64>cells / <f64>n;
    for (let x = 0; x < n; x++) {
      const fx = <f64>x * s;
      const x0 = <i32>Math.floor(fx);
      let tx = fx - <f64>x0;
      tx = tx * tx * (3.0 - 2.0 * tx);
      store<i32>(gColC0 + (<usize>x << 2), x0 & cm);
      store<f64>(gColTx + (<usize>x << 3), tx);
    }
    for (let y = 0; y < n; y++) {
      const fy = <f64>y * s;
      const y0 = <i32>Math.floor(fy);
      let ty = fy - <f64>y0;
      ty = ty * ty * (3.0 - 2.0 * ty);
      const top0 = lat + (<usize>((y0 & cm) * cells) << 3);
      const bot0 = lat + (<usize>(((y0 + 1) & cm) * cells) << 3);
      const row = out + (<usize>(y * n) << 2);
      for (let x = 0; x < n; x++) {
        const c0 = load<i32>(gColC0 + (<usize>x << 2));
        const c1 = (c0 + 1) & cm;
        const tx = load<f64>(gColTx + (<usize>x << 3));
        const a = load<f64>(top0 + (<usize>c0 << 3));
        const top = a + (load<f64>(top0 + (<usize>c1 << 3)) - a) * tx;
        const b = load<f64>(bot0 + (<usize>c0 << 3));
        const bot = b + (load<f64>(bot0 + (<usize>c1 << 3)) - b) * tx;
        const p = row + (<usize>x << 2);
        store<f32>(p, <f32>(<f64>load<f32>(p) + (top + (bot - top) * ty) * amp));
      }
    }
    norm += amp;
    amp *= 0.5;
    cells *= 2;
  }
  const nn = n * n;
  for (let i = 0; i < nn; i++) sf(out, i, lf(out, i) / norm);
  return out;
}

/** A tapered grass blade (or twig) lying on the ground; the tip stands proud. */
function stampBlade(cx: f64, cy: f64, ang: f64, len: f64, wid: f64, hgt: f64, tone: f64, mat: f64): void {
  const m = gM, n = gN;
  const dx = Math.cos(ang);
  const dy = Math.sin(ang);
  const ex = cx + dx * len;
  const ey = cy + dy * len;
  const x0 = <i32>Math.floor(Math.min(cx, ex) - wid - 1.0);
  const x1 = <i32>Math.ceil(Math.max(cx, ex) + wid + 1.0);
  const y0 = <i32>Math.floor(Math.min(cy, ey) - wid - 1.0);
  const y1 = <i32>Math.ceil(Math.max(cy, ey) + wid + 1.0);
  for (let py = y0; py <= y1; py++) {
    for (let px = x0; px <= x1; px++) {
      const rx = <f64>px + 0.5 - cx;
      const ry = <f64>py + 0.5 - cy;
      const t = (rx * dx + ry * dy) / len;
      if (t < 0.0 || t > 1.0) continue;
      const w = wid * (1.0 - 0.85 * t);
      const d = Math.abs(ry * dx - rx * dy);
      if (d >= w) continue;
      const q = d / w;
      const v = hgt * (0.35 + 0.65 * t) * Math.sqrt(1.0 - q * q);
      const i = (py & m) * n + (px & m);
      if (v > lf(gH, i)) {
        sf(gH, i, v);
        sf(gAlb, i, tone * (0.55 + 0.45 * t));
        sf(gMat, i, mat * t);
      }
    }
  }
}

/** An irregular domed pebble. Consumes 4 RNG values, like the JS. */
function stampPebble(cx: f64, cy: f64, r: f64, hgt: f64, tone: f64, mat: f64): void {
  const m = gM, n = gN;
  const p1 = rnd() * 6.2832;
  const p2 = rnd() * 6.2832;
  const k1 = 0.2 * rnd();
  const k2 = 0.12 * rnd();
  const reach = <i32>Math.ceil(r * (1.0 + k1 + k2) + 1.0);
  // Outer radius bound: |sin| ≤ 1 and rounding is monotonic, so the lobed
  // radius rr below can never exceed this — anything beyond it is outside
  // without paying for the atan2 + two sins.
  const rMax = r * (1.0 + k1 + k2);
  const ix = <i32>Math.floor(cx);
  const iy = <i32>Math.floor(cy);
  for (let py = iy - reach; py <= iy + reach; py++) {
    for (let px = ix - reach; px <= ix + reach; px++) {
      const rx = <f64>px + 0.5 - cx;
      const ry = <f64>py + 0.5 - cy;
      const dist = Math.sqrt(rx * rx + ry * ry);
      if (dist >= rMax) continue;
      const a = Math.atan2(ry, rx);
      const rr = r * (1.0 + k1 * Math.sin(3.0 * a + p1) + k2 * Math.sin(5.0 * a + p2));
      if (dist >= rr) continue;
      const q = dist / rr;
      const v = hgt * Math.sqrt(1.0 - q * q);
      const i = (py & m) * n + (px & m);
      if (v > lf(gH, i)) {
        sf(gH, i, v);
        sf(gAlb, i, tone + 0.25 * (1.0 - q));
        sf(gMat, i, mat);
      }
    }
  }
}

/** A flat leaf with a pointed outline and a midrib groove, painted on top. */
function stampLeaf(cx: f64, cy: f64, ang: f64, len: f64, wid: f64, base: f64, tone: f64, mat: f64, ribW: f64): void {
  const m = gM, n = gN;
  const dx = Math.cos(ang);
  const dy = Math.sin(ang);
  const reach = <i32>Math.ceil(len * 0.5 + wid + 1.0);
  const ix = <i32>Math.floor(cx);
  const iy = <i32>Math.floor(cy);
  for (let py = iy - reach; py <= iy + reach; py++) {
    for (let px = ix - reach; px <= ix + reach; px++) {
      const rx = <f64>px + 0.5 - cx;
      const ry = <f64>py + 0.5 - cy;
      const t = (rx * dx + ry * dy) / len + 0.5;
      if (t < 0.0 || t > 1.0) continue;
      // The outline factor pow(sin(πt), 0.75) is ≤ 1, so w ≤ wid: reject on
      // the cheap bound before paying for the sin + pow.
      const perp = Math.abs(ry * dx - rx * dy);
      if (perp >= wid) continue;
      const w = wid * Math.pow(Math.sin(Math.PI * t), 0.75);
      if (perp >= w) continue;
      const q = perp / w;
      const rib = Math.max(0.0, 1.0 - perp / ribW);
      const i = (py & m) * n + (px & m);
      sf(gH, i, base + 0.18 * (1.0 - q * q) - 0.12 * rib);
      sf(gAlb, i, tone - 0.3 * rib + 0.12 * (1.0 - q));
      sf(gMat, i, mat);
    }
  }
}

/** Wrap-around box blur, horizontal then vertical. */
function wrapBlur(src: usize, n: i32, r: i32): usize {
  const tmp = arenaAlloc(<usize>(n * n) << 2);
  const out = arenaAlloc(<usize>(n * n) << 2);
  const m = n - 1;
  const inv = 1.0 / <f64>(2 * r + 1);
  for (let y = 0; y < n; y++) {
    const row = y * n;
    let acc = 0.0;
    for (let k = -r; k <= r; k++) acc += lf(src, row + (k & m));
    for (let x = 0; x < n; x++) {
      sf(tmp, row + x, acc * inv);
      acc += lf(src, row + ((x + r + 1) & m)) - lf(src, row + ((x - r) & m));
    }
  }
  for (let x = 0; x < n; x++) {
    let acc = 0.0;
    for (let k = -r; k <= r; k++) acc += lf(tmp, (k & m) * n + x);
    for (let y = 0; y < n; y++) {
      sf(out, y * n + x, acc * inv);
      acc += lf(tmp, ((y + r + 1) & m) * n + x) - lf(tmp, ((y - r) & m) * n + x);
    }
  }
  return out;
}

/** k-th smallest of an f32 array (in place) — the value sort()[k] would give. */
function selectKth(a: usize, count: i32, k: i32): f64 {
  let lo = 0, hi = count - 1;
  while (hi > lo) {
    const pivot = lf(a, lo + ((hi - lo) >> 1));
    let i = lo, j = hi;
    while (i <= j) {
      while (lf(a, i) < pivot) i++;
      while (lf(a, j) > pivot) j--;
      if (i <= j) {
        const ti = load<f32>(a + (<usize>i << 2));
        store<f32>(a + (<usize>i << 2), load<f32>(a + (<usize>j << 2)));
        store<f32>(a + (<usize>j << 2), ti);
        i++;
        j--;
      }
    }
    if (k <= j) hi = j;
    else if (k >= i) lo = i;
    else break;
  }
  return lf(a, k);
}

/**
 * 97th-percentile magnitude (robust normaliser). The JS samples 4096 values
 * at a fixed stride (64 for a 512² tile); larger tiles keep that STRIDE so
 * the statistic stays a uniform sample instead of collapsing onto columns.
 */
function robustMax(values: usize, len: i32, centre: f64): f64 {
  const count = len / 64;
  const step = 64;
  const sample = arenaAlloc(<usize>count << 2);
  for (let i = 0, j = 0; j < count; i += step, j++) sf(sample, j, Math.abs(lf(values, i) - centre));
  const v = selectKth(sample, count, <i32>Math.floor(<f64>count * 0.97));
  return Math.max(1e-6, v);
}

/**
 * Build a ground-detail tile into `dst` (RGBA8, n² where n = 512 × scale).
 * `seed` is computed JS-side exactly as detailRng's argument.
 */
export function groundDetail(kind: i32, seed: u32, scale: i32, dst: usize): void {
  const n = 512 * scale;
  const nf = <f64>n;
  const sc = <f64>scale;
  const nn = n * n;
  gN = n;
  gM = n - 1;
  seedRng(seed);
  gH = calloc(<usize>nn << 2);
  gAlb = calloc(<usize>nn << 2);
  gMat = calloc(<usize>nn << 2);
  gLat = arenaAlloc(128 * 128 * 8);
  gColC0 = arenaAlloc(<usize>n << 2);
  gColTx = arenaAlloc(<usize>n << 3);

  // Base soil body shared by every family.
  const m0 = arenaMark();
  const soil = periodicFbm(n, 8, 4);
  const soilTone = periodicFbm(n, 16, 3);
  for (let i = 0; i < nn; i++) {
    sf(gH, i, lf(soil, i) * 0.22);
    sf(gAlb, i, (lf(soilTone, i) - 0.5) * 0.5);
  }
  arenaRelease(m0);

  const m1 = arenaMark();
  if (kind == KIND_TURF) {
    const clump = periodicFbm(n, 4, 3);
    for (let i = 0; i < nn; i++) sf(gAlb, i, lf(gAlb, i) - 0.45);
    let placed = 0;
    for (let tries = 0; placed < 9000 && tries < 40000; tries++) {
      const x = rnd() * nf;
      const y = rnd() * nf;
      const k = lf(clump, (<i32>Math.floor(y) & gM) * n + (<i32>Math.floor(x) & gM));
      if (rnd() > 0.15 + 0.85 * Math.min(1.0, Math.max(0.0, (k - 0.32) / 0.3))) continue;
      const straw = rnd() < 0.07;
      const ang = rnd() * Math.PI * 2.0;
      const len = 14.0 + rnd() * 26.0;
      const wid = 1.3 + rnd() * 1.5;
      const hgt = 0.5 + rnd() * 0.5;
      const tone = straw ? 0.55 : -0.1 + rnd() * 0.55;
      stampBlade(x, y, ang, len * sc, wid * sc, hgt, tone, straw ? 1.0 : 0.0);
      placed++;
    }
  } else if (kind == KIND_LITTER) {
    for (let i = 0; i < nn; i++) sf(gAlb, i, lf(gAlb, i) - 0.5);
    for (let k = 0; k < 2600; k++) {
      const cx = rnd() * nf;
      const cy = rnd() * nf;
      const ang = rnd() * Math.PI * 2.0;
      const len = 18.0 + rnd() * 24.0;
      const wid = 5.0 + rnd() * 7.0;
      const base = 0.4 + rnd() * 0.25;
      const tone = -0.2 + rnd() * 0.6;
      const mat = Math.pow(rnd(), 1.5);
      stampLeaf(cx, cy, ang, len * sc, wid * sc, base, tone, mat, 0.9 * sc);
    }
    for (let k = 0; k < 260; k++) {
      const cx = rnd() * nf;
      const cy = rnd() * nf;
      const ang = rnd() * Math.PI * 2.0;
      const len = 28.0 + rnd() * 40.0;
      const wid = 1.1 + rnd() * 0.6;
      stampBlade(cx, cy, ang, len * sc, wid * sc, 0.9, -0.55, 0.0);
    }
  } else if (kind == KIND_GRIT) {
    for (let k = 0; k < 1500; k++) {
      const r = 2.0 + Math.pow(rnd(), 2.2) * 10.0;
      const cx = rnd() * nf;
      const cy = rnd() * nf;
      const tone = -0.25 + rnd() * 0.6;
      const mat = 0.35 + rnd() * 0.65;
      stampPebble(cx, cy, r * sc, 0.16 + r * 0.05, tone, mat);
    }
    for (let i = 0; i < nn; i++) {
      sf(gH, i, lf(gH, i) + (rnd() - 0.5) * 0.05);
      sf(gAlb, i, lf(gAlb, i) + (rnd() - 0.5) * 0.22);
    }
  } else if (kind == KIND_SAND) {
    const fine = periodicFbm(n, 64, 2);
    for (let i = 0; i < nn; i++) {
      sf(gH, i, lf(gH, i) * 0.6 + lf(fine, i) * 0.12 + (rnd() - 0.5) * 0.06);
      sf(gAlb, i, lf(gAlb, i) * 0.5 + (rnd() - 0.5) * 0.3);
      if (rnd() > 0.965) sf(gMat, i, 0.6 + rnd() * 0.4);
    }
    for (let k = 0; k < 140; k++) {
      const cx = rnd() * nf;
      const cy = rnd() * nf;
      const r = 1.5 + rnd() * 3.0;
      const tone = -0.1 + rnd() * 0.4;
      stampPebble(cx, cy, r * sc, 0.3, tone, 0.5);
    }
  } else {
    // Snow
    const crust = periodicFbm(n, 16, 3);
    const ice = periodicFbm(n, 8, 3);
    for (let i = 0; i < nn; i++) {
      sf(gH, i, lf(gH, i) * 0.8 + lf(crust, i) * 0.3 + (rnd() - 0.5) * 0.025);
      sf(gAlb, i, lf(gAlb, i) * 0.35 + (rnd() - 0.5) * 0.08);
      sf(gMat, i, Math.min(1.0, Math.max(0.0, (lf(ice, i) - 0.56) / 0.12)));
    }
  }
  arenaRelease(m1);

  // Cavity: anything below its blurred neighbourhood darkens.
  const m2 = arenaMark();
  const blurred = wrapBlur(gH, n, 4 * scale);
  for (let i = 0; i < nn; i++) sf(gAlb, i, lf(gAlb, i) + (lf(gH, i) - lf(blurred, i)) * 1.6);
  arenaRelease(m2);

  // Slope from wrapped central differences (texel units).
  const sx = arenaAlloc(<usize>nn << 2);
  const sy = arenaAlloc(<usize>nn << 2);
  const m = gM;
  for (let y = 0; y < n; y++) {
    for (let x = 0; x < n; x++) {
      const i = y * n + x;
      sf(sx, i, -(lf(gH, y * n + ((x + 1) & m)) - lf(gH, y * n + ((x - 1) & m))) * 0.5);
      sf(sy, i, -(lf(gH, ((y + 1) & m) * n + x) - lf(gH, ((y - 1) & m) * n + x)) * 0.5);
    }
  }

  let albMean = 0.0;
  for (let i = 0; i < nn; i++) albMean += lf(gAlb, i);
  albMean /= <f64>nn;
  const sNorm = 0.42 / Math.max(robustMax(sx, nn, 0.0), robustMax(sy, nn, 0.0));
  const aNorm = 0.4 / robustMax(gAlb, nn, albMean);

  for (let i = 0; i < nn; i++) {
    const o = dst + (<usize>i << 2);
    store<u8>(o, q255(0.5 + lf(sx, i) * sNorm));
    store<u8>(o + 1, q255(0.5 + lf(sy, i) * sNorm));
    store<u8>(o + 2, q255(0.5 + (lf(gAlb, i) - albMean) * aNorm));
    store<u8>(o + 3, q255(lf(gMat, i)));
  }
}

// ══════════════════════════════════════════════════════════════════════════
// 4. AUDIO — SoundDesign.createGunshot / createImpulse
// ══════════════════════════════════════════════════════════════════════════

/** Scale both channels so the larger peak lands on `peak` (SoundDesign.normalize). */
function normalize2(L: usize, R: usize, len: i32, peak: f64): void {
  let m = 0.0;
  for (let i = 0; i < len; i++) m = Math.max(m, Math.abs(lf(L, i)));
  for (let i = 0; i < len; i++) m = Math.max(m, Math.abs(lf(R, i)));
  if (m > 0.0) {
    const k = peak / m;
    for (let i = 0; i < len; i++) sf(L, i, lf(L, i) * k);
    for (let i = 0; i < len; i++) sf(R, i, lf(R, i) * k);
  }
}

/** Layered stereo gunshot into L/R (f32, `len` samples each). */
export function gunshot(
  L: usize, R: usize, len: i32, sr: f64, seed: u32,
  crackLvl: f64, crackDecay: f64, blast: f64, blastLo: f64, blastHi: f64, blastDecay: f64,
  tail: f64, punchHz: f64, sweep: f64, punchDecay: f64, punchLvl: f64, mechAt: f64, mechLvl: f64, hissLvl: f64,
): void {
  seedRng(seed);
  let lpL = 0.0, hpL = 0.0, lpR = 0.0, hpR = 0.0, crHp = 0.0, hissLp = 0.0;
  const mp0 = 2380.0 + rnd() * 300.0;
  const mp1 = 4120.0 + rnd() * 400.0;
  const mp2 = 6350.0 + rnd() * 500.0;
  const TAU = 2.0 * Math.PI;
  for (let i = 0; i < len; i++) {
    const t = <f64>i / sr;
    const nwave = t < 0.0006 ? Math.sin((t / 0.0006) * Math.PI * 2.0) * 0.9 : 0.0;
    const wn = rnd() * 2.0 - 1.0;
    crHp += (wn - crHp) * 0.6;
    const crack = (wn - crHp) * Math.exp(-t * crackDecay) * crackLvl;
    const nL = rnd() * 2.0 - 1.0, nR = rnd() * 2.0 - 1.0;
    lpL += (nL - lpL) * blastLo; hpL += (lpL - hpL) * blastHi;
    lpR += (nR - lpR) * blastLo; hpR += (lpR - hpR) * blastHi;
    const env = Math.exp(-t * blastDecay) * (1.0 - tail) + Math.exp(-t * blastDecay * 0.22) * tail;
    const attack = Math.min(1.0, t / 0.0015);
    const bL = (lpL - hpL) * env * attack * blast * 2.2;
    const bR = (lpR - hpR) * env * attack * blast * 2.2;
    const f = punchHz * (1.0 + sweep * Math.exp(-t * 32.0));
    const punch = Math.sin(TAU * f * t) * Math.exp(-t * punchDecay) * punchLvl;
    let mech = 0.0;
    if (mechLvl > 0.0 && t >= mechAt) {
      const tm = t - mechAt;
      const e = Math.exp(-tm * 140.0);
      if (e > 1e-3) {
        mech = (Math.sin(TAU * mp0 * tm) + Math.sin(TAU * mp1 * tm) * 0.6
          + Math.sin(TAU * mp2 * tm) * 0.35) * e * mechLvl * 0.5;
      }
    }
    let hiss = 0.0;
    if (hissLvl != 0.0) {
      hissLp += (wn - hissLp) * 0.35;
      hiss = (wn - hissLp) * hissLvl * Math.exp(-t * 2.4) * Math.min(1.0, t / 0.04) * 0.6;
    }
    const common = nwave + crack + punch + mech + hiss;
    sf(L, i, Math.tanh((common + bL) * 1.3));
    sf(R, i, Math.tanh((common + bR) * 1.3));
  }
  normalize2(L, R, len, 0.92);
}

/** Outdoor convolution-reverb impulse (stereo) into L/R. */
export function impulse(
  L: usize, R: usize, len: i32, sr: f64, seed: u32,
  decay: f64, damp: f64, early: f64,
  echoCount: i32, e0: f64, e1: f64, e2: f64, echoLevel: f64,
): void {
  seedRng(seed);
  const pre = <i32>Math.floor(sr * 0.012);
  for (let c = 0; c < 2; c++) {
    const d = c == 0 ? L : R;
    memory.fill(d, 0, <usize>len << 2);
    let lp = 0.0;
    for (let i = pre; i < len; i++) {
      const t = <f64>(i - pre) / sr;
      const w = rnd() * 2.0 - 1.0;
      const k = Math.max(0.02, 0.9 * Math.exp(-t * (2.0 + damp * 10.0)));
      lp += (w - lp) * k;
      sf(d, i, lp * Math.exp(-t * decay) * 0.5);
    }
    const taps = <i32>Math.floor(6.0 + early * 18.0);
    for (let k = 0; k < taps; k++) {
      const tt = 0.008 + rnd() * 0.09;
      const n = pre + <i32>Math.floor(tt * sr);
      if (n < len) sf(d, n, lf(d, n) + (rnd() < 0.5 ? -1.0 : 1.0) * early * (0.6 - tt * 4.0) * 0.9);
    }
    for (let ei = 0; ei < echoCount; ei++) {
      const e = ei == 0 ? e0 : ei == 1 ? e1 : e2;
      const n0 = pre + <i32>Math.floor(e * sr * (c == 0 ? 1.0 : 1.03));
      let elp = 0.0;
      const span = <i32>Math.floor(sr * 0.06);
      for (let j = 0; j < span && n0 + j < len; j++) {
        const w = rnd() * 2.0 - 1.0;
        elp += (w - elp) * 0.3;
        sf(d, n0 + j, lf(d, n0 + j) + elp * Math.exp(-<f64>j / (sr * 0.015)) * echoLevel * Math.exp(-e * 1.2) * 3.0);
      }
    }
  }
  normalize2(L, R, len, 0.6);
}
