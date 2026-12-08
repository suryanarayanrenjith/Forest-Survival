/**
 * SQUAD BARKS — what each Warden says in the heat of it, in THEIR voice, with
 * the feeling the moment carries.
 *
 * Every combat event (hit, bleeding out, back on their feet, a kill, a big
 * kill, a squadmate down, the player in trouble …) has lines for each of the
 * eight Wardens, each tagged with a mood (storyMood.ts) that drives how the
 * voice performs it. Where a Warden has nothing of their own, `any` speaks.
 *
 * Tokens: {lead} = the player's callsign, {mate} = the squadmate the line is
 * about. A Warden never names themselves.
 */
import type { ClassId } from '../utils/CharacterModels';
import type { Mood } from './storyMood';

export type BarkEvent =
  | 'hurt' | 'hurtBad' | 'downed' | 'revivedByPlayer' | 'revivedByMate' | 'goingToRevive'
  | 'kill' | 'killStreak' | 'bigKill' | 'reload' | 'clear' | 'coverPlayer' | 'noShot' | 'outOfLine'
  | 'mateDown' | 'playerHurt' | 'patchMate' | 'patchPlayer' | 'stuck' | 'bigSighted' | 'focusHowler'
  | 'flank' | 'healed' | 'chargedSighted';

interface Entry { mood: Mood; lines: string[] }
type Table = Partial<Record<ClassId, Entry>> & { any: Entry };

const B: Record<BarkEvent, Table> = {
  hurt: {
    any: { mood: 'hurt', lines: ['I’m hit!', 'Taking fire!', 'They’re on me!'] },
    ranger: { mood: 'hurt', lines: ['Hit. Still in it.', 'Took one. Keep moving.', 'Graze. Doesn’t matter.'] },
    scout: { mood: 'hurt', lines: ['Ow — ow, okay, that one stung!', 'I’m hit, I’m fine, mostly fine!', 'Clipped me — still faster than them!'] },
    heavy: { mood: 'hurt', lines: ['Ha! That tickled.', 'Armour’s taking a beating. So am I.', 'You call that a punch?'] },
    operative: { mood: 'hurt', lines: ['Hit. Armour held — mostly.', 'Took a round. Recalibrating.', 'That one was aimed. Noted.'] },
    pyro: { mood: 'angry', lines: ['You’ll melt for that!', 'Oh, now I’m angry!', 'That’s it — you’re slag!'] },
    medic: { mood: 'hurt', lines: ['I’m hit — I’ll stitch it later.', 'Took one. Not deep. Keep going.', 'Ow. Professionally speaking — ow.'] },
    engineer: { mood: 'hurt', lines: ['Ow! That’s coming out of somebody’s wages!', 'Hit! Nothing vital — I think!', 'Hey! I need those parts!'] },
    phantom: { mood: 'hurt', lines: ['Hit.', '… Close.', 'They found me.'] },
  },
  hurtBad: {
    any: { mood: 'critical', lines: ['I’m hit bad — falling back!', 'Need cover — I’m bleeding!'] },
    ranger: { mood: 'critical', lines: ['Hit bad. Falling back — cover me.', 'Bleeding. Pulling back to you.'] },
    scout: { mood: 'critical', lines: ['That’s — that’s a lot of blood. Falling back!', 'Bad one, bad one — pulling out!'] },
    heavy: { mood: 'critical', lines: ['Okay. That one went through. Backing up.', 'Not laughing now — I need cover!'] },
    operative: { mood: 'critical', lines: ['Armour’s breached. Disengaging.', 'I’m bleeding out here — pulling back.'] },
    pyro: { mood: 'critical', lines: ['Burns — burns worse than fire. Falling back!', 'Can’t — can’t hold it. Pulling out!'] },
    medic: { mood: 'critical', lines: ['Doctor’s hit. Somebody watch my back.', 'Bad bleed — I need a minute behind cover!'] },
    engineer: { mood: 'critical', lines: ['I’m leaking — that’s bad, right? Falling back!', 'Systems critical — I mean me! Pulling out!'] },
    phantom: { mood: 'critical', lines: ['Too much. Pulling back.', 'Bleeding. Need the dark.'] },
  },
  downed: {
    any: { mood: 'critical', lines: ['I’m down! I’m down!', 'I can’t get up — I need help!', 'Man down… get to me!'] },
    ranger: { mood: 'critical', lines: ['I’m down. Get to me — that’s an order.', 'Down… don’t leave me in the trees.'] },
    scout: { mood: 'critical', lines: ['I’m down — I can’t feel my legs — somebody!', 'Help! Please — I’m down!'] },
    heavy: { mood: 'critical', lines: ['Big man down… gonna need a winch.', 'I’m down. Somebody — get me up!'] },
    operative: { mood: 'critical', lines: ['I’m down. I— I need you, {lead}.', 'Down. This isn’t how this ends. Get to me!'] },
    pyro: { mood: 'critical', lines: ['I’m down! Don’t let me burn out here!', 'Can’t move — get to me!'] },
    medic: { mood: 'critical', lines: ['I’m down… don’t let me end up on my own list.', 'Medic down — someone, please!'] },
    engineer: { mood: 'critical', lines: ['I’m down! Who’s gonna fix the Mule if I— get to me!', 'Down! Down! Somebody!'] },
    phantom: { mood: 'critical', lines: ['… Down. Come quietly.', 'I’m down. Don’t make a sound.'] },
  },
  revivedByPlayer: {
    any: { mood: 'relieved', lines: ['Thanks. I owe you one.', 'Thought I was done for. Thank you.', 'Back on my feet — let’s go.'] },
    ranger: { mood: 'relieved', lines: ['Owe you, {lead}. Won’t forget it.', 'Good. Back in it.'] },
    scout: { mood: 'happy', lines: ['You came back for me! Okay — I owe you so much!', 'Ha — told you I’m too fast to die!'] },
    heavy: { mood: 'happy', lines: ['Ha! You lifted me? Respect.', 'Back up. Buy you a drink when this is over.'] },
    operative: { mood: 'relieved', lines: ['… Thank you. I mean that.', 'Noted, {lead}. I owe you.'] },
    pyro: { mood: 'angry', lines: ['Up! And now they burn!', 'Thanks. Now let me at them!'] },
    medic: { mood: 'relieved', lines: ['Not bad field work. Thank you.', 'Off the list. Thank you, {lead}.'] },
    engineer: { mood: 'happy', lines: ['Back online! Thanks, {lead}!', 'You fixed me! That’s supposed to be my job!'] },
    phantom: { mood: 'relieved', lines: ['… Thank you.', 'You didn’t have to. You did.'] },
  },
  revivedByMate: {
    any: { mood: 'relieved', lines: ['Back in it.', 'I’m up. I’m up.'] },
    heavy: { mood: 'relieved', lines: ['Up. Didn’t even need the winch.'] },
    scout: { mood: 'relieved', lines: ['Up! Up! I’m good!'] },
    pyro: { mood: 'angry', lines: ['Up — and now I’m furious.'] },
  },
  goingToRevive: {
    any: { mood: 'urgent', lines: ['Hang on, {mate}, I’m coming!', 'Covering {mate} — going in!'] },
    ranger: { mood: 'urgent', lines: ['Hold on, {mate}. Nobody stays in the trees.', 'Going for {mate}. Cover me.'] },
    medic: { mood: 'urgent', lines: ['{mate}, I’m coming — stay awake!', 'Moving to {mate}. Nobody else goes on that list.'] },
    heavy: { mood: 'urgent', lines: ['I’ve got {mate}! Shield up, going in!'] },
    scout: { mood: 'alarmed', lines: ['{mate}! Hang on, hang on — I’m coming!'] },
    phantom: { mood: 'urgent', lines: ['Getting {mate}. Keep them looking at you.'] },
  },
  kill: {
    any: { mood: 'happy', lines: ['Got one.', 'Scratch one!', 'Target down.', 'That’s one less.', 'Down it goes.', 'Dropped it.'] },
    ranger: { mood: 'neutral', lines: ['One down.', 'Got it.', 'Target down.'] },
    scout: { mood: 'happy', lines: ['Got it! Did you see that?', 'Ha! Too slow!', 'Scratch one!'] },
    heavy: { mood: 'happy', lines: ['Ha! Scrap metal!', 'Down you go, tin can.', 'Next!'] },
    operative: { mood: 'neutral', lines: ['Neutralised.', 'Its targeting core is fried.', 'One less node.'] },
    pyro: { mood: 'angry', lines: ['Burn!', 'Back to the furnace!', 'Melt!'] },
    medic: { mood: 'grim', lines: ['Down.', 'That one won’t hurt anyone.', 'Target down.'] },
    engineer: { mood: 'happy', lines: ['Disassembled!', 'Spare parts!', 'That’s one for the scrap pile!'] },
    phantom: { mood: 'calm', lines: ['Gone.', 'Quiet now.', 'One.'] },
  },
  killStreak: {
    any: { mood: 'happy', lines: ['That’s three! Keep them coming!', 'On a roll!'] },
    ranger: { mood: 'happy', lines: ['Three. Keep pushing.'] },
    scout: { mood: 'happy', lines: ['Three! I’m on fire — the good kind!','Hat trick! Ha!'] },
    heavy: { mood: 'happy', lines: ['Ha! Who’s counting? Me. I’m counting. Three!', 'Line them up, I’ll knock them down!'] },
    operative: { mood: 'happy', lines: ['Three for three. Efficient.', 'Their pattern’s broken. Pressing.'] },
    pyro: { mood: 'angry', lines: ['MORE! Send me more!', 'Burn, all of you!'] },
    medic: { mood: 'neutral', lines: ['Three. I hate that I’m good at this.'] },
    engineer: { mood: 'happy', lines: ['Three! I’m building a pile!', 'Production line’s open!'] },
    phantom: { mood: 'calm', lines: ['Three. They never saw.'] },
  },
  bigKill: {
    any: { mood: 'happy', lines: ['The big one’s down!', 'Heavy down! Yes!'] },
    ranger: { mood: 'happy', lines: ['Big one’s down. Good work, everyone.'] },
    scout: { mood: 'happy', lines: ['We dropped the big one! WE DROPPED IT!', 'Did that just happen? Yes!'] },
    heavy: { mood: 'happy', lines: ['TIMBER! Ha ha!', 'That’s how you fell a giant!'] },
    operative: { mood: 'relieved', lines: ['Heavy unit offline. That one was close.'] },
    pyro: { mood: 'angry', lines: ['Burn, you monster! BURN!'] },
    medic: { mood: 'relieved', lines: ['It’s down. Everyone breathe.'] },
    engineer: { mood: 'happy', lines: ['That’s a LOT of spare parts!', 'I want its engine!'] },
    phantom: { mood: 'calm', lines: ['… The big one sleeps.'] },
  },
  reload: {
    any: { mood: 'urgent', lines: ['Reloading!', 'Changing mags — cover me!', 'Reloading — I’m dry!'] },
    heavy: { mood: 'urgent', lines: ['Belt’s empty — feeding the beast!', 'Reloading — keep them off me!'] },
    pyro: { mood: 'angry', lines: ['Out! Reloading — stay angry for me!'] },
    phantom: { mood: 'calm', lines: ['Reloading.', 'Mag.'] },
    engineer: { mood: 'urgent', lines: ['Dry! Reloading — cover the mechanic!'] },
  },
  clear: {
    any: { mood: 'relieved', lines: ['Clear.', 'Area clear.', 'That’s the last of them.', 'Clear — for now.', 'Nothing moving. Clear.'] },
    ranger: { mood: 'relieved', lines: ['Clear. Check your ammo.', 'Area clear. Stay sharp.'] },
    scout: { mood: 'happy', lines: ['Clear! We’re clear! Everybody still here? Good!'] },
    heavy: { mood: 'happy', lines: ['Clear! Who wants a joke? No? Fine.'] },
    operative: { mood: 'calm', lines: ['No signatures. We’re clear — for now.'] },
    medic: { mood: 'relieved', lines: ['Clear. Anyone hurt, come to me.'] },
    engineer: { mood: 'relieved', lines: ['Clear! Nobody touch the paint.'] },
    phantom: { mood: 'calm', lines: ['Quiet.', 'Nothing left.'] },
  },
  coverPlayer: {
    any: { mood: 'urgent', lines: ['Got the one on you!', 'I’ve got it — covering you!', 'On it — stay put!'] },
    ranger: { mood: 'urgent', lines: ['On yours, {lead}. Stay put.'] },
    heavy: { mood: 'urgent', lines: ['Get behind me, {lead}!'] },
    phantom: { mood: 'calm', lines: ['I see it. Don’t move.'] },
  },
  noShot: {
    any: { mood: 'neutral', lines: ['No shot from here — moving.', 'Can’t see it. Repositioning.', 'Shifting for a line.'] },
    operative: { mood: 'neutral', lines: ['No line. Relocating.'] },
    phantom: { mood: 'calm', lines: ['Moving.'] },
  },
  outOfLine: {
    any: { mood: 'urgent', lines: ['Out of your line!', 'Moving — you’re clear.', 'Clear your shot!'] },
  },
  mateDown: {
    any: { mood: 'alarmed', lines: ['{mate}’s down!', 'We’ve got a Warden down!'] },
    ranger: { mood: 'urgent', lines: ['{mate}’s down. Nobody stays in the trees.'] },
    scout: { mood: 'alarmed', lines: ['No, no, no — {mate}’s down!'] },
    heavy: { mood: 'angry', lines: ['They dropped {mate}! Oh, you’ll pay for that!'] },
    operative: { mood: 'urgent', lines: ['{mate} is down. Prioritise the revive.'] },
    pyro: { mood: 'angry', lines: ['{mate}! You’ll BURN for that!'] },
    medic: { mood: 'urgent', lines: ['{mate}’s down — I see them, I’m on it!'] },
    engineer: { mood: 'alarmed', lines: ['{mate}’s down! Somebody — anybody!'] },
    phantom: { mood: 'grim', lines: ['{mate} fell.'] },
  },
  playerHurt: {
    any: { mood: 'alarmed', lines: ['{lead}, you’re bleeding — get to cover!', 'You’re hurt, {lead}! Pull back!'] },
    ranger: { mood: 'urgent', lines: ['{lead}. You’re hit. Get behind something.'] },
    scout: { mood: 'alarmed', lines: ['{lead}! You look awful — cover, cover, cover!'] },
    heavy: { mood: 'urgent', lines: ['{lead}! Behind me — now!'] },
    medic: { mood: 'urgent', lines: ['{lead}, you’re losing blood. Get to me.'] },
    phantom: { mood: 'alarmed', lines: ['{lead}… you’re hurt.'] },
  },
  patchMate: {
    any: { mood: 'calm', lines: ['Hold still — patching you up.', 'Stay with me, I’ve got you.'] },
    medic: { mood: 'calm', lines: ['Hold still — patching you up.', 'Stay with me, {mate}. I’ve got you.', 'Breathe. This will sting.'] },
  },
  patchPlayer: {
    any: { mood: 'calm', lines: ['Hold still, {lead} — this will sting.', 'Stim going in. You’re okay.'] },
  },
  stuck: {
    any: { mood: 'neutral', lines: ['Blocked — going round.', 'Can’t get through here. Finding a way.', 'Too thick — cutting around.'] },
    scout: { mood: 'neutral', lines: ['Dead end — I know another way!'] },
    heavy: { mood: 'neutral', lines: ['Too wide for this gap. Going round.'] },
    phantom: { mood: 'calm', lines: ['Another way.'] },
  },
  bigSighted: {
    any: { mood: 'alarmed', lines: ['Big one inbound!', 'Heavy contact — that’s a big one!'] },
    scout: { mood: 'alarmed', lines: ['Oh, that’s big. That’s really big!'] },
    heavy: { mood: 'urgent', lines: ['Finally. Something my size.'] },
    operative: { mood: 'urgent', lines: ['Heavy-class unit. Focus fire on the joints.'] },
    pyro: { mood: 'angry', lines: ['Big one. More to burn.'] },
    engineer: { mood: 'alarmed', lines: ['That thing could eat the Mule!'] },
    phantom: { mood: 'grim', lines: ['Something big.'] },
  },
  focusHowler: {
    any: { mood: 'urgent', lines: ['Howler — kill the Howler first!', 'Focus the Howler, it’s shielding them!'] },
    operative: { mood: 'urgent', lines: ['The Howler’s projecting their shields. Drop it first.'] },
    ranger: { mood: 'urgent', lines: ['Howler first. Then the rest.'] },
  },
  flank: {
    any: { mood: 'urgent', lines: ['Flanking the shield!', 'Going round its shield!'] },
    operative: { mood: 'neutral', lines: ['Its front is armoured. Taking the side.'] },
    scout: { mood: 'urgent', lines: ['I’ll get round it — I’m quicker!'] },
    ranger: { mood: 'urgent', lines: ['Shield. Flank it.'] },
  },
  healed: {
    any: { mood: 'relieved', lines: ['Better. Thanks.', 'That’s the stuff.'] },
    heavy: { mood: 'happy', lines: ['Ha! Good as new. Well — good as old.'] },
    scout: { mood: 'happy', lines: ['Ooh, that’s better! Thank you!'] },
    pyro: { mood: 'relieved', lines: ['… Thanks, doc.'] },
  },
  // A relay-charged robot (green shell, pre-soaked in a mast's bandwidth): hits harder, moves faster.
  chargedSighted: {
    any: { mood: 'alarmed', lines: ['Green one — it’s charged! Focus it!', 'Charged unit! Drop it before it closes!'] },
    ranger: { mood: 'urgent', lines: ['Charged one. Take it first.'] },
    scout: { mood: 'alarmed', lines: ['That one’s glowing — it’s fast, it’s FAST!'] },
    heavy: { mood: 'urgent', lines: ['Glowing one. Hits like a truck — put it down!'] },
    operative: { mood: 'urgent', lines: ['Relay-charged unit. Elevated output. Priority target.'] },
    pyro: { mood: 'angry', lines: ['Already glowing? I’ll make it glow brighter.'] },
    medic: { mood: 'alarmed', lines: ['Charged unit — don’t let it touch anyone!'] },
    engineer: { mood: 'alarmed', lines: ['It’s carrying mast charge — that thing’s overvolted!'] },
    phantom: { mood: 'grim', lines: ['That one drank from the mast.'] },
  },
};

/** One line for `who` on `ev` (persona first, else the squad's shared lines). */
export function barkFor(ev: BarkEvent, who: ClassId, rnd: () => number = Math.random): { text: string; mood: Mood } {
  const t = B[ev];
  const e = t[who] ?? t.any;
  return { text: e.lines[Math.floor(rnd() * e.lines.length)] ?? e.lines[0], mood: e.mood };
}

/** The moments heard most in a fight — voiced ahead for every squadmate who joins. */
const BANK_EVENTS: readonly BarkEvent[] = [
  'hurt', 'hurtBad', 'downed', 'revivedByPlayer', 'revivedByMate', 'kill', 'killStreak', 'bigKill',
  'reload', 'clear', 'coverPlayer', 'playerHurt', 'outOfLine', 'noShot',
];

/**
 * What `who` is most likely to bark (pre-synthesised before the fight). Lines
 * that name another Warden ({mate}) are left out — they're built on the spot.
 */
export function barkBank(who: ClassId): { text: string; mood: Mood }[] {
  const out: { text: string; mood: Mood }[] = [];
  for (const ev of BANK_EVENTS) {
    const e = B[ev][who] ?? B[ev].any;
    for (const text of e.lines) if (!text.includes('{mate}')) out.push({ text, mood: e.mood });
  }
  return out;
}

/** Every line `who` can bark from the event tables (the bake tool voices them all ahead). */
export function allBarks(who: ClassId): { text: string; mood: Mood }[] {
  const out: { text: string; mood: Mood }[] = [];
  for (const ev of Object.keys(B) as BarkEvent[]) {
    const e = B[ev][who] ?? B[ev].any;
    for (const text of e.lines) out.push({ text, mood: e.mood });
  }
  return out;
}

// ── Contact call-outs + signature powers ─────────────────────────────────────
// Built here, not inline in StoryCompanions, so every word a squadmate can
// shout is enumerable (scripts/voice-bake.mjs pre-renders them all).

/** What the squad calls each robot type when it shows up. */
export const CALL_NAME: Record<string, string> = {
  ranged: 'Sniper', tank: 'Tank', boss: 'Big one', leaper: 'Leaper', howler: 'Howler',
  bulwark: 'Shield', splitter: 'Splitter', revenant: 'Revenant', fast: 'Runners',
};

export type Bearing = 'front' | 'left' | 'right' | 'behind';
export const BEARINGS: readonly Bearing[] = ['front', 'left', 'right', 'behind'];

/** A new contact, by name ('' = an unnamed grunt) and bearing from the player. */
export function contactLines(kind: string, where: Bearing): string[] {
  if (where === 'behind') return [kind ? `${kind} — behind us!` : 'Behind us!', kind ? `${kind}, six o’clock!` : 'Contact, six o’clock!'];
  if (where === 'front') return [kind ? `${kind}, dead ahead!` : 'Contact front!', kind ? `${kind} up front!` : 'Robots ahead!'];
  return [kind ? `${kind}, ${where} side!` : `Contact ${where}!`, kind ? `${kind} on the ${where}!` : `Movement on the ${where}!`];
}

/** A robot right on top of the player. */
export function onYouLines(where: Bearing): string[] {
  return where === 'behind'
    ? ['Behind you, {lead}!', 'On your six!', 'Turn around — it’s on you!']
    : ['It’s right on you, {lead}!', 'Close one — on you!'];
}

/** What each Warden says as their signature power fires ({mate} = the one it's for). */
export const ABILITY_BARKS: Record<ClassId, { lines: string[]; mood: Mood }> = {
  ranger: { lines: ['Coming through!', 'Clear a lane!'], mood: 'urgent' },
  scout: { lines: ['Stim’s in — moving!', 'Adrenaline. Keep up!'], mood: 'urgent' },
  heavy: { lines: ['Shield up — get behind me!', 'Bulwark’s open. On me!'], mood: 'urgent' },
  operative: { lines: ['Overclocking — stay clear!', 'Retuning the gun. Watch this.'], mood: 'urgent' },
  pyro: { lines: ['Back off — FIRE!', 'Burn, you scrap heaps!'], mood: 'angry' },
  medic: { lines: ['Patching you up, {mate}.', 'Stay with me — injector going in.'], mood: 'calm' },
  engineer: { lines: ['Charge set — clear the blast!', 'Fire in the hole!'], mood: 'urgent' },
  phantom: { lines: ['Going dark.', 'Cloaking — they won’t see me.'], mood: 'calm' },
};
