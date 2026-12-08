/**
 * STORY VOICE-OVER — every speaker in the campaign has their own voice.
 *
 * Two engines behind one API:
 *
 *   NEURAL (default on desktop) — Kokoro-82M, an open-weight neural TTS model
 *     running in a worker (neuralVoice.ts). Each of the ten speakers has a
 *     dedicated neural voice; lines are synthesised ahead and played through
 *     Web Audio with per-mood delivery (pace, pitch, tremor, grit, radio
 *     handset, ARK's ring modulator). The 92 MB model downloads once, the
 *     first time the Story menu opens, and is cached by the browser.
 *
 *   SYSTEM — the browser's SpeechSynthesis. Used while the neural model is
 *     still loading, on devices that can't run it (phones), or by choice.
 *     The casting director below picks the best installed voice per speaker
 *     (`device` = local voices only, `enhanced` = natural/online voices too)
 *     and keeps everyone apart through pitch and pace.
 *
 * Every line also carries a MOOD (storyMood.ts) that both engines perform.
 * The StoryDirector asks how long a line will take (`speak` returns seconds)
 * and keeps the subtitle up until the voice finishes (`busy`).
 */
import type { ClassId } from '../utils/CharacterModels';
import { DELIVERY, type Mood } from './storyMood';
import { neuralVoice, NEURAL_CAST, PRIO_NOW, PRIO_NEXT, PRIO_BANK, type NeuralKey } from './neuralVoice';
import { speakable } from './voiceKeys';

export type VoiceKey = ClassId | 'ark' | 'narrator';
export type VoiceSource = 'neural' | 'device' | 'enhanced';

export interface SpeakOpts {
  /** A squad call-out in the heat of a fight (spoken quicker). */
  urgent?: boolean;
  mood?: Mood;
  /** Over the radio from somewhere else (handset filter). */
  remote?: boolean;
  /** Said in person, in the world (a touch of the map's reverb). */
  inWorld?: boolean;
  /**
   * The line's plain reading, when the moment pushed it (a Warden bleeding
   * out turns "Move up." into "Agh — move up."). If that pushed reading isn't
   * baked, the plain one is played with the moment's delivery instead —
   * `usedPlain` then tells the caller to show the plain words.
   */
  plain?: { text: string; mood: Mood };
}

/** How long a baked line may take to arrive before the system voice says it. */
const BAKED_WAIT_MS = 2500;
/** …and a line being synthesised live on this device. */
const LIVE_WAIT_MS = 2000;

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

/** Turn a subtitle into something a speech engine reads naturally (shared with the voice bake). */
export { speakable };

interface Casting { voice: SpeechSynthesisVoice | null; pitch: number; rate: number; gain: number }

class StoryVoice {
  private readonly synth: SpeechSynthesis | null =
    typeof window !== 'undefined' && 'speechSynthesis' in window ? window.speechSynthesis : null;
  private casting = new Map<VoiceKey, Casting>();
  private castFor = '';
  private volume = 0.85;
  private source: VoiceSource = 'neural';
  private cur: SpeechSynthesisUtterance | null = null;
  /** The line the neural engine is synthesising / playing (-1 = none). */
  private neuralKey = -1;
  private neuralTimer: ReturnType<typeof setTimeout> | null = null;
  /** The game is paused: a neural line that finishes synthesising waits here. */
  private paused = false;
  private held: { buf: AudioBuffer; opts: Parameters<typeof neuralVoice.play>[1] } | null = null;
  private curKey = -1;
  private active = false;
  private pending: ReturnType<typeof setTimeout> | null = null;
  private listening = false;
  private onSpeaking: ((on: boolean) => void) | null = null;

  get supported(): boolean { return this.synth !== null || neuralVoice.supported; }
  get enabled(): boolean { return this.supported && this.volume > 0.001; }

  /** Volume 0–1 (0 = voice-over off) and which engine / voices to use. */
  configure(volume: number, source: VoiceSource): void {
    this.volume = Math.max(0, Math.min(1, volume));
    if (source !== this.source) {
      this.source = source;
      this.castFor = '';
      // The model is fetched lazily (Story menu / first line) — but if it is
      // already loading or loaded, there's nothing to wait for.
    }
    if (!this.enabled) this.stop();
  }

  /** The engine a line would be spoken by RIGHT NOW. */
  get engine(): 'neural' | 'system' | 'none' {
    if (!this.enabled) return 'none';
    if (this.source === 'neural' && (neuralVoice.hasBaked || neuralVoice.ready)) return 'neural';
    return this.synth ? 'system' : 'none';
  }

  /** The player picked the neural cast (baked lines play on every device; live synthesis needs a capable one). */
  get wantsNeural(): boolean { return this.source === 'neural'; }

  /** The last speak() played a line's plain reading (see SpeakOpts.plain). */
  usedPlain = false;

  /** Which path each spoken line took (settings readout + dev harness). */
  readonly stats = { ready: 0, baked: 0, plain: 0, live: 0, system: 0, fallback: 0 };

  /**
   * Get the neural cast ready (Story menu, story launch, settings preview):
   * the baked-line manifest always; the live model (92 MB) only when the
   * player asks for it (`force`) or nothing is baked — every scripted line
   * and squad bark is baked, live synthesis just covers what the bake can't.
   */
  warm(force = false): void {
    if (this.source !== 'neural' || this.volume <= 0.001) return;
    void neuralVoice.loadBaked().then(() => {
      if (neuralVoice.supported && (force || !neuralVoice.hasBaked)) neuralVoice.ensure(force);
    });
  }

  /**
   * Get lines ready ahead of time (a cutscene's script, the radio queue, a
   * squadmate's barks) so they play the instant they're shown.
   */
  prefetch(items: readonly { who: VoiceKey; text: string; mood?: Mood }[], soon: boolean): void {
    if (this.source !== 'neural' || this.volume <= 0.001) return;
    for (const it of items) {
      const said = speakable(it.text);
      if (said) neuralVoice.prefetch(it.who as NeuralKey, it.mood ?? 'neutral', said, soon ? PRIO_NEXT : PRIO_BANK);
    }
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
  estimate(who: VoiceKey, text: string, mood: Mood = 'neutral'): number {
    if (!this.enabled) return 0;
    const words = speakable(text).split(' ').filter(Boolean).length;
    if (this.engine === 'neural') return neuralVoice.estimate(who as NeuralKey, mood, words);
    const c = this.cast(who);
    return words / (2.6 * c.rate * DELIVERY[mood].speed) + 0.35;
  }

  /**
   * Speak a line (cuts off whatever was being said). Returns the expected
   * length in seconds, 0 when silent. `key` lets the director ask `busy(key)`.
   */
  speak(key: number, who: VoiceKey, text: string, opts?: SpeakOpts): number {
    this.usedPlain = false;
    if (!this.enabled) return 0;
    const said = speakable(text);
    if (!said) return 0;
    const mood: Mood = opts?.mood ?? (opts?.urgent ? 'urgent' : 'neutral');
    if (this.engine === 'neural') return this.speakNeural(key, who, said, mood, opts);
    // Neural chosen but still downloading: start it, use the system voice meanwhile.
    if (this.source === 'neural') this.warm();
    return this.speakSystem(key, who, said, mood);
  }

  private speakNeural(key: number, who: VoiceKey, said: string, mood: Mood, opts?: SpeakOpts): number {
    this.stop();
    const nk = who as NeuralKey;
    let text = said;
    let ready = neuralVoice.cached(nk, mood, said);
    let job: Promise<AudioBuffer | null> | null = null;
    let budget = BAKED_WAIT_MS;
    if (!ready) {
      const plain = opts?.plain ? speakable(opts.plain.text) : '';
      const pm = opts?.plain?.mood ?? mood;
      const plainHit = plain ? neuralVoice.cached(nk, pm, plain) : null;
      if (neuralVoice.isBaked(nk, mood, said)) {
        // 1. This exact reading was baked: a small fetch + decode.
        this.stats.baked++;
        job = neuralVoice.request(nk, mood, said, PRIO_NOW);
      } else if (plainHit || (plain && neuralVoice.isBaked(nk, pm, plain))) {
        // 2. The moment's reading wasn't baked — its plain one is, performed in this mood.
        this.usedPlain = true;
        this.stats.plain++;
        text = plain;
        ready = plainHit;
        if (!plainHit) job = neuralVoice.request(nk, pm, plain, PRIO_NOW);
      } else if (neuralVoice.live) {
        // 3. Nothing baked covers it: synthesise it here, if it's quick enough.
        this.stats.live++;
        job = neuralVoice.request(nk, mood, said, PRIO_NOW);
        budget = LIVE_WAIT_MS;
      } else {
        this.stats.system++;
        return this.speakSystem(key, who, said, mood);
      }
    } else {
      this.stats.ready++;
    }
    this.neuralKey = key;
    this.active = true;
    this.onSpeaking?.(true);
    const playOpts = {
      who: nk, mood, remote: !!opts?.remote, inWorld: !!opts?.inWorld, volume: this.volume,
      onEnd: () => { if (this.neuralKey === key) this.endNeural(); },
    };
    if (ready) return neuralVoice.play(ready, playOpts) + 0.05;
    const est = neuralVoice.estimate(nk, mood, text.split(' ').filter(Boolean).length);
    // Not in hand yet. If it doesn't arrive in time the system voice says it
    // (a dialogue that waits on a voice is worse than a different voice).
    const fallback = () => { this.stats.fallback++; this.neuralKey = -1; this.speakSystem(key, who, text, mood); };
    this.neuralTimer = setTimeout(() => {
      this.neuralTimer = null;
      if (this.neuralKey === key && !neuralVoice.speaking && !this.paused) fallback();
    }, budget);
    void job!.then((buf) => {
      if (this.neuralKey !== key || !this.active) return; // cut off, or the fallback took it
      if (this.neuralTimer) { clearTimeout(this.neuralTimer); this.neuralTimer = null; }
      if (!buf) { fallback(); return; }
      if (this.paused) { this.held = { buf, opts: playOpts }; return; }
      neuralVoice.play(buf, playOpts);
    });
    return est + 0.4;
  }

  private endNeural(): void {
    if (this.neuralTimer) { clearTimeout(this.neuralTimer); this.neuralTimer = null; }
    this.neuralKey = -1;
    if (this.active && !this.cur) { this.active = false; this.onSpeaking?.(false); }
  }

  private speakSystem(key: number, who: VoiceKey, said: string, mood: Mood): number {
    if (!this.synth) return 0;
    const c = this.cast(who);
    const d = DELIVERY[mood];
    const rate = c.rate * d.speed;
    const u = new SpeechSynthesisUtterance(said);
    if (c.voice) { u.voice = c.voice; u.lang = c.voice.lang; } else u.lang = 'en-US';
    // SpeechSynthesis pitch is coarse: exaggerate the mood's pitch shift a little.
    u.pitch = Math.max(0, Math.min(2, c.pitch * Math.pow(d.pitch, 2.2)));
    u.rate = Math.max(0.5, Math.min(2, rate));
    u.volume = Math.max(0, Math.min(1, this.volume * c.gain * Math.min(1.15, d.gain)));
    const done = () => {
      if (this.cur !== u) return;
      this.active = false;
      this.onSpeaking?.(false);
    };
    u.onend = done;
    u.onerror = done;
    const wasBusy = this.active || this.synth.speaking || this.synth.pending;
    this.stopNeural();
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

  private stopNeural(): void {
    if (this.neuralTimer) { clearTimeout(this.neuralTimer); this.neuralTimer = null; }
    this.neuralKey = -1;
    this.held = null;
    neuralVoice.stop(false);
  }

  /** True while line `key` is still being spoken. */
  busy(key: number): boolean {
    return this.active && (this.curKey === key || this.neuralKey === key);
  }

  stop(): void {
    this.clearPending();
    const was = this.active;
    this.stopNeural();
    this.cur = null;
    this.curKey = -1;
    this.active = false;
    if (this.synth && (this.synth.speaking || this.synth.pending)) this.synth.cancel();
    if (was) this.onSpeaking?.(false);
  }

  pause(): void {
    this.paused = true;
    if (!this.active) return;
    if (this.neuralKey >= 0 || neuralVoice.speaking) { neuralVoice.pause(); return; }
    if (!this.synth) return;
    // Online voices can't pause reliably — cut them; the line stays on screen.
    if (this.cur?.voice && !this.cur.voice.localService) { this.stop(); return; }
    this.synth.pause();
  }

  resume(): void {
    this.paused = false;
    const h = this.held;
    this.held = null;
    if (h) neuralVoice.play(h.buf, h.opts);
    neuralVoice.resume();
    if (this.synth?.paused) this.synth.resume();
  }

  /** How many different voices the cast of ten is spread across for `source`. */
  distinctVoices(source: VoiceSource = this.source): number {
    if (source === 'neural' && (neuralVoice.hasBaked || neuralVoice.supported)) return Object.keys(NEURAL_CAST).length;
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
    if (this.engine === 'neural') return `${NEURAL_CAST[who as NeuralKey].label} · neural`;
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
  // 'neural' falls back to the device's own voices while the model loads.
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
