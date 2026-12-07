/**
 * Turning a save slot + the Solo screen's picks into a chapter launch, and the
 * plain-language text the chapter-end screen and epilogue show.
 *
 * The player's Warden is the slot's protagonist — fixed when the story began.
 * Every function here is written from that Warden's point of view: they are
 * "you", never a callsign in the third person.
 */
import type { ClassId } from '../utils/CharacterModels';
import { CHAPTERS } from './storyChapters';
import { isClassId } from './storyCast';
import { CALLSIGNS } from './storyLogic';
import type { StoryDifficulty, StorySlot } from './storySave';
import type { StoryLaunch } from './StoryDirector';

type Squad = StorySlot['squad'];

/** Stable 32-bit seed per chapter, so a retry walks into the same forest. */
export function chapterSeed(chapterId: string, started: number): number {
  let h = 2166136261 ^ (started & 0xffff);
  const s = `story:${chapterId}`;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return h >>> 0;
}

/**
 * Build the launch for `chapterIndex` (the slot's current chapter resumes at
 * its checkpoint; any other chapter — a replay — starts from the top with the
 * state committed before it). The player always plays the slot's protagonist.
 */
export function buildLaunch(
  slot: StorySlot, slotIndex: number, chapterIndex: number,
  difficulty: StoryDifficulty, timeOfDay: 'day' | 'night' | 'auto',
): StoryLaunch {
  const chapter = CHAPTERS[Math.max(0, Math.min(CHAPTERS.length - 1, chapterIndex))];
  const resuming = chapterIndex === slot.chapter && slot.checkpoint > 0 && slot.cp;
  const lead = slot.protagonist;
  const flags = resuming ? { ...slot.cp!.flags } : { ...slot.flags };
  const squad = resuming ? { ...slot.cp!.squad } : { ...slot.squad };
  // Saves from before the Warden was locked may have the protagonist sent
  // off somewhere; the player is always in their own story.
  squad[lead] = 'active';
  const team = (resuming ? slot.cp!.team : slot.team).filter((id) => id !== lead);
  return {
    slot: slotIndex,
    chapterIndex: CHAPTERS.indexOf(chapter),
    chapter,
    lead,
    checkpoint: resuming ? slot.checkpoint : 0,
    flags,
    squad,
    team,
    difficulty,
    timeOfDay,
    seed: chapterSeed(chapter.id, slot.started),
  };
}

/** The chapter's squad as the campaign keeps it (the protagonist always active). */
export function mergeSquad(launch: StoryLaunch, chapterSquad: Squad): Squad {
  return { ...chapterSquad, [launch.lead]: 'active' };
}

const wardenFlag = (v: unknown, fallback: ClassId): ClassId => (isClassId(v) ? v : fallback);

/** Plain-language consequences for the chapter-end screen, as the player reads them. */
/** "A", "A and B", "A, B and C". */
function listNames(names: string[]): string {
  return names.length <= 1 ? names.join('') : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
}

export function describeChanges(
  before: Squad, after: Squad,
  flagsBefore: Record<string, unknown>, flagsAfter: Record<string, unknown>,
  lead: ClassId,
): string[] {
  const out: string[] = [];
  const keeper = flagsAfter.greyline === 'fortress' ? wardenFlag(flagsAfter.keeper, 'heavy') : null;
  const guide = flagsAfter.convoy === 'saved' ? wardenFlag(flagsAfter.guide, 'scout') : null;
  // Wardens who share a fate share a line ("SWIFT, ANVIL and VOS headed
  // north…" rather than one identical sentence per name).
  const groups = new Map<string, { names: string[]; one: string; many: string }>();
  const add = (key: string, cs: string, one: string, many = one) => {
    let g = groups.get(key);
    if (!g) groups.set(key, (g = { names: [], one, many }));
    g.names.push(cs);
  };
  for (const id of Object.keys(after) as ClassId[]) {
    if (id === lead) continue;
    const a = before[id], b = after[id];
    if (a === b) continue;
    const cs = CALLSIGNS[id];
    if (b === 'active' && a === 'missing') add('joined', cs, 'joined the squad.');
    else if (b === 'active' && a === 'injured') add('healed', cs, 'is back on their feet.', 'are back on their feet.');
    else if (b === 'active' && a === 'away') add('back', cs, 'is back with the squad.', 'are back with the squad.');
    else if (b === 'injured') add('hurt', cs, 'was badly hurt and will sit out for a while.', 'were badly hurt and will sit out for a while.');
    else if (b === 'away' && id === 'operative' && flagsAfter.sable_cut === true) add(`left:${id}`, cs, 'left the squad.');
    else if (b === 'away' && id === keeper) add(`keeper:${id}`, cs, 'stays behind to hold Greyline.');
    else if (b === 'away' && id === guide) add(`guide:${id}`, cs, 'is leading the refugee convoy out of the storm.');
    else if (b === 'away') add('away', cs, 'headed north with the second team.');
    else if (b === 'lost' && id === 'operative' && flagsAfter.sable_gone === true) add(`gone:${id}`, cs, 'walked away for good.');
    else if (b === 'lost') add('lost', cs, 'was lost.', 'were lost.');
  }
  for (const g of groups.values()) out.push(`${listNames(g.names)} ${g.names.length > 1 ? g.many : g.one}`);
  const newly = (k: string) => flagsAfter[k] !== undefined && flagsAfter[k] !== flagsBefore[k];
  const is = (k: string, v: unknown) => newly(k) && flagsAfter[k] === v;
  if (is('factory_destroyed', true)) {
    out.push(lead === 'heavy'
      ? 'You held the blast door. Fort Greyline’s factory will never build again.'
      : 'Fort Greyline’s factory will never build again.');
  }
  if (is('factory_destroyed', false)) out.push('Fort Greyline’s factory is still running — it will send more tanks.');
  if (newly('killswitch')) out.push('You carried ARK’s kill-switch out of Station Nine.');
  if (newly('survivors')) out.push('Twelve sleepers woke up in Station Nine and walked out with you.');
  if (is('route', 'signal')) out.push(lead === 'operative' ? 'You chased the data burst. Knowledge first — your way.' : 'You chased the data burst — SABLE noticed.');
  if (is('route', 'beacon')) out.push('You answered the distress beacon first.');
  if (newly('sable_silent')) out.push('You kept your silence. The squad trusts you a little less.');
  if (is('greyline', 'fortress')) out.push('Fort Greyline is a fortress now — and its guns will answer when you call.');
  if (is('greyline', 'evacuated')) out.push('Everyone left Greyline together. Nobody stayed behind.');
  if (is('keys', 'burned')) out.push(lead === 'operative' ? 'Your old ARK credentials went up in smoke. The squad noticed.' : 'SABLE’s ARK credentials went up in smoke. SABLE noticed.');
  if (is('keys', 'kept')) out.push('You kept a back door into ARK.');
  if (is('convoy', 'pointed')) out.push('You pointed the refugee convoy toward safety and pushed on.');
  if (is('convoy', 'left')) out.push('The refugee convoy was left in the storm.');
  if (is('echo', 'taught')) out.push(lead === 'phantom' ? 'You talked to ECHO. ARK learned something it had never measured.' : 'WREN talked to ECHO. ARK learned something it had never measured.');
  if (is('echo', 'erased')) out.push('ECHO was erased. The handshake is yours.');
  return out;
}

export const ENDINGS: Record<string, { title: string; text: string }> = {
  silence: {
    title: 'Silence',
    text: 'The uplink burned and every robot in the forest belt knelt in the grass. ARK will never speak again — and neither will the seeds it was planting. The Wardens will grow the forest back by hand.',
  },
  custodian: {
    title: 'Custodian',
    text: 'ARK’s last order was rewritten. The robots walked into the trees to guard them, and one Warden stayed behind in the uplink to keep the satellite company — and keep it honest.',
  },
  answer: {
    title: 'The Long Signal',
    text: 'The target was never one person. ARK understood, ended the test, and turned its machines back to the work they were built for: carrying people out of danger. The long signal finally got an answer.',
  },
};

/**
 * Custodian: who stays in the uplink. Mirrors the finale's lines — WREN if
 * she's with you, else SABLE, else SPROCKET (even as the player), else the
 * next squadmate.
 */
export function custodianStayer(squad: Squad, lead: ClassId): ClassId | null {
  if (squad.phantom === 'active') return 'phantom';
  if (squad.operative === 'active') return 'operative';
  if (squad.engineer === 'active') return 'engineer';
  for (const id of ['ranger', 'heavy'] as ClassId[]) if (squad[id] === 'active' && id !== lead) return id;
  return null;
}

/** The ending card, told to this player (custodian changes when YOU stay). */
export function endingFor(key: string, squad: Squad, lead: ClassId): { title: string; text: string } | null {
  const base = ENDINGS[key];
  if (!base) return null;
  if (key === 'custodian' && custodianStayer(squad, lead) === lead) {
    return {
      title: base.title,
      text: 'ARK’s last order was rewritten. The robots walked into the trees to guard them, and you stayed behind in the uplink to keep the satellite company — and keep it honest.',
    };
  }
  return base;
}

/** The player's own epilogue line — no pronouns, it sits on the "You" card. */
function protagonistFate(lead: ClassId, ending: unknown, flags: Record<string, unknown>): string {
  switch (lead) {
    case 'ranger': return ending === 'silence' ? 'Started replanting the forest belt, one row at a time.' : 'Still leads the Wardens. Still charges first.';
    case 'scout': return 'Mapped every safe road out of the forest belt, and walked all of them.';
    case 'heavy': return 'Rebuilt Greyline’s gate — properly, this time.';
    case 'operative': return ending === 'answer' ? 'Rewrote the order you once helped break — the right way this time.' : 'Burned the last of the old protocols, page by page.';
    case 'pyro': return 'Lit the first fire in the Wasteland that wasn’t a weapon.';
    case 'medic': return flags.survivors === true ? 'Opened a clinic in the ruins for the twelve sleepers and everyone after them.' : 'Opened a clinic in the ruins for anyone who walks in.';
    case 'engineer': return 'Kept the Mule running. Has not let anyone else drive it since.';
    case 'phantom': return flags.echo === 'taught' ? 'Taught ARK the one thing it never measured.' : 'Stopped running. Found somewhere warm to stay.';
  }
}

/** Personal epilogue lines for the finale's roster. */
export function epilogueFates(squad: Squad, flags: Record<string, unknown>, lead: ClassId): Partial<Record<ClassId, string>> {
  const f: Partial<Record<ClassId, string>> = {};
  const set = (id: ClassId, text: string) => { if (!f[id]) f[id] = text; };
  const ending = flags.ending;
  const taught = flags.echo === 'taught';
  const stayer = ending === 'custodian' ? custodianStayer(squad, lead) : null;
  const keeper = flags.greyline === 'fortress' ? wardenFlag(flags.keeper, 'heavy') : null;
  const guide = flags.convoy === 'saved' ? wardenFlag(flags.guide, 'scout') : null;

  if (stayer) {
    set(stayer, stayer === 'phantom'
      ? (taught ? 'Stayed inside the uplink with ECHO — the satellite’s last operator.' : 'Stayed inside the uplink as ARK’s last operator.')
      : stayer === lead ? 'Stayed under the Vale as ARK’s last operator.'
        : stayer === 'operative' ? 'Stayed in the uplink to hold the order she once helped break.'
          : 'Stayed in the uplink to keep the lights on — and ARK honest.');
  }
  if (keeper && keeper !== lead && squad[keeper] === 'away') {
    set(keeper, keeper === 'heavy'
      ? 'Held Fort Greyline, and kept its guns pointed at the sky.'
      : 'Ran Fort Greyline and its infirmary, and never lost another patient to the machines.');
  }
  if (guide && guide !== lead && squad[guide] === 'away') {
    set(guide, guide === 'scout'
      ? 'Led forty-one people out of the storm.'
      : 'Walked forty-one people out of the storm and patched up every one of them.');
  }
  // Everyone else (the player's own card is handled last, in their voice).
  const npc = (id: ClassId) => id !== lead;
  if (npc('pyro') && squad.pyro === 'lost') set('pyro', 'Lit the furnace. Remembered at every campfire.');
  if (npc('operative') && squad.operative === 'lost') set('operative', 'Walked into the ruins alone, and was not seen again.');
  else if (npc('operative') && squad.operative === 'active' && ending === 'answer') set('operative', 'Rewrote the order she once helped break — the right way this time.');
  if (npc('phantom') && squad.phantom === 'active' && taught) set('phantom', 'Taught ARK the one thing it never measured.');
  if (npc('medic') && squad.medic === 'active' && flags.survivors === true) set('medic', 'Opened a clinic in the ruins for the twelve sleepers and everyone after them.');
  if (npc('engineer') && squad.engineer === 'active') set('engineer', 'Kept the Mule running. Has not let anyone else drive it since.');
  if (npc('ranger') && squad.ranger === 'active') set('ranger', ending === 'silence' ? 'Started replanting the forest belt, one row at a time.' : 'Still leads the Wardens. Still charges first.');
  set(lead, protagonistFate(lead, ending, flags));
  return f;
}
