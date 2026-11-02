/**
 * Shared by the main-thread bakery (bakery.ts) and its worker
 * (bakery.worker.ts): loading the WebAssembly module and the one kernel the
 * worker runs. No three.js / DOM imports — the worker bundle stays tiny.
 */
import simdUrl from './bakery.wasm?url';
import mvpUrl from './bakery-mvp.wasm?url';

/** Exports of wasm/assembly/bakery.ts (pointers are byte offsets into memory). */
export interface BakeryExports {
  memory: WebAssembly.Memory;
  arenaReset(): void;
  arenaAlloc(bytes: number): number;
  sobelNormal(src: number, dst: number, size: number, strength: number): void;
  bakedNoise(noise: number, grad: number): void;
  groundDetail(kind: number, seed: number, scale: number, dst: number): void;
  gunshot(
    L: number, R: number, len: number, sampleRate: number, seed: number,
    crack: number, crackDecay: number, blast: number, blastLo: number, blastHi: number, blastDecay: number,
    tail: number, punchHz: number, sweep: number, punchDecay: number, punch: number,
    mechAt: number, mech: number, hiss: number,
  ): void;
  impulse(
    L: number, R: number, len: number, sampleRate: number, seed: number,
    decay: number, damp: number, early: number,
    echoCount: number, e0: number, e1: number, e2: number, echoLevel: number,
  ): void;
}

/**
 * The smallest module that uses a SIMD instruction:
 * (func (result v128) i32.const 0 i8x16.splat i8x16.popcnt). Engines that
 * VALIDATE it run the final SIMD spec (Chrome 91+, Firefox 89+, Safari 16.4+).
 */
const SIMD_PROBE = new Uint8Array([
  0, 97, 115, 109, 1, 0, 0, 0, 1, 5, 1, 96, 0, 1, 123, 3, 2, 1, 0, 10, 10, 1, 8, 0, 65, 0, 253, 15, 253, 98, 11,
]);

function hasSimd(): boolean {
  try {
    return WebAssembly.validate(SIMD_PROBE);
  } catch {
    return false;
  }
}

async function instantiateFrom(url: string): Promise<BakeryExports> {
  let source: WebAssembly.WebAssemblyInstantiatedSource | null = null;
  // Streaming compile needs `application/wasm` (Vercel and Vite both send it)
  // and an engine that has it (Safari < 15 doesn't): else compile the bytes.
  if (typeof WebAssembly.instantiateStreaming === 'function') {
    try {
      source = await WebAssembly.instantiateStreaming(fetch(url), {});
    } catch {
      source = null;
    }
  }
  if (!source) {
    const res = await fetch(url);
    if (!res.ok) throw new Error(`bakery fetch ${res.status}`);
    source = await WebAssembly.instantiate(await res.arrayBuffer(), {});
  }
  return source.instance.exports as unknown as BakeryExports;
}

/**
 * Fetch + compile + instantiate the best module this engine can run: the SIMD
 * build where SIMD validates, else the pure WebAssembly 1.0 build (also the
 * retry if the SIMD one fails to instantiate for any reason). Both are
 * byte-identical in output. Rejects only when neither can run (no
 * WebAssembly, or a CSP that blocks compiling it), which callers treat as
 * "use the JS".
 */
export async function instantiateBakery(): Promise<BakeryExports> {
  if (typeof WebAssembly !== 'object' || typeof WebAssembly.instantiate !== 'function') {
    throw new Error('WebAssembly unavailable');
  }
  if (hasSimd()) {
    try {
      return await instantiateFrom(simdUrl);
    } catch {
      // fall through to the universal build
    }
  }
  return instantiateFrom(mvpUrl);
}

/** Ground-detail families in the kernel's index order. */
export const GROUND_DETAIL_KINDS = ['turf', 'litter', 'grit', 'sand', 'snow'] as const;
export type GroundDetailKindName = (typeof GROUND_DETAIL_KINDS)[number];

/** The tile's PRNG seed — exactly TerrainSystem's detailRng() argument. */
export function groundDetailSeed(kind: GroundDetailKindName): number {
  return (0x5eed0 + kind.length * 7919 + kind.charCodeAt(0) * 131) >>> 0;
}

/** Build one ground-detail tile (RGBA8, (512·scale)²). Throws on a trap. */
export function runGroundDetail(w: BakeryExports, kind: GroundDetailKindName, scale: number): Uint8Array {
  const n = 512 * scale;
  const bytes = n * n * 4;
  w.arenaReset();
  const dst = w.arenaAlloc(bytes);
  w.groundDetail(GROUND_DETAIL_KINDS.indexOf(kind), groundDetailSeed(kind), scale, dst);
  return new Uint8Array(w.memory.buffer.slice(dst, dst + bytes));
}
