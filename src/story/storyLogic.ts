/**
 * STORY LOGIC — pure functions shared by the director, the Solo screen and
 * the save layer: squad state, condition evaluation, speaker resolution and
 * the self-aware text tokens.
 *
 * THE PROTAGONIST RULE. The player chooses one Warden when a story begins and
 * plays them for the whole campaign (only a new story — or restarting this one
 * from chapter 1 — can change that). That Warden is never a second, separate
 * character in their own story:
 *   • they never join as a companion, never leave, and no choice can hurt,
 *     strand or kill them (applyEffects ignores their squad entry);
 *   • they only ever voice lines written for them, never generic squad
 *     chatter, and never a line addressed to them (resolveSpeaker);
 *   • nobody asks them a question in their own voice (resolveAsker);
 *   • the script never talks about them in the third person — every mention
 *     of a Warden who could be the player goes through `{class?you…|them…}`
 *     (fillTokens), and the scratchpad validator proves it for all eight.
 */
import { CLASS_IDS, type ClassId } from '../utils/CharacterModels';
import { CAST, isClassId } from './storyCast';
import type { Chapter, Cond, Effects, FlagValue, Line, Speaker, SquadState } from './storyTypes';

/** Chapters in the campaign (storyChapters.ts asserts it matches). */
export const CHAPTER_COUNT = 12;

export type Squad = Record<ClassId, SquadState>;
export type Flags = Record<string, FlagValue>;

/** The camp group you wake up with; everyone else is scattered. */
const CAMP_GROUP: ClassId[] = ['ranger', 'engineer', 'operative', 'pyro'];

export function initialSquad(protagonist: ClassId): Squad {
  const s = {} as Squad;
  for (const id of CLASS_IDS) s[id] = CAMP_GROUP.includes(id) ? 'active' : 'missing';
  s[protagonist] = 'active';
  return s;
}

export interface EvalCtx {
  flags: Flags;
  squad: Squad;
  /** The player's Warden (the protagonist). */
  lead: ClassId;
  /** Who left with the second team and has not regrouped yet. */
  team: ClassId[];
}

/** True while a second team is still out on its own. */
export function teamTwoOut(squad: Squad, team: ClassId[]): boolean {
  return team.some((id) => squad[id] === 'away');
}

export function evalCond(c: Cond | undefined, ctx: EvalCtx): boolean {
  if (!c) return true;
  if ('all' in c) return c.all.every((x) => evalCond(x, ctx));
  if ('any' in c) return c.any.some((x) => evalCond(x, ctx));
  if ('not' in c) return !evalCond(c.not, ctx);
  if ('lead' in c) return Array.isArray(c.lead) ? c.lead.includes(ctx.lead) : c.lead === ctx.lead;
  if ('present' in c) return ctx.squad[c.present] === 'active';
  if ('teamTwo' in c) return teamTwoOut(ctx.squad, ctx.team) === c.teamTwo;
  if ('squad' in c) {
    const st = ctx.squad[c.squad];
    return Array.isArray(c.state) ? c.state.includes(st) : st === c.state;
  }
  if ('flag' in c) {
    const v = ctx.flags[c.flag];
    if (c.is !== undefined) {
      // Unset booleans read as false, so `{ flag: 'x', is: false }` matches "never set".
      if (typeof c.is === 'boolean') return (v === undefined ? false : v) === c.is;
      return v === c.is;
    }
    const n = typeof v === 'number' ? v : 0;
    if (c.min !== undefined && n < c.min) return false;
    if (c.max !== undefined && n > c.max) return false;
    if (c.min === undefined && c.max === undefined) return v !== undefined && v !== false && v !== 0;
    return true;
  }
  return true;
}

/**
 * Apply a beat's / choice's consequences. The protagonist's own entry is never
 * touched: whatever the script says, the player stays active in their story.
 */
export function applyEffects(e: Effects | undefined, flags: Flags, squad: Squad, team: ClassId[], lead: ClassId): void {
  if (!e) return;
  if (e.flags) for (const [k, v] of Object.entries(e.flags)) flags[k] = v;
  if (e.add) {
    for (const [k, v] of Object.entries(e.add)) {
      const cur = typeof flags[k] === 'number' ? (flags[k] as number) : 0;
      flags[k] = cur + v;
    }
  }
  if (e.squad) {
    for (const [k, v] of Object.entries(e.squad)) {
      if (k === lead) continue;
      squad[k as ClassId] = v as SquadState;
    }
  }
  if (e.regroup) {
    for (const id of team) if (squad[id] === 'away') squad[id] = 'active';
    team.length = 0;
  }
  squad[lead] = 'active';
}

/**
 * Who says a line — or null when nobody fits (the line is skipped).
 *
 *   • `ark` / `narrator` always speak.
 *   • The player's Warden voices a line only when they OWN it: it is listed
 *     first (or as `lead`), it isn't addressed to them ({lead}), and it isn't
 *     second-team radio. Generic chatter falls through to a squadmate.
 *   • A squadmate must be WITH the squad to speak in person. A Warden who is
 *     still missing may only make their own radio call (a one-speaker line);
 *     someone away or injured only speaks `remote` lines; `teamTwo` lines come
 *     only from a second-team member who is still out there.
 */
export function resolveSpeaker(line: Line, ctx: EvalCtx): Speaker | null {
  const list = Array.isArray(line.who) ? line.who : [line.who];
  const addressesLead = line.text.includes('{lead}');
  const solo = list.length === 1;
  for (let i = 0; i < list.length; i++) {
    const w = list[i];
    if (w === 'ark' || w === 'narrator') return w;
    if (w === 'lead') {
      if (addressesLead || line.teamTwo) continue;
      return ctx.lead;
    }
    if (w === ctx.lead) {
      if (i === 0 && !addressesLead && !line.teamTwo) return w;
      continue;
    }
    const st = ctx.squad[w];
    if (line.teamTwo) {
      if (st === 'away' && ctx.team.includes(w)) return w;
      continue;
    }
    if (st === 'active') return w;
    if (solo && st === 'missing') return w;
    if (line.remote && (st === 'away' || st === 'injured')) return w;
  }
  return null;
}

/**
 * Who puts a decision to the player: the first squadmate in the list who is
 * with the squad — never the player's own Warden (it's their decision).
 */
export function resolveAsker(who: Speaker | Speaker[], ctx: EvalCtx): ClassId | 'ark' | null {
  const list = Array.isArray(who) ? who : [who];
  for (const w of list) {
    if (w === 'ark') return 'ark';
    if (w === 'narrator' || w === 'lead' || w === ctx.lead) continue;
    if (ctx.squad[w] === 'active') return w;
  }
  return null;
}

/** How a squadmate's state reads on the Solo screen. */
export function squadStatusLabel(state: SquadState, inTeamTwo: boolean): string {
  switch (state) {
    case 'active': return 'With you';
    case 'missing': return 'Not found yet';
    case 'away': return inTeamTwo ? 'Second team' : 'Elsewhere';
    case 'injured': return 'Injured';
    case 'lost': return 'Lost';
  }
}

export const CALLSIGNS = Object.fromEntries(CLASS_IDS.map((id) => [id, CAST[id].callsign])) as Record<ClassId, string>;

/** `{@flag}` fallbacks for saves written before the flag existed. */
const FLAG_WARDEN_DEFAULT: Record<string, ClassId> = { guide: 'scout', keeper: 'heavy' };

const isClassKey = (k: string): k is ClassId => (CLASS_IDS as string[]).includes(k);

/**
 * Display text for a given protagonist. `{scout?A|B}` picks A when the player
 * IS that Warden (so the script says "you" instead of their own callsign), then
 * `{lead}`, `{ranger}`…, `{@flag}` and `{interact}` are filled in.
 */
export function fillTokens(text: string, lead: ClassId, interact = '', flags?: Flags): string {
  const branched = text.replace(/\{(\w+)\?([^{}|]*)\|([^{}|]*)\}/g, (m, key: string, a: string, b: string) => (
    isClassKey(key) ? (key === lead ? a : b) : m
  ));
  return branched.replace(/\{(@?\w+)\}/g, (m, key: string) => {
    if (key === 'lead') return CALLSIGNS[lead];
    if (key === 'interact') return interact;
    if (key.startsWith('@')) {
      const name = key.slice(1);
      const v = flags?.[name];
      const id = isClassId(v) ? v : FLAG_WARDEN_DEFAULT[name];
      return id ? CALLSIGNS[id] : m;
    }
    if (isClassKey(key)) return CALLSIGNS[key];
    return m;
  });
}

/**
 * A finished chapter's "story so far" paragraph for this save: every recap
 * sentence whose condition holds (choices are flags), tokens filled for the
 * player's Warden.
 */
export function chapterRecap(ch: Chapter, ctx: EvalCtx): string {
  const out: string[] = [];
  for (const r of ch.recap) {
    if (typeof r === 'string') out.push(r);
    else if (evalCond(r.when, ctx)) out.push(r.text);
  }
  return fillTokens(out.join(' '), ctx.lead, '', ctx.flags);
}

/** A chapter's dossier entries, told to the player's Warden. */
export function chapterIntel(ch: Chapter, lead: ClassId, flags?: Flags): { id: string; title: string; text: string }[] {
  return ch.intel.map((i) => ({ id: i.id, title: fillTokens(i.title, lead, '', flags), text: fillTokens(i.text, lead, '', flags) }));
}
