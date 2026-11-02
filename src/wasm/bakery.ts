/**
 * BAKERY — WebAssembly kernels for the game's load-time procedural generation.
 * ===========================================================================
 *
 * The game ships zero image or audio assets: every armour/weapon PBR map, the
 * ground's detail tile, the baked shader noise and the gunshot / reverb audio
 * are generated at load. Those loops were the bulk of the main-thread time
 * between "Play" and the first frame. The kernels in wasm/assembly/bakery.ts
 * are byte-exact ports of the JS (verified texel-for-texel and
 * sample-for-sample), 2–5× faster — the normal-map Sobel uses SIMD.
 *
 * ALWAYS OPTIONAL. Every wrapper returns null/false when the module isn't
 * loaded yet, failed to load (no WebAssembly / blocked fetch / a CSP that
 * forbids compiling it) or trapped, and the caller then runs its original JS.
 * Engines without SIMD get the pure WebAssembly 1.0 build (see bakeryCore). Output is identical
 * either way; only the time differs. (The one exception is what the time buys:
 * the 2× "supersampled" surfaces are only built when WASM is ready — see
 * ProceduralSurface.surfaceSupersample and TerrainSystem.)
 *
 * Call loadBakery() early (App does at module load); by the time a scene bakes
 * its textures the ~28 KB module has long since arrived.
 */
import {
  instantiateBakery, runGroundDetail,
  type BakeryExports, type GroundDetailKindName,
} from './bakeryCore';
// A CLASSIC worker (Vite bundles it as an IIFE): module workers are missing
// from older Safari / Firefox, classic ones run everywhere workers exist.
import BakeryWorker from './bakery.worker.ts?worker';

let wasm: BakeryExports | null = null;
let loading: Promise<boolean> | null = null;
let warned = false;

/** Start (once) loading the module. Resolves true when it's usable. */
export function loadBakery(): Promise<boolean> {
  loading ??= instantiateBakery().then(
    (exports) => { wasm = exports; return true; },
    (err) => {
      console.warn('[bakery] WebAssembly bakers unavailable — using the JS versions.', err);
      return false;
    },
  );
  return loading;
}

/** True once the WebAssembly kernels can be called synchronously. */
export function bakeryReady(): boolean {
  return wasm !== null;
}

/** A kernel trapped (e.g. out of memory): keep the game running on the JS path. */
function fail(err: unknown): null {
  if (!warned) {
    warned = true;
    console.warn('[bakery] WebAssembly kernel failed — falling back to JS.', err);
  }
  return null;
}

/**
 * Sobel an RGBA8 height image (height in R) into `dst` as a tangent-space
 * normal map with the height in A — ProceduralSurface.heightToNormal.
 */
export function wasmSobelNormal(src: Uint8ClampedArray, dst: Uint8ClampedArray, size: number, strength: number): boolean {
  const w = wasm;
  if (!w) return false;
  try {
    const bytes = size * size * 4;
    w.arenaReset();
    const sp = w.arenaAlloc(bytes);
    const dp = w.arenaAlloc(bytes);
    new Uint8Array(w.memory.buffer, sp, bytes).set(src);
    w.sobelNormal(sp, dp, size, strength);
    dst.set(new Uint8Array(w.memory.buffer, dp, bytes));
    return true;
  } catch (err) {
    return fail(err) ?? false;
  }
}

/** NoiseTextures' two 256² RGBA8 tiles, or null. */
export function wasmBakedNoise(): { noise: Uint8Array; grad: Uint8Array } | null {
  const w = wasm;
  if (!w) return null;
  try {
    const bytes = 256 * 256 * 4;
    w.arenaReset();
    const np = w.arenaAlloc(bytes);
    const gp = w.arenaAlloc(bytes);
    w.bakedNoise(np, gp);
    return {
      noise: new Uint8Array(w.memory.buffer.slice(np, np + bytes)),
      grad: new Uint8Array(w.memory.buffer.slice(gp, gp + bytes)),
    };
  } catch (err) {
    return fail(err);
  }
}

/** A ground-detail tile on the main thread (scale 1), or null. */
export function wasmGroundDetail(kind: GroundDetailKindName): Uint8Array | null {
  const w = wasm;
  if (!w) return null;
  try {
    return runGroundDetail(w, kind, 1);
  } catch (err) {
    return fail(err);
  }
}

// ── Worker: supersampled ground tiles off the main thread ───────────────────

let worker: Worker | null = null;
let nextJob = 1;
const jobs = new Map<number, (data: Uint8Array | null) => void>();

function dropWorker(): void {
  worker?.terminate();
  worker = null;
}

/**
 * Build a (512·scale)² ground-detail tile in a worker. Resolves null if
 * workers / WebAssembly aren't available — the caller keeps its 1× tile.
 * The worker (and its ~25 MB of WASM memory) is terminated once idle.
 */
export function bakeGroundDetailAsync(kind: GroundDetailKindName, scale: number): Promise<Uint8Array | null> {
  return new Promise((resolve) => {
    try {
      if (!worker) {
        worker = new BakeryWorker();
        worker.onmessage = (e: MessageEvent<{ id: number; data?: Uint8Array; error?: string }>) => {
          const done = jobs.get(e.data.id);
          jobs.delete(e.data.id);
          if (e.data.error) console.warn('[bakery] worker job failed:', e.data.error);
          done?.(e.data.data ?? null);
          if (jobs.size === 0) dropWorker();
        };
        worker.onerror = (e) => {
          e.preventDefault();
          console.warn('[bakery] worker unavailable — keeping the 1× ground detail.');
          jobs.forEach((done) => done(null));
          jobs.clear();
          dropWorker();
        };
      }
      const id = nextJob++;
      jobs.set(id, resolve);
      worker.postMessage({ id, kind, scale });
    } catch {
      resolve(null);
    }
  });
}

// ── Audio ───────────────────────────────────────────────────────────────────

/** Parameters of SoundDesign.GunshotSpec, in the kernel's order. */
export interface GunshotParams {
  duration: number; crack: number; crackDecay: number; blast: number; blastLo: number; blastHi: number;
  blastDecay: number; tail: number; punchHz: number; sweep: number; punchDecay: number; punch: number;
  mechAt: number; mech: number; hiss?: number;
}

/** Fill a stereo AudioBuffer with SoundDesign.createGunshot's output. */
export function wasmGunshot(buffer: AudioBuffer, s: GunshotParams, seed: number): boolean {
  const w = wasm;
  if (!w) return false;
  try {
    const len = buffer.length;
    w.arenaReset();
    const L = w.arenaAlloc(len * 4);
    const R = w.arenaAlloc(len * 4);
    w.gunshot(
      L, R, len, buffer.sampleRate, seed >>> 0,
      s.crack, s.crackDecay, s.blast, s.blastLo, s.blastHi, s.blastDecay,
      s.tail, s.punchHz, s.sweep, s.punchDecay, s.punch, s.mechAt, s.mech, s.hiss ?? 0,
    );
    writeStereo(buffer, w, L, R, len);
    return true;
  } catch (err) {
    return fail(err) ?? false;
  }
}

/** Copy the kernel's two channels out (getChannelData works everywhere; copyToChannel is newer). */
function writeStereo(buffer: AudioBuffer, w: BakeryExports, L: number, R: number, len: number): void {
  buffer.getChannelData(0).set(new Float32Array(w.memory.buffer, L, len));
  buffer.getChannelData(1).set(new Float32Array(w.memory.buffer, R, len));
}

/** Parameters of SoundDesign.AcousticSpec. */
export interface ImpulseParams {
  decay: number; damp: number; early: number; echoes?: number[]; echoLevel?: number;
}

/** Fill a stereo AudioBuffer with SoundDesign.createImpulse's output. */
export function wasmImpulse(buffer: AudioBuffer, a: ImpulseParams, seed: number): boolean {
  const w = wasm;
  if (!w) return false;
  const echoes = a.echoes ?? [];
  if (echoes.length > 3) return false; // the kernel takes up to three echoes
  try {
    const len = buffer.length;
    w.arenaReset();
    const L = w.arenaAlloc(len * 4);
    const R = w.arenaAlloc(len * 4);
    w.impulse(
      L, R, len, buffer.sampleRate, seed >>> 0, a.decay, a.damp, a.early,
      echoes.length, echoes[0] ?? 0, echoes[1] ?? 0, echoes[2] ?? 0, a.echoLevel ?? 0.2,
    );
    writeStereo(buffer, w, L, R, len);
    return true;
  } catch (err) {
    return fail(err) ?? false;
  }
}
