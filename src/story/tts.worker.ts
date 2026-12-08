/// <reference lib="webworker" />
/**
 * NEURAL VOICE WORKER — Kokoro-82M (Apache-2.0) text-to-speech, off the main
 * thread.
 *
 * The model (≈92 MB, 8-bit quantised ONNX) comes from the Hugging Face CDN
 * once and is kept in the browser's Cache Storage; every Warden speaks with
 * their own Kokoro voice embedding. Inference runs on ONNX Runtime's WASM
 * backend (self-hosted binary — no third-party script CDN) on ONE core, so the
 * game's render thread is never touched. The main thread (neuralVoice.ts)
 * owns the queue and sends one request at a time, so it can reorder and drop
 * stale lines freely.
 */
import { KokoroTTS } from 'kokoro-js';
import { env } from '@huggingface/transformers';
// Self-hosted ONNX Runtime WASM (the plain SIMD build: no WebGPU/JSEP glue).
// BOTH files are needed: this onnxruntime-web build does not embed its
// Emscripten loader even in the "bundle" variant — it dynamic-imports
// `ort-wasm-simd-threaded.mjs` from the wasm path at session start, and a
// missing loader fails as "no available backend found".
import ortWasmUrl from '../../node_modules/onnxruntime-web/dist/ort-wasm-simd-threaded.wasm?url';
import ortGlueUrl from '../../node_modules/onnxruntime-web/dist/ort-wasm-simd-threaded.mjs?url';

const MODEL = 'onnx-community/Kokoro-82M-v1.0-ONNX';

export type VoiceDtype = 'q8' | 'fp32' | 'fp16' | 'q4' | 'q4f16';

type In =
  | { type: 'init'; dtype?: VoiceDtype }
  | { type: 'synth'; id: number; text: string; voice: string; speed: number };

export type WorkerOut =
  | { type: 'progress'; loaded: number; total: number }
  | { type: 'ready'; ms: number }
  | { type: 'error'; message: string }
  | { type: 'audio'; id: number; pcm: Float32Array; rate: number; ms: number }
  | { type: 'fail'; id: number; message: string };

const ctx = self as unknown as DedicatedWorkerGlobalScope;
const post = (m: WorkerOut, transfer?: Transferable[]) => ctx.postMessage(m, transfer ?? []);

let tts: KokoroTTS | null = null;
let loading: Promise<void> | null = null;

function configure(): void {
  const onnx = env.backends.onnx as { wasm?: { wasmPaths?: unknown; numThreads?: number; proxy?: boolean } };
  if (onnx.wasm) {
    const abs = (u: string) => new URL(u, ctx.location.href).href;
    onnx.wasm.wasmPaths = { mjs: abs(ortGlueUrl), wasm: abs(ortWasmUrl) };
    // The page is not cross-origin isolated: no SharedArrayBuffer, one thread.
    onnx.wasm.numThreads = 1;
    onnx.wasm.proxy = false;
  }
  env.allowLocalModels = false;
  env.useBrowserCache = true;
}

async function load(dtype: VoiceDtype): Promise<void> {
  configure();
  const t0 = performance.now();
  // Byte progress per file → one overall fraction.
  const files = new Map<string, { loaded: number; total: number }>();
  let lastPost = 0;
  tts = await KokoroTTS.from_pretrained(MODEL, {
    dtype,
    device: 'wasm',
    progress_callback: (p) => {
      const info = p as { status: string; file?: string; loaded?: number; total?: number };
      if (info.status !== 'progress' || !info.file) return;
      files.set(info.file, { loaded: info.loaded ?? 0, total: info.total ?? 0 });
      const now = performance.now();
      if (now - lastPost < 150) return;
      lastPost = now;
      let loaded = 0, total = 0;
      for (const f of files.values()) { loaded += f.loaded; total += f.total; }
      post({ type: 'progress', loaded, total });
    },
  });
  // Warm-up: the first inference compiles kernels and fetches a voice.
  await tts.generate('Ready.', { voice: 'af_heart', speed: 1 });
  post({ type: 'ready', ms: Math.round(performance.now() - t0) });
}

ctx.onmessage = (ev: MessageEvent<In>) => {
  const m = ev.data;
  if (m.type === 'init') {
    if (!loading) {
      loading = load(m.dtype ?? 'q8').catch((err: unknown) => {
        loading = null;
        tts = null;
        post({ type: 'error', message: err instanceof Error ? err.message : String(err) });
      });
    }
    return;
  }
  if (m.type === 'synth') {
    void synth(m.id, m.text, m.voice, m.speed);
  }
};

async function synth(id: number, text: string, voice: string, speed: number): Promise<void> {
  try {
    if (loading) await loading;
    if (!tts) throw new Error('model not loaded');
    const t0 = performance.now();
    const audio = await tts.generate(text, { voice: voice as 'af_heart', speed });
    const pcm = audio.audio instanceof Float32Array ? audio.audio : new Float32Array(audio.audio);
    post({ type: 'audio', id, pcm, rate: audio.sampling_rate, ms: Math.round(performance.now() - t0) }, [pcm.buffer]);
  } catch (err) {
    post({ type: 'fail', id, message: err instanceof Error ? err.message : String(err) });
  }
}
