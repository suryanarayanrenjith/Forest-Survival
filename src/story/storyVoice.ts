/**
 * STORY VOICE-OVER — every speaker in the campaign has their own voice.
 *
 * Built on the browser's SpeechSynthesis: the voices come from the player's
 * own device (no audio files, no server, nothing stored), so a story line is
 * spoken the moment it is shown. Each of the eight Wardens, ARK-07 and the
 * narrator gets a CASTING PROFILE — the timbre, accent, pitch and pace that
 * fit who they are — and the casting director below picks the best installed
 * voice for each, spreading the cast across as many distinct voices as the
 * device has. On a machine with only two or three voices the profiles still
 * keep everyone apart through pitch and pace (ANVIL's slow bass, SWIFT's quick
 * bright delivery, ARK's flattened machine drone).
 *
 * `device` (default) uses only voices installed locally; `enhanced` also lets
 * the browser's natural/online voices in when it offers them.
 *
 * The StoryDirector asks how long a line will take (`speak` returns seconds)
 * and keeps the subtitle up until the voice finishes (`busy`).
 */
import type { ClassId } from '../utils/CharacterModels';

export type VoiceKey = ClassId | 'ark' | 'narrator';
export type VoiceSource = 'device' | 'enhanced';

interface Profile {
  /** Timbre we cast for: m / f, or x = whoever fits best. */
  sex: 'm' | 'f' | 'x';
  /** Accents, best first (BCP-47 prefixes). */
  accents: string[];
  pitch: number;
  rate: number;
  /** Relative loudness (WREN speaks softly). */
  gain: number;
}

/**
 * The casting sheet — read from each Warden's bio:
 *   RIDGE  says little, charges first     → low, level, unhurried
 *   SWIFT  talks faster than she runs     → bright and quick
 *   ANVIL  shield, ammo and bad jokes     → the deepest, slowest voice
 *   SABLE  tells you less than she knows  → cool, measured
 *   CINDER born in the Wasteland, angry   → clipped and fast
 *   VOS    keeps everyone breathing       → calm bedside pace
 *   SPROCKET built the Mule from wrecks   → light, eager, quick
 *   WREN   no surname, no records         → soft, slow, airy
 *   ARK    a satellite grading a test     → flattened machine drone
 */
const PROFILES: Record<VoiceKey, Profile> = {
  ranger:    { sex: 'm', accents: ['en-us', 'en-ca', 'en-gb'], pitch: 0.8, rate: 0.95, gain: 1 },
  scout:     { sex: 'f', accents: ['en-ng', 'en-ke', 'en-za', 'en-gb', 'en-us'], pitch: 1.2, rate: 1.14, gain: 1 },
  heavy:     { sex: 'm', accents: ['en-gb', 'en-au', 'en-ie', 'en-us'], pitch: 0.58, rate: 0.9, gain: 1 },
  operative: { sex: 'f', accents: ['en-us', 'en-ca', 'en-au'], pitch: 0.9, rate: 1.0, gain: 1 },
  pyro:      { sex: 'm', accents: ['en-au', 'en-za', 'en-nz', 'en-us'], pitch: 0.96, rate: 1.1, gain: 1 },
  medic:     { sex: 'f', accents: ['en-gb', 'en-ie', 'en-za', 'en-au'], pitch: 1.04, rate: 0.93, gain: 1 },
  engineer:  { sex: 'm', accents: ['en-us', 'en-in', 'en-ca'], pitch: 1.14, rate: 1.06, gain: 1 },
  phantom:   { sex: 'x', accents: ['en-ie', 'en-gb', 'en-au', 'en-us'], pitch: 1.26, rate: 0.86, gain: 0.85 },
  narrator:  { sex: 'f', accents: ['en-gb', 'en-au', 'en-us'], pitch: 0.9, rate: 0.9, gain: 0.95 },
  ark:       { sex: 'm', accents: ['en-us', 'en-gb'], pitch: 0.12, rate: 0.88, gain: 1 },
};

/** Cast the most-heard voices first so they get the best matches. */
const CAST_ORDER: VoiceKey[] = ['ranger', 'operative', 'scout', 'engineer', 'pyro', 'heavy', 'medic', 'phantom', 'narrator', 'ark'];

const FEMALE = /zira|hazel|susan|heera|catherine|linda|aria|jenny|michelle|ana\b|libby|sonia|maisie|natasha|clara|emily|molly|leah|ezinne|asilia|neerja|rosa|luna|sara|ava\b|emma|samantha|karen|moira|tessa|fiona|victoria|kate|serena|allison|veena|nicky|joelle|zoe|jane|elizabeth|amy|salli|kimberly|ivy|joanna|kendra|nancy|female|woman|uk english female|us english$/i;
const MALE = /david|mark|george|ravi|james|richard|sean|guy|davis|tony|jason|eric|christopher|roger|steffan|andrew|brian|ryan|thomas|alfie|elliot|ethan|noah|oliver|william|abeo|prabhat|connor|mitchell|chilemba|liam|luke|daniel|alex\b|fred|tom\b|aaron|arthur|rishi|gordon|lee\b|malcolm|ralph|albert|bruce|junior|male|man\b/i;
const NATURAL = /natural|neural|online|enhanced|premium|google/i;

const sexOf = (v: SpeechSynthesisVoice): 'm' | 'f' | 'x' => (FEMALE.test(v.name) ? 'f' : MALE.test(v.name) ? 'm' : 'x');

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

interface Casting { voice: SpeechSynthesisVoice | null; pitch: number; rate: number; gain: number }

class StoryVoice {
  private readonly synth: SpeechSynthesis | null =
    typeof window !== 'undefined' && 'speechSynthesis' in window ? window.speechSynthesis : null;
  private casting = new Map<VoiceKey, Casting>();
  private castFor = '';
  private volume = 0.85;
  private source: VoiceSource = 'device';
  private cur: SpeechSynthesisUtterance | null = null;
  private curKey = -1;
  private active = false;
  private pending: ReturnType<typeof setTimeout> | null = null;
  private listening = false;
  private onSpeaking: ((on: boolean) => void) | null = null;

  get supported(): boolean { return this.synth !== null; }
  get enabled(): boolean { return this.synth !== null && this.volume > 0.001; }

  /** Volume 0–1 (0 = voice-over off) and which voices may be cast. */
  configure(volume: number, source: VoiceSource): void {
    this.volume = Math.max(0, Math.min(1, volume));
    if (source !== this.source) { this.source = source; this.castFor = ''; }
    if (!this.enabled) this.stop();
  }

  /** Music ducking etc. — told when speech starts / ends. */
  setSpeakingListener(fn: ((on: boolean) => void) | null): void { this.onSpeaking = fn; }

  /**
   * iOS / some Android browsers only allow speech after a speak() inside a
   * user gesture. Call from the click that starts the story.
   */
  prime(): void {
    if (!this.synth) return;
    this.ensureCast();
    try {
      const u = new SpeechSynthesisUtterance(' ');
      u.volume = 0;
      this.synth.speak(u);
    } catch { /* no speech on this device */ }
  }

  /** Expected seconds for `text` in `who`'s voice (0 when voice-over is off). */
  estimate(who: VoiceKey, text: string): number {
    if (!this.enabled) return 0;
    const c = this.cast(who);
    const words = speakable(text).split(' ').filter(Boolean).length;
    return words / (2.6 * c.rate) + 0.35;
  }

  /**
   * Speak a line (cuts off whatever was being said). Returns the expected
   * length in seconds, 0 when silent. `key` lets the director ask `busy(key)`.
   */
  speak(key: number, who: VoiceKey, text: string, opts?: { urgent?: boolean }): number {
    if (!this.enabled || !this.synth) return 0;
    const said = speakable(text);
    if (!said) return 0;
    const c = this.cast(who);
    const rate = c.rate * (opts?.urgent ? 1.1 : 1);
    const u = new SpeechSynthesisUtterance(said);
    if (c.voice) { u.voice = c.voice; u.lang = c.voice.lang; } else u.lang = 'en-US';
    u.pitch = Math.max(0, Math.min(2, c.pitch));
    u.rate = Math.max(0.5, Math.min(2, rate));
    u.volume = Math.max(0, Math.min(1, this.volume * c.gain));
    const done = () => {
      if (this.cur !== u) return;
      this.active = false;
      this.onSpeaking?.(false);
    };
    u.onend = done;
    u.onerror = done;
    const wasBusy = this.active || this.synth.speaking || this.synth.pending;
    this.clearPending();
    if (wasBusy) this.synth.cancel();
    this.cur = u; // held so the engine can't garbage-collect it mid-line (Chrome)
    this.curKey = key;
    this.active = true;
    this.onSpeaking?.(true);
    // Chrome can swallow a speak() issued in the same tick as cancel().
    if (wasBusy) {
      this.pending = setTimeout(() => {
        this.pending = null;
        if (this.cur === u) this.trySpeak(u);
      }, 40);
    } else {
      this.trySpeak(u);
    }
    return said.split(' ').length / (2.6 * rate) + 0.35;
  }

  /** True while line `key` is still being spoken. */
  busy(key: number): boolean {
    return this.active && this.curKey === key;
  }

  stop(): void {
    this.clearPending();
    const was = this.active;
    this.cur = null;
    this.curKey = -1;
    this.active = false;
    if (this.synth && (this.synth.speaking || this.synth.pending)) this.synth.cancel();
    if (was) this.onSpeaking?.(false);
  }

  pause(): void {
    if (!this.synth || !this.active) return;
    // Online voices can't pause reliably — cut them; the line stays on screen.
    if (this.cur?.voice && !this.cur.voice.localService) { this.stop(); return; }
    this.synth.pause();
  }

  resume(): void {
    if (this.synth?.paused) this.synth.resume();
  }

  /** How many different voices the cast of ten is spread across for `source`. */
  distinctVoices(source: VoiceSource = this.source): number {
    if (!this.synth) return 0;
    const seen = new Set<string>();
    for (const c of castVoices(this.synth.getVoices(), source).values()) seen.add(c.voice?.name ?? '');
    return seen.size;
  }

  /** True when the browser offers natural/online voices the `enhanced` setting could use. */
  hasNaturalVoices(): boolean {
    return !!this.synth?.getVoices().some((v) => /^en([-_]|$)/i.test(v.lang) && !v.localService);
  }

  /** Who got which voice (dev harness + diagnostics). */
  castSheet(): { who: VoiceKey; voice: string; lang: string; local: boolean; pitch: number; rate: number }[] {
    return CAST_ORDER.map((who) => {
      const c = this.cast(who);
      return { who, voice: c.voice?.name ?? '(default)', lang: c.voice?.lang ?? '', local: c.voice?.localService ?? true, pitch: +c.pitch.toFixed(2), rate: +c.rate.toFixed(2) };
    });
  }

  /** The voice a speaker was cast with (for the settings / dossier readout). */
  voiceName(who: VoiceKey): string {
    const v = this.cast(who).voice;
    if (!v) return 'System voice';
    return v.name.replace(/^(Microsoft|Google|Apple)\s+/i, '').replace(/\s*\(.*\)\s*$/, '').replace(/\s+-\s+.*$/, '');
  }

  private trySpeak(u: SpeechSynthesisUtterance): void {
    try {
      if (this.synth?.paused) this.synth.resume();
      this.synth?.speak(u);
    } catch {
      this.active = false;
      this.onSpeaking?.(false);
    }
  }

  private clearPending(): void {
    if (this.pending) { clearTimeout(this.pending); this.pending = null; }
  }

  private cast(who: VoiceKey): Casting {
    this.ensureCast();
    return this.casting.get(who) ?? this.casting.get('narrator') ?? { voice: null, pitch: 1, rate: 1, gain: 1 };
  }

  /** (Re)cast when the installed voice list or the source setting changed. */
  private ensureCast(): void {
    if (!this.synth) return;
    if (!this.listening) {
      this.listening = true;
      // Chrome fills the list asynchronously.
      this.synth.addEventListener?.('voiceschanged', () => { this.castFor = ''; });
    }
    const all = this.synth.getVoices();
    const sig = `${this.source}|${all.length}`;
    if (sig === this.castFor && this.casting.size > 0) return;
    this.castFor = sig;
    this.casting = castVoices(all, this.source);
  }
}

/** The casting director: best-fitting distinct voice per speaker. */
function castVoices(all: SpeechSynthesisVoice[], source: VoiceSource): Map<VoiceKey, Casting> {
  const english = all.filter((v) => /^en([-_]|$)/i.test(v.lang));
  let pool = english.filter((v) => v.localService);
  if (source === 'enhanced') pool = english;
  if (pool.length === 0) pool = english.length ? english : all;
  const uses = new Map<SpeechSynthesisVoice, number>();
  const out = new Map<VoiceKey, Casting>();
  for (const key of CAST_ORDER) {
    const p = PROFILES[key];
    let best: SpeechSynthesisVoice | null = null;
    let bestScore = -Infinity;
    for (const v of pool) {
      const lang = v.lang.toLowerCase().replace('_', '-');
      const sx = sexOf(v);
      let s = 0;
      if (p.sex !== 'x') s += sx === p.sex ? 6 : sx === 'x' ? 1.5 : -6;
      const ai = p.accents.findIndex((a) => lang.startsWith(a));
      s += ai >= 0 ? 4 - ai * 0.7 : 0;
      if (source === 'enhanced' && NATURAL.test(v.name)) s += 3;
      if (v.localService) s += 0.5;
      s -= (uses.get(v) ?? 0) * 4.5;
      // ARK sounds like a machine on any voice — let it share rather than steal.
      if (key === 'ark') s += (uses.get(v) ?? 0) * 3;
      if (v.default) s += 0.2;
      if (s > bestScore) { bestScore = s; best = v; }
    }
    if (best) uses.set(best, (uses.get(best) ?? 0) + 1);
    // Cast against type (only a male voice installed for SWIFT, say): nudge
    // the pitch toward the profile so she still doesn't sound like RIDGE.
    let pitch = p.pitch;
    const got = best ? sexOf(best) : 'x';
    if (p.sex === 'f' && got === 'm') pitch += 0.32;
    if (p.sex === 'm' && got === 'f') pitch -= 0.28;
    // A shared voice: spread the speakers sharing it further apart.
    const shared = best ? (uses.get(best) ?? 1) - 1 : 0;
    const spread = key === 'ark' ? 0 : shared * 0.05 * (shared % 2 ? 1 : -1);
    out.set(key, { voice: best, pitch: pitch + spread, rate: p.rate + spread * 0.6, gain: p.gain });
  }
  return out;
}

export const storyVoice = new StoryVoice();

if (import.meta.env.DEV && typeof window !== 'undefined') {
  (window as unknown as { __voice?: StoryVoice }).__voice = storyVoice;
}
