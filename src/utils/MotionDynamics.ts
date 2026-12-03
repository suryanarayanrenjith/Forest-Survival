/**
 * MOTION DYNAMICS — bodies that carry momentum.
 * ============================================
 *
 * The difference between a character that MOVES and an NPC that is moved is
 * inertia: a real body leans into a sprint start, rocks back when it brakes,
 * banks into a turn, and overshoots a little before it settles. Animation
 * systems like GTA's get that from physics-driven secondary motion; this is
 * the cheap, allocation-free core of it — one tiny spring per axis fed by the
 * body's real acceleration:
 *
 *   • PITCH — forward acceleration tips the top of the body forward (a push-off
 *             lean on a start), braking tips it back, then it springs upright.
 *   • ROLL  — sideways acceleration (a strafe kick, or the centripetal pull of
 *             a turn — the velocity vector rotating) banks the body INTO the
 *             turn, the way a runner leans round a corner.
 *
 * The springs are slightly under-damped (ζ ≈ 0.6), so every stop and turn has
 * one soft overshoot — the "weight settling" beat that sells mass.
 *
 * Shared by the robots (App enemy loop), remote player avatars
 * (RemotePlayerManager) and the first-person camera. Conventions match the
 * game's yaw: forward = (sin yaw, cos yaw); the target object must use Euler
 * order 'YXZ' so pitch/roll apply in the body's OWN frame (+pitch leans the
 * top toward +Z/forward, +roll toward −X).
 */

export interface BodyDyn {
  pitch: number; roll: number;
  pv: number; rv: number;
  /** Gait-driven extras set by the animator each frame (not springs): the
   *  side-to-side weight shift over each planted foot, and the run lean.
   *  Read the TOTAL lean via leanPitch / leanRoll. */
  sway: number; swayP: number;
  /** Last world velocity (u/s) and low-passed acceleration (u/s²). */
  vx: number; vz: number;
  ax: number; az: number;
  init: boolean;
}

export interface DynTune {
  /** Radians of lean per u/s² of acceleration. */
  gain: number;
  /** Clamp on the lean target (radians). */
  max: number;
  /** Spring stiffness (1/s²) and damping (1/s). */
  k: number;
  c: number;
  /** Acceleration low-pass rate (1/s) — filters frame-to-frame jitter. */
  smooth: number;
}

export function newBodyDyn(): BodyDyn {
  return { pitch: 0, roll: 0, pv: 0, rv: 0, sway: 0, swayP: 0, vx: 0, vz: 0, ax: 0, az: 0, init: false };
}

/** Reset (respawn / teleport) so a jump in position isn't read as a huge acceleration. */
export function resetBodyDyn(d: BodyDyn): void {
  d.pitch = d.roll = d.pv = d.rv = d.ax = d.az = d.sway = d.swayP = 0;
  d.init = false;
}

/** Total lean to apply: momentum spring + gait extras. */
export const leanPitch = (d: BodyDyn | undefined): number => (d ? d.pitch + d.swayP : 0);
export const leanRoll = (d: BodyDyn | undefined): number => (d ? d.roll + d.sway : 0);

/** Ease the gait extras toward a stride sway (`amp` rad, one roll per stride)
 *  and a run lean (`lean` rad); call with amp = lean = 0 to settle them. */
export function driveGaitSway(d: BodyDyn, phase: number, amp: number, lean: number, dt: number): void {
  const k = Math.min(1, dt * 10);
  d.sway += (Math.sin(phase) * amp - d.sway) * k;
  d.swayP += (lean - d.swayP) * Math.min(1, dt * 5);
}

/**
 * Advance one frame. `vx/vz` = the body's world velocity THIS frame (u/s),
 * `yaw` its facing. Afterwards `d.pitch` / `d.roll` hold the lean to add.
 */
export function updateBodyDyn(d: BodyDyn, vx: number, vz: number, yaw: number, dt: number, t: DynTune): void {
  if (dt <= 0) return;
  const h = Math.min(dt, 1 / 30); // springs stay stable through frame hitches
  if (!d.init) { d.vx = vx; d.vz = vz; d.init = true; }
  // World acceleration, low-passed.
  const rax = (vx - d.vx) / dt;
  const raz = (vz - d.vz) / dt;
  d.vx = vx; d.vz = vz;
  const a = Math.min(1, t.smooth * h);
  d.ax += (rax - d.ax) * a;
  d.az += (raz - d.az) * a;
  // Into the body frame: forward (sin y, cos y), right (+X local) (cos y, −sin y).
  const sy = Math.sin(yaw), cy = Math.cos(yaw);
  const aF = d.ax * sy + d.az * cy;
  const aS = d.ax * cy - d.az * sy;
  const clamp = (v: number) => (v > t.max ? t.max : v < -t.max ? -t.max : v);
  const tp = clamp(aF * t.gain);
  // Bank toward the acceleration: top toward local +X needs negative roll.
  const tr = clamp(-aS * t.gain);
  d.pv += ((tp - d.pitch) * t.k - d.pv * t.c) * h;
  d.rv += ((tr - d.roll) * t.k - d.rv * t.c) * h;
  d.pitch += d.pv * h;
  d.roll += d.rv * h;
}

/** Robots: heavy chassis — modest lean, firm spring. Speeds are in world units. */
export const ROBOT_DYN: DynTune = { gain: 0.0055, max: 0.13, k: 70, c: 10, smooth: 12 };
/** Player avatars: lighter, more expressive. */
export const AVATAR_DYN: DynTune = { gain: 0.0045, max: 0.15, k: 60, c: 9, smooth: 10 };
/** First-person camera: subtle — the view must stay aimable. */
export const CAMERA_DYN: DynTune = { gain: 0.0011, max: 0.022, k: 55, c: 10, smooth: 9 };
