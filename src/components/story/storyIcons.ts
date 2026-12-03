import {
  Bot, Footprints, ShieldCheck, EyeOff, Flame, HeartPulse, Wrench, Ghost,
  Satellite, BookOpen, type LucideIcon,
} from 'lucide-react';
import type { ClassId } from '../../utils/CharacterModels';
import type { Speaker } from '../../story/storyTypes';

/** Same glyphs as the character picker, so a squadmate reads as their class. */
export const CLASS_ICON: Record<ClassId, LucideIcon> = {
  ranger: Bot, scout: Footprints, heavy: ShieldCheck, operative: EyeOff,
  pyro: Flame, medic: HeartPulse, engineer: Wrench, phantom: Ghost,
};

export function speakerIcon(s: Speaker): LucideIcon {
  if (s === 'ark') return Satellite;
  if (s === 'narrator' || s === 'lead') return BookOpen;
  return CLASS_ICON[s];
}
