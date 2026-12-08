/** One squad row + the marker over that Warden when they are down. */
export interface SquadRowEls {
  bar: HTMLDivElement | null;
  state: HTMLSpanElement | null;
  marker: HTMLDivElement | null;
  markerText: HTMLSpanElement | null;
}

/** Elements the game loop writes per frame (see StoryOverlay). */
export interface StoryHudEls {
  /** Keyed by ClassId. */
  squad: Record<string, SquadRowEls>;
  waypoint: HTMLDivElement | null;
  waypointLabel: HTMLSpanElement | null;
  waypointDist: HTMLSpanElement | null;
  /** Chevron that points at an off-screen waypoint (hidden while it's in view). */
  waypointArrow: HTMLSpanElement | null;
  progressBar: HTMLDivElement | null;
  progressText: HTMLSpanElement | null;
  progressWrap: HTMLDivElement | null;
  hint: HTMLParagraphElement | null;
  /** The bonus challenge's row + readout (when the objective carries one). */
  bonusRow: HTMLDivElement | null;
  bonusText: HTMLSpanElement | null;
  speed: HTMLSpanElement | null;
  speedBar: HTMLDivElement | null;
}

export function emptyStoryHud(): StoryHudEls {
  return {
    squad: {},
    waypoint: null, waypointLabel: null, waypointDist: null, waypointArrow: null, progressBar: null, progressText: null,
    progressWrap: null, hint: null, bonusRow: null, bonusText: null, speed: null, speedBar: null,
  };
}

