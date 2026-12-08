/**
 * VOICE KEYS — the pure part of the neural voice-over, shared by the game and
 * the offline bake tool (scripts/voice-bake.mjs).
 *
 * A spoken line is identified by WHO says it (their Kokoro voice), HOW FAST
 * (cast pace × mood pace) and the exact words after `speakable()`. The bake
 * tool renders every scripted line under that key ahead of time; at runtime
 * the same key finds the baked file, so both sides MUST build it here and
 * nowhere else — any drift and a baked line silently falls back to live
 * synthesis.
 */
import { DELIVERY, type Mood } from './storyMood';

export type NeuralKey =
  | 'ranger' | 'scout' | 'heavy' | 'operative' | 'pyro' | 'medic' | 'engineer' | 'phantom' | 'narrator' | 'ark';

export interface NeuralCasting {
  /** Kokoro voice id. */
  voice: string;
  /** Human label for the settings readout. */
  label: string;
  speed: number;
  pitch: number;
  gain: number;
}

/**
 * The neural cast — one dedicated voice per speaker, chosen from Kokoro's
 * 28 English voices to match each bio (see storyVoice.ts for the briefs):
 * RIDGE level and grounded, SWIFT bright and quick, ANVIL the deepest, SABLE
 * crisp and cool, CINDER rough-edged, VOS warm, SPROCKET quick and light,
 * WREN soft and close to the mic, the narrator measured, ARK a machine.
 * Changing a voice or speed re-keys that speaker's lines: re-run the bake.
 */
export const NEURAL_CAST: Record<NeuralKey, NeuralCasting> = {
  ranger:    { voice: 'am_michael', label: 'Michael', speed: 0.95, pitch: 0.97, gain: 1 },
  scout:     { voice: 'af_bella', label: 'Bella', speed: 1.1, pitch: 1.03, gain: 1 },
  heavy:     { voice: 'am_fenrir', label: 'Fenrir', speed: 0.9, pitch: 0.92, gain: 1.05 },
  operative: { voice: 'bf_emma', label: 'Emma', speed: 1.0, pitch: 1.0, gain: 1 },
  pyro:      { voice: 'am_puck', label: 'Puck', speed: 1.07, pitch: 0.99, gain: 1 },
  medic:     { voice: 'af_heart', label: 'Heart', speed: 0.95, pitch: 1.0, gain: 1 },
  engineer:  { voice: 'bm_george', label: 'George', speed: 1.07, pitch: 1.04, gain: 1 },
  phantom:   { voice: 'af_nicole', label: 'Nicole', speed: 0.9, pitch: 1.0, gain: 1.05 },
  narrator:  { voice: 'bf_isabella', label: 'Isabella', speed: 0.92, pitch: 0.99, gain: 0.95 },
  ark:       { voice: 'am_onyx', label: 'Onyx', speed: 0.88, pitch: 0.9, gain: 1 },
};

export const NEURAL_KEYS = Object.keys(NEURAL_CAST) as NeuralKey[];

/**
 * Kokoro pace for a line. Pitch is applied on playback (playbackRate), which
 * also speeds the audio up — compensated here so the heard pace is right.
 */
export function paceFor(who: NeuralKey, mood: Mood): number {
  const c = NEURAL_CAST[who], d = DELIVERY[mood];
  return Math.max(0.6, Math.min(1.5, (c.speed * d.speed) / (c.pitch * d.pitch)));
}

/** The synthesis identity of a line (`text` already through `speakable`). */
export function voiceKey(who: NeuralKey, mood: Mood, text: string): string {
  return `${NEURAL_CAST[who].voice}|${paceFor(who, mood).toFixed(3)}|${text}`;
}

/**
 * Baked-audio generation. Bump when the bake's model/precision/encoding
 * changes so every file gets a new name (they're cached as immutable).
 */
export const BAKE_GEN = 'k82m-v1.0-fp32-mp3';

/** File id of a baked line: 64-bit FNV-1a (two lanes) of generation + key, hex. */
export function bakeId(key: string): string {
  const s = `${BAKE_GEN}|${key}`;
  let a = 0x811c9dc5, b = 0x01000193 ^ 0x5bd1e995;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    a = Math.imul(a ^ c, 0x01000193);
    b = Math.imul(b ^ c, 0x01000193) ^ (b >>> 13);
  }
  return (a >>> 0).toString(16).padStart(8, '0') + (b >>> 0).toString(16).padStart(8, '0');
}

/** Acronyms that stay spelled out; every other ALL-CAPS word is read as a word. */
const ACRONYMS = new Set(['EMP', 'TNT', 'GPS', 'HQ', 'OK', 'ID', 'SMG', 'RPG', 'AI', 'UV', 'SOS', 'IR', 'HP', 'KM']);

/** Turn a subtitle into something a speech engine reads naturally. */
export function speakable(text: string): string {
  return text
    .replace(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/gu, '')
    .replace(/\u{FE0F}/gu, '')
    .replace(/ARK:\/\//g, 'Ark')
    .replace(/ARK-0?(\d+)/g, 'Ark oh $1')
    .replace(/\bVOS\b/g, 'Voss')
    .replace(/\b0(\d{3})\b/g, (_m, d: string) => `zero ${d.split('').join(' ')}`)
    .replace(/\b[A-Z][A-Z'’]+\b/g, (w) => (ACRONYMS.has(w) ? w : w[0] + w.slice(1).toLowerCase()))
    .replace(/[—–]/g, ', ')
    .replace(/…/g, '...')
    .replace(/[’‘]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * The span of a line worth keeping: Kokoro pads both ends with near-silence,
 * which would delay the line and the reply. Keeps a short breath either side.
 * Same treatment for baked and live audio, so they sit together seamlessly.
 */
export function trimSpan(pcm: Float32Array, rate: number): [number, number] {
  const floor = 0.004;
  let a = 0, b = pcm.length;
  while (a < b && Math.abs(pcm[a]) < floor) a++;
  while (b > a + rate * 0.2 && Math.abs(pcm[b - 1]) < floor) b--;
  return [Math.max(0, a - Math.floor(rate * 0.03)), Math.min(pcm.length, b + Math.floor(rate * 0.06))];
}

/** Gain that evens out loudness across voices: peak to about −1 dBFS, at most +8 dB. */
export function levelGain(pcm: Float32Array): number {
  let peak = 0;
  for (let i = 0; i < pcm.length; i++) { const v = Math.abs(pcm[i]); if (v > peak) peak = v; }
  return peak > 1e-4 ? Math.min(2.5, 0.89 / peak) : 1;
}
