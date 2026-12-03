// ── Hardware capability probe ────────────────────────────────────────────────
// Picks the graphics preset for THIS machine.
//
// REWRITE 2026-12 — MEASURE, DON'T GUESS. The old detector classified the GPU
// purely by its renderer NAME, and that is unreliable exactly where it matters:
//
//   • Hybrid laptops (an APU / Intel iGPU + a GeForce) run the browser on
//     whichever adapter Windows hands it. A GTX 1660 Ti laptop whose browser
//     sat on its Ryzen iGPU reported "AMD Radeon(TM) Graphics" → "integrated"
//     → LOW, while the player knew the game ran smoothly.
//   • Generic / privacy-bucketed names ("Radeon Graphics", Firefox's
//     "…, or similar", masked "WebKit WebGL") carry no performance signal.
//   • A transient context failure was read as "no GPU" → ULTRA LOW.
//
// So the tier now comes from a short GPU BENCHMARK on the adapter the browser
// really uses: a fill + texture + PBR-ish ALU workload shaped like this game's
// per-pixel diet, timed with the GPU warmed to clock. A cost model calibrated
// on measured in-game GPU frame times predicts each preset's frame time AT THE
// PLAYER'S RESOLUTION, and the best preset that holds ~60 fps wins.
//
//   Calibration — measured IN GAME (forest, 14 robots on screen, GPU timer
//   queries per pass):
//     integrated Radeon (bench 0.42): Medium 14.1 ms, High 27 ms @ 1600×900
//     GTX 1660 Ti       (bench 0.98): High 10.6 ms, Ultra 10.3 ms @ 1920×1080
//   Frame time does NOT scale 1:1 with the benchmark: the iGPU is starved of
//   memory bandwidth in the real frame (shadow maps, post buffers) far more
//   than in the ALU-heavy bench, so time ∝ bench^-1.53 fits both GPUs. SwiftShader
//   benches ~0.009.
//
// The renderer NAME still matters in one direction: a recognised discrete card
// keeps AT LEAST the tier its model earns (a benchmark disturbed by a busy GPU
// can't drag a known RTX down). The result is cached per renderer so the
// benchmark runs once; Settings → Auto-Detect re-runs it.

import type { GraphicsQuality } from './GameSettingsManager';

export interface HardwareReport {
  /** Logical CPU processors / threads (navigator.hardwareConcurrency). */
  threads: number;
  /** Device RAM in GB (navigator.deviceMemory; null when the browser hides it). */
  memoryGB: number | null;
  /** Unmasked GPU renderer string, when the browser exposes it. */
  gpu: string | null;
  /** Cleaned, human-readable GPU model. */
  gpuName: string;
  isMobile: boolean;
  /** The browser is rendering on an INTEGRATED GPU (APU / Intel graphics) —
   *  on a hybrid laptop the discrete card may be sitting idle. */
  integrated: boolean;
  /** Benchmark throughput (shaded MPix / ms), null when it couldn't run. */
  bench: number | null;
  /** Predicted GPU frame time (ms) of the chosen preset at this resolution. */
  predictedMs: number | null;
  /** Informational 0–10 capability estimate. */
  score: number;
  /** Recommended preset for this hardware. */
  tier: GraphicsQuality;
  /** Short human-readable summary for the settings UI. */
  summary: string;
}

// Ordered weakest→strongest so a numeric ceiling/floor is just an index.
const TIER_ORDER: GraphicsQuality[] = ['ultralow', 'low', 'medium', 'high', 'ultra'];
const tierIndex = (t: GraphicsQuality): number => TIER_ORDER.indexOf(t);
const tierAt = (i: number): GraphicsQuality => TIER_ORDER[Math.max(0, Math.min(TIER_ORDER.length - 1, i))];
const capTier = (t: GraphicsQuality, max: GraphicsQuality): GraphicsQuality => tierAt(Math.min(tierIndex(t), tierIndex(max)));
const maxTier = (a: GraphicsQuality, b: GraphicsQuality): GraphicsQuality => tierAt(Math.max(tierIndex(a), tierIndex(b)));

type GpuTier = GraphicsQuality | 'unknown';
type GpuKind = 'discrete' | 'integrated' | 'mobile' | 'software' | 'unknown';
interface GpuClassification { tier: GpuTier; kind: GpuKind; }

// Name → the tier a card of this model can sustain (a FLOOR for recognised
// discrete parts, a hint otherwise). Most-specific first; integrated markers
// before generic vendor fallbacks.
function classifyGpu(raw: string): GpuClassification {
  const g = raw.toLowerCase().trim();
  if (!g) return { tier: 'unknown', kind: 'unknown' };
  if (/swiftshader|software|llvmpipe|microsoft basic|mesa offscreen|\bwarp\b/.test(g)) return { tier: 'ultralow', kind: 'software' };

  // NVIDIA
  if (/\brtx\s?(50|40|30)\d\d/.test(g) || /\btitan\b/.test(g)) return { tier: 'ultra', kind: 'discrete' };
  if (/\brtx\s?20\d\d/.test(g) || /\brtx\s?a\d{3,4}/.test(g)) return { tier: 'high', kind: 'discrete' };
  if (/\bgtx\s?16\d\d/.test(g) || /\bgtx\s?10[6-9]\d/.test(g)) return { tier: 'high', kind: 'discrete' };
  if (/\bgtx\s?105\d/.test(g) || /\bgtx\s?9\d\d/.test(g) || /\bmx\s?[45]\d\d/.test(g)) return { tier: 'medium', kind: 'discrete' };
  if (/\bgtx\s?[5-8]\d\d/.test(g) || /\bmx\s?[1-3]\d\d/.test(g)) return { tier: 'low', kind: 'discrete' };
  if (/\brtx\b/.test(g) || /\bquadro\s?(rtx|p[5-9])/.test(g)) return { tier: 'high', kind: 'discrete' };
  if (/quadro/.test(g)) return { tier: 'medium', kind: 'discrete' };

  // AMD discrete (APUs are matched further down)
  if (/radeon\s?vii/.test(g) || /\brx\s?(9|7|6)\d{3}/.test(g)) return { tier: 'ultra', kind: 'discrete' };
  if (/\brx\s?5\d{3}/.test(g) || /\brx\s?vega/.test(g) || /radeon\s?pro\s?(vega|w|\d{3})/.test(g)) return { tier: 'high', kind: 'discrete' };
  if (/\brx\s?[45]\d0\b/.test(g)) return { tier: 'medium', kind: 'discrete' };
  if (/radeon\s?(r9|r7)/.test(g)) return { tier: 'low', kind: 'discrete' };

  // Intel Arc discrete
  if (/\barc\s?a[57]\d\d/.test(g) || /\barc\s?b\d{3}/.test(g)) return { tier: 'high', kind: 'discrete' };
  if (/\barc\s?a3\d\d/.test(g)) return { tier: 'medium', kind: 'discrete' };

  // Apple Silicon
  if (/apple\s?m\d/.test(g)) return { tier: 'high', kind: 'integrated' };
  if (/apple\s?a1[5-9]/.test(g)) return { tier: 'low', kind: 'mobile' };

  // Integrated (the benchmark decides how good)
  if (/radeon\s?(8[0-9]|7[0-9]|6[0-9])0m/.test(g)) return { tier: 'medium', kind: 'integrated' };
  if (/\b(iris\s?xe|iris\s?plus)\b/.test(g) || /\barc\s?graphics\b/.test(g)) return { tier: 'low', kind: 'integrated' };
  if (/\bvega\s?\d/.test(g) || /radeon\s?graphics/.test(g) || /radeon\(tm\)\s?graphics/.test(g)) return { tier: 'low', kind: 'integrated' };
  if (/\buhd\s?graphics\b/.test(g)) return { tier: 'low', kind: 'integrated' };
  if (/\bhd\s?graphics\b/.test(g) || /intel.*\bgma\b/.test(g)) return { tier: 'ultralow', kind: 'integrated' };

  // Mobile GPUs
  if (/adreno\s?[78]\d\d/.test(g) || /mali-g[789]\d/.test(g)) return { tier: 'low', kind: 'mobile' };
  if (/adreno|mali|powervr|apple\s?a\d/.test(g)) return { tier: 'ultralow', kind: 'mobile' };

  // Vendor only (model hidden)
  if (/geforce|nvidia/.test(g)) return { tier: 'medium', kind: 'discrete' };
  if (/\bintel\b|radeon|\bamd\b|\bati\b/.test(g)) return { tier: 'low', kind: 'integrated' };
  return { tier: 'unknown', kind: 'unknown' };
}

/** Readable model from a renderer string ("ANGLE (vendor, model …, backend)"). */
function cleanGpuName(raw: string): string {
  if (!raw) return 'GPU hidden';
  let s = raw.trim();
  if (/^ANGLE\s*\(/i.test(s)) {
    const inner = s.slice(s.indexOf('(') + 1, s.lastIndexOf(')') > 0 ? s.lastIndexOf(')') : undefined);
    const parts = inner.split(',').map((p) => p.trim()).filter(Boolean);
    s = parts[1] || parts[0] || s;
  }
  s = s
    .replace(/\(0x[0-9a-f]+\)/gi, '')           // PCI device id
    .replace(/\bDirect3D\d+.*$/i, '')
    .replace(/\bvs_\d+_\d+.*$/i, '')
    .replace(/\b(OpenGL|Metal|Vulkan)\b.*$/i, '')
    .replace(/\/(PCIe|SSE2|PCI|Display).*$/i, '')
    .replace(/\((?:R|TM|C)\)/gi, '')
    .replace(/\bCorporation\b/gi, '')
    .replace(/,?\s*or similar$/i, '')
    .replace(/\s{2,}/g, ' ')
    .trim();
  s = s.replace(/^(\w+)\s+\1\b/i, '$1').trim();
  return (s || 'GPU').slice(0, 46);
}

const TIER_LABEL: Record<GraphicsQuality, string> = {
  ultralow: 'Ultra Low', low: 'Low', medium: 'Medium', high: 'High', ultra: 'Ultra',
};

// ── GPU BENCHMARK ───────────────────────────────────────────────────────────
const BENCH_VS = `#version 300 es
in vec2 p; out vec2 uv;
void main(){ uv = p * 0.5 + 0.5; gl_Position = vec4(p, 0.0, 1.0); }`;
// Texture fetches + normal-mapped diffuse/specular ALU, 24 rounds per pixel —
// the shape of this game's lit + post-processed frame.
const BENCH_FS = `#version 300 es
precision highp float;
in vec2 uv; out vec4 o;
uniform sampler2D t; uniform float seed;
void main(){
  vec3 acc = vec3(0.0);
  vec2 q = uv + seed;
  for (int i = 0; i < 24; i++) {
    vec4 n = texture(t, q * (1.0 + float(i) * 0.37));
    vec3 nn = normalize(n.xyz * 2.0 - 1.0 + vec3(0.0, 0.0, 0.5));
    float d = max(dot(nn, normalize(vec3(0.3, 0.8, 0.5))), 0.0);
    float s = pow(max(dot(nn, normalize(vec3(-0.2, 0.9, 0.4))), 0.0), 24.0 + n.w * 16.0);
    acc += vec3(d) * n.rgb + s * 0.2 + sin(q.x * 13.0 + float(i)) * 0.01;
    q = q * 1.013 + nn.xy * 0.002;
  }
  o = vec4(acc / 24.0, 1.0);
}`;

/**
 * Shaded mega-pixels per millisecond on the adapter the browser uses, or null.
 * Synchronous: ~100–250 ms on a real GPU, aborts early on a software / very
 * weak one. Takes the BEST of several timed rounds after a clock ramp-up, so a
 * GPU idling at low clocks (or briefly shared with another canvas) isn't
 * under-rated.
 */
function runBenchmark(gl: WebGL2RenderingContext): number | null {
  const size = 1024;
  try {
    const sh = (type: number, src: string) => {
      const s = gl.createShader(type)!;
      gl.shaderSource(s, src); gl.compileShader(s);
      return s;
    };
    const prog = gl.createProgram()!;
    gl.attachShader(prog, sh(gl.VERTEX_SHADER, BENCH_VS));
    gl.attachShader(prog, sh(gl.FRAGMENT_SHADER, BENCH_FS));
    gl.bindAttribLocation(prog, 0, 'p');
    gl.linkProgram(prog);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) return null;
    const vb = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, vb);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    const N = 256, data = new Uint8Array(N * N * 4);
    let h = 1234567;
    for (let i = 0; i < data.length; i++) { h = (Math.imul(h, 1103515245) + 12345) >>> 0; data[i] = h >>> 24; }
    const tex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, N, N, 0, gl.RGBA, gl.UNSIGNED_BYTE, data);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.REPEAT);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.REPEAT);
    const rt = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, rt);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, size, size, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    const fb = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, rt, 0);
    gl.viewport(0, 0, size, size);
    gl.useProgram(prog);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.uniform1i(gl.getUniformLocation(prog, 't'), 0);
    const seedLoc = gl.getUniformLocation(prog, 'seed');
    const px = new Uint8Array(4);
    const sync = () => gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px);
    const draw = (k: number) => { gl.uniform1f(seedLoc, k * 0.013); gl.drawArrays(gl.TRIANGLES, 0, 3); };

    // ── Warm-up ── ANGLE compiles the HLSL lazily on the first draws and an
    // idle GPU sits at its lowest clocks; timing either of those is exactly
    // how the old probe read a GTX as "software". So: a tiny compile draw,
    // then full-size draws until the per-draw time stops falling (the clocks
    // have ramped), all discarded. A genuinely slow device (software / very
    // weak iGPU) is recognised by SUSTAINED slowness, never one slow draw.
    gl.viewport(0, 0, 64, 64);
    draw(0); sync();
    gl.viewport(0, 0, size, size);
    let prev = Infinity;
    let warmMs = 0;
    let last = Infinity;
    for (let w = 0; w < 12; w++) {
      const t0 = performance.now();
      draw(w); draw(w + 0.5); sync();
      const per = (performance.now() - t0) / 2;
      warmMs += per * 2;
      last = per;
      if (per > prev * 0.9 && w >= 2) break; // stopped improving → warm
      prev = Math.min(prev, per);
      if (warmMs > 700) break;               // sustained slowness: stop warming
    }
    // ── Timed rounds ── always run (a still-compiling cold start reads slow
    // for the first draws only), doubling the batch until a round is long
    // enough to time well, keeping the BEST per-draw time. Runs at least three
    // rounds and ~350 ms; a sustained-slow device gets up to ~0.9 s to prove
    // it isn't just warming up.
    let best = last;
    let draws = 1;
    const tStart = performance.now();
    for (let round = 0; round < 24; round++) {
      const t0 = performance.now();
      for (let k = 0; k < draws; k++) draw(round * 64 + k);
      sync();
      const ms = performance.now() - t0;
      if (ms >= 6 || draws >= 128) best = Math.min(best, ms / draws);
      if (ms < 18) draws = Math.min(128, draws * 2);
      const elapsed = performance.now() - tStart;
      // A strong reading settles fast. A weak one gets longer to prove itself:
      // integrated GPUs share power with the CPU and often haven't clocked up
      // yet (a 2× swing between runs was measured on a Ryzen iGPU).
      const settle = best < 1.6 ? 350 : 850;
      if (round >= 2 && elapsed > settle && best < 30) break;
      if (elapsed > 1100) break;
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.deleteFramebuffer(fb); gl.deleteTexture(rt); gl.deleteTexture(tex);
    gl.deleteBuffer(vb); gl.deleteProgram(prog);
    return (size * size) / 1e6 / best;
  } catch {
    return null;
  }
}

// Per-preset GPU cost (ms per MPix on a bench-1.0 GPU), fitted to the in-game
// measurements above with time ∝ mpix / bench^BENCH_EXP. Ultra is held 25%
// above High (it measured level with High on the GTX — kept conservative for
// weaker cards); Low / Ultra Low scale off Medium.
const TIER_COST: Record<GraphicsQuality, number> = {
  ultralow: 0.9, low: 1.56, medium: 2.6, high: 4.97, ultra: 6.2,
};
const BENCH_EXP = 1.53;
/** GPU frame budget (ms) a preset must fit — never below ~50 fps in a heavy fight (the CPU side runs in parallel). */
const FRAME_BUDGET_MS = 20;

function predictMs(tier: GraphicsQuality, mpix: number, bench: number): number {
  return (TIER_COST[tier] * mpix) / Math.pow(Math.max(1e-4, bench), BENCH_EXP);
}
function tierFromBench(bench: number, mpix: number): GraphicsQuality {
  for (let i = TIER_ORDER.length - 1; i > 0; i--) {
    if (predictMs(TIER_ORDER[i], mpix, bench) <= FRAME_BUDGET_MS) return TIER_ORDER[i];
  }
  return 'ultralow';
}

// ── Cache ───────────────────────────────────────────────────────────────────
const CACHE_KEY = 'fs-gpu-bench';
const CACHE_VERSION = 3;
const CACHE_TTL_MS = 14 * 24 * 3600 * 1000;
interface BenchCache { v: number; r: string; s: number; t: number }
function readCache(renderer: string): number | null {
  try {
    const raw = localStorage.getItem(CACHE_KEY);
    if (!raw) return null;
    const c = JSON.parse(raw) as BenchCache;
    if (c.v !== CACHE_VERSION || c.r !== renderer || Date.now() - c.t > CACHE_TTL_MS) return null;
    return typeof c.s === 'number' && c.s > 0 ? c.s : null;
  } catch { return null; }
}
function writeCache(renderer: string, s: number): void {
  // Keep the BEST score seen for this GPU (a run on a cold / throttled GPU
  // must not stick), unless the cache is stale or for another renderer.
  const prev = readCache(renderer);
  const score = prev != null ? Math.max(prev, s) : s;
  try { localStorage.setItem(CACHE_KEY, JSON.stringify({ v: CACHE_VERSION, r: renderer, s: score, t: Date.now() } satisfies BenchCache)); }
  catch { /* storage full / blocked */ }
}

function estimateScore(bench: number | null, gpu: GpuClassification): number {
  if (bench != null) return Math.min(10, Math.round(Math.log2(1 + bench * 12) * 2.2 * 10) / 10);
  return gpu.tier === 'unknown' ? 2 : tierIndex(gpu.tier) * 2;
}

let _last: HardwareReport | null = null;
/** The most recent report this session (the boot-time first-run probe), if any. */
export function lastHardwareReport(): HardwareReport | null {
  return _last;
}

/**
 * Probe the device and recommend a preset. `force` re-runs the benchmark even
 * when a cached result exists (Settings → Auto-Detect).
 */
export function detectHardwareTier(force = false): HardwareReport {
  const nav = navigator as Navigator & { deviceMemory?: number };
  const threads = typeof nav.hardwareConcurrency === 'number' && nav.hardwareConcurrency > 0 ? nav.hardwareConcurrency : 4;
  const memoryGB = typeof nav.deviceMemory === 'number' ? nav.deviceMemory : null;
  const ua = nav.userAgent || '';
  const isMobile = /Android|iPhone|iPad|iPod|Mobile|Silk|Kindle|BlackBerry|Opera Mini|IEMobile/i.test(ua)
    || (/Macintosh/.test(ua) && (navigator.maxTouchPoints || 0) > 1);

  // ── Probe on the SAME adapter the game renderer asks for ──
  let gpu: string | null = null;
  let bench: number | null = null;
  let webgl2 = false;
  let contextOk = false;
  for (let attempt = 0; attempt < 2 && !contextOk; attempt++) {
    try {
      const canvas = document.createElement('canvas');
      const opts: WebGLContextAttributes = { powerPreference: 'high-performance', antialias: false, depth: false, stencil: false };
      const gl2 = canvas.getContext('webgl2', opts) as WebGL2RenderingContext | null;
      const gl = (gl2 || canvas.getContext('webgl', opts)) as WebGLRenderingContext | null;
      webgl2 = !!gl2;
      if (!gl) continue;
      contextOk = true;
      const dbg = gl.getExtension('WEBGL_debug_renderer_info');
      gpu = String((dbg ? gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER)) ?? '');
      // A software rasterizer is named as such — no need to spend a second
      // proving it's slow.
      if (gl2 && classifyGpu(gpu).kind !== 'software') {
        const cached = force ? null : readCache(gpu);
        bench = cached ?? runBenchmark(gl2);
        if (bench != null && cached == null) {
          writeCache(gpu, bench);
          bench = readCache(gpu) ?? bench; // best-seen
        }
      }
      gl.getExtension('WEBGL_lose_context')?.loseContext();
    } catch { /* blocked probe — fall through to the next attempt / name heuristic */ }
  }

  const gpuClass: GpuClassification = contextOk ? classifyGpu(gpu || '') : { tier: 'unknown', kind: 'unknown' };
  // Workload = the CSS-pixel area the renderer draws (setPixelRatio(1)).
  const cssW = window.innerWidth || window.screen?.width || 1920;
  const cssH = window.innerHeight || window.screen?.height || 1080;
  const mpix = Math.max(0.5, (cssW * cssH) / 1e6);

  let tier: GraphicsQuality;
  let predicted: number | null = null;
  if (bench != null) {
    tier = tierFromBench(bench, mpix);
    // A recognised GPU keeps at least what its model earns — a benchmark
    // disturbed by a busy / cold GPU can only ever RAISE the name's tier.
    if (gpuClass.tier !== 'unknown' && gpuClass.kind !== 'software') tier = maxTier(tier, gpuClass.tier);
    if (gpuClass.kind === 'software') tier = 'ultralow';
    predicted = Math.round(predictMs(tier, mpix, bench) * 10) / 10;
  } else if (gpuClass.tier !== 'unknown') {
    tier = gpuClass.tier;
    if (!webgl2) tier = capTier(tier, 'medium');
  } else {
    // No benchmark and no recognisable GPU (WebGL1-only / blocked probe): a
    // modest default the player can raise — never the floor just because a
    // probe hiccuped.
    tier = threads >= 8 ? 'medium' : 'low';
  }
  // Phones / tablets: thermals throttle long sessions, so stay conservative.
  if (isMobile) tier = capTier(tier, bench != null && bench > 0.6 ? 'medium' : 'low');

  const gpuName = cleanGpuName(gpu || '');
  const benchNote = bench != null ? ` · bench ${bench.toFixed(2)}` : '';
  const summary = `${threads}-thread CPU · ${memoryGB ? `${memoryGB}GB` : '—'} RAM · ${gpuName}${gpuClass.kind === 'integrated' ? ' (integrated)' : ''}${isMobile ? ' · mobile' : ''}${benchNote} → ${TIER_LABEL[tier]}${predicted != null ? ` (~${Math.round(1000 / Math.max(predicted, 1000 / 240))} fps GPU)` : ''}`;
  _last = {
    threads, memoryGB, gpu, gpuName, isMobile, integrated: gpuClass.kind === 'integrated' && !isMobile, bench, predictedMs: predicted,
    score: estimateScore(bench, gpuClass), tier, summary,
  };
  return _last;
}
