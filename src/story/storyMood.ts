/**
 * STORY MOOD — how a line is FELT, not just what it says.
 *
 * Every spoken line carries a mood. It comes from three places, strongest last:
 *   1. the words themselves (`inferMood`): "I'm hit", "we made it", "they're
 *      gone" read differently from a dry status call;
 *   2. an explicit `mood` on the script line (farewells, victories, losses);
 *   3. the speaker's STATE right now (`contextMood`, from the game): a Warden on
 *      a sliver of health, a squad pinned in a firefight — that overrides a
 *      calm script line, because nobody sounds calm bleeding out.
 *
 * The mood then drives the DELIVERY: pace and pitch of the voice, loudness,
 * a breathy tremor when hurt, grit when angry, the subtitle's styling — and
 * the text itself is pushed (`intensify`): a pained catch before the words,
 * a stammer at death's door, exclamation under fire.
 */

export type Mood =
  | 'neutral'
  | 'calm'      // quiet confidence, bedside, briefing
  | 'urgent'    // under fire, orders, call-outs
  | 'alarmed'   // fear, a surprise, something closing in
  | 'hurt'      // wounded, still in it
  | 'critical'  // bleeding out, barely holding
  | 'angry'     // fury, defiance
  | 'happy'     // a win, a joke, relief that tips into a grin
  | 'relieved'  // the moment after — breathing again
  | 'grim'      // loss, dread, hard truths
  | 'menace';   // ARK-07

export const MOODS: readonly Mood[] = ['neutral', 'calm', 'urgent', 'alarmed', 'hurt', 'critical', 'angry', 'happy', 'relieved', 'grim', 'menace'];

/** How a mood is performed by the voice engines. */
export interface Delivery {
  /** Speaking pace multiplier (neural `speed`, SpeechSynthesis `rate`). */
  speed: number;
  /** Pitch multiplier (playback rate / SpeechSynthesis pitch). */
  pitch: number;
  /** Loudness multiplier. */
  gain: number;
  /** 0…1 breathy tremor (amplitude wobble + softened top end). */
  tremor: number;
  /** 0…1 vocal grit (soft saturation). */
  grit: number;
}

export const DELIVERY: Record<Mood, Delivery> = {
  neutral:  { speed: 1.0,  pitch: 1.0,  gain: 1.0,  tremor: 0,    grit: 0 },
  calm:     { speed: 0.94, pitch: 0.99, gain: 0.9,  tremor: 0,    grit: 0 },
  urgent:   { speed: 1.12, pitch: 1.01, gain: 1.12, tremor: 0,    grit: 0.18 },
  alarmed:  { speed: 1.16, pitch: 1.04, gain: 1.1,  tremor: 0.12, grit: 0.1 },
  hurt:     { speed: 0.93, pitch: 0.98, gain: 1.0,  tremor: 0.35, grit: 0.12 },
  critical: { speed: 0.84, pitch: 0.96, gain: 0.92, tremor: 0.65, grit: 0.08 },
  angry:    { speed: 1.07, pitch: 0.98, gain: 1.22, tremor: 0,    grit: 0.45 },
  happy:    { speed: 1.07, pitch: 1.04, gain: 1.05, tremor: 0,    grit: 0 },
  relieved: { speed: 0.95, pitch: 1.01, gain: 0.95, tremor: 0.08, grit: 0 },
  grim:     { speed: 0.9,  pitch: 0.97, gain: 0.9,  tremor: 0.05, grit: 0 },
  menace:   { speed: 0.9,  pitch: 0.95, gain: 1.05, tremor: 0,    grit: 0.2 },
};

/** How strongly a mood claims a line (context only overrides a weaker one). */
const WEIGHT: Record<Mood, number> = {
  neutral: 0, calm: 1, relieved: 2, happy: 2, grim: 2, urgent: 3, menace: 3, alarmed: 4, angry: 4, hurt: 5, critical: 6,
};

/** The stronger of two moods (ties keep the first). */
export function strongerMood(a: Mood, b: Mood | null | undefined): Mood {
  if (!b) return a;
  return WEIGHT[b] > WEIGHT[a] ? b : a;
}

// ── Reading the words ───────────────────────────────────────────────────────
const HURT = /\b(i['’]?m (down|hit|bleeding)|man down|can['’]?t (get up|breathe|feel)|need (help|a medic)|losing blood|hit bad|bleeding out|it hurts)\b/i;
const ALARM = /\b(here they come|get down|incoming|behind (you|us)|on your six|move,? move|look out|watch out|take cover|it['’]s on (you|me)|ambush|they['’]?re (coming|here|everywhere)|overrun|run!|run —|go,? go|everybody (run|out|down))/i;
const ANGER = /(\b(you rust|scrap ?heaps?|come on then|make (them|it) pay|you['’]?ll pay|how dare|damn (it|you))|\bburn\b[^.?]*!)/i;
const JOY = /\b(we (did it|made it|won)|nice( one| shot| work)?|beautiful|ha(ha)?!|hah\b|yes!|got (it|one|him|her)!|told you|scratch one|good work|well done|outstanding|not bad|laughs?|jokes?|perfect)/i;
const RELIEF = /\b(phew|breathe|we['’]?re (okay|ok|safe|clear)|all clear|made it( out)?|thank (you|god)|thanks\b|owe you|back on my feet|still breathing|good to see you|you['’]?re alive|safe now)/i;
const GRIEF = /\b(gone|lost|dead|died|grave|never came back|sorry|remember (her|him|them)|bury|funeral|last (time|words)|too late|didn['’]?t make it|no birds|nothing left|ashes|alone|empty|the list)\b/i;
const HUSH = /\b(hold still|easy|steady|quiet|listen|rest|it['’]?s okay|you['’]?re okay|i['’]?ve got you|stay with me|slowly|careful)\b/i;
const ORDERS = /([—,]\s*now\b|\bnow!|\b(move|go|out|run|down|in) now\b|\b(hurry|move it|go!|get (in|out|moving)|wake up|cover (me|us)|hold (the|this) (line|door|gate)|charges? (set|on)|fire!|blow it)\b|!)/i;

/** A best guess from the words alone — and who is saying them. */
export function inferMood(text: string, speaker: string): Mood {
  if (speaker === 'ark') return 'menace';
  const t = text.trim();
  if (speaker === 'narrator') {
    // The narrator never shouts: measured, or heavy when the news is.
    return GRIEF.test(t) ? 'grim' : 'calm';
  }
  if (HURT.test(t)) return 'hurt';
  if (ALARM.test(t)) return 'alarmed';
  if (ANGER.test(t)) return 'angry';
  if (JOY.test(t)) return 'happy';
  if (RELIEF.test(t)) return 'relieved';
  if (GRIEF.test(t)) return 'grim';
  // Orders and anything shouted: urgent (a long briefing that merely ends on "now" too).
  if (ORDERS.test(t) && t.length < 150) return 'urgent';
  if (HUSH.test(t)) return 'calm';
  // A question or a quiet observation: as it comes.
  return 'neutral';
}

// ── Pushing the words ───────────────────────────────────────────────────────
/** A stable small hash so the same line always gets the same treatment. */
function hash(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
  return h >>> 0;
}

const PAIN_IN = ['Agh — ', 'Hngh — ', 'Ugh — ', 'Ngh — '];
const CRIT_IN = ['Ahh… ', 'Hhh… ', 'Agh… '];
const ALARM_IN = ['Whoa — ', 'Hey — ', ''];
const HAPPY_OUT = [' Ha!', '', ' Hah.', ''];
const ANGRY_IN = ['', 'Rrgh — ', ''];
const RELIEF_IN = ['Phew. ', '', 'Ha… '];

/** Already opens on a sound of its own (don't stack interjections). */
const OPENS_LOUD = /^(…|\.\.\.|—|(ah|agh|argh|ugh|hngh|ngh|hhh|whoa|hey|ha|hah|phew|oh|okay|ok|no|yes|rrgh)\b)/i;

/**
 * Push a line toward its mood — the subtitle and the voice both get it.
 * Gentle on long script lines; strongest on short barks. Deterministic.
 */
export function intensify(text: string, mood: Mood): string {
  if (!text || mood === 'neutral' || mood === 'calm' || mood === 'menace') return text;
  const h = hash(text);
  const short = text.length < 70;
  const opensLoud = OPENS_LOUD.test(text.trim());
  let t = text;
  switch (mood) {
    case 'critical': {
      // A breath before it, a stammer on the first word, the energy trailing off.
      if (!opensLoud) t = CRIT_IN[h % CRIT_IN.length] + stammer(t, h >>> 3);
      t = t.replace(/[.!]+(\s*)$/, '…$1');
      if (short && !/…\s*$/.test(t)) t = t.replace(/\s*$/, '…');
      return t;
    }
    case 'hurt': {
      if (!opensLoud && (short || h % 3 === 0)) t = PAIN_IN[h % PAIN_IN.length] + lowerFirst(t);
      return t;
    }
    case 'alarmed': {
      if (!opensLoud && short) t = ALARM_IN[h % ALARM_IN.length] + (ALARM_IN[h % ALARM_IN.length] ? lowerFirst(t) : t);
      return exclaim(t, short);
    }
    case 'urgent':
      return exclaim(t, short);
    case 'angry': {
      const pre = ANGRY_IN[h % ANGRY_IN.length];
      if (!opensLoud && short && pre) t = pre + lowerFirst(t);
      return exclaim(t, true);
    }
    case 'happy': {
      if (short) t = exclaim(t, true);
      const tail = HAPPY_OUT[h % HAPPY_OUT.length];
      if (tail && short && !/\bha+h?\b/i.test(t) && !/[?…]\s*$/.test(t)) t = t + tail;
      return t;
    }
    case 'relieved': {
      const pre = RELIEF_IN[h % RELIEF_IN.length];
      if (pre && !opensLoud && short) t = pre + t;
      return t;
    }
    case 'grim':
      // Said heavier: a full stop becomes a trailing beat on short lines.
      return short ? t.replace(/\.(\s*)$/, '…$1') : t;
  }
  return t;
}

function exclaim(t: string, allow: boolean): string {
  if (!allow) return t;
  // The last full stop turns into an exclamation (not on questions or trailing beats).
  return t.replace(/\.(\s*)$/, '!$1');
}

function lowerFirst(t: string): string {
  // "I" and callsigns (ALL CAPS) stay as they are.
  const m = /^([A-Z])([a-z])/.exec(t);
  if (!m || /^I\b/.test(t)) return t;
  return t[0].toLowerCase() + t.slice(1);
}

/** "I'm down" → "I— I'm down", "Get to me" → "G— Get to me" (every other line). */
function stammer(t: string, h: number): string {
  const m = /^[A-Za-z]/.exec(t);
  if (!m || h % 2 === 1) return t;
  return `${m[0]}— ${t}`;
}

/** Subtitle styling hook: a CSS class per mood family. */
export function moodClass(mood: Mood | undefined): string {
  switch (mood) {
    case 'critical': return 'mood-critical';
    case 'hurt': return 'mood-hurt';
    case 'alarmed': case 'urgent': return 'mood-urgent';
    case 'angry': return 'mood-angry';
    case 'happy': case 'relieved': return 'mood-warm';
    case 'grim': return 'mood-grim';
    case 'menace': return 'mood-menace';
    default: return '';
  }
}
