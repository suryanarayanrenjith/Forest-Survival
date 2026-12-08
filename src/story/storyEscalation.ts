/**
 * ESCALATION — how hard ARK pushes at this point of the campaign.
 *
 * The chapters already raise the robots' threat level (more health, harder
 * archetypes) as the war goes on, but the squad grows into veterans just as
 * fast, so the late chapters stopped FEELING harder. This is the second
 * axis: a curve per base difficulty, read at every objective, that turns up
 *   • how many robots come (trickle batches, caps, assault waves),
 *   • how fast they keep coming (seconds between trickle batches),
 *   • how many arrive RELAY-CHARGED — pre-soaked in a mast's bandwidth: they
 *     wear the green irradiation shell, hit harder and move faster (the
 *     existing irradiation buff), with a third more plating,
 *   • every robot's damage and plating, and the named bosses' health.
 *
 * It always stays inside the difficulty the player chose: Easy rises gently
 * and stays approachable to the last chapter; Medium climbs steadily; Hard
 * starts above Medium and ends brutal; Adaptive slides between the three on
 * how the player is actually doing (the live adaptive system's read of the
 * player, plus ARK's own grades of the last few objectives).
 *
 * Pure — the director and the voice-bake tool both read it.
 */
import { CHAPTER_COUNT } from './storyLogic';

export type EscalationDifficulty = 'easy' | 'medium' | 'hard' | 'adaptive';

export interface Escalation {
  /** 0 … 1 through the campaign (chapter + how far into it). */
  t: number;
  /** 1 … 5 — ARK announces each rise. */
  tier: number;
  /** × robots per trickle batch / cap / assault wave. */
  count: number;
  /** × seconds between trickle batches (below 1 = relentless). */
  cadence: number;
  /** Chance a story robot arrives relay-charged. */
  charged: number;
  /** How charged (the irradiation factor it carries, 0 … 1). */
  charge: number;
  /** × every story robot's plating (on top of the threat ramp). */
  hp: number;
  /** × every story robot's damage. */
  dmg: number;
  /** × a named boss's health. */
  boss: number;
}

type Curve = Record<Exclude<keyof Escalation, 't' | 'tier'>, [number, number]>;

/** [first objective of chapter 1, last objective of chapter 12]. */
const CURVES: Record<'easy' | 'medium' | 'hard', Curve> = {
  easy: {
    count: [0.85, 1.12], cadence: [1.15, 0.95], charged: [0, 0.07], charge: [0.45, 0.55],
    hp: [1, 1.05], dmg: [1, 1.05], boss: [0.95, 1.1],
  },
  medium: {
    count: [1, 1.38], cadence: [1, 0.8], charged: [0.03, 0.16], charge: [0.5, 0.7],
    hp: [1, 1.12], dmg: [1.02, 1.15], boss: [1, 1.3],
  },
  hard: {
    count: [1.12, 1.65], cadence: [0.9, 0.68], charged: [0.08, 0.28], charge: [0.6, 0.85],
    hp: [1.05, 1.22], dmg: [1.06, 1.28], boss: [1.12, 1.55],
  },
};

const KEYS = Object.keys(CURVES.medium) as (keyof Curve)[];

/**
 * Where each tier rise falls, in "chapters played" (chapter index + 0.85 ×
 * how far into it): the middle of chapters 3, 5, 8 and 10 — never a chapter's
 * first objective (a checkpoint resume re-reads the tier from the chapter's
 * start) and never its last (ARK's announcement must have an objective after
 * the boss reveal to land on).
 */
const TIER_AT = [2.4, 4.4, 7.4, 9.4];
const lerp = (a: number, b: number, k: number) => a + (b - a) * k;

/** Campaign progress for an objective `objFrac` (0 … 1) of the way through chapter `chapterIndex`. */
export function campaignT(chapterIndex: number, objFrac: number): number {
  const t = (chapterIndex + 0.85 * Math.max(0, Math.min(1, objFrac))) / (CHAPTER_COUNT - 1 + 0.85);
  return Math.pow(Math.max(0, Math.min(1, t)), 1.2);
}

/**
 * The push right now. `skill` (Adaptive only) is how the player is doing,
 * 0 struggling … 0.5 even … 1 dominating.
 */
export function escalation(diff: EscalationDifficulty, chapterIndex: number, objFrac: number, skill = 0.5): Escalation {
  const t = campaignT(chapterIndex, objFrac);
  const x = chapterIndex + 0.85 * Math.max(0, Math.min(1, objFrac));
  let tier = 1;
  for (const b of TIER_AT) if (x >= b) tier++;
  const out = { t, tier } as Escalation;
  const s = Math.max(0, Math.min(1, skill));
  for (const k of KEYS) {
    const at = (c: Curve) => lerp(c[k][0], c[k][1], t);
    if (diff === 'adaptive') {
      out[k] = s < 0.5 ? lerp(at(CURVES.easy), at(CURVES.medium), s * 2) : lerp(at(CURVES.medium), at(CURVES.hard), (s - 0.5) * 2);
    } else {
      out[k] = at(CURVES[diff]);
    }
  }
  return out;
}
