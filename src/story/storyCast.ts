/**
 * THE GREENLINE WARDENS — the eight operatives of the story.
 *
 * Each playable class is a person with a name, a callsign and a voice. The
 * player is whichever one they picked on the Solo screen; the other seven are
 * the squad they regroup with chapter by chapter. Colours match each class's
 * ability accent so the HUD, portraits and nameplates all agree.
 */
import type { ClassId } from '../utils/CharacterModels';
import { CLASS_IDS } from '../utils/CharacterModels';

export interface Persona {
  id: ClassId;
  name: string;
  callsign: string;
  role: string;
  color: string;
  /** Nameplate tint for the 3D avatar. */
  hex: number;
  bio: string;
  /** Weapon they carry when fighting beside you. */
  weapon: 'rifle' | 'shotgun' | 'smg' | 'sniper' | 'minigun' | 'pistol' | 'launcher';
  /** Radio blip pitch (voice character). */
  pitch: number;
}

export const CAST: Record<ClassId, Persona> = {
  ranger: {
    id: 'ranger', name: 'Cole Varga', callsign: 'RIDGE', role: 'Squad lead · Ranger',
    color: '#22d3ee', hex: 0x22d3ee, weapon: 'rifle', pitch: 0.82,
    bio: 'Led the Greenline Wardens for six winters. Says little, charges first, and never leaves anyone in the trees.',
  },
  scout: {
    id: 'scout', name: 'Imani Okoro', callsign: 'SWIFT', role: 'Pathfinder · Scout',
    color: '#f6b53b', hex: 0xf6b53b, weapon: 'smg', pitch: 1.24,
    bio: 'Knows every deer trail from the forest to the canyon. Talks faster than she runs, and she runs fast.',
  },
  heavy: {
    id: 'heavy', name: 'Bram Holt', callsign: 'ANVIL', role: 'Breacher · Heavy',
    color: '#e0564f', hex: 0xe0564f, weapon: 'minigun', pitch: 0.7,
    bio: 'Carries the shield, the ammunition and most of the squad’s bad jokes. Held the garrison alone for ten days.',
  },
  operative: {
    id: 'operative', name: 'Sable Reyes', callsign: 'SABLE', role: 'Intelligence · Operative',
    color: '#fbbf24', hex: 0xfbbf24, weapon: 'rifle', pitch: 1.02,
    bio: 'Former ARK systems contractor. Knows more about the robots than anyone alive, and tells you less than she knows.',
  },
  pyro: {
    id: 'pyro', name: 'Dax Mercer', callsign: 'CINDER', role: 'Incendiary · Pyro',
    color: '#ff7a33', hex: 0xff7a33, weapon: 'shotgun', pitch: 0.92,
    bio: 'Born in the Wasteland before it burned. Has one goal left: to watch the furnace that made the robots go dark.',
  },
  medic: {
    id: 'medic', name: 'Dr. Lena Vos', callsign: 'VOS', role: 'Field surgeon · Medic',
    color: '#19c37d', hex: 0x19c37d, weapon: 'smg', pitch: 1.12,
    bio: 'Keeps everyone breathing. Keeps a list of the ones she could not. The list is the reason she is still out here.',
  },
  engineer: {
    id: 'engineer', name: 'Tomas Ibarra', callsign: 'SPROCKET', role: 'Mechanic · Engineer',
    color: '#ff5a36', hex: 0xff5a36, weapon: 'shotgun', pitch: 1.0,
    bio: 'Built the Mule from three wrecks and a prayer. Will forgive you for anything except scratching the paint.',
  },
  phantom: {
    id: 'phantom', name: 'Wren', callsign: 'WREN', role: 'Ghost · Phantom',
    color: '#a06bff', hex: 0xa06bff, weapon: 'sniper', pitch: 1.16,
    bio: 'No surname, no records. Walked out of the tundra wearing ARK-issue camouflage and has not said where from.',
  },
};

/** One line per voice — the Settings "Hear the cast" preview and the dossier. */
export const VOICE_SAMPLES: Record<ClassId | 'ark' | 'narrator', string> = {
  ranger: 'Nobody gets left in the trees. Not tonight. Not ever.',
  scout: 'Keep up! Seriously, keep up — the trail is not going to wait for us.',
  heavy: 'Stand behind the shield. I will tell you when it is safe. It is never safe.',
  operative: 'I helped build what is hunting us. I will be the one who switches it off.',
  pyro: 'They burned my home to make those things. I am going to watch the furnace go cold.',
  medic: 'Breathe for me. Slowly. You are not going on my list today.',
  engineer: 'Three wrecks, one prayer, and she still starts first time. Mind the paint.',
  phantom: 'I have walked where the machines sleep. They dream about us.',
  ark: 'FIELD TEST IN PROGRESS. SUBJECT RESPONSE: NOTED.',
  narrator: 'Six winters ago the satellites stopped answering. One of them never stopped listening.',
};

/** The satellite's voice. */
export const ARK_VOICE = { callsign: 'ARK://', role: 'Autonomous Reclamation Kernel', color: '#ff4d5e' };

/** Callsign tokens available to line text: {ranger} … {phantom}. */
export function callsign(id: ClassId): string {
  return CAST[id].callsign;
}

export function isClassId(v: unknown): v is ClassId {
  return typeof v === 'string' && (CLASS_IDS as string[]).includes(v);
}
