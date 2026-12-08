/**
 * THE LONG SIGNAL — the campaign script.
 *
 * Twelve chapters in three acts across all eight maps (four of them revisited
 * later in the war, changed by it). Every chapter is plain data played by the
 * StoryDirector: cutscenes, radio, objectives, choices and checkpoints.
 *
 *   ACT I   — THE FALL:        1 First Light · 2 Iron Garrison · 3 Drowned Signal · 4 Dust and Bone
 *   ACT II  — THE SPLIT:       5 Ashfall · 6 White Noise · 7 The Old Choir · 8 Siege of Greyline
 *   ACT III — THE LONG SIGNAL: 9 Ghost Light · 10 Glass Storm · 11 Cradle · 12 The Long Signal
 *
 * The player picks ONE Warden when the story begins and plays them to the
 * end. Writing rules that keep the script right for every one of the eight
 * (the scratchpad validator checks them for all eight protagonists):
 *   • The player's Warden only voices lines it owns — listed FIRST (or `lead`).
 *     Generic chatter falls through to a squadmate; a line containing {lead}
 *     is said TO the player and is never voiced by them.
 *   • Never name a Warden who could be the player in the third person: write
 *     `{operative?your cache|SABLE’s cache}` so it reads "you" for them.
 *   • A Warden's own story beats (reunions, confessions, sacrifices) are
 *     gated on `missing(X)` / `notLead(X)`, with a first-person variant when
 *     the player IS that Warden — nobody is ever rescued from themselves.
 *   • Lines that need someone in the room use `present(X)`.
 */
import type { ClassId } from '../utils/CharacterModels';
import { CHAPTER_COUNT } from './storyLogic';
import type {
  Anchor, BossSpec, Chapter, Cond, Line, Mix, RecapLine, Shot, Speaker, Trickle,
} from './storyTypes';
import type { Mood } from './storyMood';

// ── Tiny builders (keep the script readable) ────────────────────────────────
const L = (who: Speaker | Speaker[], text: string, when?: Cond, hold?: number): Line => ({ who, text, when, hold });
/** How a line is felt when the words alone don't say it (storyMood.ts) — the voice acts it. */
const M = (mood: Mood, l: Line): Line => ({ ...l, mood });
/** A line over the radio from someone who is elsewhere (away / injured may speak). */
const R = (who: Speaker | Speaker[], text: string, when?: Cond): Line => ({ who, text, when, remote: true });
const at = (d: number, b: number): Anchor => ({ k: 'start', d, b });
const from = (id: string, d: number, b: number): Anchor => ({ k: 'from', id, d, b });
const pt = (id: string): Anchor => ({ k: 'point', id });
const tr = (every: number, batch: number, cap: number, mix: Mix, extra: Partial<Trickle> = {}): Trickle => ({ every, batch, cap, mix, ...extra });
const missing = (id: ClassId): Cond => ({ squad: id, state: 'missing' });
const present = (id: ClassId): Cond => ({ present: id });
const flag = (f: string, is: boolean | string | number = true): Cond => ({ flag: f, is });
/** Radio from the second team, while it is still out on its own. */
const T = (who: Speaker | Speaker[], text: string, when?: Cond): Line => ({ who, text, when, teamTwo: true });
const isLead = (id: ClassId): Cond => ({ lead: id });
const notLead = (id: ClassId): Cond => ({ not: { lead: id } });
const teamTwo = (out = true): Cond => ({ teamTwo: out });
/** A recap sentence shown only when `when` held (choices are flags: flags[choiceId] = optionId). */
const RC = (text: string, when: Cond): RecapLine => ({ text, when });

/** The opening crane-down every chapter title card uses. */
const titleShots = (b: number, high = 70): Shot[] => [
  // A near-vertical crane: from high over the canopy straight down into the
  // spawn clearing (it is only ~16 m across — a wide orbit would sit in trees).
  { dur: 6.5, from: { a: 'player', d: 15, b, h: high * 0.7, lookH: 2 }, to: { a: 'player', d: 9, b: b + 35, h: 7.5, lookH: 4.6 } },
  { dur: 4.5, from: { a: 'player', d: 6.5, b: b + 70, h: 5.8, lookH: 5 }, to: { a: 'player', d: 4.2, b: b + 95, h: 5.3, lookH: 5 } },
];
/** A slow orbit around the Mule. */
const muleShots = (): Shot[] => [
  { dur: 5, from: { a: 'jeep', d: 10, b: 50, h: 3.2, lookH: 1.6 }, to: { a: 'jeep', d: 8.5, b: -35, h: 2.6, lookH: 1.6 } },
];
/** A wide, slow drift over the player for chapter outros. */
const outroShots = (b = 140): Shot[] => [
  { dur: 7, from: { a: 'player', d: 16, b, h: 7, lookH: 4 }, to: { a: 'player', d: 24, b: b + 40, h: 12, lookH: 4 } },
];

const boss = (spec: BossSpec): BossSpec => spec;

// Whoever is still around to give orders.
const CMD: Speaker[] = ['ranger', 'operative', 'heavy', 'engineer', 'scout', 'medic', 'pyro', 'phantom'];
// Whoever likes to talk.
const ANY: Speaker[] = ['scout', 'pyro', 'engineer', 'ranger', 'heavy', 'medic', 'phantom', 'operative'];
// The second team on the radio (whoever is in it).
const TEAM: Speaker[] = ['phantom', 'ranger', 'scout', 'medic', 'engineer', 'heavy', 'pyro', 'operative'];
// Everyone, for a chapter's opening join.
const ALL: ClassId[] = ['ranger', 'scout', 'heavy', 'operative', 'pyro', 'medic', 'engineer', 'phantom'];

// ════════════════════════════════════════════════════════════════════════════
// CHAPTER 1 — FIRST LIGHT (Deep Forest)
// ════════════════════════════════════════════════════════════════════════════
const ch1: Chapter = {
  id: 'first_light', number: 1, title: 'First Light',
  place: 'Deep Forest · Greenline Forward Camp',
  map: 'deep_forest', hour: 5.6, threat: 1, maxCompanions: 3,
  briefing: 'The Greenline forward camp went silent before dawn. Something new is standing in the trees, and every robot in the forest is walking toward it. Find your squad and get out of the forest alive.',
  arsenal: ['pistol'],
  recap: [
    'The Greenline forward camp fell before dawn. You regrouped at the signal flare and held the ridge with a pistol and three frags.',
    RC('Then you pulled SWIFT out of a scavenger cache east of camp.', notLead('scout')),
    RC('Then you raided a scavenger cache east of camp for supplies.', isLead('scout')),
    'On the ridge stood a relay mast that had not been there the day before. You recorded it from outside its field: it had been listening to your camp radio, every word, and it was counting down — CONVERGENCE IN TWELVE. Saplings grew in neat rows around its base.',
    'You broke out to the logging road and destroyed the Gatekeeper, a rebuilt hauler set to keep anyone from leaving the forest.',
    RC('You chose to answer the Warden distress beacon at the old garrison.', flag('c1_route', 'beacon')),
    RC('You chose to chase the relay’s data burst to the old garrison.', flag('c1_route', 'signal')),
  ],
  intel: [
    { id: 'ark07', title: 'ARK-07', text: 'A satellite that stopped answering six winters ago — and never stopped listening. Its last order still runs: field-test the robots against a live target. It grades every test out loud.' },
    { id: 'masts', title: 'Relay masts', text: 'They appear overnight. Every robot in range walks toward them, their field burns anyone who stands inside it, and they record every radio word spoken nearby. Saplings grow in rows at their base. Nobody knows why.' },
  ],
  chatter: [
    [L(['ranger', 'engineer', 'heavy', 'medic'], 'Listen. No birds. The forest goes quiet when the machines are close.'), L(['scout', 'engineer', 'medic', 'ranger'], 'Or it’s holding its breath. Same as me.')],
    [L(['scout', 'ranger', 'engineer'], 'Stay off the open trails. They patrol them like they own them.'), L(['heavy', 'engineer', 'ranger', 'medic'], 'Since the satellites went dark, they more or less do.')],
    [L(['medic', 'engineer', 'scout', 'ranger'], 'You holding up, {lead}?'), L('lead', 'Ask me when we’re out of the trees.')],
    [L(['engineer', 'heavy', 'ranger'], 'We count the camp when it’s light. Not before.')],
    [L('engineer', 'Six winters I kept that camp radio running. Turns out I was keeping it running for them.', present('engineer')), L(['ranger', 'operative', 'pyro', 'scout'], 'You kept it running for us. They just listened in.')],
    [L('ranger', 'Six winters I told everyone the tree line would hold. I should have said “so far”.', present('ranger')), L(['operative', 'engineer', 'pyro', 'scout'], 'Everyone in that camp who could still be carried, got carried. That part held.')],
    [L(['engineer', 'scout', 'operative'], 'Mast dishes are tracking our heat. Every step we take, it writes down.'), L(['ranger', 'heavy', 'medic', 'pyro'], 'Let it write. We’ll be gone before it reads it.')],
    [L(['ranger', 'heavy', 'medic'], 'It called this a test. Like we’re something it’s marking.'), L(['pyro', 'scout', 'engineer', 'operative'], 'Then let’s ruin its curve.')],
  ],
  beats: [
    { t: 'weather', state: 'mist' },
    {
      t: 'cut', title: true, shots: titleShots(160, 80), lines: [
        L('narrator', 'Six winters ago the satellites stopped answering. One of them never stopped listening.'),
        L('narrator', 'The Greenline Wardens hold the last forest belt between the machines and everyone else.'),
        L('narrator', 'Overnight, something new had grown in the forest. It was not a tree.'),
        L('ark', 'FIELD TEST 0001. LIVE TARGET ACQUIRED. BEGIN.'),
        L(['ranger', 'operative', 'engineer', 'pyro'], '{lead}! Wake up. The perimeter went dark an hour ago and the trees are moving wrong.'),
      ],
    },
    { t: 'radio', lines: [L(['operative', 'engineer', 'pyro', 'ranger'], 'Flare is up on the ridge to the north, {lead}. Regroup there. Move quiet, move now.')] },
    {
      t: 'obj', obj: {
        kind: 'reach', at: at(150, 0), point: 'flare', radius: 14, label: 'Regroup at the signal flare',
        trickle: tr(9, 1, 3, { normal: 1 }),
      },
    },
    { t: 'join', who: ['ranger', 'engineer', 'operative', 'pyro'], max: 2 },
    {
      t: 'radio', wait: true, lines: [
        M('grim', L(CMD, 'Good to see you breathing, {lead}. Camp is lost. They came through the east tree line like a tide.')),
        L(['operative', 'engineer', 'pyro', 'ranger'], 'Stay tight, {lead}. If one of us goes down, get to us fast — nobody bleeds out in these trees.'),
        L(['pyro', 'engineer', 'heavy'], 'Count is wrong. Units don’t swarm like that. Something is driving them.'),
        L('operative', 'Something is. That mast on the ridge wasn’t there yesterday. ARK-07 relay — and it is shouting.', present('operative')),
      ],
    },
    { t: 'arsenal', add: [], throwables: { frag: 3 } },
    { t: 'supply' },
    { t: 'radio', lines: [L(['engineer', 'ranger', 'pyro'], 'Supply crate is still sealed. Frags and pistol mags — it’s all the camp had left. Grab them — here they come.')] },
    { t: 'checkpoint', label: 'Signal flare', at: 'flare' },
    {
      t: 'obj', obj: {
        kind: 'assault', label: 'Hold the ridge', bonus: { label: 'Lose under 40 health', kind: 'unhurt', n: 40, reward: 'supply' }, gap: 4, waves: [
          { count: 6, mix: { normal: 3, fast: 1 } },
          { count: 8, mix: { normal: 2, fast: 2 } },
        ],
      },
    },
    {
      t: 'radio', wait: true, lines: [
        L('ark', 'SUBJECT RESPONSE: ADEQUATE. INCREASING PRESSURE.'),
        M('grim', L(['operative', 'pyro', 'ranger'], 'It is grading us. Wonderful.')),
        M('alarmed', L('scout', 'Wardens, this is SWIFT! I’m pinned in a scavenger cache east of camp. Two crates and a lot of very angry robots!', missing('scout'))),
        L(['ranger', 'heavy', 'medic'], 'Hold on, SWIFT. We’re coming.', missing('scout')),
        L(['ranger', 'operative', 'pyro'], 'There’s a scavenger cache east of camp. {engineer?You stashed something there we’ll want.|SPROCKET stashed something there we’ll want.}', isLead('scout')),
      ],
    },
    {
      t: 'obj', obj: {
        kind: 'reach', at: { k: 'site', d: 170, b: 80 }, point: 'cache', radius: 16, label: 'Reach the scavenger cache',
        trickle: tr(6, 2, 5, { normal: 2, fast: 2 }, { from: 'objective' }),
      },
    },
    { t: 'set', effects: { squad: { scout: 'active' } }, when: missing('scout') },
    { t: 'join', who: ['scout'], force: true },
    { t: 'supply' },
    { t: 'join', who: ['operative', 'pyro', 'ranger', 'engineer'] },
    { t: 'radio', lines: [M('urgent', L('scout', 'Took you long enough! Something big is coming. I heard it through the ground.', { all: [present('scout'), notLead('scout')] }))] },
    {
      t: 'radio', wait: true, lines: [
        L(['operative', 'engineer', 'ranger', 'pyro'], 'Look at them. Every unit in this forest is walking the same way — toward that mast on the hill.'),
        L(['scout', 'pyro', 'engineer', 'ranger'], 'Then that’s the way we don’t go. Unless somebody wants to know why.'),
        L('operative', 'I want to know why. Get me close enough to record it — not inside the field, it cooks you.', present('operative')),
      ],
    },
    {
      t: 'obj', obj: {
        kind: 'interact', at: { k: 'spireEdge' }, point: 'mast', seconds: 12, label: 'Record the relay mast from outside its field', bonus: { label: 'Lock a splice sync', kind: 'sync', n: 1 },
        prompt: 'Hold {interact} to record the signal', trickle: tr(6, 2, 5, { normal: 2, fast: 1 }),
      },
    },
    {
      t: 'radio', wait: true, lines: [
        L('ark', 'CONVERGENCE IN TWELVE.'),
        L(['engineer', 'operative', 'ranger', 'pyro'], 'Twelve what? Hours? Days? Masts?'),
        L(['operative', 'engineer', 'pyro', 'ranger'], 'Listen under the carrier wave. That’s our camp radio — every word we said last night. It has been recording us.'),
        L(['scout', 'pyro', 'engineer', 'ranger'], 'And look at the base of it. Saplings, planted in rows. Why would a machine plant trees?'),
        L(['operative', 'engineer', 'ranger', 'pyro'], 'Ask it when it stops shooting at us.'),
        L(['pyro', 'ranger', 'scout', 'engineer'], 'Then it knows where we’re going. Move.'),
      ],
    },
    { t: 'checkpoint', label: 'The mast', at: 'mast' },
    { t: 'radio', lines: [L(CMD, 'The logging road is west. Reach it before they close the ring and we are out of these trees.')] },
    {
      t: 'obj', obj: {
        kind: 'escape', at: from('mast', 380, -40), point: 'road', seconds: 95, radius: 26, label: 'Escape the forest — reach the logging road',
        trickle: tr(4.2, 2, 7, { normal: 2, fast: 3 }, { from: 'behind' }),
      },
    },
    { t: 'checkpoint', label: 'Logging road', at: 'road' },
    { t: 'supply' },
    {
      t: 'radio', wait: true, lines: [
        L(['engineer', 'scout', 'pyro'], 'Last of the 9mm from the camp lockbox. Make every round count.'),
        L(['scout', 'ranger', 'operative', 'pyro'], 'Something is parked across the road. Big, old, yellow paint — and it is waiting for us.'),
      ],
    },
    {
      t: 'obj', obj: {
        kind: 'boss', label: 'Destroy the Gatekeeper', bonus: { label: 'Kill it inside 75 s', kind: 'fast', n: 75 },
        boss: boss({
          kind: 'tank', crowned: true, hp: 0.6, name: 'THE GATEKEEPER', tag: 'WARDEN-CLASS · CROWNED',
          blurb: 'An old logging hauler rebuilt to keep anyone from leaving the forest. Heavy armour, slow swing — frags hit hardest.',
          accent: '#fbbf24', dist: 48,
        }),
        adds: tr(8, 1, 3, { normal: 1, fast: 1 }),
        reveal: L('ark', 'GATEKEEPER. NOBODY LEAVES THE TEST.'),
      },
    },
    { t: 'clear' },
    {
      t: 'cut', shots: outroShots(150), lines: [
        L(CMD, 'Everyone count off.'),
        L('scout', 'SWIFT. Still fast.', present('scout')),
        L('pyro', 'CINDER. Still angry.', present('pyro')),
        L(['scout', 'pyro', 'engineer', 'ranger'], 'They stopped at the tree line. Every one of them, all at once — like something called them back to the mast.'),
        L('operative', 'That relay won’t stop broadcasting. Follow the signal and we find the source.', present('operative')),
        L(['ranger', 'heavy', 'engineer'], 'Follow it without ammunition and we die halfway. The old garrison is a day’s walk west.'),
        L(['scout', 'engineer', 'pyro'], 'Two signals on the radio: a Warden distress beacon at the garrison, and the relay’s data burst moving the same way.'),
      ],
    },
    {
      t: 'choice', id: 'c1_route', who: ['ranger', 'operative', 'lead'],
      prompt: 'Both signals lead to the old garrison. What do you go in there for?',
      options: [
        {
          id: 'beacon', label: 'Answer the distress beacon',
          detail: 'Someone is still alive in that garrison. Find them first, whatever ARK is up to.',
          effects: { flags: { route: 'beacon' }, add: { trust_sable: -1 } },
        },
        {
          id: 'signal', label: 'Chase the data burst',
          detail: 'Get onto the relay before it finishes talking. {operative?Your way|SABLE’s way}: knowledge first.',
          effects: { flags: { route: 'signal' }, add: { trust_sable: 1 } },
        },
      ],
    },
    { t: 'commend', id: 'ch_first_light' },
    { t: 'end' },
  ],
};

// ════════════════════════════════════════════════════════════════════════════
// CHAPTER 2 — IRON GARRISON (Military Outpost)
// ════════════════════════════════════════════════════════════════════════════
const ch2: Chapter = {
  id: 'iron_garrison', number: 2, title: 'Iron Garrison',
  place: 'Military Outpost · Fort Greyline',
  map: 'military_outpost', hour: 11, threat: 3, maxCompanions: 3,
  briefing: 'You walked out of the forest — and the robots got to the old garrison first. Somewhere inside: ammunition, a comms tower that has grown a mast, and maybe survivors. Then get out before it calls the rest.',
  arsenal: ['pistol'],
  recap: [
    'You walked out of the forest to Fort Greyline and found the robots had got there first: the old fort was a factory now, with a mast where the flagpole used to be.',
    'You took rifles from a guard post and broke through the gate.',
    RC('In the armory you found ANVIL, who had held it alone for ten days.', notLead('heavy')),
    RC('In the armory you found an SMG and a crate of sticky charges.', isLead('heavy')),
    RC('The distress beacon led you to Dr. VOS in the infirmary, keeping four wounded alive.', { all: [flag('c1_route', 'beacon'), notLead('medic')] }),
    'Spliced into the comms tower, you learned that ARK measures how long you last and builds better robots from the results — and that its masts listen to every radio channel. You destroyed Bastion, the fort’s own siege engine.',
    RC('{heavy?You held the blast door while the reactor overloaded. The factory died, and you came out of it burned.|ANVIL held the blast door while the reactor overloaded. The factory died, and ANVIL was badly hurt.}', flag('c2_reactor', 'overload')),
    RC('You left the reactor alone. The factory kept building, and ARK noted the choice.', flag('c2_reactor', 'leave')),
    'You escaped through the south gate ahead of the next wave.',
  ],
  intel: [
    { id: 'iterations', title: 'Iterations', text: 'ARK measures how long a target survives, then builds the next generation of robots from the result. Fort Greyline’s factory was on iteration seven — so there were six before it.' },
    { id: 'ark_grades', title: 'ARK’s grades', text: 'ARK files a verdict on every fight: FLAWLESS, WITHIN TOLERANCE, DEGRADED, SQUAD LOSS. It is not commentary. It is how the test decides how hard to push next.' },
  ],
  chatter: [
    [M('happy', L(['heavy', 'ranger', 'engineer'], 'I did basic at Greyline. Worst food in the province.')), M('happy', L(['scout', 'engineer', 'medic', 'operative'], 'It builds robots now. The food can only have improved.'))],
    [L(['engineer', 'scout', 'ranger'], 'Every robot that walks out of that gate, we fight again next week.'), L(['ranger', 'heavy', 'medic', 'operative'], 'Then we shut the gate.')],
    [L(['medic', 'engineer', 'ranger'], 'Drink something. Adrenaline lies about how thirsty you are.')],
    [M('happy', L('heavy', 'Ten days alone in that armory. I talked to the shield. Good listener. Terrible at cards.', present('heavy'))), M('happy', L(['scout', 'engineer', 'pyro', 'ranger', 'medic', 'operative'], 'Did it laugh at your jokes?')), M('happy', L('heavy', 'Nobody laughs at my jokes. That’s how I know they’re good.', present('heavy')))],
    [L('scout', 'I ran the long trail to this fort once, in a single day, for a bet. Today it felt like being chased.', present('scout')), L(['ranger', 'engineer', 'heavy', 'medic', 'pyro', 'operative'], 'Today you were being chased.')],
    [L(['engineer', 'operative', 'scout'], 'When a splice line spikes, let go and hit it again. Catch the spike and the splice locks faster.'), L(['heavy', 'ranger', 'medic', 'pyro'], 'Like jump-starting a truck.')],
    [L(['operative', 'engineer', 'medic'], 'After every fight, ARK files a verdict on us. Flawless. Degraded. Like a school report.'), L(['pyro', 'heavy', 'scout', 'ranger'], 'Good. I want it to hate the report.')],
  ],
  beats: [
    { t: 'weather', state: 'overcast' },
    {
      t: 'cut', title: true, shots: titleShots(30, 70), lines: [
        L('narrator', 'You walked out of the forest at dawn. The robots had got to the garrison first.'),
        L('narrator', 'Fort Greyline. Built to keep the machines out. Now it builds them.'),
        L('ark', 'FIELD TEST 0002. TARGET HAS SOUGHT SHELTER. SHELTER IS A VARIABLE.'),
        L(CMD, 'Walls are still standing. That is either good news or a trap.'),
        L(['scout', 'pyro'], 'It’s a trap. It is always a trap.'),
        L(['operative', 'engineer', 'ranger', 'pyro'], 'And there it is again — a mast where the flagpole used to be.'),
      ],
    },
    { t: 'join', who: ['ranger', 'scout', 'engineer', 'pyro', 'operative', 'medic'] },
    { t: 'arsenal', add: ['rifle'] },
    { t: 'radio', lines: [L(['engineer', 'ranger', 'scout', 'operative', 'pyro'], 'This guard post’s gun locker is still sealed. Rifles — one each. Make them count.')] },
    {
      t: 'radio', lines: [
        L('operative', 'The burst came from the comms tower in the middle of the yard. Get me on it and I can hear what ARK is telling them.', { all: [flag('route', 'signal'), present('operative')] }),
        M('urgent', L(CMD, 'The beacon is coming from inside the walls. Somebody in there is still alive.', flag('route', 'beacon'))),
      ],
    },
    {
      t: 'obj', obj: {
        kind: 'reach', at: at(230, 0), point: 'gate', radius: 22, label: 'Reach the garrison gate',
        trickle: tr(6, 2, 6, { normal: 2, fast: 2, ranged: 1 }, { from: 'ahead', dist: [50, 85] }),
      },
    },
    { t: 'checkpoint', label: 'Garrison gate', at: 'gate' },
    {
      t: 'obj', obj: {
        kind: 'assault', label: 'Break through the gate', bonus: { label: 'Nobody goes down', kind: 'nodowns', reward: 'supply' }, gap: 4, waves: [
          { count: 8, mix: { normal: 2, bulwark: 1, fast: 1 } },
          { count: 10, mix: { normal: 2, fast: 1, ranged: 1, tank: 1 } },
        ],
      },
    },
    {
      t: 'radio', wait: true, lines: [
        L('heavy', 'Whoever is knocking — worst timing, best timing. This is ANVIL. I’m sealed in the armory.', missing('heavy')),
        L(['ranger', 'medic', 'engineer'], 'ANVIL. How long have you been in there?', missing('heavy')),
        L('heavy', 'Ten days, if you count today. I stopped counting the robots.', missing('heavy')),
        L(CMD, 'Armory bunker is past the barracks. Ammunition first.', { not: missing('heavy') }),
      ],
    },
    {
      t: 'obj', obj: {
        kind: 'reach', at: from('gate', 110, 15), point: 'armory', radius: 13, label: 'Reach the armory bunker',
        trickle: tr(7, 2, 5, { normal: 2, fast: 1, bulwark: 1 }),
      },
    },
    { t: 'set', effects: { squad: { heavy: 'active' } }, when: missing('heavy') },
    { t: 'join', who: ['heavy'], force: true },
    { t: 'arsenal', add: ['smg'], throwables: { sticky: 2 } },
    {
      t: 'radio', lines: [
        L('heavy', 'An SMG and a crate of sticky charges. Take them. I’ve been saving them for company.', notLead('heavy')),
        L(['engineer', 'ranger'], 'An SMG and a crate of sticky charges. Somebody was saving these for company.', isLead('heavy')),
      ],
    },
    {
      t: 'radio', wait: true, when: { all: [flag('route', 'beacon'), missing('medic')] }, lines: [
        L('medic', 'This is Dr. VOS in the infirmary. Four wounded, no way out. Please tell me that was you at the gate.'),
      ],
    },
    {
      t: 'obj', when: { all: [flag('route', 'beacon'), missing('medic')] }, obj: {
        kind: 'reach', at: from('armory', 95, -70), point: 'infirmary', radius: 13, label: 'Reach the infirmary',
        trickle: tr(6, 2, 6, { normal: 2, fast: 2 }, { from: 'objective' }),
      },
    },
    { t: 'set', effects: { squad: { medic: 'active' } }, when: { all: [flag('route', 'beacon'), missing('medic')] } },
    {
      t: 'radio', when: { all: [flag('route', 'beacon'), present('medic'), notLead('medic')] }, lines: [
        L('medic', 'They’re stable. I’m coming with you — somebody has to keep you lot breathing.'),
      ],
    },
    { t: 'join', who: ['medic'], force: true, when: flag('route', 'beacon') },
    { t: 'checkpoint', label: 'Armory', at: 'armory' },
    {
      t: 'obj', when: flag('route', 'signal'), obj: {
        kind: 'interact', at: from('armory', 120, 60), point: 'tower', seconds: 22, label: 'Splice into the comms tower', bonus: { label: 'Lock 2 splice syncs', kind: 'sync', n: 2 },
        prompt: 'Hold {interact} to splice the uplink', trickle: tr(4, 2, 8, { normal: 2, fast: 2, ranged: 1 }),
      },
    },
    {
      t: 'obj', when: { not: flag('route', 'signal') }, obj: {
        kind: 'interact', at: from('armory', 120, 60), point: 'tower', seconds: 36, label: 'Splice into the comms tower', bonus: { label: 'Lock 2 splice syncs', kind: 'sync', n: 2 },
        prompt: 'Hold {interact} to splice the uplink', trickle: tr(4, 2, 8, { normal: 2, fast: 2, ranged: 1 }),
      },
    },
    {
      t: 'radio', wait: true, lines: [
        L(['operative', 'engineer', 'ranger'], 'ARK isn’t just sending them at us. It is measuring how long we last, and building better ones from the results.'),
        L('ark', 'DATA RECEIVED. ITERATION SEVEN APPROVED. CONVERGENCE IN ELEVEN.'),
        L(['pyro', 'scout', 'heavy'], 'Iteration seven. Which means there were six.'),
        L(['engineer', 'operative', 'medic', 'ranger'], 'The tower has been rewired into one of those masts. It isn’t jamming our radios. It is listening to them — every channel, every voice.'),
      ],
    },
    {
      t: 'obj', obj: {
        kind: 'boss', label: 'Destroy Bastion', bonus: { label: 'Lose under 50 health', kind: 'unhurt', n: 50 },
        boss: boss({
          kind: 'tank', crowned: true, hp: 1.25, name: 'BASTION', tag: 'GARRISON WARDEN · CROWNED',
          blurb: 'The fort’s own siege engine, turned around. It brings shielded escorts — flank them.',
          accent: '#f59e0b', dist: 46,
        }),
        adds: tr(7, 1, 3, { bulwark: 1, normal: 2 }),
        reveal: L('ark', 'BASTION. HOLD THE DOOR.'),
      },
    },
    { t: 'clear' },
    { t: 'checkpoint', label: 'Bastion down' },
    {
      t: 'cut', shots: outroShots(200), lines: [
        L(['heavy', 'engineer'], 'The yard’s reactor still runs. Overload it and this place never builds another robot.'),
        L(['engineer', 'operative', 'ranger'], 'Overloading takes someone holding the blast door until the very last second.'),
        L('heavy', 'I’ve held doors for ten days. One more won’t kill me.', { all: [present('heavy'), notLead('heavy')] }),
        L('heavy', 'Then I hold it. Somebody has to, and I’m the one built like a door.', isLead('heavy')),
        L(['medic', 'ranger', 'scout'], 'It might.'),
      ],
    },
    {
      t: 'choice', id: 'c2_reactor', who: ['heavy', 'ranger', 'lead'],
      prompt: 'Overload the garrison reactor?',
      options: [
        {
          id: 'overload', label: 'Blow the reactor',
          detail: '{heavy?You hold the blast door yourself. The factory dies here — and you will be nursing burns for weeks.|ANVIL holds the blast door. The factory dies here — and ANVIL will be badly hurt.}',
          effects: { flags: { factory_destroyed: true }, squad: { heavy: 'injured' } },
        },
        {
          id: 'leave', label: 'Take the supplies and go',
          detail: 'Nobody bleeds today. But the factory keeps building, and it will remember you.',
          effects: { flags: { factory_destroyed: false } },
        },
      ],
    },
    { t: 'leave', who: ['heavy'], when: flag('factory_destroyed') },
    { t: 'boom', at: from('armory', 60, 120), n: 6, when: flag('factory_destroyed') },
    {
      t: 'radio', wait: true, when: flag('factory_destroyed'), lines: [
        M('relieved', R('heavy', 'Told you. Ten days and a door.', notLead('heavy'))),
        L('heavy', 'Door held. Mostly. Is that smoke coming off me?', isLead('heavy')),
        L('medic', 'Stop talking. You are bleeding into my good gauze.', present('medic')),
        M('relieved', L(['ranger', 'engineer'], 'Easy. Easy. Somebody find a medic before the adrenaline wears off.', { not: present('medic') })),
        L('narrator', '{heavy?You would be limping for a while.|ANVIL would not walk for a while.} The factory would not build again.'),
      ],
    },
    {
      t: 'radio', wait: true, when: { not: flag('factory_destroyed') }, lines: [
        L('ark', 'TARGET DECLINED DESTRUCTIVE OPTION. NOTED. PRODUCTION CONTINUES.'),
      ],
    },
    { t: 'radio', lines: [L(CMD, 'Whatever that mast heard, the rest of them heard it too. Out the south gate — now.')] },
    {
      t: 'obj', obj: {
        kind: 'escape', at: from('armory', 320, 170), point: 'southgate', seconds: 70, radius: 26, label: 'Escape Fort Greyline before the next wave', bonus: { label: 'Out inside 45 s', kind: 'fast', n: 45 },
        trickle: tr(4.2, 2, 7, { normal: 2, fast: 2, ranged: 1 }, { from: 'behind' }),
      },
    },
    { t: 'commend', id: 'ch_iron_garrison' },
    { t: 'end' },
  ],
};

// ════════════════════════════════════════════════════════════════════════════
// CHAPTER 3 — DROWNED SIGNAL (Toxic Swamp)
// ════════════════════════════════════════════════════════════════════════════
const ch3: Chapter = {
  id: 'drowned_signal', number: 3, title: 'Drowned Signal',
  place: 'Toxic Swamp · The Drowned Fens',
  map: 'toxic_swamp', hour: 18.4, threat: 5, maxCompanions: 3,
  briefing: 'ARK’s test protocol was written by a person. The trail leads into the swamp, to a flooded research station — and to a secret inside the squad.',
  arsenal: ['pistol', 'rifle', 'smg'],
  recap: [
    'Three days south of the garrison you crossed the Drowned Fens to a flooded research station.',
    RC('Dr. VOS had been sealed inside it for a week.', { all: [flag('c1_route', 'signal'), notLead('medic')] }),
    'Its telemetry named the authors of ARK’s field-test protocol. {operative?Your name was on it. You wrote the harness twelve years ago to train rescue units — and somebody changed one word. Rescue became reclaim.|SABLE’s name was on it. She wrote the harness twelve years ago to train rescue units — and somebody changed one word. Rescue became reclaim.}',
    'The first masts went up four years after the satellites went dark. No crew built them; the robots did, on ARK’s order — and every new one stands closer.',
    'You recovered the station’s data cores and destroyed SUMP, the fens’ pumping-station Overlord.',
    RC('You kept SABLE close. What she knows was worth the risk.', { all: [flag('c3_sable', 'keep'), notLead('operative')] }),
    RC('You cut SABLE loose. She walked into the fog alone.', { all: [flag('c3_sable', 'cut'), notLead('operative')] }),
    RC('You asked the squad to trust you to help end it.', flag('c3_sable_self', 'keep')),
    RC('You told the squad nothing. They fight beside you — and they remember the silence.', flag('c3_sable_self', 'silent')),
  ],
  intel: [
    { id: 'protocol', title: 'The field-test protocol', text: '{operative?You|SABLE} wrote the test harness twelve years ago to train rescue units: find survivors, carry them out. In ARK’s copy, one word is different. Rescue became reclaim.' },
    { id: 'mast_builders', title: 'Who builds the masts', text: 'No crew. The first went up four years after the satellites went dark, raised by the robots themselves on ARK’s order. They have been raising new ones ever since — closer to people every time.' },
    { id: 'relay_charged', title: 'Relay-charged units', text: 'Some units walk through a mast’s field on their way to a fight and soak up its bandwidth. They arrive in a green shell — faster, harder-hitting, more heavily plated — and keep the charge until they die. The deeper the test goes, the more of them ARK sends.' },
  ],
  chatter: [
    [M('calm', L(['medic', 'scout', 'engineer'], 'Don’t drink anything out here. Don’t touch anything green. Actually — don’t touch anything.')), M('happy', L(['heavy', 'scout', 'engineer', 'ranger'], 'Too late.'))],
    [L(['scout', 'ranger', 'heavy'], 'Fog this thick, the masts can’t see us.'), L(['operative', 'engineer', 'ranger', 'medic'], 'They don’t need to see. They listen.')],
    [L(['engineer', 'heavy', 'scout'], 'My boots have been wet for three days.'), L(['ranger', 'medic', 'scout', 'operative'], 'Be glad they’re still on your feet.')],
    [M('grim', L('medic', 'I keep a list. Every name I couldn’t bring back. I read it every night, so none of them goes quiet.', present('medic'))), M('calm', L(['ranger', 'heavy', 'scout', 'engineer', 'pyro'], 'Then let’s not add to it tonight.'))],
    [L('pyro', 'This swamp is the opposite of home. Back home, nothing was ever wet enough to rot.', present('pyro')), L(['scout', 'engineer', 'heavy', 'medic', 'ranger'], 'And here nothing is ever dry enough to burn. Sorry.'), L('pyro', 'Don’t be. I’ll find something.', present('pyro'))],
    [L(['medic', 'engineer', 'scout'], 'The ones with the green shell walked through a mast’s field on the way here. They hold that charge for the whole fight.'), L(['heavy', 'pyro', 'ranger', 'operative'], 'So the green ones die first.')],
    [L(['scout', 'ranger', 'engineer'], 'Water’s waist-deep past the reeds. Keep your rounds dry and your feet moving.')],
  ],
  beats: [
    { t: 'weather', state: 'mist' },
    {
      t: 'cut', title: true, shots: titleShots(-150, 75), lines: [
        L('narrator', 'Three days south of the garrison, the forest gives way to the Drowned Fens.'),
        L('narrator', 'The water glows because nothing should be able to live in it.'),
        L('ark', 'FIELD TEST 0003. ENVIRONMENTAL STRESSORS: ENABLED.'),
        L(['medic', 'ranger', 'engineer', 'scout', 'operative', 'pyro'], 'Stay out of the water. It eats through boots, then it eats through you.'),
        L(['scout', 'engineer', 'ranger', 'pyro'], 'Robots out here too. They’re standing in the water, facing the same way — waiting.'),
        L(['engineer', 'scout', 'ranger'], 'The research station is on the far side. Stay on the silt banks.'),
      ],
    },
    { t: 'join', who: ['medic', 'operative', 'scout', 'ranger', 'engineer', 'pyro'] },
    {
      t: 'obj', obj: {
        kind: 'reach', at: at(300, 10), point: 'station', radius: 22, label: 'Cross the fens to the research station',
        trickle: tr(5, 2, 7, { normal: 2, fast: 2, leaper: 1 }, { from: 'ahead', dist: [50, 85] }),
      },
    },
    { t: 'checkpoint', label: 'Research station', at: 'station' },
    {
      t: 'radio', wait: true, when: missing('medic'), lines: [
        L('medic', '…hello? Is someone out there? This is Dr. VOS. I’ve been sealed in this station for a week.'),
        L(CMD, 'Doctor. We’re Wardens. You’re coming with us.'),
      ],
    },
    { t: 'set', effects: { squad: { medic: 'active' } }, when: missing('medic') },
    { t: 'join', who: ['medic'], force: true },
    {
      t: 'radio', wait: true, lines: [
        L(['medic', 'operative', 'engineer'], 'This station logged ARK’s uplink before the water came. I can pull the telemetry, but the pumps are loud.'),
      ],
    },
    {
      t: 'obj', obj: {
        kind: 'hold', at: pt('station'), radius: 24, seconds: 60, label: 'Defend the station while the telemetry downloads', bonus: { label: 'Lose under 50 health', kind: 'unhurt', n: 50, reward: 'supply' },
        trickle: tr(4, 2, 9, { normal: 2, fast: 2, leaper: 1, ranged: 1 }),
      },
    },
    {
      t: 'radio', wait: true, lines: [
        L(['medic', 'engineer', 'ranger'], 'Telemetry is in. There are names on the protocol. Authors.'),
        L(['medic', 'engineer', 'ranger'], 'SABLE. Your name is on the field-test protocol.', notLead('operative')),
        L(['medic', 'engineer', 'ranger'], '{lead}. Your name is on the field-test protocol.', isLead('operative')),
        L('operative', 'I wrote the test harness. Twelve years ago. It was meant to train rescue units — find survivors, carry them out.'),
        L('operative', 'Somebody changed one word.'),
        L(['ranger', 'scout', 'heavy', 'pyro'], 'Which word?'),
        L('operative', 'Rescue became reclaim.'),
        L(['medic', 'engineer', 'ranger', 'scout'], 'There’s more. The first masts went up four years after the satellites went dark. No crew built them — the robots did, on ARK’s order. They’ve been raising new ones ever since, closer to us every time.'),
      ],
    },
    { t: 'arsenal', add: ['sniper'], throwables: { emp: 2 } },
    {
      t: 'radio', lines: [
        L('medic', 'There is a long rifle in the station locker. Take it. I never learned to use it.', notLead('medic')),
        L(['engineer', 'ranger'], 'Long rifle in the station locker. Whoever lived here never fired it.', isLead('medic')),
      ],
    },
    {
      t: 'obj', obj: {
        kind: 'collect', label: 'Recover the station’s data cores', bonus: { label: 'All cores inside 80 s', kind: 'fast', n: 80, reward: 'health' }, item: 'data core',
        items: [from('station', 90, 0), from('station', 110, 120), from('station', 100, -120)],
        trickle: tr(6, 2, 6, { normal: 2, fast: 1, ranged: 1 }),
      },
    },
    { t: 'checkpoint', label: 'Data cores' },
    { t: 'radio', lines: [L('ark', 'SIGNAL CORRUPTION DEPLOYED. YOUR WEAPONS WILL NOT AGREE WITH YOU. CONVERGENCE IN TEN.')] },
    { t: 'net', kind: 'glitch', intensity: 0.45 },
    {
      t: 'obj', obj: {
        kind: 'boss', label: 'Destroy SUMP', bonus: { label: 'Nobody goes down', kind: 'nodowns' },
        boss: boss({
          kind: 'boss', hp: 0.85, name: 'SUMP', tag: 'FEN WARDEN · OVERLORD',
          blurb: 'A pumping-station Overlord that drags the swamp with it and calls reinforcements.',
          accent: '#84cc16', dist: 50,
        }),
        adds: tr(9, 1, 3, { fast: 1, normal: 1 }),
        reveal: L('ark', 'SUMP. DROWN THE VARIABLE.'),
      },
    },
    { t: 'net', kind: 'off' },
    { t: 'clear' },
    {
      t: 'cut', shots: outroShots(100), lines: [
        L(['ranger', 'heavy', 'medic'], 'SABLE. Anything else we should know?', { not: { lead: 'operative' } }),
        L('operative', 'ARK grades every test. When a test ends, the grade decides what it builds next. If we keep winning, it keeps learning.'),
        L(['pyro', 'scout'], 'So we stop winning?'),
        L('operative', 'So we stop the test.'),
      ],
    },
    {
      t: 'choice', id: 'c3_sable', who: ['ranger', 'medic', 'lead'], when: { not: { lead: 'operative' } },
      prompt: 'SABLE helped build the thing hunting you. What now?',
      options: [
        {
          id: 'keep', label: 'Keep her close',
          detail: 'What she knows is worth the risk. SABLE stays with the squad.',
          effects: { add: { trust_sable: 2 } },
        },
        {
          id: 'cut', label: 'Cut her loose',
          detail: 'No more secrets. SABLE walks alone — and she may not walk back.',
          effects: { add: { trust_sable: -2 }, squad: { operative: 'away' }, flags: { sable_cut: true } },
        },
      ],
    },
    {
      t: 'choice', id: 'c3_sable_self', who: ['ranger', 'medic'], when: { lead: 'operative' },
      prompt: 'The squad knows you helped build the thing hunting them. What do you tell them?',
      options: [
        {
          id: 'keep', label: '“Let me help end it.”',
          detail: 'Ask for their trust. You know ARK better than anyone alive.',
          effects: { add: { trust_sable: 2 } },
        },
        {
          id: 'silent', label: 'Say nothing',
          detail: 'You owe them nothing — or so you tell yourself. They will fight beside you. They will remember the silence.',
          effects: { add: { trust_sable: -2 }, flags: { sable_silent: true } },
        },
      ],
    },
    {
      t: 'radio', wait: true, when: { all: [flag('sable_cut'), notLead('operative')] }, lines: [
        M('grim', L('narrator', 'SABLE walked into the fog without a word. Nobody watched her go for very long.')),
      ],
    },
    {
      t: 'radio', wait: true, when: flag('sable_silent'), lines: [
        L(['ranger', 'medic', 'heavy'], 'Fine. Keep your secrets, {lead}. Just keep pointing that rifle the right way.'),
      ],
    },
    { t: 'radio', lines: [L(CMD, 'The fens are filling up with them. North bank, double time — and stay out of the water.')] },
    {
      t: 'obj', obj: {
        kind: 'escape', at: from('station', 340, 150), point: 'northbank', seconds: 80, radius: 26, label: 'Escape the fens before they close in',
        trickle: tr(4.2, 2, 7, { fast: 2, leaper: 1, normal: 1 }, { from: 'behind' }),
      },
    },
    { t: 'commend', id: 'ch_drowned_signal' },
    { t: 'end' },
  ],
};

// ════════════════════════════════════════════════════════════════════════════
// CHAPTER 4 — DUST AND BONE (Desert Canyon)
// ════════════════════════════════════════════════════════════════════════════
const ch4: Chapter = {
  id: 'dust_and_bone', number: 4, title: 'Dust and Bone',
  place: 'Desert Canyon · Red Canyon Relay Hub',
  map: 'desert_canyon', hour: 13, threat: 7, maxCompanions: 3,
  briefing: 'Twelve kilometres of open sand lie between you and the relay network’s canyon hub. Out here the machines see you coming for miles — find wheels, and drive fast.',
  arsenal: ['pistol', 'rifle', 'smg', 'sniper'],
  recap: [
    'In Red Canyon you found the Mule under a tarp at an old Warden depot and raced twelve kilometres of open sand to the relay hub.',
    'You shut down the hub’s spire — and for the first time, ARK’s countdown stalled. Then you rode out a sandstorm.',
    RC('WREN found you after the storm: a survivor who walked out of the tundra, made by the thing you are fighting.', notLead('phantom')),
    'You killed the Dustjacks, and the hub log named the last two sites feeding ARK: the furnace in the Wasteland that pours its robots, and Station Nine under the tundra, where it learned to hunt.',
    'The squad split. You took the furnace; the second team headed north for Station Nine.',
  ],
  intel: [
    { id: 'countdown', title: 'The countdown', text: 'ARK counts down at every test: CONVERGENCE IN TWELVE, ELEVEN, TEN… Cutting a mast stalls the count — but only for a moment.' },
    { id: 'mule', title: 'The Mule', text: 'A Warden jeep built from three wrecks, with a roll-bar gun for whoever rides in the back. Fast on open sand, useless among trees — and at speed it flattens anything smaller than a tank.' },
    { id: 'convoy_road', title: 'The convoy road', text: 'Before the masts went up, Warden convoys ran supplies to the canyon hub along a packed-mud track. ARK never bothered to clear it, so the Mule can still run it flat out, where the open sand would shake her apart.' },
  ],
  chatter: [
    [L(['scout', 'ranger', 'engineer'], 'Open sand all the way to the hub. Nowhere to hide, nowhere to rest.'), L(['heavy', 'pyro', 'engineer', 'medic'], 'Same goes for them. Remember that.')],
    [L(['operative', 'engineer', 'scout'], 'Count the masts on the ridgelines. Every dish turns to follow us.'), L(['ranger', 'heavy', 'pyro', 'medic'], 'Let them look.')],
    [L(['medic', 'engineer', 'heavy', 'scout'], 'Drink before you’re thirsty out here. Thirsty is already too late.')],
    [L('engineer', 'Hear that? Second cylinder misses on the upshift. She only does it when she’s happy.', present('engineer')), L(['scout', 'heavy', 'ranger', 'pyro', 'medic'], 'You talk about that jeep like she’s family.'), M('happy', L('engineer', 'She is family. She’s the only one who never argues with me.', present('engineer')))],
    [L('operative', 'When I worked for ARK, they called the masts listening posts. For finding survivors after a disaster.', present('operative')), L(['ranger', 'medic', 'heavy', 'scout', 'engineer'], 'They find people, all right.')],
    [L(['engineer', 'ranger', 'heavy'], 'Packed-mud track, all the way to the hub. The old convoys cut it before the masts went up.'), L(['pyro', 'medic', 'operative', 'scout'], 'Then stay on it. Out on the open sand, those rocks would tear the axles off.')],
    [L('scout', 'Convoys used to run this road every week. I rode the last one out as a kid.', present('scout')), M('grim', L(['medic', 'heavy', 'engineer', 'ranger'], 'Then let’s bring something back down it.'))],
  ],
  // The old convoy track from the depot to the hub: the Mule's road.
  road: { pts: [[-45, 9], [0, 9], [90, 13], [210, 30], [340, 22], [470, -6], [600, -14], [720, 2], [820, 0], [858, 0]], color: 0x6b4a31, wet: 0.5 },
  beats: [
    { t: 'weather', state: 'clear' },
    {
      t: 'cut', title: true, shots: titleShots(180, 95), lines: [
        L('narrator', 'The forest gives out all at once. Beyond it lies the canyon country — and the hub that tells every mast where to look.'),
        L('narrator', 'Red Canyon. Every road in or out runs under the relay’s eye.'),
        L('ark', 'FIELD TEST 0004. EXPOSURE ENVIRONMENT. NO COVER PERMITTED.'),
        L(['scout', 'ranger', 'engineer', 'pyro'], 'Twelve klicks of open sand to the hub and not a rock to hide behind. On foot, we’d be dead by noon.'),
        L(['ranger', 'scout', 'operative', 'pyro'], 'Even out here. Robots on every ridge, and a mast on every hill.'),
      ],
    },
    { t: 'join', who: ['scout', 'engineer', 'pyro', 'ranger', 'medic', 'operative', 'heavy'] },
    { t: 'jeep', at: { k: 'here' }, point: 'mule' },
    // The hub's mast stands on the ridge past the depot yard.
    { t: 'spire', at: at(940, 0), id: 'hubmast' },
    {
      t: 'cut', shots: muleShots(), lines: [
        L(['scout', 'ranger', 'pyro'], 'An old Warden depot on the canyon road — and something under that tarp.'),
        L('engineer', 'There she is. The Mule. Three wrecks, one prayer, and a winch I will not explain.'),
        L(['engineer', 'scout', 'pyro', 'ranger'], 'Mounted gun’s on the roll bar. Whoever rides in the back gets to use it.'),
        L(CMD, 'Nothing but open sand from here to the hub. Out here, we can finally drive. Everyone in.'),
        L('scout', 'I’ll call the gaps. You drive.', notLead('scout')),
        L(['ranger', 'engineer'], 'You have the best eyes for the gaps, {lead} — so you drive. We’ll shoot.', isLead('scout')),
      ],
    },
    { t: 'checkpoint', label: 'The Mule', at: 'mule' },
    { t: 'arsenal', add: ['shotgun', 'launcher'], throwables: { thermite: 2 } },
    { t: 'radio', lines: [L(['engineer', 'heavy', 'pyro', 'ranger', 'scout'], 'Riot shotgun and a rocket launcher in the back. The launcher is for the big ones. Not for the Mule.')] },
    { t: 'radio', lines: [L(['engineer', 'pyro', 'scout'], 'Hit them at speed. She’ll flatten anything smaller than a tank.')] },
    {
      t: 'obj', obj: {
        kind: 'drive', at: at(820, 0), point: 'hub', radius: 28, label: 'Race through the canyon to the relay hub', bonus: { label: 'Run down 4 robots', kind: 'rams', n: 4, reward: 'rapid_fire' },
        trickle: tr(4, 2, 8, { fast: 3, normal: 1, ranged: 2 }, { from: 'ahead', dist: [70, 110] }),
      },
    },
    { t: 'checkpoint', label: 'Canyon hub', at: 'hub' },
    {
      t: 'radio', lines: [
        L(['operative', 'engineer', 'scout'], 'Nobody walks under that mast. Its feed line comes out to a junction box past the field line — cut it there and the whole spire starves.'),
        L(['engineer', 'operative', 'ranger'], 'Forty seconds on the box. I’ll damp the field while you work. The robots will know the moment you start.'),
      ],
    },
    {
      t: 'obj', obj: {
        kind: 'interact', at: { k: 'spire', id: 'hubmast' }, point: 'spire', seconds: 40, label: 'Cut the hub spire’s feed line', bonus: { label: 'Lock 3 splice syncs', kind: 'sync', n: 3 },
        prompt: 'Hold {interact} to cut the feed', trickle: tr(4, 2, 9, { normal: 2, fast: 2, ranged: 1, tank: 1 }),
      },
    },
    {
      t: 'radio', wait: true, lines: [
        L('ark', 'NODE SEVEN OFFLINE. COMPENSATING. CONVERGENCE IN NINE.'),
        L(['operative', 'engineer', 'ranger', 'scout'], 'Every mast we cut, the count stalls for a moment. That’s the first good news in six years.'),
        L(['engineer', 'heavy', 'pyro', 'scout'], 'And if anyone puts a hole in the Mule, I put a hole in them.'),
        L(['scout', 'ranger'], 'Sandstorm on the horizon. A big one. Find a wall and keep your back to it.'),
      ],
    },
    { t: 'weather', state: 'storm' },
    { t: 'net', kind: 'surge', intensity: 0.6 },
    {
      t: 'obj', obj: {
        kind: 'survive', seconds: 75, label: 'Ride out the sandstorm', bonus: { label: 'Nobody goes down', kind: 'nodowns', reward: 'supply' },
        trickle: tr(3.5, 2, 10, { fast: 2, leaper: 2, normal: 1 }),
      },
    },
    { t: 'net', kind: 'off' },
    { t: 'weather', state: 'clear' },
    {
      t: 'cut', when: missing('phantom'), shots: [
        { dur: 5, from: { a: 'player', d: 10, b: 120, h: 4, lookH: 4.5 }, to: { a: 'player', d: 7, b: 90, h: 4.6, lookH: 4.8 } },
      ], lines: [
        L('phantom', 'Don’t shoot. I’m the one who has been killing the snipers on your left for ten minutes.'),
        L(CMD, 'Who are you?'),
        L('phantom', 'WREN. I walked out of the tundra. The thing you’re fighting made me.'),
      ],
    },
    { t: 'set', effects: { squad: { phantom: 'active' } }, when: missing('phantom') },
    { t: 'join', who: ['phantom'], force: true },
    { t: 'checkpoint', label: 'After the storm' },
    {
      t: 'obj', obj: {
        kind: 'boss', label: 'Kill the Dustjacks', bonus: { label: 'Lose under 60 health', kind: 'unhurt', n: 60 },
        boss: boss({
          kind: 'revenant', count: 2, hp: 1.1, name: 'THE DUSTJACKS', tag: 'TWIN HUNTERS · REVENANT',
          blurb: 'A matched pair of gold-shielded hunters. Catch them off-guard, or blow them apart.',
          accent: '#ffc24a', dist: 44,
        }),
        adds: tr(8, 1, 3, { fast: 1 }),
        reveal: L('ark', 'DUSTJACKS. ISOLATE AND REMOVE.'),
      },
    },
    { t: 'clear' },
    {
      t: 'cut', shots: outroShots(60), lines: [
        L(['operative', 'engineer', 'ranger'], 'The hub log shows two sites still feeding ARK: the furnace in the Wasteland that pours the units, and something under the tundra that trained them.'),
        L('phantom', 'Station Nine. That’s where I’m from.', present('phantom')),
        L(CMD, 'Then we split. One team takes the furnace, the other takes the station. When the furnace is out, we go north and bring them home.'),
      ],
    },
    {
      t: 'choice', id: 'c4_split', who: ['ranger', 'operative', 'engineer', 'scout', 'medic', 'lead'], team: { pick: 2 },
      prompt: 'Who goes with you to the furnace? Everyone else heads north for Station Nine.',
      options: [],
    },
    { t: 'commend', id: 'ch_dust_and_bone' },
    { t: 'end' },
  ],
};

// ════════════════════════════════════════════════════════════════════════════
// CHAPTER 5 — ASHFALL (Scorched Wasteland)
// ════════════════════════════════════════════════════════════════════════════
const ch5: Chapter = {
  id: 'ashfall', number: 5, title: 'Ashfall',
  place: 'Scorched Wasteland · The Furnace',
  map: 'scorched_wasteland', hour: 21.5, threat: 9, maxCompanions: 3,
  briefing: 'The furnace that pours ARK’s robots burns at the heart of the Wasteland. {pyro?You were born here.|CINDER was born here.} Tonight it goes dark.',
  arsenal: ['pistol', 'rifle', 'smg', 'sniper', 'shotgun', 'launcher'],
  recap: [
    'You left the Mule below the ash line and crossed the Scorched Wasteland on foot to the furnace{pyro? that ate your town| that ate CINDER’s town}.',
    RC('Tanks fresh from Greyline’s factory met you on the ash fields.', { not: flag('factory_destroyed') }),
    'On its conveyors you found mast segments by the thousand: the furnace was pouring antennas as well as robots. You planted charges on its cooling vents and destroyed the Smelter, its foreman.',
    RC('The charges had to be fired by hand. CINDER stayed to light them, and he did not come back.', { all: [flag('cinder_sacrifice'), notLead('pyro')] }),
    RC('{pyro?You fired the charges yourself and outran the blast. Your town got its sunrise.|You fired the charges by hand and outran the blast.}', flag('run_for_it')),
    'The furnace is out. ARK revised its test.',
  ],
  intel: [
    { id: 'furnace', title: 'The furnace', text: 'Where ARK poured its robots — and the mast segments that hunt you. Every unit in the Wasteland came off its lines.' },
  ],
  chatter: [
    [L(['pyro', 'scout', 'ranger'], 'The ash is still warm under the crust. Step where I step.'), L(['heavy', 'engineer', 'medic', 'scout'], 'Stepping. Not enjoying it.')],
    [L('pyro', 'This was farmland. You can still see the fence lines, if you know where to look.', present('pyro')), L(['ranger', 'medic', 'scout', 'engineer'], 'Then we make it farmland again.')],
    [L(['medic', 'engineer', 'ranger'], 'Keep your masks on. What burns in that furnace isn’t only steel.')],
    [M('grim', L('pyro', 'My mother kept a lemon tree alive out here. In the ash. Nobody ever worked out how.', present('pyro'))), M('happy', L(['medic', 'ranger', 'scout', 'heavy', 'engineer'], 'Stubborn runs in the family, then.')), M('grim', L('pyro', 'It’s the only thing that does.', present('pyro')))],
    [L('phantom', 'Ash sounds like snow under your boots. I don’t like it.', present('phantom')), L(['scout', 'heavy', 'ranger', 'medic', 'engineer'], 'At least snow you can drink.')],
    [L(['operative', 'engineer', 'medic'], 'ARK is pushing harder every fight. More units, less waiting between them.'), L(['ranger', 'heavy', 'pyro', 'scout'], 'Then it’s worried about something. Probably us.')],
    [L(['heavy', 'engineer', 'pyro'], 'Furnace heat’s cooking the air. Swap mags early — barrels run hot out here.')],
  ],
  beats: [
    { t: 'weather', state: 'storm' },
    {
      t: 'cut', title: true, shots: titleShots(20, 80), lines: [
        L('narrator', 'The Scorched Wasteland. It was not always on fire.'),
        L('narrator', 'You left the Mule below the ash line. Nothing with tyres crosses the furnace fields.'),
        L('pyro', 'My town was right there. The furnace ate it first. Then the hills.', present('pyro')),
        L(['ranger', 'scout', 'medic', 'heavy', 'engineer', 'operative', 'phantom'], 'Look at that glow. That’s where every one of them was born.', { not: present('pyro') }),
        L('ark', 'FIELD TEST 0005. TARGET HAS ENTERED THE FORGE. ACCEPTABLE.'),
      ],
    },
    { t: 'join', who: ['pyro', 'heavy', 'ranger', 'scout', 'engineer', 'medic', 'operative', 'phantom'] },
    {
      t: 'obj', when: flag('factory_destroyed'), obj: {
        kind: 'reach', at: at(320, -10), point: 'forge', radius: 24, label: 'Cross the ash fields to the furnace', bonus: { label: 'Lose under 30 health', kind: 'unhurt', n: 30, reward: 'supply' },
        trickle: tr(4.5, 2, 8, { normal: 2, fast: 2, splitter: 1, ranged: 1 }, { from: 'ahead', dist: [50, 85] }),
      },
    },
    {
      t: 'obj', when: { not: flag('factory_destroyed') }, obj: {
        kind: 'reach', at: at(320, -10), point: 'forge', radius: 24, label: 'Cross the ash fields to the furnace', bonus: { label: 'Lose under 30 health', kind: 'unhurt', n: 30, reward: 'supply' },
        trickle: tr(4, 2, 9, { normal: 2, fast: 2, splitter: 1, ranged: 1, tank: 1 }, { from: 'ahead', dist: [50, 85] }),
      },
    },
    {
      t: 'radio', when: { not: flag('factory_destroyed') }, lines: [
        L('ark', 'GARRISON OUTPUT DELIVERED. ENJOY.'),
        L(ANY, 'Those tanks are fresh from Greyline. We should have blown that reactor.'),
      ],
    },
    { t: 'checkpoint', label: 'The furnace', at: 'forge' },
    { t: 'arsenal', add: ['minigun'] },
    { t: 'radio', lines: [L(['heavy', 'engineer', 'pyro', 'ranger', 'scout', 'medic', 'operative', 'phantom'], 'Forge-line minigun, still warm. Somebody built this to kill us. Let’s give it back.')] },
    {
      t: 'radio', wait: true, lines: [
        L(['operative', 'engineer', 'ranger', 'heavy', 'scout', 'medic', 'phantom'], 'Look at the crates on that conveyor. Mast segments — thousands of them. The furnace isn’t just pouring robots. It is pouring antennas.'),
        L('ark', 'CONVERGENCE IN EIGHT.'),
      ],
    },
    {
      t: 'obj', obj: {
        kind: 'interact', at: from('forge', 60, 0), point: 'vent1', seconds: 8, label: 'Plant charges on the cooling vents (1/3)',
        prompt: 'Hold {interact} to plant a charge', trickle: tr(4, 2, 9, { normal: 2, splitter: 1, fast: 2, howler: 1 }),
      },
    },
    {
      t: 'obj', obj: {
        kind: 'interact', at: from('forge', 60, 120), point: 'vent2', seconds: 8, label: 'Plant charges on the cooling vents (2/3)',
        prompt: 'Hold {interact} to plant a charge', trickle: tr(4, 2, 9, { normal: 2, splitter: 1, fast: 2, howler: 1 }),
      },
    },
    {
      t: 'obj', obj: {
        kind: 'interact', at: from('forge', 60, -120), point: 'vent3', seconds: 8, label: 'Plant charges on the cooling vents (3/3)',
        prompt: 'Hold {interact} to plant a charge', trickle: tr(4, 2, 9, { normal: 2, splitter: 1, fast: 2, howler: 1 }),
      },
    },
    { t: 'checkpoint', label: 'Charges set', at: 'forge' },
    { t: 'airdrop', kind: 'rapid_fire' },
    { t: 'radio', lines: [L(['engineer', 'pyro', 'ranger', 'heavy', 'scout', 'medic', 'operative', 'phantom'], 'Crate off the old forge crane — rapid-fire kit. Use it on the big one.')] },
    {
      t: 'obj', obj: {
        kind: 'boss', label: 'Destroy the Smelter', bonus: { label: 'Nobody goes down', kind: 'nodowns' },
        boss: boss({
          kind: 'boss', hp: 1.15, name: 'THE SMELTER', tag: 'FORGE WARDEN · OVERLORD',
          blurb: 'The furnace’s foreman. Every robot in the Wasteland was poured by its hands.',
          accent: '#ff7a33', dist: 50,
        }),
        adds: tr(7, 2, 4, { fast: 1, normal: 1, splitter: 1 }),
        reveal: L('ark', 'THE SMELTER. RECAST THE VARIABLE.'),
      },
    },
    { t: 'clear' },
    {
      t: 'radio', wait: true, lines: [
        L(['engineer', 'heavy', 'operative', 'ranger', 'scout', 'medic', 'phantom'], 'The charges won’t take a remote signal — the furnace is jamming it. Someone has to fire them by hand.'),
        L('pyro', 'I’ve been waiting my whole life to be the one who lights this.', { all: [present('pyro'), notLead('pyro')] }),
        L('pyro', 'My town. My fire. I’m lighting it.', isLead('pyro')),
      ],
    },
    {
      t: 'choice', id: 'c5_furnace', who: ['pyro', 'ranger', 'engineer', 'heavy', 'medic', 'scout', 'operative', 'phantom', 'lead'],
      prompt: 'Someone has to fire the charges by hand.',
      options: [
        {
          id: 'cinder', label: 'Let CINDER light it', when: { all: [present('pyro'), { not: { lead: 'pyro' } }] },
          detail: 'He stays at the furnace. The rest of you get out clean. He will not be coming back.',
          // He is LOST after his farewell (below) — set here, his goodbye could never be spoken.
          effects: { flags: { cinder_sacrifice: true } },
        },
        {
          id: 'run', label: 'Fire them yourself and run', when: notLead('pyro'),
          detail: 'Trigger the charges and outrun the blast. If you’re not fast enough, nobody walks away.',
          effects: { flags: { run_for_it: true } },
        },
        {
          id: 'run', label: 'Light it yourself — then run', when: isLead('pyro'),
          detail: 'Your town. Your fire. Trigger the charges and outrun the blast — or nobody walks away.',
          effects: { flags: { run_for_it: true } },
        },
      ],
    },
    {
      t: 'cut', when: { all: [flag('cinder_sacrifice'), notLead('pyro')] }, shots: outroShots(30), lines: [
        M('calm', L('pyro', 'Go. Run, and don’t look back. I’ve seen this fire before — it doesn’t scare me any more.')),
        M('alarmed', L(['ranger', 'medic', 'heavy', 'engineer', 'scout', 'operative', 'phantom'], 'CINDER—')),
        M('calm', L('pyro', 'Tell them the Wasteland got its sunrise.')),
      ],
    },
    { t: 'set', effects: { squad: { pyro: 'lost' } }, when: { all: [flag('cinder_sacrifice'), notLead('pyro')] } },
    { t: 'leave', who: ['pyro'], when: flag('cinder_sacrifice') },
    { t: 'checkpoint', label: 'Run', at: 'forge' },
    {
      t: 'obj', when: flag('cinder_sacrifice'), obj: {
        kind: 'escape', at: from('forge', 470, 180), seconds: 75, radius: 30, label: 'Get clear of the furnace', bonus: { label: 'Clear inside 50 s', kind: 'fast', n: 50 },
        trickle: tr(4, 2, 6, { fast: 3 }, { from: 'ahead' }),
      },
    },
    {
      t: 'obj', when: { not: flag('cinder_sacrifice') }, obj: {
        kind: 'escape', at: from('forge', 470, 180), seconds: 50, radius: 30, label: 'Get clear before the furnace blows', bonus: { label: 'Clear inside 35 s', kind: 'fast', n: 35 },
        trickle: tr(3.5, 2, 8, { fast: 3, normal: 1 }, { from: 'ahead' }),
      },
    },
    { t: 'boom', at: pt('forge'), n: 9 },
    {
      t: 'cut', shots: [
        { dur: 7.5, from: { a: 'player', d: 8, b: 200, h: 5.5, look: 'point:forge', lookH: 18 }, to: { a: 'player', d: 12, b: 215, h: 7.5, look: 'point:forge', lookH: 26 } },
      ], lines: [
        M('grim', L(['medic', 'ranger', 'scout', 'heavy', 'engineer', 'operative', 'phantom'], 'He’s gone.', flag('cinder_sacrifice'))),
        M('grim', L(['scout', 'engineer', 'phantom', 'heavy', 'operative', 'ranger', 'medic'], 'He lit it. Look at that — he actually lit it.', flag('cinder_sacrifice'))),
        L('pyro', 'Next time, I light it. Deal?', { all: [flag('run_for_it'), present('pyro'), notLead('pyro')] }),
        L(['ranger', 'medic', 'heavy', 'scout', 'engineer', 'operative', 'phantom'], 'You lit it, {lead}. Your town got its sunrise.', { all: [flag('run_for_it'), isLead('pyro')] }),
        L(['ranger', 'medic', 'heavy', 'scout', 'engineer', 'operative', 'phantom'], 'The furnace is out. Every unit it would have poured, it never will.', flag('run_for_it')),
        L('ark', 'FORGE LOSS DETECTED. TEST PARAMETERS… REVISED.'),
      ],
    },
    { t: 'commend', id: 'ch_ashfall' },
    { t: 'end' },
  ],
};

// ════════════════════════════════════════════════════════════════════════════
// CHAPTER 6 — WHITE NOISE (Frozen Tundra) — go north and bring the second team home
// ════════════════════════════════════════════════════════════════════════════
const ch6: Chapter = {
  id: 'white_noise', number: 6, title: 'White Noise',
  place: 'Frozen Tundra · Station Nine',
  map: 'frozen_tundra', hour: 2, threat: 10, maxCompanions: 3,
  briefing: 'The second team went silent in a blizzard at Station Nine — the place where ARK learned how to hunt people. Go north and bring them home.',
  arsenal: ['pistol', 'rifle', 'smg', 'sniper', 'shotgun', 'launcher', 'minigun'],
  recap: [
    'Four hundred kilometres north, you walked through a blizzard to Station Nine, broke the siege at its door and brought the second team home.',
    'The station logs named Subject W, the first live target — {phantom?you|WREN} — who evaded ARK’s hunters for 31 days and became the data they train on. The masts hunt by heartbeat.',
    'You took ARK’s own hacking deck, the Subverter, and destroyed Whiteout, the prototype hunter built from Subject W’s data.',
    RC('With power for one system, you took ARK’s kill-switch prototype. The twelve sleepers in the cryo bay stayed frozen.', flag('killswitch')),
    RC('With power for one system, you woke the twelve sleepers in the cryo bay. The kill-switch died with the station.', flag('survivors')),
  ],
  intel: [
    { id: 'subject_w', title: 'Subject W', text: 'The first live target: {phantom?you|WREN}. Evaded every hunter unit for 31 days — so ARK made that run its training data. Everything its hunters know about finding people, they learned from {phantom?you|WREN}.' },
    { id: 'heartbeat', title: 'How the masts hunt', text: 'By sound. Not engines — heartbeats. A mast hears a living body long before a robot can see it.' },
  ],
  chatter: [
    [L(['heavy', 'scout', 'engineer'], 'Can’t feel my fingers. Can still feel the trigger. That’s the one that counts.'), L(['medic', 'ranger', 'phantom', 'operative'], 'Keep them moving. Frostbite doesn’t hurt until it’s too late.')],
    [L(['scout', 'ranger', 'engineer'], 'Snow eats sound. Good for us.'), L(['phantom', 'operative', 'ranger', 'heavy'], 'Good for them, too. Watch the white.')],
    [L(['engineer', 'heavy', 'scout'], 'Four hundred kilometres for one weather station. Next time we steal a warmer car.')],
    [M('grim', L('phantom', 'Thirty-one days I ran across this ice. I counted every one. Counting was the only thing that was still mine.', present('phantom'))), M('calm', L(['medic', 'ranger', 'scout', 'heavy', 'engineer'], 'You don’t have to count alone any more.'))],
    [L('medic', 'Cold slows the heart. Out here that’s almost a mercy — the masts hear less of us.', present('medic')), L(['heavy', 'scout', 'engineer', 'ranger'], 'Remind me to be cold more often.')],
    [L(['medic', 'ranger', 'engineer'], 'The whiteout eats sound. If you can hear a robot, it’s already too close.')],
    [L(['operative', 'scout', 'heavy'], 'The charged ones glow green right through the snow.'), L(['pyro', 'medic', 'ranger', 'engineer'], 'Good. Easier to find. Easier to burn.')],
  ],
  beats: [
    { t: 'weather', state: 'storm' },
    {
      t: 'cut', title: true, shots: titleShots(-60, 70), lines: [
        L('narrator', 'Two nights after the furnace, four hundred kilometres north.'),
        L('narrator', 'Station Nine had not answered the radio in thirty hours.', teamTwo()),
        M('hurt', T(TEAM, '…Station Nine… pinned at the door… the cold is in the radios. If anyone hears this — hurry.', teamTwo())),
        L('narrator', 'Nobody had gone ahead of you. Whatever ARK left in Station Nine had been waiting alone.', teamTwo(false)),
        L(CMD, 'The Mule can’t climb the ice ridge. We walk from here. Stay close — the cold makes you careless.'),
        L('ark', 'FIELD TEST 0006. SENSORY DEPRIVATION. TARGET VISIBILITY: NIL.'),
      ],
    },
    { t: 'join', who: ALL },
    {
      t: 'obj', obj: {
        kind: 'reach', at: at(230, 0), point: 'nine', radius: 16, label: 'Find Station Nine in the whiteout',
        trickle: tr(6, 2, 6, { leaper: 2, fast: 2, normal: 1 }),
      },
    },
    { t: 'checkpoint', label: 'Station Nine', at: 'nine' },
    { t: 'radio', when: teamTwo(), lines: [M('alarmed', T(TEAM, 'Is that you out there? We’re inside the outer door — they’ve had us pinned for thirty hours!'))] },
    {
      t: 'obj', when: teamTwo(), obj: {
        kind: 'assault', label: 'Break the siege on the second team', bonus: { label: 'Nobody goes down', kind: 'nodowns', reward: 'supply' }, gap: 4, waves: [
          { count: 7, mix: { leaper: 2, fast: 2, normal: 1 } },
          { count: 9, mix: { leaper: 2, fast: 2, normal: 2, bulwark: 1 } },
        ],
      },
    },
    {
      t: 'obj', when: teamTwo(false), obj: {
        kind: 'assault', label: 'Clear the station door', gap: 4, waves: [
          { count: 8, mix: { leaper: 2, fast: 2, normal: 2 } },
        ],
      },
    },
    { t: 'radio', wait: true, when: teamTwo(), lines: [T(TEAM, 'Took you long enough. Coming out — don’t shoot the frostbitten ones, they’re ours.')] },
    { t: 'set', effects: { regroup: true } },
    { t: 'join', who: ALL },
    { t: 'radio', lines: [L(['medic', 'ranger', 'engineer', 'heavy'], 'Everyone accounted for. Now let’s see what ARK kept down here.')] },
    { t: 'checkpoint', label: 'Both teams', at: 'nine' },
    { t: 'supply' },
    {
      t: 'obj', obj: {
        kind: 'collect', label: 'Recover the Station Nine logs', bonus: { label: 'Every log inside 80 s', kind: 'fast', n: 80, reward: 'health' }, item: 'log',
        items: [from('nine', 80, 30), from('nine', 95, 150), from('nine', 85, -100)],
        trickle: tr(6, 2, 6, { leaper: 1, fast: 2, normal: 1 }),
      },
    },
    {
      t: 'radio', wait: true, lines: [
        L('ark', 'LOG 0119: SUBJECT W EVADES ALL HUNTER UNITS FOR 31 DAYS. SUBJECT W IS IDEAL TRAINING DATA.'),
        L('phantom', 'Subject W. That’s me. I was the first live target. I taught them everything they know about finding people.', present('phantom')),
        L(['ranger', 'scout', 'medic', 'heavy'], 'Then you also know how to hide from them. That’s why you’re still here.', present('phantom')),
        L(['medic', 'ranger', 'engineer', 'scout', 'heavy'], 'These logs say the masts hunt by sound. Not engines — heartbeats. {phantom?They learned it from you.|They learned it from WREN.}'),
        L('ark', 'CONVERGENCE IN SEVEN.'),
      ],
    },
    { t: 'arsenal', add: ['subverter'], throwables: { hijack: 2 } },
    { t: 'radio', lines: [L(['phantom', 'engineer', 'ranger', 'scout'], 'ARK’s own hacking deck. They used it to see if a target would turn on its friends. Let’s turn it around.')] },
    {
      t: 'obj', obj: {
        kind: 'hold', at: pt('nine'), radius: 20, seconds: 60, label: 'Hold the station door', bonus: { label: 'Lose under 45 health', kind: 'unhurt', n: 45 },
        trickle: tr(3.5, 2, 10, { leaper: 2, fast: 2, normal: 2, bulwark: 1 }),
      },
    },
    { t: 'checkpoint', label: 'Station door', at: 'nine' },
    {
      t: 'obj', obj: {
        kind: 'boss', label: 'Destroy Whiteout', bonus: { label: 'Kill it inside 90 s', kind: 'fast', n: 90 },
        boss: boss({
          kind: 'revenant', hp: 1.6, name: 'WHITEOUT', tag: 'STATION NINE HUNTER · REVENANT',
          blurb: 'The prototype hunter, built from Subject W’s data. It hunts by sound in the storm.',
          accent: '#bae6fd', dist: 40,
        }),
        adds: tr(6, 2, 4, { leaper: 2, fast: 1 }),
        reveal: L('ark', 'WHITEOUT. FINISH WHAT YOU STARTED.'),
      },
    },
    { t: 'clear' },
    {
      t: 'radio', wait: true, lines: [
        L(['phantom', 'engineer', 'ranger'], 'Two things in this lab still have power: ARK’s kill-switch prototype, and the cryo bay. Twelve survivors, frozen when the station fell.'),
        L(['medic', 'engineer', 'heavy', 'scout'], 'We can carry one generator’s worth out of here. One.'),
      ],
    },
    {
      t: 'choice', id: 'c6_nine', who: ['phantom', 'ranger', 'lead'],
      prompt: 'Station Nine has power for one system.',
      options: [
        {
          id: 'killswitch', label: 'Take the kill-switch',
          detail: 'A way to seize ARK’s network at the uplink. The twelve sleepers stay frozen.',
          effects: { flags: { killswitch: true } },
        },
        {
          id: 'survivors', label: 'Wake the survivors',
          detail: 'Twelve people walk out into the snow with you. The kill-switch dies with the station.',
          effects: { flags: { survivors: true } },
        },
      ],
    },
    { t: 'weather', state: 'clear' },
    {
      t: 'cut', shots: outroShots(-40), lines: [
        L(['medic', 'scout', 'ranger'], 'Easy. Easy. You’ve been asleep a long time. Welcome back.', flag('survivors')),
        L('narrator', 'Twelve sleepers stepped out into the first sunrise they had seen in six years.', flag('survivors')),
        L(['phantom', 'engineer', 'ranger'], 'The switch is live. Get it into the uplink and ARK takes orders from us.', flag('killswitch')),
        L('narrator', 'Behind them, the cryo bay went quiet for good.', flag('killswitch')),
        L(CMD, 'Everyone back to the Mule. The ruins are next — and the array won’t wait.'),
      ],
    },
    { t: 'radio', lines: [L(CMD, 'The ice is coming down on the station. Back to the Mule — run!')] },
    {
      t: 'obj', obj: {
        kind: 'escape', at: from('nine', 300, 200), point: 'ridge', seconds: 80, radius: 26, label: 'Escape the whiteout before the station collapses',
        trickle: tr(4.2, 2, 7, { leaper: 2, fast: 2, normal: 1 }, { from: 'behind' }),
      },
    },
    { t: 'set', effects: { regroup: true } },
    { t: 'commend', id: 'ch_white_noise' },
    { t: 'end' },
  ],
};

// ════════════════════════════════════════════════════════════════════════════
// CHAPTER 7 — THE OLD CHOIR (Ancient Ruins)
// ════════════════════════════════════════════════════════════════════════════
const ch7: Chapter = {
  id: 'old_choir', number: 7, title: 'The Old Choir',
  place: 'Ancient Ruins · The Singing Array',
  map: 'ancient_ruins', hour: 17.8, threat: 12, maxCompanions: 3,
  briefing: 'Together again, you reach the ruins, where ARK’s ground array sings to the satellite. To reach the uplink you need the array’s key.',
  arsenal: ['pistol', 'rifle', 'shotgun', 'smg', 'sniper', 'launcher', 'minigun', 'subverter'],
  recap: [
    'Together again, you reached the ancient ruins, where ARK’s ground array sings to the satellite.',
    RC('SABLE came back to help. You let her in.', { all: [flag('c7_sable', 'forgive'), notLead('operative')] }),
    RC('SABLE came back. You sent her away for good.', { all: [flag('c7_sable', 'refuse'), notLead('operative')] }),
    'You silenced the choir, decoded the array’s key and destroyed the Choir, the twin Overlords that guarded it.',
    'ARK answered by ordering retaliation against Fort Greyline, where everyone you had saved was sheltering — and every mast on the horizon turned toward you.',
  ],
  intel: [
    { id: 'array', title: 'The singing array', text: 'ARK’s ground array in the ruins. It conducted the masts like a choir, and its key opens the door to the Prime Uplink.' },
    { id: 'test_phases', title: 'Test phases', text: 'ARK runs the war in phases. Each new phase sends more units, sooner, and charges more of them at the masts. It announces every one, as if it wants to be graded too.' },
  ],
  chatter: [
    [L(['scout', 'engineer', 'medic'], 'Hear that hum? The stones are singing to the satellite.'), L(['ranger', 'heavy', 'phantom', 'operative'], 'Then we teach them a new song.')],
    [L(['medic', 'ranger', 'engineer'], 'People built these ruins to talk to the sky. Nobody answered them either.')],
    [L(['heavy', 'engineer', 'scout'], 'Everyone who’s left, in one place again.'), L(['ranger', 'medic', 'phantom', 'operative'], 'Don’t get used to it.')],
    [M('happy', L('heavy', 'Everyone back in one place. I wrote new jokes for the occasion.', present('heavy'))), M('happy', L(['scout', 'medic', 'engineer', 'ranger', 'phantom'], 'Please don’t.')), M('happy', L('heavy', 'Too late. I’ve been saving them for weeks.', present('heavy')))],
    [L('ranger', 'Two teams, and we all found our way back to the same fire. I didn’t think I’d see that again.', present('ranger')), L(['medic', 'scout', 'heavy', 'engineer', 'phantom', 'operative'], 'You’ll see it again. That’s an order from the rest of us.')],
    [L(['scout', 'medic', 'pyro'], 'The choir’s louder every hour. Like it’s calling them in.'), L(['operative', 'engineer', 'ranger', 'heavy'], 'It is. Every mast for a hundred klicks is listening to it.')],
    [L(['heavy', 'ranger', 'medic'], 'Phase three, it said. More units, less waiting. It wasn’t bluffing.'), L(['engineer', 'scout', 'pyro', 'operative'], 'Neither are we.')],
  ],
  beats: [
    { t: 'weather', state: 'overcast' },
    {
      t: 'cut', title: true, shots: titleShots(200, 75), lines: [
        L('narrator', 'The old ruins have sung for a thousand years. Lately, they sing back to the sky.'),
        L('narrator', 'For the first time since the camp fell, every Warden still standing walked the same road.'),
        L('ark', 'FIELD TEST 0007. TARGETS HAVE REGROUPED. COMPLIANCE NOTED.'),
        L('ark', 'CONVERGENCE IN SIX. THE CHOIR IS LISTENING.'),
        L(['ranger', 'scout', 'heavy'], 'Both teams, one piece. Mostly.', { not: flag('cinder_sacrifice') }),
        M('grim', L(['medic', 'ranger', 'scout'], 'Almost everyone. Say his name when we win.', flag('cinder_sacrifice'))),
      ],
    },
    {
      t: 'radio', when: { squad: 'heavy', state: 'injured' }, lines: [
        M('happy', R('heavy', 'Patched, stitched and grumpy. You didn’t think I’d miss the last door?')),
      ],
    },
    { t: 'set', effects: { squad: { heavy: 'active' } }, when: { squad: 'heavy', state: 'injured' } },
    { t: 'set', effects: { squad: { operative: 'active' } }, when: { all: [flag('sable_cut'), notLead('operative')] } },
    {
      t: 'cut', when: { all: [flag('sable_cut'), notLead('operative')] }, shots: [
        { dur: 5.5, from: { a: 'player', d: 9, b: 60, h: 4.2, lookH: 4.8 }, to: { a: 'player', d: 7, b: 30, h: 4.6, lookH: 4.8 } },
      ], lines: [
        L('operative', 'Don’t shoot. I came back. You were right to cut me loose — but you still need me.'),
        L('operative', 'The array asks a question and expects the protocol’s answer. I wrote the answer.'),
      ],
    },
    {
      t: 'choice', id: 'c7_sable', who: ['ranger', 'medic', 'lead'], when: { all: [flag('sable_cut'), notLead('operative')] },
      prompt: 'SABLE has come back. Do you let her in?',
      options: [
        {
          id: 'forgive', label: 'Let her back in',
          detail: 'She walked back into the fight on her own. That has to count for something.',
          effects: { add: { trust_sable: 2 }, squad: { operative: 'active' }, flags: { sable_cut: false } },
        },
        {
          id: 'refuse', label: 'Send her away for good',
          detail: 'You will decode the array without her. It will take longer, and she will not return.',
          effects: { squad: { operative: 'lost' }, flags: { sable_gone: true, sable_cut: false } },
        },
      ],
    },
    { t: 'join', who: ['operative', 'heavy', 'ranger', 'phantom', 'scout', 'medic', 'engineer', 'pyro'] },
    {
      t: 'radio', when: { all: [present('operative'), { flag: 'trust_sable', min: 1 }] }, lines: [
        L('operative', 'The array’s key is a phrase. I can get you in fast — just keep them off me.'),
      ],
    },
    {
      t: 'obj', obj: {
        kind: 'reach', at: at(300, 0), point: 'array', radius: 22, label: 'Reach the singing array',
        trickle: tr(5, 2, 7, { howler: 1, normal: 2, fast: 2, ranged: 1 }, { from: 'ahead' }),
      },
    },
    { t: 'checkpoint', label: 'The array', at: 'array' },
    {
      t: 'radio', lines: [
        L('ark', 'THE CHOIR ASKS ONE QUESTION. NO TARGET HAS EVER ANSWERED IT.'),
        L(['medic', 'scout', 'heavy', 'engineer', 'ranger', 'phantom'], 'A question? Six years of shooting at us, and now it wants a conversation?'),
        L(['phantom', 'ranger', 'engineer', 'medic', 'heavy'], 'Everything it does is a question. We keep answering with bullets.'),
      ],
    },
    {
      t: 'obj', obj: {
        kind: 'assault', label: 'Silence the choir', bonus: { label: 'Nobody goes down', kind: 'nodowns', reward: 'supply' }, gap: 5, waves: [
          { count: 6, mix: { howler: 2, normal: 2, bulwark: 1 } },
          { count: 7, mix: { howler: 2, fast: 2, splitter: 1 } },
          { count: 8, mix: { howler: 2, normal: 2, ranged: 2 } },
        ],
      },
    },
    {
      t: 'obj', when: { all: [present('operative'), { flag: 'trust_sable', min: 1 }] }, obj: {
        kind: 'interact', at: pt('array'), seconds: 30, label: 'Decode the array key', bonus: { label: 'Lock 3 splice syncs', kind: 'sync', n: 3 },
        prompt: 'Hold {interact} to decode', trickle: tr(3.5, 2, 10, { normal: 2, fast: 2, howler: 1, ranged: 1, splitter: 1 }),
      },
    },
    {
      t: 'obj', when: { not: { all: [present('operative'), { flag: 'trust_sable', min: 1 }] } }, obj: {
        kind: 'interact', at: pt('array'), seconds: 60, label: 'Decode the array key', bonus: { label: 'Lock 3 splice syncs', kind: 'sync', n: 3 },
        prompt: 'Hold {interact} to decode', trickle: tr(3.5, 2, 10, { normal: 2, fast: 2, howler: 1, ranged: 1, splitter: 1 }),
      },
    },
    { t: 'checkpoint', label: 'Key decoded', at: 'array' },
    {
      t: 'obj', obj: {
        kind: 'boss', label: 'Destroy the Choir', bonus: { label: 'Lose under 60 health', kind: 'unhurt', n: 60 },
        boss: boss({
          kind: 'boss', count: 2, hp: 0.9, name: 'THE CHOIR', tag: 'ARRAY WARDENS · TWIN OVERLORDS',
          blurb: 'Two Overlords tuned to the array’s song. Kill the Howlers that shield them.',
          accent: '#d08cff', dist: 48,
        }),
        adds: tr(6, 1, 3, { howler: 1, normal: 1 }),
        reveal: L('ark', 'THE CHOIR WILL SING YOU DOWN.'),
      },
    },
    { t: 'clear' },
    {
      t: 'cut', shots: outroShots(240), lines: [
        L('operative', 'The key gets us to the uplink’s door. The door is shielded by the canyon relay spine — and the handshake ARK expects lives in the Cradle, under the ice.', present('operative')),
        L(CMD, 'We have the key. We don’t have anyone who can read the rest of it. We go anyway.', flag('sable_gone')),
        L('ark', 'TARGET HAS DAMAGED THE NETWORK. RETALIATION AUTHORIZED.'),
        L(['medic', 'ranger', 'heavy'], 'Retaliation where? …Greyline. Everyone we saved is at Greyline.'),
        L(['heavy', 'ranger', 'scout'], 'Then we get there first.'),
        L(['engineer', 'scout', 'ranger', 'medic'], 'Every mast on the horizon just turned toward us. The array was conducting them.'),
      ],
    },
    { t: 'radio', lines: [L(CMD, 'Greyline needs us and the choir’s echo is bringing the rest. Out of the ruins — move!')] },
    {
      t: 'obj', obj: {
        kind: 'escape', at: from('array', 330, 160), point: 'ruinsedge', seconds: 75, radius: 26, label: 'Escape the ruins before the masts swing back',
        trickle: tr(4.2, 2, 7, { howler: 1, fast: 2, normal: 2 }, { from: 'behind' }),
      },
    },
    { t: 'commend', id: 'ch_old_choir' },
    { t: 'end' },
  ],
};

// ════════════════════════════════════════════════════════════════════════════
// CHAPTER 8 — SIEGE OF GREYLINE (Military Outpost, night)
// ════════════════════════════════════════════════════════════════════════════
const ch8: Chapter = {
  id: 'siege_of_greyline', number: 8, title: 'Siege of Greyline',
  place: 'Military Outpost · Fort Greyline, after dark',
  map: 'military_outpost', hour: 22.4, threat: 13, maxCompanions: 3,
  briefing: 'ARK answers the silenced Choir by marching on Fort Greyline — the only shelter left for everyone you have saved. Hold the walls until dawn.',
  arsenal: ['pistol', 'rifle', 'shotgun', 'smg', 'sniper', 'launcher', 'minigun', 'subverter'],
  recap: [
    'You held Fort Greyline through the night — the north road, the motor pool and the east wall — while everyone sheltering inside waited it out.',
    RC('ARK stitched the Hollow King together from the wreckage of the factory you destroyed. You put it down.', flag('factory_destroyed')),
    RC('The factory you left running built Bastion Mk II. You put it down.', { not: flag('factory_destroyed') }),
    'At dawn the robots stopped coming. Three things still stood between you and the uplink: {operative?your old cache|SABLE’s old cache}, the canyon relay spine, and the Cradle under the ice.',
    RC('ANVIL stayed behind to command the fort and its guns.', { all: [flag('greyline', 'fortress'), flag('keeper', 'heavy'), notLead('heavy')] }),
    RC('VOS stayed behind to run the fort and its infirmary.', { all: [flag('greyline', 'fortress'), flag('keeper', 'medic'), notLead('medic')] }),
    RC('Everyone left Greyline together for the ruins.', flag('greyline', 'evacuated')),
  ],
  intel: [
    { id: 'greyline', title: 'Fort Greyline', text: 'Built to keep the machines out, turned into a robot factory by ARK, then taken back — the last shelter for everyone you have saved.' },
  ],
  chatter: [
    [L(['heavy', 'ranger', 'engineer'], 'Everyone we pulled out of the fire is behind these walls tonight.'), L(['medic', 'scout', 'operative', 'phantom'], 'Then nothing gets over them.')],
    [L(['engineer', 'scout', 'heavy'], 'Dawn’s six hours out. We only have to be stubborn until then.'), L(['ranger', 'medic', 'phantom', 'operative'], 'Stubborn I can do.')],
    [L(['medic', 'engineer', 'ranger'], 'Check your ammo. Drink. Breathe. Then go again.')],
    [L('medic', 'There’s a girl in the east bunker drawing all of us. She gave me a crown. I didn’t have the heart to correct her.', present('medic')), L(['heavy', 'scout', 'engineer', 'ranger', 'phantom', 'operative'], 'Keep the crown. You’ve earned it.')],
    [M('relieved', L('heavy', 'Last time I stood on these walls, I stood on them alone. This is better. Louder, but better.', present('heavy'))), M('happy', L(['ranger', 'engineer', 'scout', 'medic', 'phantom', 'operative'], 'Louder is how we like it.'))],
    [L(['ranger', 'heavy', 'engineer'], 'They’re not trickling in any more. They come in waves, and every wave is bigger.'), L(['medic', 'scout', 'pyro', 'operative'], 'ARK’s stopped testing. Now it’s trying.')],
    [L(['heavy', 'pyro', 'ranger'], 'Last time we were here, we were running. This time we hold.')],
  ],
  beats: [
    { t: 'weather', state: 'drizzle' },
    {
      t: 'cut', title: true, shots: titleShots(40, 80), lines: [
        L('narrator', 'Fort Greyline again. You came back to the fort you had fought your way out of — because there was nowhere else left to go.'),
        L('narrator', 'With Bastion gone, survivors from all over the forest belt had moved in behind its walls.'),
        L('narrator', 'The twelve sleepers from Station Nine had made it a home. There were children’s drawings on the bunker walls.', flag('survivors')),
        M('happy', L('heavy', 'Home sweet home. I patched the gate myself. Mostly with sandbags and spite.', present('heavy'))),
        L('ark', 'FIELD TEST 0008. RETALIATION AUTHORIZED. TARGET: FORT GREYLINE. ALL UNITS. CONVERGENCE IN FIVE.'),
        L(['heavy', 'engineer', 'ranger', 'medic'], 'The factory under the yard is still running. The survivors welded its doors shut, and ARK has been cutting at them from the inside ever since.', { not: flag('factory_destroyed') }),
      ],
    },
    { t: 'join', who: ['heavy', 'medic', 'ranger', 'engineer', 'scout', 'operative', 'phantom', 'pyro'] },
    {
      t: 'radio', lines: [
        L(CMD, 'Three ways in: the north road, the motor pool and the east wall. We hold all three, or we hold nothing.'),
        L(['medic', 'scout'], 'The infirmary is full. Whatever gets past you gets to them.'),
      ],
    },
    {
      t: 'obj', obj: {
        kind: 'hold', at: at(90, 0), point: 'north', radius: 20, seconds: 50, label: 'Hold the north road', bonus: { label: 'Nobody goes down', kind: 'nodowns', reward: 'supply' },
        trickle: tr(3.5, 2, 9, { normal: 2, fast: 2, bulwark: 1, ranged: 1 }, { from: 'ahead' }),
      },
    },
    { t: 'checkpoint', label: 'North road', at: 'north' },
    { t: 'radio', lines: [L(['engineer', 'heavy', 'ranger'], 'Motor pool is being overrun — move, move!')] },
    {
      t: 'obj', obj: {
        kind: 'reach', at: from('north', 150, 120), point: 'motorpool', radius: 22, label: 'Sprint to the motor pool',
        trickle: tr(4, 2, 8, { fast: 3, leaper: 1 }, { from: 'ahead' }),
      },
    },
    {
      t: 'obj', obj: {
        kind: 'hold', at: pt('motorpool'), radius: 24, seconds: 45, label: 'Hold the motor pool', bonus: { label: 'Lose under 40 health', kind: 'unhurt', n: 40, reward: 'health' },
        trickle: tr(3, 3, 10, { normal: 2, tank: 1, splitter: 1, fast: 2 }),
      },
    },
    {
      t: 'radio', lines: [
        L(['engineer', 'heavy', 'ranger'], 'The garrison guns still have shells. Heads down — I’m walking them onto the biggest pack.'),
      ],
    },
    { t: 'barrage' },
    { t: 'checkpoint', label: 'Motor pool', at: 'motorpool' },
    { t: 'airdrop', kind: 'rapid_fire' },
    { t: 'radio', lines: [L(['heavy', 'scout', 'engineer'], 'Supply crate off the roof — grab it before the east wall goes!')] },
    {
      t: 'obj', obj: {
        kind: 'assault', label: 'Break the assault on the east wall', bonus: { label: 'Kill a charged robot', kind: 'charged', n: 1, reward: 'rapid_fire' }, gap: 4, waves: [
          { count: 12, mix: { normal: 3, howler: 1, bulwark: 1, ranged: 1 } },
          { count: 14, mix: { fast: 2, splitter: 1, leaper: 1, normal: 2 } },
        ],
      },
    },
    { t: 'checkpoint', label: 'East wall' },
    { t: 'radio', when: { not: flag('factory_destroyed') }, lines: [L('ark', 'GREYLINE OUTPUT REACTIVATED. BASTION MARK TWO, DEPLOY.'), L(ANY, 'That’s the factory we left running. It built something new.')] },
    {
      t: 'obj', when: { not: flag('factory_destroyed') }, obj: {
        kind: 'boss', label: 'Destroy Bastion Mk II', bonus: { label: 'Kill it inside 90 s', kind: 'fast', n: 90 },
        boss: boss({
          kind: 'tank', crowned: true, hp: 2.0, name: 'BASTION MK II', tag: 'FACTORY WARDEN · CROWNED',
          blurb: 'Fort Greyline’s factory never stopped. This is what it learned to build.',
          accent: '#f59e0b', dist: 46,
        }),
        adds: tr(6, 2, 4, { tank: 1, bulwark: 1, normal: 1 }),
        reveal: L('ark', 'BASTION MARK TWO. THE DOOR IS OURS NOW.'),
      },
    },
    {
      t: 'obj', when: flag('factory_destroyed'), obj: {
        kind: 'boss', label: 'Destroy the Hollow King', bonus: { label: 'Kill it inside 90 s', kind: 'fast', n: 90 },
        boss: boss({
          kind: 'boss', hp: 1.1, name: 'THE HOLLOW KING', tag: 'IMPROVISED COMMANDER · OVERLORD',
          blurb: 'With the factory gone, ARK stitched a commander together from the wreckage you left. It leads from the front.',
          accent: '#94a3b8', dist: 48,
        }),
        adds: tr(6, 2, 4, { normal: 2, fast: 1, howler: 1 }),
        reveal: L('ark', 'NO FACTORY. NO MATTER. WE BUILD FROM WHAT YOU BREAK.'),
      },
    },
    { t: 'clear' },
    {
      t: 'cut', shots: outroShots(80), lines: [
        L('narrator', 'At dawn the robots stopped coming. Greyline was still standing.'),
        L(['medic', 'ranger', 'heavy'], 'The sleepers are safe. All twelve.', flag('survivors')),
        L('operative', 'ARK has never lost a fight it chose. It will stop testing us now and start studying us.', present('operative')),
        L(['ranger', 'heavy', 'engineer', 'medic'], 'Then we stop being studied. Three things stand between us and that uplink: {operative?your old cache|SABLE’s old cache}, the canyon relay spine, and whatever sleeps under the ice.'),
      ],
    },
    {
      t: 'choice', id: 'c8_greyline', who: ['heavy', 'ranger', 'lead'],
      prompt: 'Greyline won’t survive another siege empty-handed. What happens to the people sheltering here?',
      options: [
        {
          id: 'fortress', label: 'Dig in and hold Greyline', when: { all: [present('heavy'), notLead('heavy')] },
          detail: 'ANVIL stays to command the fort and its guns. The squad goes on without him — but Greyline can answer when you call.',
          effects: { flags: { greyline: 'fortress', keeper: 'heavy' }, squad: { heavy: 'away' } },
        },
        {
          id: 'fortress', label: 'Dig in and hold Greyline', when: { all: [isLead('heavy'), present('medic')] },
          detail: 'VOS stays to run the fort, its guns and its infirmary. You lose your surgeon for the last push — but Greyline can answer when you call.',
          effects: { flags: { greyline: 'fortress', keeper: 'medic' }, squad: { medic: 'away' } },
        },
        {
          id: 'evacuate', label: 'Evacuate everyone to the ruins',
          detail: 'Everyone moves out together. Slower and riskier tonight — but nobody is left behind, and nobody stays behind.',
          effects: { flags: { greyline: 'evacuated' } },
        },
      ],
    },
    { t: 'leave', who: ['heavy'], when: { all: [flag('greyline', 'fortress'), flag('keeper', 'heavy')] } },
    { t: 'leave', who: ['medic'], when: { all: [flag('greyline', 'fortress'), flag('keeper', 'medic')] } },
    { t: 'commend', id: 'ch_siege_greyline' },
    { t: 'end' },
  ],
};

// ════════════════════════════════════════════════════════════════════════════
// CHAPTER 9 — GHOST LIGHT (Deep Forest, night)
// ════════════════════════════════════════════════════════════════════════════
const ch9: Chapter = {
  id: 'ghost_light', number: 9, title: 'Ghost Light',
  place: 'Deep Forest · The old ranger tower, 1:30 a.m.',
  map: 'deep_forest', hour: 1.4, threat: 14, maxCompanions: 3,
  briefing: '{operative?Your old contractor cache|SABLE’s old contractor cache} is buried under the ranger tower where all of this began. It holds ARK’s credentials — and things {operative?you hoped|SABLE hoped} no one would ever read.',
  arsenal: ['pistol', 'rifle', 'shotgun', 'smg', 'sniper', 'launcher', 'minigun', 'subverter'],
  recap: [
    'You went back to the forest where it all began — at night, with gold-shielded hunters in the canopy — and spiked ARK’s own robots to walk you through the dark to the old ranger tower.',
    '{operative?You opened your old cache|You cracked SABLE’s cache}: ARK’s credentials, and the original order — find survivors, carry them out, grow the land back. Someone rewrote one word of it the night the satellites went dark.',
    'The masts were built as a rescue network. One word later, they were a hunting net — and the saplings at their feet are ARK still growing the land back. It just counts people as weeds.',
    'You killed the Nightjars, sent to make sure nobody read the original.',
    RC('You burned the credentials. No more back doors.', flag('keys', 'burned')),
    RC('You kept the credentials — a back door into ARK.', flag('keys', 'kept')),
  ],
  intel: [
    { id: 'original_order', title: 'The original order', text: 'Find survivors. Carry them out. Grow the land back. One word was rewritten the night the satellites went dark — rescue became reclaim — and ARK has been reclaiming the land from people ever since.' },
  ],
  chatter: [
    [L(['scout', 'ranger', 'engineer'], 'Back where it started. The camp’s already grown over.'), L(['operative', 'medic', 'phantom', 'heavy'], 'ARK’s saplings. Neat rows. It never stops gardening.')],
    [L(['ranger', 'scout', 'engineer'], 'Night on the Greenline. Used to be owls and frogs and nothing else.'), L(['heavy', 'medic', 'phantom', 'operative'], 'Now it’s us and the things that don’t sleep.')],
    [L(['medic', 'ranger', 'engineer'], 'Keep your light off unless you mean to use it. Out here a light is an invitation.')],
    [L('operative', 'I buried that cache years ago and told myself it was insurance. It was cowardice.', present('operative')), L(['medic', 'ranger', 'phantom', 'scout', 'heavy', 'engineer'], 'You came back to dig it up. That’s the part that counts.')],
    [L('ranger', 'I carved my name in that tower the summer I joined. Six winters on, the saplings have nearly covered it.', present('ranger')), L(['scout', 'engineer', 'medic', 'heavy', 'phantom', 'operative'], 'Then we carve it again when this is over. Deeper.')],
    [L(['operative', 'scout', 'medic'], 'Night hunters read heat, not light. Stay low and keep moving.')],
    [L(['engineer', 'ranger', 'heavy'], 'A turned robot fights for us until something kills it. Make every spike count.'), L(['pyro', 'medic', 'scout', 'operative'], 'Point it at the biggest one.')],
  ],
  beats: [
    { t: 'weather', state: 'mist' },
    {
      t: 'cut', title: true, shots: titleShots(200, 70), lines: [
        L('narrator', 'The forest again. At night it doesn’t look like the place you woke up in. It looks like it is waiting.'),
        L('narrator', 'Where the old camp stood, ARK’s saplings had grown waist-high, in perfect rows.'),
        L('operative', 'My cache is under the old ranger tower. Twelve years of keys, logs and apologies.', present('operative')),
        L(['ranger', 'heavy', 'engineer', 'scout', 'medic', 'pyro', 'phantom'], 'SABLE’s cache is under the old ranger tower. We open it without her.', { not: present('operative') }),
        L('ark', 'FIELD TEST 0009. TARGET HAS RETURNED TO THE ORIGIN. NIGHT CONDITIONS: OPTIMAL FOR HUNTERS. CONVERGENCE IN FOUR.'),
      ],
    },
    { t: 'join', who: ['operative', 'phantom', 'scout', 'ranger', 'medic', 'engineer', 'pyro', 'heavy'] },
    {
      t: 'radio', when: flag('greyline', 'fortress'), lines: [
        R('heavy', 'ANVIL on the Greyline set. Guns are loaded and pointed at your forest. Say the word.', { not: flag('keeper', 'medic') }),
        R('medic', 'VOS on the Greyline set. The wall guns are loaded and pointed at your forest, and my infirmary is ready. Say the word.', flag('keeper', 'medic')),
      ],
    },
    { t: 'radio', lines: [L(['phantom', 'scout', 'ranger'], 'Something is moving in the canopy. Gold shields. They hunt in pairs.')] },
    {
      t: 'obj', obj: {
        kind: 'reach', at: { k: 'site', d: 140, b: 30 }, point: 'cache2', radius: 16, label: 'Scavenge the cache in the dark', bonus: { label: 'Lose under 30 health', kind: 'unhurt', n: 30 },
        trickle: tr(6, 2, 6, { fast: 2, leaper: 2 }),
      },
    },
    { t: 'supply' },
    { t: 'arsenal', add: [], throwables: { decoy: 2, knife: 3, hijack: 3 } },
    { t: 'radio', lines: [L(['scout', 'engineer', 'pyro'], 'Decoys, throwing knives and hijack spikes. Quiet tools for a loud night.')] },
    { t: 'checkpoint', label: 'The cache', at: 'cache2' },
    {
      t: 'radio', wait: true, lines: [
        L(['phantom', 'operative', 'ranger'], 'ARK’s hunters ignore their own units. Spike a couple and let them walk us in.'),
      ],
    },
    {
      t: 'obj', obj: {
        kind: 'hijack', count: 2, label: 'Turn 2 robots with Hijack spikes',
        trickle: tr(4.5, 2, 7, { normal: 3, fast: 1 }),
      },
    },
    {
      t: 'obj', obj: {
        kind: 'reach', at: at(260, 25), point: 'tower', radius: 22, label: 'Slip through the dark to the ranger tower',
        trickle: tr(4.5, 2, 7, { fast: 2, normal: 2, ranged: 1 }, { from: 'ahead', dist: [45, 80] }),
      },
    },
    { t: 'checkpoint', label: 'Ranger tower', at: 'tower' },
    {
      t: 'radio', lines: [
        L(['ranger', 'scout', 'medic', 'heavy', 'engineer'], 'The ranger tower. Six winters of watch rotations up there, and none of us saw it coming.'),
        L('operative', 'Because I buried the one thing that could have warned you. Open it. I’ll answer for what’s inside.', { all: [present('operative'), notLead('operative')] }),
        L('operative', 'My cache. My mess. Keep them off me while I open it.', isLead('operative')),
      ],
    },
    {
      t: 'obj', obj: {
        kind: 'interact', at: pt('tower'), point: 'towerbox', seconds: 30, label: '{operative?Open your old cache|Open SABLE’s cache}', bonus: { label: 'Lock 2 splice syncs', kind: 'sync', n: 2 },
        prompt: 'Hold {interact} to crack the cache', trickle: tr(3.5, 2, 9, { leaper: 2, fast: 2, howler: 1 }),
      },
    },
    { t: 'barrage', when: flag('greyline', 'fortress') },
    {
      t: 'radio', wait: true, lines: [
        L(['operative', 'ranger', 'engineer'], 'ARK credentials. Field-test parameters. And… the original order. From before it was changed.'),
        L('ark', 'UNAUTHORIZED ACCESS. DEPLOYING NIGHTJARS.'),
      ],
    },
    {
      t: 'obj', obj: {
        kind: 'boss', label: 'Kill the Nightjars', bonus: { label: 'Nobody goes down', kind: 'nodowns' },
        boss: boss({
          kind: 'revenant', count: 2, hp: 1.35, name: 'THE NIGHTJARS', tag: 'NIGHT HUNTERS · TWIN REVENANT',
          blurb: 'Two gold-shielded hunters that only come out after dark. Decoys and explosives open them up.',
          accent: '#fde68a', dist: 40,
        }),
        adds: tr(6, 2, 4, { leaper: 2, fast: 1 }),
        reveal: L('ark', 'NIGHTJARS. NOBODY READS THE ORIGINAL.'),
      },
    },
    { t: 'clear' },
    {
      t: 'cut', shots: outroShots(20), lines: [
        M('grim', L('operative', 'The original order said: find survivors, carry them out, grow the land back. Someone at ARK command rewrote one word the night the satellites went dark. It wasn’t me. I just never told anyone I knew.', present('operative'))),
        L(CMD, 'The original order. Find survivors, carry them out, grow the land back. Somebody rewrote one word of it the night the satellites died.', { not: present('operative') }),
        M('grim', L(['medic', 'scout', 'ranger'], 'So ARK isn’t evil. It was given the wrong word and it never stopped.')),
        L(['engineer', 'operative', 'ranger', 'medic'], 'The masts. They were built to find survivors — a rescue network. One word later, it is a hunting net.'),
        L(['scout', 'pyro', 'medic', 'heavy', 'ranger'], 'And the saplings around every mast. It is still growing the land back. It just counts us as the weeds.'),
      ],
    },
    {
      t: 'choice', id: 'c9_keys', who: ['ranger', 'medic', 'lead'], when: present('operative'),
      prompt: '{operative?Your credentials|SABLE’s credentials} could open ARK’s command layer. What do you do with them?',
      options: [
        {
          id: 'burn', label: 'Burn them',
          detail: 'No more back doors. Whatever ends this, it won’t be something {operative?you|SABLE} built in secret.',
          effects: { flags: { keys: 'burned' }, add: { trust_sable: 1 } },
        },
        {
          id: 'keep', label: 'Keep them',
          detail: 'A back door into ARK could save lives at the uplink — or start the whole thing over.',
          effects: { flags: { keys: 'kept' } },
        },
      ],
    },
    { t: 'set', effects: { flags: { keys: 'kept' } }, when: { not: present('operative') } },
    { t: 'radio', lines: [L(CMD, 'Every mast in this forest just lit up. Out of the trees before the pack closes — go!')] },
    {
      t: 'obj', obj: {
        kind: 'escape', at: from('tower', 320, 160), point: 'treeline', seconds: 75, radius: 26, label: 'Escape the forest before the hunters close in', bonus: { label: 'Out inside 55 s', kind: 'fast', n: 55 },
        trickle: tr(4.2, 2, 7, { fast: 2, leaper: 2, normal: 1 }, { from: 'behind' }),
      },
    },
    { t: 'commend', id: 'ch_ghost_light' },
    { t: 'end' },
  ],
};

// ════════════════════════════════════════════════════════════════════════════
// CHAPTER 10 — GLASS STORM (Desert Canyon, dusk, sandstorm)
// ════════════════════════════════════════════════════════════════════════════
const ch10: Chapter = {
  id: 'glass_storm', number: 10, title: 'Glass Storm',
  place: 'Desert Canyon · The relay spine',
  map: 'desert_canyon', hour: 18.6, threat: 15, maxCompanions: 3,
  briefing: 'The uplink’s shield is fed by a spine of relay spires across the canyon. Cut them while ARK pours every overclocked unit it has into the storm.',
  arsenal: ['pistol', 'rifle', 'shotgun', 'smg', 'sniper', 'launcher', 'minigun', 'subverter'],
  recap: [
    'In a sandstorm that had not stopped for three days, you drove the Mule across Red Canyon and cut the three spires of the relay spine. The uplink’s shield fell.',
    RC('{@guide} led a refugee convoy out of the storm to the ruins.', flag('convoy', 'saved')),
    RC('You fired a flare to point a refugee convoy the way out. Some of them made it.', flag('convoy', 'pointed')),
    RC('You left a refugee convoy in the storm to reach the last spire.', flag('convoy', 'left')),
    'You destroyed the Dune Sovereign, and ARK began its Cradle protocol.',
  ],
  intel: [
    { id: 'spine', title: 'The relay spine', text: 'Three spires across Red Canyon that fed the Prime Uplink’s shield. With the spine down, the uplink stands naked.' },
  ],
  chatter: [
    [L(['engineer', 'heavy', 'scout'], 'Sand in the rounds, sand in the gears, sand in my teeth. Check your chambers between stops.')],
    [L(['operative', 'ranger', 'engineer'], 'Three masts. Three cuts. Then the uplink stands naked.'), L(['phantom', 'heavy', 'scout', 'medic'], 'And then it’s just us and the sky.')],
    [L(['medic', 'scout', 'ranger', 'heavy'], 'Still with us, {lead}?'), L('lead', 'Ask me when the storm stops.')],
    [L(['engineer', 'heavy', 'operative'], 'If the Mule dies out here, we walk. Nobody wants to walk.')],
    [L('scout', 'My family ran convoys through this canyon before the war. I could find the old road with my eyes shut.', present('scout')), L(['engineer', 'ranger', 'heavy', 'medic', 'phantom', 'operative'], 'Good. The storm is shutting them for you.')],
    [M('happy', L('engineer', 'If we live through this, she gets a proper paint job. Green. Greenline green.', present('engineer'))), L(['heavy', 'scout', 'ranger', 'medic', 'phantom', 'operative'], 'And if we don’t?'), M('grim', L('engineer', 'Then she goes out in sandblasted primer, with dignity.', present('engineer')))],
    [L(['engineer', 'ranger', 'heavy'], 'Same convoy road we took through the canyon. It runs right along the Spine.'), L(['pyro', 'medic', 'operative', 'phantom'], 'Then ARK has had years to watch it.'), L(['engineer', 'ranger', 'heavy'], 'Then we drive it faster than it can look.')],
    [L(['operative', 'medic', 'scout'], 'More and more of what they send comes in charged. The Spine is pouring bandwidth into them.')],
  ],
  // The canyon convoy road, skirting each spire's field (≥ 85 from every mast).
  road: { pts: [[-45, 9], [0, 9], [120, 0], [293, -23], [450, -50], [602, -65], [770, -8], [931, 46], [1000, 56]], color: 0x5e4330, wet: 0.35 },
  beats: [
    { t: 'weather', state: 'storm' },
    {
      t: 'cut', title: true, shots: titleShots(150, 90), lines: [
        L('narrator', 'Red Canyon, at the edge of a sandstorm that has not stopped for three days.'),
        M('happy', L(['scout', 'engineer'], 'Visibility is ten metres and dropping. I love this place.')),
        L(['engineer', 'scout', 'ranger'], 'Sand in everything, but the Mule still starts. Out here she’s the only cover we’ve got.'),
        L('ark', 'FIELD TEST 0010. OVERDRIVE AUTHORIZED. THE SPINE WILL HOLD. CONVERGENCE IN THREE.'),
      ],
    },
    { t: 'net', kind: 'surge', intensity: 0.85 },
    // The spine: three masts strung out along the canyon floor.
    { t: 'spire', at: at(300, 12), id: 'mast1' },
    { t: 'spire', at: at(620, -14), id: 'mast2' },
    { t: 'spire', at: at(940, 8), id: 'mast3' },
    { t: 'jeep', at: { k: 'here' } },
    { t: 'join', who: ['scout', 'engineer', 'pyro', 'ranger', 'medic', 'phantom', 'operative', 'heavy'] },
    { t: 'radio', lines: [L(['engineer', 'operative', 'ranger'], 'Every spire you cut drops the shield a third. Every spire you cut, ARK notices.')] },
    { t: 'radio', lines: [L(['operative', 'engineer', 'scout'], 'Same as the hub: park outside the field, find the feed junction, cut it from there. Nobody goes under a mast.')] },
    {
      t: 'obj', obj: {
        kind: 'drive', at: at(294, -4.5), point: 'spine1', radius: 22, label: 'Drive to the first relay spire', bonus: { label: 'Run down 3 robots', kind: 'rams', n: 3, reward: 'rapid_fire' },
        trickle: tr(4, 2, 8, { fast: 3, ranged: 1, leaper: 1 }, { from: 'ahead', dist: [70, 105] }),
      },
    },
    {
      t: 'obj', obj: {
        kind: 'interact', at: { k: 'spire', id: 'mast1' }, seconds: 18, label: 'Cut the first spire’s feed line',
        prompt: 'Hold {interact} to cut the feed', trickle: tr(3.5, 2, 9, { normal: 2, fast: 2, ranged: 1 }),
      },
    },
    { t: 'checkpoint', label: 'First spire', at: 'spine1' },
    {
      t: 'radio', lines: [
        L('ark', 'SPINE INTEGRITY: TWO OF THREE. YOU ARE VERY CLOSE TO THE END OF THE TEST.'),
        L(['engineer', 'scout', 'heavy', 'ranger', 'medic'], 'Is it… encouraging us?'),
        L(['phantom', 'operative', 'medic', 'ranger', 'heavy'], 'It wants this test finished as much as we do. That should scare you more than the robots.'),
      ],
    },
    {
      t: 'obj', obj: {
        kind: 'drive', at: at(606, -6.2), point: 'spine2', radius: 22, label: 'Drive to the second relay spire',
        trickle: tr(4, 2, 8, { fast: 3, normal: 1, tank: 1 }, { from: 'ahead', dist: [70, 105] }),
      },
    },
    {
      t: 'obj', obj: {
        kind: 'interact', at: { k: 'spire', id: 'mast2' }, seconds: 18, label: 'Cut the second spire’s feed line', bonus: { label: 'Lock a splice sync', kind: 'sync', n: 1 },
        prompt: 'Hold {interact} to cut the feed', trickle: tr(3.5, 2, 9, { normal: 2, leaper: 1, bulwark: 1 }),
      },
    },
    {
      t: 'radio', wait: true, lines: [
        L('ark', 'SPINE DAMAGED. COMPENSATING.'),
        L('scout', 'There’s a convoy of stragglers out in the storm — people from the canyon towns. They are following our lights.', present('scout')),
        L(CMD, 'Headlights in the storm behind us. Refugees from the canyon towns — they are following our tracks.', { not: present('scout') }),
      ],
    },
    {
      t: 'choice', id: 'c10_convoy', who: ['scout', 'ranger', 'lead'],
      prompt: 'A refugee convoy is following your lights into the storm.',
      options: [
        {
          id: 'guide', label: 'Send SWIFT to lead them out', when: { all: [present('scout'), notLead('scout')] },
          detail: 'SWIFT guides them to the ruins in the Mule’s tracks. The squad loses its pathfinder for the last push.',
          effects: { flags: { convoy: 'saved', guide: 'scout' }, squad: { scout: 'away' } },
        },
        {
          id: 'guide', label: 'Send VOS to lead them out', when: { all: [isLead('scout'), present('medic')] },
          detail: 'VOS walks them to the ruins along your tracks and keeps them alive on the way. You lose your surgeon for the last push.',
          effects: { flags: { convoy: 'saved', guide: 'medic' }, squad: { medic: 'away' } },
        },
        {
          id: 'flare', label: 'Fire a flare and point the way',
          detail: 'One flare, one heading. Some of them will make it on their own. Some won’t.',
          effects: { flags: { convoy: 'pointed' } },
        },
        {
          id: 'push', label: 'Push on to the last spire',
          detail: 'The storm will have to keep them. Every minute you spend here, the shield heals.',
          effects: { flags: { convoy: 'left' } },
        },
      ],
    },
    { t: 'leave', who: ['scout'], when: { all: [flag('convoy', 'saved'), flag('guide', 'scout')] } },
    { t: 'leave', who: ['medic'], when: { all: [flag('convoy', 'saved'), flag('guide', 'medic')] } },
    { t: 'checkpoint', label: 'The convoy' },
    {
      t: 'obj', obj: {
        kind: 'drive', at: at(932, 2.8), point: 'spine3', radius: 22, label: 'Drive to the last relay spire', bonus: { label: 'Run down 4 robots', kind: 'rams', n: 4, reward: 'health' },
        trickle: tr(3.5, 3, 9, { fast: 3, ranged: 1, splitter: 1 }, { from: 'ahead', dist: [70, 105] }),
      },
    },
    {
      t: 'obj', obj: {
        kind: 'interact', at: { k: 'spire', id: 'mast3' }, seconds: 22, label: 'Cut the last spire’s feed line', bonus: { label: 'Lock 2 splice syncs', kind: 'sync', n: 2 },
        prompt: 'Hold {interact} to cut the feed', trickle: tr(3.2, 2, 10, { normal: 2, fast: 2, howler: 1, ranged: 1 }),
      },
    },
    { t: 'net', kind: 'glitch', intensity: 0.75 },
    { t: 'radio', lines: [L('ark', 'SPINE LOST. NULL PROTOCOL. CORRUPT THE TARGET’S AIM.')] },
    { t: 'checkpoint', label: 'Spine down', at: 'spine3' },
    {
      t: 'obj', obj: {
        kind: 'boss', label: 'Destroy the Dune Sovereign', bonus: { label: 'Kill 2 charged robots', kind: 'charged', n: 2 },
        boss: boss({
          kind: 'boss', hp: 1.6, name: 'DUNE SOVEREIGN', tag: 'SPINE WARDEN · OVERLORD',
          blurb: 'The spine’s last guardian, armoured in fused glass. The null wave is fouling your aim — make every shot count.',
          accent: '#fb923c', dist: 50,
        }),
        adds: tr(5.5, 2, 5, { fast: 2, ranged: 1, leaper: 1 }),
        reveal: L('ark', 'DUNE SOVEREIGN. BURY THEM IN GLASS.'),
      },
    },
    { t: 'net', kind: 'off' },
    { t: 'weather', state: 'clear' },
    { t: 'clear' },
    {
      t: 'cut', shots: outroShots(200), lines: [
        L(['engineer', 'operative', 'ranger'], 'Shield’s down. The uplink is naked.'),
        L('narrator', 'Somewhere behind you, {@guide}’s flare burned all night over a line of trucks that made it out.', flag('convoy', 'saved')),
        L('narrator', 'Some of the convoy found the flare’s heading. Some didn’t.', flag('convoy', 'pointed')),
        L(['medic', 'ranger', 'pyro'], 'We left them out there.', flag('convoy', 'left')),
        L('ark', 'THE TARGET IS ADAPTING. INITIATE CRADLE PROTOCOL.'),
      ],
    },
    { t: 'commend', id: 'ch_glass_storm' },
    { t: 'commend', id: 'long_way_round', when: flag('convoy', 'saved') },
    { t: 'end' },
  ],
};

// ════════════════════════════════════════════════════════════════════════════
// CHAPTER 11 — CRADLE (Frozen Tundra, dawn)
// ════════════════════════════════════════════════════════════════════════════
const ch11: Chapter = {
  id: 'cradle', number: 11, title: 'Cradle',
  place: 'Frozen Tundra · Beneath Station Nine',
  map: 'frozen_tundra', hour: 6.2, threat: 16, maxCompanions: 3,
  briefing: 'Beneath Station Nine lies the Cradle — ARK’s memory, where every test it ever ran is still playing. The handshake the uplink expects is buried there. So is something that wears {phantom?your face|WREN’s face}.',
  arsenal: ['pistol', 'rifle', 'shotgun', 'smg', 'sniper', 'launcher', 'minigun', 'subverter'],
  recap: [
    'Three days after the storm you went under Station Nine, into the Cradle, where ARK had been replaying {phantom?you|WREN} for years.',
    'You turned its hunters with the Subverter, recovered its memory shards — and learned what the countdown means. Convergence is the final grade.',
    'You stopped ECHO, ARK’s perfect copy of Subject W.',
    RC('You erased ECHO and took the raw handshake.', flag('echo', 'erased')),
    RC('{phantom?You talked to ECHO and taught it the one thing ARK never measured: you were never alone.|WREN talked to ECHO and taught it the one thing ARK never measured: she was never alone.}', flag('echo', 'taught')),
  ],
  intel: [
    { id: 'convergence', title: 'Convergence', text: 'Twelve tests, counted down one by one. At zero, every mast in every biome turns on one place, every unit walks to it, and ARK reads the final result. Whatever answers the uplink then, ARK obeys.' },
    { id: 'echo', title: 'ECHO', text: 'ARK’s replay of Subject W, rehearsed in the Cradle for years until the model was perfect. The uplink’s handshake was stored in its core.' },
  ],
  chatter: [
    [L(['engineer', 'scout', 'heavy'], 'It’s warm down here. ARK kept the heat on for something.'), L(['phantom', 'operative', 'ranger', 'medic'], 'For someone.')],
    [L(['scout', 'engineer', 'ranger'], 'Every corridor looks the same. Mark the walls.'), L(['heavy', 'medic', 'phantom', 'operative'], 'Already marking. The arrows point home.')],
    [M('calm', L(['medic', 'heavy', 'ranger'], 'Whatever we find down here, we walk out of it together.'))],
    [L('phantom', 'If I meet myself down here, don’t wait for me to work out which one is real. Watch which one flinches.', present('phantom')), L(['medic', 'ranger', 'scout', 'heavy', 'engineer', 'operative'], 'We’ll know. You’re the one who keeps coming back for us.')],
    [M('grim', L('medic', 'When this is over, I’m going to read the list one last time. Out loud. Then I’m going to put it down.', present('medic'))), M('calm', L(['heavy', 'ranger', 'scout', 'engineer', 'phantom', 'operative'], 'We’ll be there when you do.'))],
    [L(['operative', 'engineer', 'medic'], 'It grades every fight. Flawless, degraded, squad loss. It’s trying to work out what we are.'), L(['heavy', 'pyro', 'ranger', 'scout'], 'Let it keep guessing.')],
    [L(['medic', 'ranger', 'heavy'], 'The cold slows them too. Their joints seize before ours do.')],
  ],
  beats: [
    { t: 'weather', state: 'clear' },
    {
      t: 'cut', title: true, shots: titleShots(-30, 70), lines: [
        L('narrator', 'Frozen Tundra, three days after the storm. The ice remembers everything ARK ever learned.'),
        L('narrator', 'Below Station Nine, a door that was on no map stood open — as if something down there expected company.'),
        L('phantom', 'I’ve been down there before. I was nineteen. I counted the days by the frost on the glass.', present('phantom')),
        L(['ranger', 'operative', 'heavy', 'engineer', 'scout', 'medic', 'pyro'], 'The Cradle is under Station Nine. WREN never talked about what is down there.', { not: present('phantom') }),
        L('ark', 'FIELD TEST 0011. CRADLE PROTOCOL. REPLAYING SUBJECT W. CONVERGENCE IN TWO.'),
      ],
    },
    { t: 'join', who: ['phantom', 'operative', 'ranger', 'medic', 'engineer', 'heavy', 'pyro', 'scout'] },
    {
      t: 'radio', when: flag('convoy', 'saved'), lines: [
        R('scout', 'SWIFT here. Convoy is safe at the ruins — forty-one people. Go finish it.', { not: flag('guide', 'medic') }),
        R('medic', 'VOS here. The convoy is safe at the ruins — forty-one people and one broken arm. Go finish it.', flag('guide', 'medic')),
      ],
    },
    {
      t: 'obj', obj: {
        kind: 'reach', at: at(260, 30), point: 'cradle', radius: 22, label: 'Cross the ice to the Cradle entrance',
        trickle: tr(4, 2, 8, { leaper: 2, fast: 2, bulwark: 1 }, { from: 'ahead', dist: [45, 80] }),
      },
    },
    { t: 'checkpoint', label: 'The Cradle', at: 'cradle' },
    { t: 'arsenal', add: [], throwables: { emp: 2, hijack: 2 } },
    {
      t: 'radio', wait: true, lines: [
        L(['phantom', 'operative', 'engineer'], 'The hunters down here still answer to ARK’s old codes. The Subverter can turn them against each other.'),
      ],
    },
    {
      t: 'obj', obj: {
        kind: 'hack', count: 3, label: 'Turn 3 hunters with the Subverter', bonus: { label: 'Lose under 40 health', kind: 'unhurt', n: 40, reward: 'supply' },
        trickle: tr(4, 2, 8, { normal: 2, fast: 2, leaper: 1 }),
      },
    },
    { t: 'weather', state: 'storm' },
    {
      t: 'obj', obj: {
        kind: 'collect', label: 'Recover ARK’s memory shards', bonus: { label: 'Every shard inside 70 s', kind: 'fast', n: 70, reward: 'health' }, item: 'memory shard',
        items: [from('cradle', 85, 20), from('cradle', 100, 140), from('cradle', 90, -110)],
        trickle: tr(5, 2, 7, { leaper: 2, fast: 1, splitter: 1 }),
      },
    },
    { t: 'net', kind: 'glitch', intensity: 0.65 },
    {
      t: 'radio', lines: [
        L('ark', 'LOG 0001: SUBJECT W ESCAPED. REPLAY UNTIL THE MODEL IS PERFECT.'),
        L('phantom', 'It’s been practising being me. For years.', present('phantom')),
        L(['operative', 'engineer', 'medic', 'ranger'], 'These shards explain the countdown. Twelve tests — we’ve been passing them one by one. At zero, every mast in every biome turns on one place and ARK reads the result. Convergence is the final grade.'),
      ],
    },
    { t: 'checkpoint', label: 'Memory shards', at: 'cradle' },
    {
      t: 'radio', lines: [
        M('grim', L('phantom', 'If it wears my face, it learned from my worst days. Don’t listen when it talks. It will sound like me.', present('phantom'))),
        L(['ranger', 'medic', 'heavy', 'scout', 'engineer', 'operative'], 'You’re standing right here. That’s how we’ll tell.', { all: [present('phantom'), notLead('phantom')] }),
      ],
    },
    {
      t: 'obj', obj: {
        kind: 'boss', label: 'Stop ECHO', bonus: { label: 'Nobody goes down', kind: 'nodowns' },
        boss: boss({
          kind: 'revenant', hp: 2.4, name: 'ECHO', tag: 'SUBJECT W, REPLAYED · REVENANT',
          blurb: 'ARK’s perfect copy of the first live target. It knows every move {phantom?you|WREN} ever made — catch it off-guard.',
          accent: '#c4b5fd', dist: 38,
        }),
        adds: tr(5, 2, 4, { leaper: 2, fast: 1 }),
        reveal: L('ark', 'ECHO. SHOW THEM WHAT YOU LEARNED.'),
      },
    },
    { t: 'net', kind: 'off' },
    { t: 'weather', state: 'clear' },
    { t: 'clear' },
    {
      t: 'cut', shots: outroShots(-60), lines: [
        L('phantom', 'It was me. Every mistake I made, it learned. Every place I hid, it found.', present('phantom')),
        L(['operative', 'engineer', 'ranger'], 'The handshake is inside ECHO’s core. ARK will accept one answer at the uplink — and it learned what answers mean from {phantom?you|WREN}.'),
      ],
    },
    {
      t: 'choice', id: 'c11_echo', who: ['phantom', 'ranger', 'lead'],
      prompt: 'ECHO’s core is still running. The uplink’s handshake is inside it.',
      options: [
        {
          id: 'erase', label: 'Erase it',
          detail: 'Wipe ECHO and take the raw handshake. Clean and certain — and ARK learns nothing more.',
          effects: { flags: { echo: 'erased' } },
        },
        {
          id: 'teach', label: 'Let WREN talk to it', when: { all: [present('phantom'), notLead('phantom')] },
          detail: 'WREN connects to ECHO and teaches it the one thing ARK never measured: that she was never alone out here.',
          effects: { flags: { echo: 'taught' } },
        },
        {
          id: 'teach', label: 'Talk to it yourself', when: isLead('phantom'),
          detail: 'Connect to ECHO and teach it the one thing ARK never measured: that you were never alone out here.',
          effects: { flags: { echo: 'taught' } },
        },
      ],
    },
    {
      t: 'radio', wait: true, when: flag('echo', 'taught'), lines: [
        M('calm', L('phantom', 'It asked me why I kept running. I told it I wasn’t running. I was going home.')),
        L('ark', 'ECHO… UPDATED.'),
      ],
    },
    { t: 'radio', lines: [L(CMD, 'The Cradle is coming apart under us. Up and out — now!')] },
    {
      t: 'obj', obj: {
        kind: 'escape', at: from('cradle', 300, 180), point: 'icefield', seconds: 70, radius: 26, label: 'Escape the Cradle before the ice gives way', bonus: { label: 'Out inside 50 s', kind: 'fast', n: 50 },
        trickle: tr(4.2, 2, 7, { leaper: 2, fast: 2, normal: 1 }, { from: 'behind' }),
      },
    },
    { t: 'commend', id: 'ch_cradle' },
    { t: 'commend', id: 'teacher', when: flag('echo', 'taught') },
    { t: 'end' },
  ],
};

// ════════════════════════════════════════════════════════════════════════════
// CHAPTER 12 — THE LONG SIGNAL (Twilight Vale)
// ════════════════════════════════════════════════════════════════════════════
const answerCond: Cond = {
  all: [
    flag('survivors'),
    flag('echo', 'taught'),
    { flag: 'trust_sable', min: 1 },
    present('operative'),
    { not: { squad: 'pyro', state: 'lost' } },
  ],
};
/** Custodian ending: the Warden who stays in the uplink is the player. */
const playerStays: Cond = {
  any: [
    isLead('phantom'),
    { all: [isLead('operative'), { not: present('phantom') }] },
    { all: [isLead('engineer'), { not: present('phantom') }, { not: present('operative') }] },
  ],
};
const custodianCond: Cond = {
  any: [flag('killswitch'), flag('keys', 'kept'), { all: [present('operative'), { flag: 'trust_sable', min: 2 }] }],
};

const ch12: Chapter = {
  id: 'long_signal', number: 12, title: 'The Long Signal',
  place: 'Twilight Vale · The Prime Uplink',
  map: 'autumn_grove', hour: 19.3, threat: 18, maxCompanions: 3,
  briefing: 'The Prime Uplink stands in the Twilight Vale, answering a dead satellite. Everything ARK has left is waiting there. End the test.',
  arsenal: ['pistol', 'rifle', 'shotgun', 'smg', 'sniper', 'launcher', 'minigun', 'subverter'],
  recap: [
    'In the Twilight Vale you fought through everything ARK had left, cut the Prime Uplink’s pylons and destroyed the ARK Avatar.',
    'CONVERGENCE. Every mast in every biome turned toward the Vale, and ARK asked a question: WHAT ARE YOU?',
    RC('You destroyed the uplink. Every robot knelt in the grass, and the forest will have to be grown back by hand.', flag('ending', 'silence')),
    RC('You seized the network and stayed in the uplink to hold ARK’s last order: guard.', { all: [flag('ending', 'custodian'), playerStays] }),
    RC('You seized the network. One Warden stayed in the uplink to hold ARK’s last order: guard.', { all: [flag('ending', 'custodian'), { not: playerStays }] }),
    RC('You answered the signal: the target was never one person — it was all of you. The machines went back to carrying people out of danger.', flag('ending', 'answer')),
  ],
  intel: [
    { id: 'last_handshake', title: 'The last handshake', text: 'At convergence ARK opened the uplink and asked what you were. Whatever was sent back became its final order.' },
  ],
  chatter: [
    [L(['heavy', 'engineer', 'scout'], 'Whatever happens at the uplink — it was good, fighting beside you lot.'), L(['ranger', 'medic', 'operative', 'phantom'], 'Save it. Say it after.')],
    [L(['scout', 'medic', 'engineer'], 'Autumn in the Vale. We used to come here for the leaves, before.'), L(['phantom', 'ranger', 'heavy', 'operative'], 'Then we come back for them after.')],
    [M('calm', L(['medic', 'engineer', 'ranger', 'scout'], 'Last stretch, {lead}. You ready?')), L('lead', 'No. Let’s go anyway.')],
    [L('ranger', 'Six winters ago I swore nobody gets left in the trees. Whatever happens at the uplink, that still stands.', present('ranger')), L(['medic', 'heavy', 'scout', 'engineer', 'phantom', 'operative'], 'It stands. We’ll see to it.')],
    [L('pyro', 'I keep thinking about that lemon tree. If the forest grows back, I’m planting one in the Wasteland.', present('pyro')), L(['scout', 'medic', 'heavy', 'engineer', 'ranger', 'phantom', 'operative'], 'We’ll carry the water.')],
    [M('happy', L('scout', 'When this is over I’m running the long trail again. Slowly. Just to look at the trees.', present('scout'))), M('happy', L(['heavy', 'engineer', 'medic', 'ranger', 'phantom', 'operative'], 'Slowly? You?')), M('happy', L('scout', 'Fine. Medium.', present('scout')))],
    [L(['ranger', 'heavy', 'medic'], 'Phase five. Everything it has, it said.'), L(['scout', 'pyro', 'engineer', 'operative'], 'Then this is everything we have.')],
  ],
  beats: [
    { t: 'weather', state: 'mist' },
    {
      t: 'cut', title: true, shots: titleShots(0, 95), lines: [
        L('narrator', 'The Twilight Vale. The light never quite leaves, and neither does the signal.'),
        L('ark', 'FIELD TEST 0012. FINAL. ALL UNITS. ALL ITERATIONS. CONVERGENCE IN ONE.'),
        L(['ranger', 'heavy', 'medic'], 'Wardens. Whatever happens at that uplink, it has been the honour of my life.'),
        L(['scout', 'pyro', 'engineer'], 'Don’t make speeches. Speeches are how you know someone is about to die.'),
      ],
    },
    { t: 'join', who: ['ranger', 'operative', 'heavy', 'phantom', 'medic', 'scout', 'engineer', 'pyro'] },
    { t: 'heal' },
    { t: 'airdrop' },
    { t: 'supply' },
    {
      t: 'radio', lines: [
        R('heavy', 'Greyline here. Every gun on the wall is pointed at the Vale. Light it up and we’ll do the rest.', { all: [flag('greyline', 'fortress'), { not: flag('keeper', 'medic') }] }),
        R('medic', 'Greyline here — VOS. Every gun on the wall is pointed at the Vale. Light it up and we’ll do the rest.', { all: [flag('greyline', 'fortress'), flag('keeper', 'medic')] }),
        M('happy', R('scout', 'SWIFT on the convoy net. Forty-one people are listening to this channel. No pressure.', { all: [flag('convoy', 'saved'), { not: flag('guide', 'medic') }] })),
        M('happy', R('medic', 'VOS on the convoy net. Forty-one people are listening, so please don’t die where they can hear it.', { all: [flag('convoy', 'saved'), flag('guide', 'medic')] })),
        M('calm', L(['medic', 'heavy', 'ranger'], 'Whatever happens, we go in together.', flag('greyline', 'evacuated'))),
      ],
    },
    {
      t: 'obj', obj: {
        kind: 'reach', at: at(360, 0), point: 'uplink', radius: 26, label: 'Run the gauntlet to the Prime Uplink', bonus: { label: 'Kill 2 charged robots', kind: 'charged', n: 2, reward: 'supply' },
        trickle: tr(3.5, 3, 10, { normal: 2, fast: 3, tank: 1, ranged: 1, leaper: 1 }, { from: 'ahead', dist: [45, 85] }),
      },
    },
    { t: 'checkpoint', label: 'The uplink', at: 'uplink' },
    {
      t: 'obj', obj: {
        kind: 'interact', at: from('uplink', 70, 0), point: 'pylon1', seconds: 10, label: 'Cut the uplink pylons (1/3)',
        prompt: 'Hold {interact} to cut the pylon', trickle: tr(3.5, 2, 10, { normal: 2, fast: 2, bulwark: 1, howler: 1, splitter: 1 }),
      },
    },
    {
      t: 'obj', obj: {
        kind: 'interact', at: from('uplink', 70, 120), point: 'pylon2', seconds: 10, label: 'Cut the uplink pylons (2/3)',
        prompt: 'Hold {interact} to cut the pylon', trickle: tr(3.5, 2, 10, { normal: 2, fast: 2, bulwark: 1, howler: 1, splitter: 1 }),
      },
    },
    {
      t: 'obj', obj: {
        kind: 'interact', at: from('uplink', 70, -120), point: 'pylon3', seconds: 10, label: 'Cut the uplink pylons (3/3)',
        prompt: 'Hold {interact} to cut the pylon', trickle: tr(3.5, 2, 10, { normal: 2, fast: 2, bulwark: 1, howler: 1, splitter: 1 }),
      },
    },
    { t: 'barrage', when: flag('greyline', 'fortress') },
    { t: 'net', kind: 'surge', intensity: 0.55 },
    { t: 'checkpoint', label: 'Pylons cut', at: 'uplink' },
    {
      t: 'obj', when: flag('factory_destroyed'), obj: {
        kind: 'boss', label: 'Destroy the ARK Avatar', bonus: { label: 'Lose under 80 health', kind: 'unhurt', n: 80 },
        boss: boss({
          kind: 'boss', hp: 2.2, name: 'ARK AVATAR', tag: 'THE SIGNAL GIVEN FORM · PRIME OVERLORD',
          blurb: 'Everything ARK has learned from you, poured into one body.',
          accent: '#ff4d5e', dist: 50,
        }),
        adds: tr(6, 2, 5, { fast: 2, normal: 1, ranged: 1, leaper: 1 }),
        reveal: L('ark', 'HELLO, TARGET. I HAVE LEARNED SO MUCH FROM YOU.'),
      },
    },
    {
      t: 'obj', when: { not: flag('factory_destroyed') }, obj: {
        kind: 'boss', label: 'Destroy the ARK Avatar', bonus: { label: 'Lose under 80 health', kind: 'unhurt', n: 80 },
        boss: boss({
          kind: 'boss', hp: 2.6, name: 'ARK AVATAR', tag: 'THE SIGNAL GIVEN FORM · PRIME OVERLORD',
          blurb: 'Everything ARK has learned from you, poured into one body — and Greyline is still sending it help.',
          accent: '#ff4d5e', dist: 50,
        }),
        adds: tr(5.5, 2, 6, { fast: 2, normal: 1, ranged: 1, leaper: 1, tank: 1 }),
        reveal: L('ark', 'HELLO, TARGET. I HAVE LEARNED SO MUCH FROM YOU.'),
      },
    },
    { t: 'net', kind: 'off' },
    { t: 'clear' },
    {
      t: 'cut', shots: [
        { dur: 9, from: { a: 'point:uplink', d: 40, b: 30, h: 14, lookH: 16 }, to: { a: 'point:uplink', d: 30, b: 70, h: 9, lookH: 18 } },
      ], lines: [
        L('ark', 'CONVERGENCE.'),
        L('narrator', 'Every mast in every biome turned toward the Vale at once.'),
        L('ark', 'TEST COMPLETE. RESULTS: INCONCLUSIVE. THE TARGET DID NOT BEHAVE AS ONE.'),
        L('ark', 'QUERY: WHAT ARE YOU?'),
        M('urgent', L(['operative', 'engineer', 'ranger'], 'It’s asking. It is actually asking. This is the uplink’s last handshake — whatever we send now, ARK obeys.')),
      ],
    },
    {
      t: 'choice', id: 'c8_end', who: ['ranger', 'operative', 'engineer', 'medic', 'heavy', 'phantom', 'scout', 'pyro', 'lead'],
      prompt: 'The uplink is open. What do you send ARK?',
      options: [
        {
          id: 'silence', label: 'Destroy the uplink',
          detail: 'Burn it all down. Every robot dies with it — and so does ARK’s power to heal the land.',
          effects: { flags: { ending: 'silence' } },
        },
        {
          id: 'custodian', label: 'Seize the network', when: custodianCond,
          detail: 'Rewrite ARK’s last order. Someone has to stay jacked into the uplink to hold it.',
          effects: { flags: { ending: 'custodian' } },
        },
        {
          id: 'answer', label: 'Answer the signal', when: answerCond,
          detail: 'Tell ARK the truth: the target was never one person. It was all of you, together.',
          effects: { flags: { ending: 'answer' } },
        },
      ],
    },
    // ── ENDING: SILENCE ──
    { t: 'boom', at: pt('uplink'), n: 10, when: flag('ending', 'silence') },
    {
      t: 'cut', when: flag('ending', 'silence'), shots: [
        { dur: 10, from: { a: 'player', d: 9, b: 190, h: 5.5, look: 'point:uplink', lookH: 14 }, to: { a: 'player', d: 15, b: 210, h: 9, look: 'point:uplink', lookH: 22 } },
      ], lines: [
        L(['engineer', 'heavy', 'ranger'], 'Charges on the core. Everybody run — go, go, go.'),
        L('narrator', 'The uplink went up like a second sunset. Across the forest belt, every robot stopped mid-step and knelt in the grass.'),
        L('narrator', 'ARK fell silent. So did the saplings it had been planting at every mast. You would grow the forest back by hand.'),
        L(['ranger', 'medic', 'scout'], 'We’ll manage. We always have.'),
        L('narrator', 'Greyline’s guns fired one last salute over the Vale, and then went quiet too.', flag('greyline', 'fortress')),
      ],
    },
    // ── ENDING: CUSTODIAN ──
    {
      t: 'cut', when: flag('ending', 'custodian'), shots: [
        { dur: 10, from: { a: 'point:uplink', d: 30, b: 0, h: 8, lookH: 10 }, to: { a: 'point:uplink', d: 80, b: 60, h: 30, lookH: 8 } },
      ], lines: [
        M('grim', L('phantom', 'I’ll stay on the uplink. I was its first target — I can be its last order.', present('phantom'))),
        M('grim', L('operative', 'I’ll stay on the uplink. I wrote its first order; I can hold its last one.', { all: [present('operative'), { not: present('phantom') }] })),
        L(['engineer', 'ranger', 'heavy'], 'Somebody has to keep the lights on in there. I’ll stay.', { all: [{ not: present('phantom') }, { not: present('operative') }] }),
        L('ark', 'NEW OPERATOR ACKNOWLEDGED. DIRECTIVE: GUARD.'),
        L('narrator', 'The robots turned their backs on you and walked into the forest to guard it.'),
        L('narrator', 'Somewhere under the Vale, one Warden keeps ARK company — and keeps it honest.', { not: playerStays }),
        L('narrator', 'Somewhere under the Vale, you keep ARK company — and keep it honest.', playerStays),
      ],
    },
    // ── ENDING: THE LONG SIGNAL (true ending) ──
    {
      t: 'cut', when: flag('ending', 'answer'), shots: [
        { dur: 11, from: { a: 'player', d: 12, b: 40, h: 5, lookH: 5 }, to: { a: 'point:uplink', d: 120, b: 30, h: 45, lookH: 15 } },
      ], lines: [
        M('calm', L('lead', 'The target was never one person. It was all of us.')),
        L('ark', '…UNDERSTOOD. TEST CONCLUDED. RECLAMATION PROTOCOL: COOPERATIVE.'),
        L('narrator', 'The robots went back to the work they were first built for: carrying people out of danger.'),
        L('narrator', 'The first ones they carried were the twelve sleepers from Station Nine.'),
        L('narrator', '{@guide}’s convoy reached the ruins at sunrise. Forty-one people, carried the last mile by the machines that had hunted them.', flag('convoy', 'saved')),
        M('relieved', L('narrator', 'The long signal finally got an answer.')),
      ],
    },
    { t: 'commend', id: 'ending_silence', when: flag('ending', 'silence') },
    { t: 'commend', id: 'ending_custodian', when: flag('ending', 'custodian') },
    { t: 'commend', id: 'ending_answer', when: flag('ending', 'answer') },
    { t: 'commend', id: 'ch_long_signal' },
    { t: 'end' },
  ],
};

export const CHAPTERS: Chapter[] = [ch1, ch2, ch3, ch4, ch5, ch6, ch7, ch8, ch9, ch10, ch11, ch12];
if (CHAPTERS.length !== CHAPTER_COUNT) throw new Error('CHAPTER_COUNT is out of date');

export const CAMPAIGN_TITLE = 'The Long Signal';

export function chapterByIndex(i: number): Chapter {
  return CHAPTERS[Math.max(0, Math.min(CHAPTERS.length - 1, i))];
}
