import * as THREE from 'three';
import { TacticalDirector } from './TacticalDirector';
import type { TacticalDirective } from './AIBehaviorSystem';

/**
 * REMOTE PLAYER TACTICS — the multiplayer HOST's read of every OTHER player.
 * =========================================================================
 *
 * In multiplayer the host runs every robot, and each robot hunts its own
 * fairly-assigned player. The local player's TacticalDirector is fed from the
 * local camera, trigger and damage hooks; a remote player has none of those on
 * the host. This gives each remote player their own TacticalDirector, fed from
 * what the host CAN observe:
 *
 *   • their synced position stream → camp / kite reads, and a smoothed
 *     VELOCITY so robots lead, intercept and dodge-read them exactly like the
 *     local player (it used to be a hard zero — remote players were never led);
 *   • the hits they report (`enemy_hit`) → "actively fighting";
 *   • the kills credited to them → brawler-vs-sniper engagement distance;
 *   • the damage the host's robots deal them → stress / relief beat.
 *
 * Accuracy isn't observable for a remote player (misses never reach the host),
 * so their director keeps its neutral accuracy prior. Everything is per player,
 * O(players) per frame, allocation-free after a player's first frame.
 */

interface Entry {
  director: TacticalDirector;
  x: number;
  z: number;
  /** ms of the last observed position CHANGE (the stream is ~10–20 Hz). */
  movedAt: number;
  vx: number;
  vz: number;
  /** ms of the last frame this player was tracked (prunes leavers). */
  seenAt: number;
}

/** Positions that stop updating for this long are treated as standing still. */
const STALE_MS = 260;
/** A player not tracked for this long has left / died — forget them. */
const FORGET_MS = 4000;

export class RemotePlayerTactics {
  private readonly players = new Map<string, Entry>();
  private difficulty: string;

  constructor(difficulty: string) {
    this.difficulty = difficulty;
  }

  setDifficulty(difficulty: string): void {
    this.difficulty = difficulty;
    this.players.forEach((e) => e.director.setDifficulty(difficulty));
  }

  /** Per frame, for every alive remote player. `dt` in seconds. */
  track(id: string, x: number, z: number, nowMs: number, dt: number): void {
    let e = this.players.get(id);
    if (!e) {
      e = { director: new TacticalDirector(this.difficulty), x, z, movedAt: nowMs, vx: 0, vz: 0, seenAt: nowMs };
      this.players.set(id, e);
    }
    e.seenAt = nowMs;
    const dx = x - e.x, dz = z - e.z;
    if (dx * dx + dz * dz > 1e-8) {
      // A new sample: instantaneous velocity over the time since the last
      // change, blended so a jittery stream still reads as a steady run.
      const span = Math.max(0.016, (nowMs - e.movedAt) / 1000);
      if (span < 0.6) {
        e.vx += (dx / span - e.vx) * 0.5;
        e.vz += (dz / span - e.vz) * 0.5;
      } else {
        e.vx = 0;
        e.vz = 0;
      }
      e.x = x;
      e.z = z;
      e.movedAt = nowMs;
    } else if (nowMs - e.movedAt > STALE_MS) {
      const k = Math.exp(-dt * 6);
      e.vx *= k;
      e.vz *= k;
    }
    e.director.noteFrame(x, z, Math.hypot(e.vx, e.vz), dt);
  }

  /** The player's estimated horizontal velocity (u/s) into `out` (zero if unknown). */
  velocity(id: string, out: THREE.Vector3): THREE.Vector3 {
    const e = this.players.get(id);
    return e ? out.set(e.vx, 0, e.vz) : out.set(0, 0, 0);
  }

  directive(id: string): TacticalDirective | undefined {
    return this.players.get(id)?.director.getDirective();
  }

  rushUrge(id: string): number {
    return this.players.get(id)?.director.getRushUrge() ?? 0;
  }

  /** The player landed a hit (they're actively firing). */
  noteShot(id: string, nowMs: number): void {
    this.players.get(id)?.director.noteShot(nowMs);
  }

  /** A kill was credited to the player; (x, z) is where the robot died. */
  noteKill(id: string, x: number, z: number): void {
    const e = this.players.get(id);
    if (e) e.director.noteEngagementDistance(Math.hypot(x - e.x, z - e.z));
  }

  /** The host's robots dealt the player damage. */
  noteDamage(id: string, amount: number): void {
    this.players.get(id)?.director.noteDamageTaken(amount);
  }

  /** Slow tick (~0.5 s): refresh every directive, drop players who left. */
  update(nowMs: number, dtSeconds: number): void {
    for (const [id, e] of this.players) {
      if (nowMs - e.seenAt > FORGET_MS) { this.players.delete(id); continue; }
      // NaN → keep the accuracy prior (misses aren't observable remotely).
      e.director.update(nowMs, Number.NaN, dtSeconds);
    }
  }
}
