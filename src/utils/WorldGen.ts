/**
 * WORLD GEN — the rules that make the endless map read as a PLACE.
 * ===============================================================
 *
 * The chunk streamer (App.tsx) builds the world 100 m at a time around the
 * player, forever. On its own that was uniform random scatter: an identical
 * spread of trees in every direction, regenerated differently every time you
 * walked back. This module gives it structure, all of it a pure function of
 * one seed and the coordinates:
 *
 *   • DETERMINISTIC — `chunkSeed` seeds every random choice a chunk makes, so
 *     a region you walk away from is the SAME region when you return, and in
 *     multiplayer every player stands in the identical forest (same cover,
 *     same sightlines).
 *   • GROVES & CLEARINGS — two octaves of value noise modulate where trees,
 *     rocks and underbrush may stand: dense thickets give way to open meadows
 *     and rocky knolls instead of one even carpet.
 *   • TRAILS — the iso-lines of a slow noise field are kept clear of trees and
 *     brush, so meandering paths run through the woods (natural lines to
 *     travel, ambush along, or kite on).
 *   • SCAVENGER SITES — about one per 2×2-chunk region: a supply cache or a
 *     fortified outpost, cleared of trees, whose crates hold ammunition (every
 *     gun now arrives empty), throwables and sometimes a power-up. The reason
 *     to push out into the endless map instead of circling the spawn.
 *   • A SPAWN CLEARING — the first engagement never starts inside a thicket.
 */

export type PoiKind = 'cache' | 'outpost';

export interface Poi {
  key: string;
  kind: PoiKind;
  x: number;
  z: number;
  /** Clear-of-trees radius around the site (m). */
  radius: number;
  /** Facing of the layout (radians). */
  rot: number;
}

/** 32-bit integer hash of a few ints + the seed (xxhash-style avalanche). */
function hashInts(seed: number, a: number, b: number, c = 0): number {
  let h = (seed ^ 0x9e3779b9) >>> 0;
  h = Math.imul(h ^ (a | 0), 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 13) ^ (b | 0), 0xc2b2ae35);
  h = Math.imul(h ^ (h >>> 16) ^ (c | 0), 0x27d4eb2f);
  h ^= h >>> 15;
  return h >>> 0;
}
const unit = (h: number) => h / 4294967296;

/** mulberry32 — small, fast, good enough for scatter. */
export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Stable seed from a string (the map id in multiplayer). */
export function hashString(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return h >>> 0;
}

const CHUNK = 100;
/** Nothing dense or fortified this close to the spawn point (m). */
const SPAWN_CLEAR = 16;

export class WorldGen {
  readonly seed: number;
  /** Sites already decided per chunk (null = none) — pure, so safe to memoise. */
  private readonly poiCache = new Map<string, Poi | null>();

  constructor(seed: number) {
    this.seed = seed >>> 0;
  }

  /** Seed for everything one chunk generates. */
  chunkSeed(cx: number, cz: number): number {
    return hashInts(this.seed, cx, cz, 0x51ed);
  }

  /** Smooth value noise in [0,1) at cell size `cell` (m), on channel `ch`. */
  private noise(x: number, z: number, cell: number, ch: number): number {
    const fx = x / cell, fz = z / cell;
    const ix = Math.floor(fx), iz = Math.floor(fz);
    let tx = fx - ix, tz = fz - iz;
    tx = tx * tx * (3 - 2 * tx);
    tz = tz * tz * (3 - 2 * tz);
    const a = unit(hashInts(this.seed, ix, iz, ch));
    const b = unit(hashInts(this.seed, ix + 1, iz, ch));
    const c = unit(hashInts(this.seed, ix, iz + 1, ch));
    const d = unit(hashInts(this.seed, ix + 1, iz + 1, ch));
    return a + (b - a) * tx + (c - a) * tz * (1 - tx) + (d - b) * tx * tz;
  }

  /** 0..1 — how forested this spot is (groves ~1, clearings ~0). */
  forest(x: number, z: number): number {
    const n = this.noise(x, z, 150, 1) * 0.68 + this.noise(x, z, 46, 2) * 0.32;
    // Push it apart: groves fill in, clearings open up.
    const t = Math.min(1, Math.max(0, (n - 0.3) / 0.42));
    return t * t * (3 - 2 * t);
  }

  /** 0..1 — how rocky (an independent field: knolls and scree slopes). */
  rocky(x: number, z: number): number {
    const n = this.noise(x, z, 120, 3) * 0.7 + this.noise(x, z, 35, 4) * 0.3;
    return Math.min(1, Math.max(0.12, (n - 0.25) / 0.5));
  }

  /** 0..1 — on a trail (1 = the middle of the path). */
  trail(x: number, z: number): number {
    const n = this.noise(x, z, 260, 5) * 0.8 + this.noise(x, z, 70, 6) * 0.2;
    const d = Math.abs(n - 0.5);
    return d < 0.016 ? 1 - d / 0.016 : 0;
  }

  /** Acceptance odds for a prop candidate of this kind at (x, z). */
  propOdds(kind: 'tree' | 'rock' | 'bush', x: number, z: number): number {
    const r2 = x * x + z * z;
    if (r2 < SPAWN_CLEAR * SPAWN_CLEAR) return kind === 'bush' ? 0.15 : 0;
    const onTrail = this.trail(x, z);
    if (kind === 'tree') return (0.08 + 0.92 * this.forest(x, z)) * (1 - onTrail);
    if (kind === 'bush') return (0.25 + 0.75 * this.forest(x, z)) * (1 - onTrail * 0.9);
    return this.rocky(x, z) * (1 - onTrail * 0.6);
  }

  /**
   * The scavenger site in this chunk, if it has one: at most one per 2×2-chunk
   * region (≈ every 200 m), placed off-centre in a hashed chunk of the region.
   */
  poiFor(cx: number, cz: number): Poi | null {
    const key = `${cx},${cz}`;
    const hit = this.poiCache.get(key);
    if (hit !== undefined) return hit;
    // The STARTER cache: always one ~60 m from the spawn (a seeded bearing),
    // because a run starts with a single loaded magazine.
    const st = this.starterCache();
    if (Math.floor(st.x / CHUNK) === cx && Math.floor(st.z / CHUNK) === cz) {
      const p: Poi = { ...st, key };
      this.poiCache.set(key, p);
      return p;
    }
    const rx = Math.floor(cx / 2), rz = Math.floor(cz / 2);
    const h = hashInts(this.seed, rx, rz, 0x7015);
    let poi: Poi | null = null;
    if (unit(h) < 0.78) {
      const pick = hashInts(this.seed, rx, rz, 0x7016);
      const pcx = rx * 2 + (pick & 1), pcz = rz * 2 + ((pick >>> 1) & 1);
      if (pcx === cx && pcz === cz) {
        const r = mulberry32(hashInts(this.seed, cx, cz, 0x7017));
        const x = cx * CHUNK + 22 + r() * (CHUNK - 44);
        const z = cz * CHUNK + 22 + r() * (CHUNK - 44);
        if (x * x + z * z > 28 * 28) {
          const outpost = r() < 0.34;
          poi = { key, kind: outpost ? 'outpost' : 'cache', x, z, radius: outpost ? 13 : 8, rot: r() * Math.PI * 2 };
        }
      }
    }
    this.poiCache.set(key, poi);
    return poi;
  }

  private starterCache(): Omit<Poi, 'key'> {
    const r = mulberry32(hashInts(this.seed, 0, 0, 0x5747));
    const a = r() * Math.PI * 2, d = 56 + r() * 14;
    return { kind: 'cache', x: Math.sin(a) * d, z: Math.cos(a) * d, radius: 8, rot: r() * Math.PI * 2 };
  }

  /** Inside a site's cleared ground (props skip it). */
  inSiteClearing(x: number, z: number): boolean {
    const cx = Math.floor(x / CHUNK), cz = Math.floor(z / CHUNK);
    const p = this.poiFor(cx, cz);
    if (!p) return false;
    const dx = x - p.x, dz = z - p.z;
    return dx * dx + dz * dz < p.radius * p.radius;
  }
}

/**
 * Run `fn` with Math.random replaced by a seeded generator, so every random
 * choice inside (including the biome builders' sizes and rotations) is
 * deterministic for that seed. Always restores the real Math.random.
 */
export function withSeededRandom<T>(seed: number, fn: () => T): T {
  const real = Math.random;
  Math.random = mulberry32(seed);
  try {
    return fn();
  } finally {
    Math.random = real;
  }
}
