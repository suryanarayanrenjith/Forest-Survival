/**
 * VOICE BAKE — every line the story can speak, exactly as the game will ask
 * the voice engine for it (bundled + run by scripts/voice-bake.mjs).
 *
 * Walks the whole campaign for all 8 protagonists under many choice policies
 * with the REAL story logic (evalCond / applyEffects / resolveSpeaker /
 * fillTokens), and voices each shown line the way StoryDirector.view() does:
 * script mood or the words' mood, intensified when the script set it. Lines
 * heard during play (radio, chatter, barks) also get the variants the live
 * overlay can produce — a Warden on a sliver of health, a squadmate pinned in
 * a firefight — so the "hurt" reading of a line is baked too.
 *
 * Anything this misses still works in game: it is synthesised live where the
 * device can, or played from its base reading with the mood's processing.
 */
import { CHAPTERS } from '../../src/story/storyChapters';
import { applyEffects, evalCond, fillTokens, initialSquad, resolveAsker, resolveSpeaker, type EvalCtx, type Flags, type Squad } from '../../src/story/storyLogic';
import { ABILITY_BARKS, allBarks, BEARINGS, CALL_NAME, contactLines, onYouLines } from '../../src/story/storyBarks';
import { CAST, VOICE_SAMPLES } from '../../src/story/storyCast';
import { allArkLines } from '../../src/story/storyArk';
import { inferMood, intensify, strongerMood, type Mood } from '../../src/story/storyMood';
import { BAKE_GEN, bakeId, levelGain, NEURAL_CAST, paceFor, speakable, trimSpan, voiceKey, type NeuralKey } from '../../src/story/voiceKeys';

export { BAKE_GEN, levelGain, NEURAL_CAST, paceFor, trimSpan };
import type { Line, Speaker } from '../../src/story/storyTypes';

type ClassId = 'ranger' | 'scout' | 'heavy' | 'operative' | 'pyro' | 'medic' | 'engineer' | 'phantom';
const IDS: ClassId[] = ['ranger', 'scout', 'heavy', 'operative', 'pyro', 'medic', 'engineer', 'phantom'];

/** The default interact key's HUD label (GameSettingsManager: inspect = KeyF). */
const INTERACT = 'F';

export interface BakeLine {
  id: string;
  key: string;
  who: NeuralKey;
  mood: Mood;
  text: string;
  kind: 'cut' | 'radio' | 'chatter' | 'bark' | 'live';
}

// Live-overlay readings worth baking: the wounded ones, whose words change the
// most ("Agh — …", a stammer). Alarmed/urgent only add an exclamation — the
// game plays the base reading with that mood's processing instead.
const LIVE: Mood[] = ['hurt', 'critical'];
/** The overlay only takes over when it's the stronger feeling (StoryDirector.view). */
const wins = (live: Mood, base: Mood) => live !== base && strongerMood(base, live) === live;

export function collect(opts: { live: boolean; barks: boolean }): { lines: BakeLine[]; stats: Record<string, number> } {
  const out = new Map<string, BakeLine>();
  const stats: Record<string, number> = {};
  const add = (who: NeuralKey, mood: Mood, shown: string, kind: BakeLine['kind']) => {
    const text = speakable(shown);
    if (!text) return;
    const key = voiceKey(who, mood, text);
    if (out.has(key)) return;
    out.set(key, { id: bakeId(key), key, who, mood, text, kind });
    stats[kind] = (stats[kind] ?? 0) + 1;
    stats[`${kind}Chars`] = (stats[`${kind}Chars`] ?? 0) + text.length;
  };

  /** StoryDirector.view(): base reading + (in play) the live overlay's readings. */
  const voice = (l: Line, sp: Speaker, P: ClassId, flags: Flags, kind: 'cut' | 'radio' | 'chatter') => {
    const text = fillTokens(l.text, P, INTERACT, flags);
    const base: Mood = l.mood ?? inferMood(text, sp);
    add(sp as NeuralKey, base, l.mood ? intensify(text, base) : text, kind);
    if (!opts.live || kind === 'cut' || sp === 'narrator' || sp === 'ark') return;
    for (const m of LIVE) {
      if (wins(m, base)) add(sp as NeuralKey, m, intensify(text, m), 'live');
    }
  };

  // ── The campaign, walked like the story checker's simulator ──────────────
  const policies: { pick: (n: number, r: () => number) => number; seed: number; last: boolean }[] = [
    { pick: () => 0, seed: 1, last: false },
    { pick: (n) => n - 1, seed: 2, last: true },
  ];
  for (let k = 0; k < 24; k++) policies.push({ pick: (n, r) => Math.floor(r() * n), seed: 100 + k, last: false });
  const mulberry = (seed: number) => () => {
    seed |= 0; seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };

  for (const P of IDS) {
    for (const pol of policies) {
      const rng = mulberry(pol.seed * 31 + IDS.indexOf(P));
      const flags: Flags = {};
      const squad: Squad = initialSquad(P);
      let team: ClassId[] = [];
      for (const ch of CHAPTERS) {
        squad[P] = 'active';
        team = team.filter((id) => id !== P);
        const ctx = (): EvalCtx => ({ flags, squad, lead: P, team });
        const say = (l: Line, kind: 'cut' | 'radio') => {
          if (!evalCond(l.when, ctx())) return;
          const sp = resolveSpeaker(l, ctx());
          if (sp) voice(l, sp, P, flags, kind);
        };
        // Chatter: any listed Warden who could be beside the player may take a line.
        const chatter = () => {
          for (const ex of ch.chatter ?? []) {
            for (const l of ex) {
              if (!evalCond(l.when, ctx())) continue;
              const list = Array.isArray(l.who) ? l.who : [l.who];
              const own = list[0] === P;
              for (const w of list) {
                if (w !== 'lead' && w === P && !own) continue;
                const sp = resolveSpeaker({ ...l, who: [w] }, ctx());
                if (sp) voice(l, sp, P, flags, 'chatter');
              }
            }
          }
        };
        // The chapter card, read by the narrator (App: ui.title → storyVoice.speak, mood calm).
        add('narrator', 'calm', `Chapter ${ch.number}. ${ch.title}.`, 'cut');
        chatter();
        for (const b of ch.beats) {
          if (!evalCond(b.when, ctx())) continue;
          if (b.t === 'end') break;
          switch (b.t) {
            case 'cut': b.lines.forEach((l) => say(l, 'cut')); break;
            case 'radio': b.lines.forEach((l) => say(l, 'radio')); break;
            case 'reveal': if (b.line) say(b.line, 'cut'); break;
            case 'obj': if (b.obj.kind === 'boss' && b.obj.reveal) say(b.obj.reveal, 'cut'); break;
            case 'set': applyEffects(b.effects, flags, squad, team, P); break;
            case 'choice': {
              // Whoever asks says the question out loud (App: ui.choice → storyVoice.speak, mood calm).
              add((resolveAsker(b.who, ctx()) ?? 'narrator') as NeuralKey, 'calm', fillTokens(b.prompt, P, INTERACT, flags), 'cut');
              if (b.team) {
                const act = IDS.filter((id) => id !== P && squad[id] === 'active');
                const keep = new Set(pol.last ? act.slice(-b.team.pick) : act.slice(0, b.team.pick));
                for (const id of act) if (!keep.has(id)) { squad[id] = 'away'; if (!team.includes(id)) team.push(id); }
                flags[b.id] = keep.size;
              } else {
                const os = b.options.filter((o) => evalCond(o.when, ctx()));
                if (!os.length) break;
                const o = os[pol.pick(os.length, rng)];
                flags[b.id] = o.id;
                applyEffects(o.effects, flags, squad, team, P);
              }
              break;
            }
            default: break;
          }
        }
        chatter();
      }
    }
  }

  // ── Settings → Audio "Hear the cast" samples (spoken without a mood) ──────
  for (const [who, text] of Object.entries(VOICE_SAMPLES)) add(who as NeuralKey, 'neutral', text, 'cut');

  // ── ARK's objective grades + escalation-tier announcements (StoryDirector.grade / escalate) ──
  for (const text of allArkLines()) add('ark', inferMood(text, 'ark'), text, 'radio');

  // ── Squad barks: every table line, contact call, power — for every lead ──
  if (opts.barks) {
    const callsign = (id: ClassId) => CAST[id].callsign;
    for (const who of IDS) {
      const pool: { text: string; mood: Mood }[] = [...allBarks(who)];
      for (const kind of ['', ...Object.values(CALL_NAME)]) {
        const big = kind === 'Tank' || kind === 'Big one';
        for (const where of BEARINGS) {
          const mood: Mood = where === 'behind' || big ? 'alarmed' : 'urgent';
          for (const text of contactLines(kind, where)) pool.push({ text, mood });
        }
      }
      for (const where of BEARINGS) for (const text of onYouLines(where)) pool.push({ text, mood: 'alarmed' });
      for (const text of ABILITY_BARKS[who].lines) pool.push({ text, mood: ABILITY_BARKS[who].mood });
      for (const P of IDS) {
        if (P === who) continue; // a squadmate barks; the lead is the player
        for (const b of pool) {
          const mates = b.text.includes('{mate}') ? IDS.filter((m) => m !== who && m !== P) : [null];
          for (const mate of mates) {
            const raw = mate ? b.text.replace(/\{mate\}/g, callsign(mate)) : b.text;
            const text = fillTokens(raw, P, INTERACT, {});
            add(who, b.mood, intensify(text, b.mood), 'bark');
          }
        }
      }
    }
  }
  return { lines: [...out.values()], stats };
}
