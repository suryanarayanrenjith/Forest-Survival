/**
 * ARK'S GRADES — the test machine scores every fight.
 *
 * ARK calls the war a FIELD TEST, so it marks the player's work like one: at
 * the end of a combat objective it reads what happened (damage the player
 * took, squadmates downed, robots destroyed, robots run down by the Mule,
 * robots turned with a spike or a chip) and files a one-line verdict over the
 * radio. The same read feeds Adaptive's sense of the player's FORM, so a run
 * of flawless fights pushes the escalation curve toward Hard and a run of
 * scraped ones eases it toward Easy (storyEscalation.ts).
 *
 * ARK also announces each rise of the escalation tier ("PHASE THREE…").
 *
 * Pure data + scoring — the director plays the lines; the voice-bake tool
 * enumerates them (scripts/voice-bake/lines.ts → allArkLines()).
 */

/** What happened during one objective (differences of the run's running totals). */
export interface ArkTally {
  /** Player health lost (HP points; 100 = a full bar). */
  hurt: number;
  /** Robots destroyed (anyone's kill). */
  kills: number;
  /** Squadmates who went down. */
  downs: number;
  /** Robots run down with the Mule. */
  rams: number;
  /** Robots turned (hijack spike + Subverter chip). */
  turned: number;
  /** Relay-charged robots destroyed. */
  charged: number;
}

export type ArkVerdict = 'flawless' | 'strong' | 'adequate' | 'scraped' | 'costly' | 'vehicle' | 'turned';

const VERDICT_LINES: Record<ArkVerdict, readonly string[]> = {
  flawless: [
    'SUBJECT RESPONSE: FLAWLESS. THIS RESULT IS NOT IN THE MODEL.',
    'ZERO DAMAGE SUSTAINED. RECALIBRATING HUNTER PRIORITIES.',
    'NO CONTACT SCORED ON TARGET. INCREASING SAMPLE SIZE.',
  ],
  strong: [
    'SUBJECT RESPONSE: EFFICIENT. LOGGED.',
    'TARGET PERFORMANCE EXCEEDS PROJECTION. ADJUSTING.',
    'UNIT LOSSES HIGH. TARGET LOSSES NEGLIGIBLE. REVISING.',
  ],
  adequate: [
    'SUBJECT RESPONSE: WITHIN TOLERANCE. CONTINUING.',
    'TARGET SURVIVED. DATA RETAINED.',
    'RESULT: NOMINAL. THE NEXT ITERATION WILL NOT BE.',
  ],
  scraped: [
    'TARGET DAMAGED. TARGET STILL MOVING. NOTED.',
    'SUBJECT RESPONSE: DEGRADED. PRESSURE IS WORKING.',
    'TARGET INTEGRITY LOW. SENDING MORE.',
  ],
  costly: [
    'ESCORT UNIT DOWNED. LOGGING TARGET BEHAVIOUR UNDER LOSS.',
    'THE SQUAD BREAKS EASIER THAN THE TARGET. ADJUSTING PRIORITIES.',
    'ATTACHMENT IS A WEAKNESS. THE TEST WILL USE IT.',
  ],
  vehicle: [
    'UNITS LOST TO VEHICLE IMPACT. ADDING THE VEHICLE TO THE TEST.',
    'THE TARGET USES THE MACHINE AS A WEAPON. INSTRUCTIVE.',
  ],
  turned: [
    'UNITS TURNED AGAINST UNITS. UNACCEPTABLE. PATCHING.',
    'TARGET IS REWRITING MY UNITS. QUARANTINE PROTOCOL DRAFTED.',
  ],
};

/** Announced when the escalation tier rises (index = the new tier, 2 … 5). */
const TIER_LINES: readonly string[] = [
  '', '',
  'PHASE TWO. HUNTER UNITS NOW DRAW CHARGE FROM THE RELAYS.',
  'PHASE THREE. PRODUCTION REALLOCATED TO THIS TEST. MORE UNITS. LESS WAITING.',
  'PHASE FOUR. SAFETY MARGINS REMOVED.',
  'PHASE FIVE. EVERYTHING I HAVE.',
];

/** The verdict as the chapter's field report prints it. */
export const VERDICT_LABEL: Record<ArkVerdict, string> = {
  flawless: 'Flawless', strong: 'Efficient', adequate: 'Within tolerance', scraped: 'Degraded',
  costly: 'Squad loss', vehicle: 'Vehicular', turned: 'Units turned',
};

/** How good a verdict is (0 … 1) — Adaptive's form reads it. */
export const VERDICT_SCORE: Record<ArkVerdict, number> = {
  flawless: 1, strong: 0.8, vehicle: 0.7, turned: 0.7, adequate: 0.5, costly: 0.25, scraped: 0.2,
};

/**
 * The verdict for one objective, or null when there wasn't enough of a fight
 * to grade (`boss` = a named kill: always graded). `turnObjective` = the
 * objective WAS to turn robots, so turning them isn't remarkable.
 */
export function gradeObjective(t: ArkTally, boss: boolean, turnObjective: boolean): ArkVerdict | null {
  if (!boss && t.kills + t.turned < 4) return null;
  if (t.downs > 0) return 'costly';
  if (t.rams >= 4 && t.rams * 2 >= t.kills) return 'vehicle';
  if (!turnObjective && t.turned >= 2) return 'turned';
  if (t.hurt <= 0 && (boss || t.kills >= 5)) return 'flawless';
  if (t.hurt < 30) return 'strong';
  if (t.hurt < 85) return 'adequate';
  return 'scraped';
}

/** One of the verdict's lines (`n` = how many verdicts ARK has filed, to rotate). */
export function verdictLine(v: ArkVerdict, n: number): string {
  const ls = VERDICT_LINES[v];
  return ls[n % ls.length];
}

/** ARK's line for a tier rise ('' below tier 2). */
export function tierLine(tier: number): string {
  return TIER_LINES[Math.max(0, Math.min(TIER_LINES.length - 1, tier))] ?? '';
}

/** Every line ARK can file (the voice bake renders them all ahead). */
export function allArkLines(): string[] {
  const out: string[] = [];
  for (const ls of Object.values(VERDICT_LINES)) out.push(...ls);
  for (const l of TIER_LINES) if (l) out.push(l);
  return out;
}
