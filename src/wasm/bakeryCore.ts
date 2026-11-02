/**
 * Shared by the main-thread bakery (bakery.ts) and its worker
 * (bakery.worker.ts): loading the WebAssembly module and the one kernel the
 * worker runs. No three.js / DOM imports — the worker bundle stays tiny.
 */
import wasmUrl from './bakery.wasm?url';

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
 * Fetch + compile + instantiate. Streaming compilation needs the server to
 * send `application/wasm` (Vercel and Vite both do); anything else falls back
 * to compiling from the downloaded bytes. Rejects if WebAssembly — or the SIMD
 * the kernels use — is unavailable, which callers treat as "use the JS".
 */
export async function instantiateBakery(): Promise<BakeryExports> {
  let source: WebAssembly.WebAssemblyInstantiatedSource;
  try {
    source = await WebAssembly.instantiateStreaming(fetch(wasmUrl), {});
  } catch {
    const bytes = await (await fetch(wasmUrl)).arrayBuffer();
    source = await WebAssembly.instantiate(bytes, {});
  }
  return source.instance.exports as unknown as BakeryExports;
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
