/**
 * NEURAL VOICE ENGINE — Kokoro-82M in a worker, played through Web Audio.
 *
 * Every speaker has a dedicated neural voice (a Kokoro voice embedding) plus
 * a pace, pitch and level of their own; ARK-07 is run through a ring
 * modulator + comb echo so it sounds like what it is. A line's MOOD
 * (storyMood.ts) shapes the performance: pace and pitch, loudness, a breathy
 * tremor and softened top end when hurt, grit when angry. Radio lines from
 * someone who isn't there go through a band-limited "handset" filter.
 *
 * Lines are synthesised AHEAD whenever the story knows them (a cutscene's
 * lines the moment it starts, the radio queue, each squadmate's bark bank at
 * the start of a chapter) and cached, so most lines play the instant they are
 * shown. The main thread owns the queue: one request is in the worker at a
 * time, the line on screen always jumps the queue, and stale work is dropped.
 */
import { DELIVERY, type Mood } from './storyMood';
import { BAKE_GEN, bakeId, levelGain, NEURAL_CAST, paceFor, trimSpan, voiceKey, type NeuralKey } from './voiceKeys';
import type { WorkerOut } from './tts.worker';
import { soundManager } from '../utils/SoundManager';

export { NEURAL_CAST, type NeuralKey, type NeuralCasting } from './voiceKeys';

export type NeuralStatus = 'idle' | 'loading' | 'ready' | 'error' | 'unsupported';
export interface NeuralSnapshot { status: NeuralStatus; loaded: number; total: number; message: string }

/** Priorities: the line on screen, the next few, a bark bank, idle previews. */
export const PRIO_NOW = 0, PRIO_NEXT = 1, PRIO_BANK = 2, PRIO_IDLE = 3;

interface Job {
  id: number;
  key: string;
  text: string;
  voice: string;
  speed: number;
  prio: number;
  seq: number;
  waiters: ((b: AudioBuffer | null) => void)[];
}

/** Cached audio budget (samples at 24 kHz ≈ 6 minutes of speech, ~35 MB). */
const CACHE_SAMPLES = 24000 * 360;
const MODEL_BYTES = 92_361_116;
/** Compressed baked lines kept in memory (≈ 1000 lines). */
const BYTES_BUDGET = 16 * 1024 * 1024;

export interface PlayOpts {
  who: NeuralKey;
  mood: Mood;
  /** Band-limited radio handset (someone who isn't there). */
  remote: boolean;
  /** In-person and in the world (a little of the map's reverb). */
  inWorld: boolean;
  volume: number;
  onEnd: () => void;
}

interface Playing {
  src: AudioBufferSourceNode;
  nodes: AudioNode[];
  osc: OscillatorNode[];
  buffer: AudioBuffer;
  opts: PlayOpts;
  startedAt: number;
  offset: number;
  rate: number;
  ended: boolean;
}

class NeuralVoice {
  private worker: Worker | null = null;
  private snap: NeuralSnapshot = { status: 'idle', loaded: 0, total: MODEL_BYTES, message: '' };
  private readonly listeners = new Set<() => void>();
  private readonly queue: Job[] = [];
  private readonly jobs = new Map<string, Job>();
  private inflight: Job | null = null;
  private nextId = 1;
  private seq = 0;
  private readonly cache = new Map<string, AudioBuffer>();
  private cachedSamples = 0;
  private playing: Playing | null = null;
  private paused: { buffer: AudioBuffer; opts: PlayOpts; offset: number } | null = null;
  /** Rolling real-time factor (synthesis seconds per audio second) for the harness/readout. */
  rtf = 0;

  /** Neural voices need module workers + WebAssembly, and a device with the memory for a 92 MB model. */
  get supported(): boolean {
    if (typeof window === 'undefined' || typeof Worker === 'undefined' || typeof WebAssembly === 'undefined') return false;
    const nav = navigator as Navigator & { deviceMemory?: number };
    const touch = typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches;
    // Phones/tablets: only with plenty of reported memory (Safari reports none).
    if (touch && !(nav.deviceMemory !== undefined && nav.deviceMemory >= 6)) return false;
    if (nav.deviceMemory !== undefined && nav.deviceMemory < 4) return false;
    return true;
  }

  /** A metered / data-saver connection: don't start a 92 MB download unasked. */
  get frugal(): boolean {
    const c = (navigator as Navigator & { connection?: { saveData?: boolean; effectiveType?: string } }).connection;
    return !!c && (c.saveData === true || /(^|-)2g$|^3g$/.test(c.effectiveType ?? ''));
  }

  get status(): NeuralStatus { return this.supported ? this.snap.status : 'unsupported'; }
  get ready(): boolean { return this.snap.status === 'ready'; }

  // ── React (useSyncExternalStore) ──────────────────────────────────────────
  subscribe = (fn: () => void): (() => void) => {
    this.listeners.add(fn);
    return () => { this.listeners.delete(fn); };
  };
  getSnapshot = (): NeuralSnapshot => this.snap;
  private set(p: Partial<NeuralSnapshot>): void {
    this.snap = { ...this.snap, ...p };
    for (const fn of this.listeners) fn();
  }

  /** Start the model download + load (idempotent). `force` ignores data-saver. */
  ensure(force = false): void {
    if (this.worker || !this.supported) return;
    if (this.frugal && !force) return;
    try {
      this.worker = new Worker(new URL('./tts.worker.ts', import.meta.url), { type: 'module', name: 'story-voice' });
    } catch (err) {
      this.set({ status: 'error', message: err instanceof Error ? err.message : String(err) });
      return;
    }
    this.worker.onmessage = (ev: MessageEvent<WorkerOut>) => this.onMessage(ev.data);
    this.worker.onerror = (ev) => {
      this.failAll();
      this.set({ status: 'error', message: ev.message || 'voice worker failed' });
      this.worker?.terminate();
      this.worker = null;
    };
    this.set({ status: 'loading', message: '' });
    this.worker.postMessage({ type: 'init' });
  }

  private onMessage(m: WorkerOut): void {
    switch (m.type) {
      case 'progress':
        this.set({ loaded: m.loaded, total: Math.max(m.total, m.loaded, 1) });
        break;
      case 'ready':
        this.set({ status: 'ready', loaded: this.snap.total, message: '' });
        this.pump();
        break;
      case 'error':
        this.failAll();
        this.worker?.terminate();
        this.worker = null; // ensure() may try again
        this.set({ status: 'error', message: m.message });
        break;
      case 'audio': {
        const job = this.inflight;
        this.inflight = null;
        if (job && job.id === m.id) {
          const buf = this.toBuffer(m.pcm, m.rate);
          if (buf) {
            const secs = m.pcm.length / m.rate;
            if (secs > 0.2) this.rtf = this.rtf ? this.rtf * 0.7 + (m.ms / 1000 / secs) * 0.3 : m.ms / 1000 / secs;
            this.remember(job.key, buf);
          }
          this.finish(job, buf);
        }
        this.pump();
        break;
      }
      case 'fail': {
        const job = this.inflight;
        this.inflight = null;
        if (job && job.id === m.id) this.finish(job, null);
        this.pump();
        break;
      }
    }
  }

  private toBuffer(pcm: Float32Array, rate: number): AudioBuffer | null {
    const bus = soundManager.getVoiceInput();
    if (!bus || pcm.length === 0) return null;
    // Same trim + levelling as the bake (voiceKeys), so live and baked lines match.
    const [a, b] = trimSpan(pcm, rate);
    const g = levelGain(pcm);
    const out = pcm.subarray(a, b);
    if (g !== 1) for (let i = 0; i < out.length; i++) out[i] *= g;
    const buf = bus.ctx.createBuffer(1, out.length, rate);
    buf.copyToChannel(out as Float32Array<ArrayBuffer>, 0);
    return buf;
  }

  private remember(key: string, buf: AudioBuffer): void {
    // Budgeted in 24 kHz-equivalent samples: decoded (baked) buffers come back
    // at the context's rate, worker output at Kokoro's.
    const cost = (b: AudioBuffer) => Math.round(b.duration * 24000);
    const prev = this.cache.get(key);
    if (prev) { this.cache.delete(key); this.cachedSamples -= cost(prev); }
    this.cache.set(key, buf);
    this.cachedSamples += cost(buf);
    // Oldest first out (Map keeps insertion order; hits re-insert).
    for (const [k, b] of this.cache) {
      if (this.cachedSamples <= CACHE_SAMPLES) break;
      this.cache.delete(k);
      this.cachedSamples -= cost(b);
    }
  }

  private finish(job: Job, buf: AudioBuffer | null): void {
    this.jobs.delete(job.key);
    for (const w of job.waiters) w(buf);
  }

  private failAll(): void {
    if (this.inflight) { this.finish(this.inflight, null); this.inflight = null; }
    for (const j of this.queue) this.finish(j, null);
    this.queue.length = 0;
  }

  private pump(): void {
    if (this.inflight || !this.worker || this.snap.status !== 'ready' || this.queue.length === 0) return;
    let bi = 0;
    for (let i = 1; i < this.queue.length; i++) {
      const a = this.queue[i], b = this.queue[bi];
      if (a.prio < b.prio || (a.prio === b.prio && a.seq < b.seq)) bi = i;
    }
    const job = this.queue.splice(bi, 1)[0];
    this.inflight = job;
    this.worker.postMessage({ type: 'synth', id: job.id, text: job.text, voice: job.voice, speed: job.speed });
  }

  private paceFor(who: NeuralKey, mood: Mood): number { return paceFor(who, mood); }
  private keyFor(who: NeuralKey, mood: Mood, text: string): string { return voiceKey(who, mood, text); }

  /** Already synthesised (plays instantly). */
  cached(who: NeuralKey, mood: Mood, text: string): AudioBuffer | null {
    const k = this.keyFor(who, mood, text);
    const b = this.cache.get(k);
    if (b) { this.cache.delete(k); this.cache.set(k, b); }
    return b ?? null;
  }

  // ── Baked lines ───────────────────────────────────────────────────────────
  // Every scripted line is rendered offline with the same voices
  // (scripts/voice-bake.mjs → public/voice/<id>.mp3 + manifest.json). A baked
  // line costs one small fetch + decode — no model, no CPU — so it works on
  // devices that could never run Kokoro live, and plays the moment it's shown.
  private baked: Set<string> | null = null;
  private bakedLoad: Promise<void> | null = null;
  private readonly fetches = new Map<string, Promise<AudioBuffer | null>>();

  /** Fetch the baked-line manifest (≈30 KB, once per session). */
  loadBaked(): Promise<void> {
    if (!this.bakedLoad) {
      this.bakedLoad = fetch('/voice/manifest.json', { cache: 'no-cache' })
        .then((r) => (r.ok ? r.json() : null))
        .then((m: { gen?: string; ids?: unknown } | null) => {
          if (m && m.gen === BAKE_GEN && Array.isArray(m.ids)) this.baked = new Set(m.ids.filter((x): x is string => typeof x === 'string'));
          this.set({});
        })
        .catch(() => { /* no baked lines: live synthesis only */ });
    }
    return this.bakedLoad;
  }

  /** Baked lines are available (the manifest arrived and isn't empty). */
  get hasBaked(): boolean { return !!this.baked && this.baked.size > 0; }

  /** This exact line was baked. */
  isBaked(who: NeuralKey, mood: Mood, text: string): boolean {
    return !!this.baked && this.baked.has(bakeId(this.keyFor(who, mood, text)));
  }

  /** Live synthesis is possible right now (model loaded in the worker). */
  get live(): boolean { return !!this.worker && this.snap.status === 'ready'; }

  /**
   * A baked line's compressed bytes (~15 KB). Kept apart from decoded audio:
   * a squadmate's whole bark bank can sit here for a few hundred KB, and is
   * decoded (≈10 ms) only when it's actually shouted.
   */
  private readonly bytes = new Map<string, ArrayBuffer>();
  private bytesTotal = 0;
  private readonly byteFetches = new Map<string, Promise<ArrayBuffer | null>>();

  private fetchBytes(id: string): Promise<ArrayBuffer | null> {
    const have = this.bytes.get(id);
    if (have) { this.bytes.delete(id); this.bytes.set(id, have); return Promise.resolve(have); }
    const inflight = this.byteFetches.get(id);
    if (inflight) return inflight;
    const p = fetch(`/voice/${id}.mp3`)
      .then((r) => (r.ok ? r.arrayBuffer() : null))
      .then((ab) => {
        if (!ab) return null;
        this.bytes.set(id, ab);
        this.bytesTotal += ab.byteLength;
        for (const [k, b] of this.bytes) {
          if (this.bytesTotal <= BYTES_BUDGET) break;
          this.bytes.delete(k);
          this.bytesTotal -= b.byteLength;
        }
        return ab;
      })
      .catch(() => null)
      .finally(() => { this.byteFetches.delete(id); });
    this.byteFetches.set(id, p);
    return p;
  }

  private fetchBaked(key: string): Promise<AudioBuffer | null> {
    const inflight = this.fetches.get(key);
    if (inflight) return inflight;
    const bus = soundManager.getVoiceInput();
    if (!bus) return Promise.resolve(null);
    const p = this.fetchBytes(bakeId(key))
      // decodeAudioData detaches its input: decode a copy, keep the bytes.
      .then((ab) => (ab ? bus.ctx.decodeAudioData(ab.slice(0)) : null))
      .then((buf) => { if (buf) this.remember(key, buf); return buf; })
      .catch(() => null)
      .finally(() => { this.fetches.delete(key); });
    this.fetches.set(key, p);
    return p;
  }

  /**
   * Get a line ready before it's said: a baked line due soon is decoded, one
   * that might come up (a bark bank) only fetched; an unbaked line is
   * synthesised in the background when the live model is loaded.
   */
  prefetch(who: NeuralKey, mood: Mood, text: string, prio: number): void {
    const key = this.keyFor(who, mood, text);
    if (this.cache.has(key)) return;
    const id = bakeId(key);
    if (this.baked?.has(id)) {
      if (prio <= PRIO_NEXT) void this.fetchBaked(key);
      else void this.fetchBytes(id);
      return;
    }
    if (this.worker && this.snap.status !== 'error') void this.request(who, mood, text, prio);
  }

  /** Synthesise (or find) a line. Resolves null on failure. */
  request(who: NeuralKey, mood: Mood, text: string, prio: number): Promise<AudioBuffer | null> {
    const hit = this.cached(who, mood, text);
    if (hit) return Promise.resolve(hit);
    const key = this.keyFor(who, mood, text);
    if (this.baked?.has(bakeId(key))) return this.fetchBaked(key);
    if (!this.worker || this.snap.status === 'error') return Promise.resolve(null);
    let job = this.jobs.get(key);
    if (job) {
      if (prio < job.prio) { job.prio = prio; job.seq = this.seq++; }
    } else {
      job = { id: this.nextId++, key, text, voice: NEURAL_CAST[who].voice, speed: this.paceFor(who, mood), prio, seq: this.seq++, waiters: [] };
      this.jobs.set(key, job);
      this.queue.push(job);
      // Don't let speculative work pile up without bound.
      if (this.queue.length > 160) {
        let wi = -1;
        for (let i = 0; i < this.queue.length; i++) if (this.queue[i].prio >= PRIO_BANK && (wi < 0 || this.queue[i].seq < this.queue[wi].seq)) wi = i;
        if (wi >= 0) this.finish(this.queue.splice(wi, 1)[0], null);
      }
    }
    const j = job;
    const p = new Promise<AudioBuffer | null>((res) => { j.waiters.push(res); });
    this.pump();
    return p;
  }

  /** Drop queued speculative work at or below `minPrio` (a new chapter, a skipped scene). */
  dropQueued(minPrio: number): void {
    for (let i = this.queue.length - 1; i >= 0; i--) {
      if (this.queue[i].prio >= minPrio) this.finish(this.queue.splice(i, 1)[0], null);
    }
  }

  /** Expected seconds for a line before its audio exists. */
  estimate(who: NeuralKey, mood: Mood, words: number): number {
    const pace = this.paceFor(who, mood) * NEURAL_CAST[who].pitch * DELIVERY[mood].pitch;
    return words / (2.55 * pace) + 0.35;
  }

  // ── Playback ──────────────────────────────────────────────────────────────
  play(buffer: AudioBuffer, opts: PlayOpts, offset = 0): number {
    this.stop(false);
    const bus = soundManager.getVoiceInput();
    if (!bus) { opts.onEnd(); return 0; }
    soundManager.resumeContext();
    const ctx = bus.ctx;
    const c = NEURAL_CAST[opts.who], d = DELIVERY[opts.mood];
    const rate = c.pitch * d.pitch;
    const nodes: AudioNode[] = [];
    const osc: OscillatorNode[] = [];
    const src = ctx.createBufferSource();
    src.buffer = buffer;
    src.playbackRate.value = rate;
    let head: AudioNode = src;
    const link = (n: AudioNode) => { head.connect(n); head = n; nodes.push(n); };

    // Grit: a soft saturator (anger, urgency, ARK's edge).
    if (d.grit > 0.01) {
      const ws = ctx.createWaveShaper();
      ws.curve = gritCurve(d.grit);
      ws.oversample = '2x';
      link(ws);
    }
    // Breath and strain: a softened top end + an amplitude tremor.
    if (d.tremor > 0.01) {
      const lp = ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.value = 16000 * Math.pow(3600 / 16000, d.tremor);
      link(lp);
      const trem = ctx.createGain();
      trem.gain.value = 1 - d.tremor * 0.22;
      const lfo = ctx.createOscillator();
      lfo.frequency.value = 5.2 + d.tremor * 3;
      const depth = ctx.createGain();
      depth.gain.value = d.tremor * 0.22;
      lfo.connect(depth).connect(trem.gain);
      lfo.start();
      osc.push(lfo);
      nodes.push(depth);
      link(trem);
    }
    // ARK: ring-modulated, with a short metallic comb.
    if (opts.who === 'ark') {
      const dry = ctx.createGain();
      dry.gain.value = 0.55;
      const ring = ctx.createGain();
      ring.gain.value = 0;
      const carrier = ctx.createOscillator();
      carrier.frequency.value = 56;
      carrier.connect(ring.gain);
      carrier.start();
      osc.push(carrier);
      const mix = ctx.createGain();
      head.connect(dry).connect(mix);
      head.connect(ring).connect(mix);
      nodes.push(dry, ring);
      const comb = ctx.createDelay(0.1);
      comb.delayTime.value = 0.011;
      const fb = ctx.createGain();
      fb.gain.value = 0.42;
      mix.connect(comb).connect(fb).connect(comb);
      const wet = ctx.createGain();
      wet.gain.value = 0.5;
      comb.connect(wet);
      const sum = ctx.createGain();
      mix.connect(sum);
      wet.connect(sum);
      nodes.push(mix, comb, fb, wet);
      head = sum;
      nodes.push(sum);
    }
    // The radio handset: band-limited, a little pushed.
    if (opts.remote) {
      const hp = ctx.createBiquadFilter();
      hp.type = 'highpass';
      hp.frequency.value = 340;
      link(hp);
      const lp = ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.value = 3400;
      link(lp);
      const pk = ctx.createBiquadFilter();
      pk.type = 'peaking';
      pk.frequency.value = 1700;
      pk.gain.value = 5;
      pk.Q.value = 0.9;
      link(pk);
    }
    const out = ctx.createGain();
    out.gain.value = Math.max(0, Math.min(1.6, opts.volume * c.gain * d.gain * (opts.remote ? 1.1 : 1)));
    link(out);
    out.connect(bus.input);
    if (opts.inWorld && bus.reverb) {
      const send = ctx.createGain();
      send.gain.value = 0.12;
      out.connect(send).connect(bus.reverb);
      nodes.push(send);
    }
    const p: Playing = { src, nodes, osc, buffer, opts, startedAt: ctx.currentTime, offset, rate, ended: false };
    src.onended = () => {
      if (p.ended) return;
      p.ended = true;
      this.teardown(p);
      if (this.playing === p) this.playing = null;
      opts.onEnd();
    };
    this.playing = p;
    src.start(ctx.currentTime + 0.02, offset);
    return (buffer.duration - offset) / rate;
  }

  /** Stop the current line (`notify` = run its end callback). */
  stop(notify = true): void {
    this.paused = null;
    const p = this.playing;
    if (!p) return;
    this.playing = null;
    p.ended = true;
    try { p.src.stop(); } catch { /* already stopped */ }
    this.teardown(p);
    if (notify) p.opts.onEnd();
  }

  pause(): void {
    const p = this.playing;
    if (!p) return;
    const bus = soundManager.getVoiceInput();
    const elapsed = bus ? (bus.ctx.currentTime - p.startedAt) * p.rate : 0;
    this.playing = null;
    p.ended = true;
    try { p.src.stop(); } catch { /* already stopped */ }
    this.teardown(p);
    this.paused = { buffer: p.buffer, opts: p.opts, offset: Math.min(p.buffer.duration, p.offset + Math.max(0, elapsed)) };
  }

  resume(): void {
    const q = this.paused;
    this.paused = null;
    if (!q) return;
    if (q.offset >= q.buffer.duration - 0.05) { q.opts.onEnd(); return; }
    this.play(q.buffer, q.opts, q.offset);
  }

  get speaking(): boolean { return this.playing !== null || this.paused !== null; }

  private teardown(p: Playing): void {
    for (const o of p.osc) { try { o.stop(); } catch { /* fine */ } o.disconnect(); }
    p.src.disconnect();
    for (const n of p.nodes) n.disconnect();
  }
}

const _curves = new Map<number, Float32Array<ArrayBuffer>>();
function gritCurve(amount: number): Float32Array<ArrayBuffer> {
  const q = Math.round(amount * 20) / 20;
  let c = _curves.get(q);
  if (c) return c;
  const n = 1024;
  c = new Float32Array(new ArrayBuffer(n * 4));
  const k = 1 + q * 6;
  for (let i = 0; i < n; i++) {
    const x = (i / (n - 1)) * 2 - 1;
    c[i] = Math.tanh(x * k) / Math.tanh(k);
  }
  _curves.set(q, c);
  return c;
}

export const neuralVoice = new NeuralVoice();

if (import.meta.env.DEV && typeof window !== 'undefined') {
  (window as unknown as { __neural?: NeuralVoice }).__neural = neuralVoice;
}
