/**
 * STORY SOUND BANK — synthesized at first use (no audio files), registered on
 * the shared SoundManager so they ride the same master bus, volume, slow-mo
 * muffle and mute as everything else.
 */
import { soundManager } from '../utils/SoundManager';

type Gen = (ctx: AudioContext, sr: number) => AudioBuffer;

function render(ctx: AudioContext, sr: number, seconds: number, fn: (t: number, i: number) => number, peak = 0.9): AudioBuffer {
  const len = Math.max(1, Math.floor(sr * seconds));
  const buf = ctx.createBuffer(1, len, sr);
  const d = buf.getChannelData(0);
  let max = 0;
  for (let i = 0; i < len; i++) {
    const v = fn(i / sr, i);
    d[i] = v;
    const a = Math.abs(v);
    if (a > max) max = a;
  }
  if (max > 0) { const k = peak / max; for (let i = 0; i < len; i++) d[i] *= k; }
  return buf;
}

const env = (t: number, a: number, r: number, len: number) =>
  t < a ? t / a : t > len - r ? Math.max(0, (len - t) / r) : 1;

/** Loopable engine: firing pulses on a low harmonic stack, exhaust noise. */
const engine: Gen = (ctx, sr) => {
  const seconds = 1.2;
  const len = Math.floor(sr * seconds);
  const buf = ctx.createBuffer(1, len, sr);
  const d = buf.getChannelData(0);
  const f = 41.6667; // 50 cycles in 1.2 s → seamless loop
  let lp = 0;
  let max = 0;
  for (let i = 0; i < len; i++) {
    const t = i / sr;
    const ph = 2 * Math.PI * f * t;
    // A 4-stroke "chug": pulse train shaped by harmonics.
    const pulse = Math.pow(Math.max(0, Math.sin(ph)), 6) * 1.4;
    const body = Math.sin(ph) * 0.55 + Math.sin(ph * 2) * 0.35 + Math.sin(ph * 3 + 0.4) * 0.2 + Math.sin(ph * 0.5) * 0.4;
    lp += ((Math.random() * 2 - 1) - lp) * 0.08;
    const v = body * 0.6 + pulse * 0.5 + lp * 0.35 * (0.5 + pulse);
    d[i] = v;
    if (Math.abs(v) > max) max = Math.abs(v);
  }
  for (let i = 0; i < len; i++) d[i] *= 0.85 / max;
  return buf;
};

const start: Gen = (ctx, sr) => render(ctx, sr, 1.6, (t) => {
  // Starter motor whine, a couple of coughs, then it catches.
  const crank = t < 0.75 ? Math.sin(2 * Math.PI * (14 + t * 10) * t) * Math.pow(Math.max(0, Math.sin(2 * Math.PI * 9 * t)), 3) : 0;
  const catchK = t > 0.7 ? Math.min(1, (t - 0.7) / 0.12) * Math.exp(-(t - 0.95) * 1.2) : 0;
  const f = 38 + Math.max(0, 1 - Math.abs(t - 1.0) * 2) * 30;
  const run = Math.sin(2 * Math.PI * f * t) * 0.6 + Math.pow(Math.max(0, Math.sin(2 * Math.PI * f * t)), 6);
  return crank * 0.8 + run * catchK + (Math.random() * 2 - 1) * 0.12 * catchK;
});

const impact: Gen = (ctx, sr) => {
  let lp = 0;
  return render(ctx, sr, 0.7, (t) => {
    lp += ((Math.random() * 2 - 1) - lp) * 0.25;
    const thud = Math.sin(2 * Math.PI * (70 - t * 50) * t) * Math.exp(-t * 9);
    const crunch = lp * Math.exp(-t * 7);
    const ring = Math.sin(2 * Math.PI * 410 * t) * Math.exp(-t * 6) * 0.25;
    return thud * 1.1 + crunch * 0.8 + ring;
  });
};

const horn: Gen = (ctx, sr) => render(ctx, sr, 0.7, (t) => {
  const e = env(t, 0.02, 0.08, 0.7);
  const tone = (f: number) => Math.sign(Math.sin(2 * Math.PI * f * t)) * 0.4 + Math.sin(2 * Math.PI * f * t) * 0.6;
  return e * (tone(392) + tone(494) * 0.8) * 0.5;
}, 0.7);

const radioIn: Gen = (ctx, sr) => {
  let hp = 0, prev = 0;
  return render(ctx, sr, 0.22, (t) => {
    const n = Math.random() * 2 - 1;
    hp = 0.85 * (hp + n - prev);
    prev = n;
    const squelch = hp * Math.exp(-t * 26) * 0.9;
    const beep = t > 0.06 && t < 0.15 ? Math.sin(2 * Math.PI * 1380 * t) * 0.35 : 0;
    return squelch + beep;
  }, 0.55);
};

const arkVoice: Gen = (ctx, sr) => render(ctx, sr, 0.45, (t) => {
  // Digital stutter: a low square chopped into a bit-crushed burst.
  const gate = Math.floor(t * 40) % 3 !== 1 ? 1 : 0.2;
  const sq = Math.sign(Math.sin(2 * Math.PI * 110 * t)) * 0.5 + Math.sign(Math.sin(2 * Math.PI * 165 * t)) * 0.3;
  const crushed = Math.round(sq * 4) / 4;
  return crushed * gate * env(t, 0.005, 0.12, 0.45);
}, 0.5);

/** Loopable radio static: band-limited hiss with a slow crackle (under far-away voices). */
const radioHiss: Gen = (ctx, sr) => {
  let lp = 0, hp = 0, prev = 0;
  const seconds = 2;
  return render(ctx, sr, seconds, (t) => {
    const n = Math.random() * 2 - 1;
    hp = 0.92 * (hp + n - prev);
    prev = n;
    lp += (hp - lp) * 0.35;
    // Seamless loop: crackle density follows a whole number of cycles.
    const crackle = Math.random() < 0.0009 * (1 + Math.sin(2 * Math.PI * t / seconds)) ? (Math.random() * 2 - 1) * 3 : 0;
    return lp * (0.75 + 0.25 * Math.sin(2 * Math.PI * 3 * t / seconds)) + crackle;
  }, 0.5);
};

/** Key-up at the end of a radio call: a short squelch tail and a click. */
const radioOut: Gen = (ctx, sr) => {
  let hp = 0, prev = 0;
  return render(ctx, sr, 0.16, (t) => {
    const n = Math.random() * 2 - 1;
    hp = 0.8 * (hp + n - prev);
    prev = n;
    const tail = hp * (t < 0.1 ? 1 : Math.exp(-(t - 0.1) * 60)) * 0.6;
    const click = t > 0.1 ? Math.sin(2 * Math.PI * 900 * (t - 0.1)) * Math.exp(-(t - 0.1) * 140) : 0;
    return tail + click;
  }, 0.45);
};

const titleSwell: Gen = (ctx, sr) => {
  let lp = 0;
  return render(ctx, sr, 3.2, (t) => {
    lp += ((Math.random() * 2 - 1) - lp) * 0.02;
    const rise = Math.min(1, t / 0.4) * Math.exp(-Math.max(0, t - 0.4) * 1.1);
    const boom = Math.sin(2 * Math.PI * (46 - t * 6) * t) * Math.exp(-t * 1.6);
    const pad = (Math.sin(2 * Math.PI * 110 * t) + Math.sin(2 * Math.PI * 164.8 * t) * 0.7 + Math.sin(2 * Math.PI * 220.5 * t) * 0.4) * 0.25 * rise;
    return boom * 1.2 + pad + lp * 1.6 * rise;
  });
};

const chime = (notes: number[], spacing: number, len: number): Gen => (ctx, sr) => render(ctx, sr, len, (t) => {
  let v = 0;
  for (let k = 0; k < notes.length; k++) {
    const t0 = k * spacing;
    if (t < t0) continue;
    const tt = t - t0;
    v += (Math.sin(2 * Math.PI * notes[k] * tt) + Math.sin(2 * Math.PI * notes[k] * 2 * tt) * 0.25) * Math.exp(-tt * 5) * (tt < 0.005 ? tt / 0.005 : 1);
  }
  return v;
}, 0.6);

const choicePulse: Gen = (ctx, sr) => render(ctx, sr, 1.1, (t) => {
  const e = Math.exp(-t * 3);
  return (Math.sin(2 * Math.PI * 55 * t) * 0.9 + Math.sin(2 * Math.PI * 82.5 * t) * 0.4) * e;
}, 0.7);

/** Door latch popping, then a short dry hinge creak as it swings. */
const doorOpen: Gen = (ctx, sr) => {
  let lp = 0;
  return render(ctx, sr, 0.5, (t) => {
    // Latch: a sharp double click (pawl, then the catch releasing).
    const click = (t0: number, f: number) => (t >= t0 ? Math.sin(2 * Math.PI * f * (t - t0)) * Math.exp(-(t - t0) * 160) : 0);
    const latch = click(0, 2300) * 0.8 + click(0.018, 1500) * 0.6;
    // Hinge: stick-slip friction — a buzzy tone sliding down with rough grain.
    lp += ((Math.random() * 2 - 1) - lp) * 0.3;
    const ht = t - 0.06;
    const hinge = ht > 0 && ht < 0.34
      ? Math.sign(Math.sin(2 * Math.PI * (520 - ht * 420) * ht)) * (0.5 + lp * 0.5) * Math.sin(Math.PI * ht / 0.34) * 0.22
      : 0;
    // The panel's own hollow knock as it frees.
    const knock = Math.sin(2 * Math.PI * 210 * t) * Math.exp(-t * 30) * 0.35;
    return latch + hinge + knock;
  }, 0.7);
};

/** Sheet-steel door slamming on its striker: thud, panel ring, latch snap. */
const doorShut: Gen = (ctx, sr) => {
  let lp = 0;
  return render(ctx, sr, 0.65, (t) => {
    lp += ((Math.random() * 2 - 1) - lp) * 0.2;
    const thud = Math.sin(2 * Math.PI * (92 - t * 60) * t) * Math.exp(-t * 16);
    const panel = (Math.sin(2 * Math.PI * 233 * t) * 0.6 + Math.sin(2 * Math.PI * 611 * t) * 0.35 + Math.sin(2 * Math.PI * 1187 * t) * 0.15) * Math.exp(-t * 11);
    const snap = t > 0.012 ? Math.sin(2 * Math.PI * 1900 * (t - 0.012)) * Math.exp(-(t - 0.012) * 190) * 0.7 : 0;
    const rattle = lp * Math.exp(-t * 24) * 0.6;
    return thud * 1.1 + panel * 0.55 + snap + rattle;
  });
};

const tick: Gen =(ctx, sr) => render(ctx, sr, 0.05, (t) => Math.sin(2 * Math.PI * 1900 * t) * Math.exp(-t * 90), 0.4);

/** A splice's signal spike: a buzzy rising warble — "now!". */
const spike: Gen = (ctx, sr) => render(ctx, sr, 0.32, (t) => {
  const f = 700 + t * 2600;
  const warble = Math.sin(2 * Math.PI * f * t + Math.sin(2 * Math.PI * 38 * t) * 2.2);
  const buzz = Math.sign(Math.sin(2 * Math.PI * (f * 0.5) * t)) * 0.18;
  return (warble * 0.7 + buzz) * Math.min(1, t * 60) * Math.exp(-t * 7);
}, 0.55);

/** A sync landed: an electrical snap, then a clean locked two-tone. */
const syncLock: Gen = (ctx, sr) => {
  let lp = 0;
  return render(ctx, sr, 0.42, (t) => {
    lp += ((Math.random() * 2 - 1) - lp) * 0.55;
    const snap = lp * Math.exp(-t * 70) * 0.9;
    const a = Math.sin(2 * Math.PI * 1174.66 * t) * Math.exp(-t * 9) * (t < 0.07 ? 1 : 0.35);
    const b = t > 0.07 ? Math.sin(2 * Math.PI * 1567.98 * (t - 0.07)) * Math.exp(-(t - 0.07) * 8) : 0;
    return snap + a * 0.5 + b * 0.55;
  }, 0.6);
};

let registered = false;
/** Register the bank once per page. */
export function registerStorySounds(): void {
  if (registered) return;
  registered = true;
  soundManager.registerSynth('jeep_engine', engine);
  soundManager.registerSynth('jeep_start', start);
  soundManager.registerSynth('jeep_impact', impact);
  soundManager.registerSynth('jeep_horn', horn);
  soundManager.registerSynth('jeep_door_open', doorOpen);
  soundManager.registerSynth('jeep_door_shut', doorShut);
  soundManager.registerSynth('radio_in', radioIn);
  soundManager.registerSynth('story_ark', arkVoice);
  soundManager.registerSynth('radio_hiss', radioHiss);
  soundManager.registerSynth('radio_out', radioOut);
  soundManager.registerSynth('story_title', titleSwell);
  soundManager.registerSynth('story_objective', chime([523.25, 659.25], 0.11, 0.7));
  soundManager.registerSynth('story_complete', chime([523.25, 659.25, 783.99], 0.1, 0.9));
  soundManager.registerSynth('story_choice', choicePulse);
  soundManager.registerSynth('story_tick', tick);
  soundManager.registerSynth('story_spike', spike);
  soundManager.registerSynth('story_sync', syncLock);
  soundManager.registerSynth('story_bonus', chime([783.99, 987.77, 1174.66, 1567.98], 0.075, 0.85));
}

/** Every story sound, for SoundManager.prepare() behind the loader. */
export const STORY_SOUNDS = [
  'jeep_engine', 'jeep_start', 'jeep_impact', 'jeep_horn', 'jeep_door_open', 'jeep_door_shut', 'radio_in', 'story_ark',
  'radio_hiss', 'radio_out', 'story_title', 'story_objective', 'story_complete', 'story_choice', 'story_tick',
  'story_spike', 'story_sync', 'story_bonus',
];
