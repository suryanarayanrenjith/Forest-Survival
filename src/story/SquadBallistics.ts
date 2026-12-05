/**
 * SQUAD BALLISTICS — the Wardens' rounds are real.
 *
 * A squadmate's shot used to be a dice roll: a 40 ms hairline drawn at (or
 * near) the robot and an invisible chunk of damage, so their fire never looked
 * like it connected with anything. Now every round leaves the muzzle as the
 * same glowing tracer round the player fires, flies at its gun's muzzle
 * velocity, and is swept each frame against:
 *
 *   • robots — the same body cylinder (foot → top of the head) the player's
 *     rounds are tested against, so a round that visibly passes over a
 *     shoulder misses and one that meets armour hits it;
 *   • trees, rocks, walls — trunk-sized cores for trees, full radius for
 *     stone, low cover only up to its height;
 *   • the ground.
 *
 * Whatever it meets FIRST is what it hits; the host plays the impact (sparks,
 * dents, decals, sound) and applies the damage. A miss flies on and chips the
 * scenery behind the target. Allocation-free per frame; rounds are pooled.
 */
import * as THREE from 'three';
import type { Enemy } from '../types/game';
import type { JeepObstacle } from './StoryJeep';

/** What a round carries to its impact. */
export interface RoundInfo {
  weapon: string;
  damage: number;
  heavy: boolean;
  /** The firing Warden's stand-in — a robot that is hit may turn on them. */
  aggro: Enemy | null;
  /** The firing Warden (kill confirms). */
  shooter: string;
}

export interface BallisticsHost {
  /** A visible round, already scaled for the gun (App's pooled tracer round). */
  acquire(weapon: string): THREE.Object3D;
  release(mesh: THREE.Object3D): void;
  groundY(x: number, z: number): number;
  props(x: number, z: number, r: number): readonly (JeepObstacle & { height?: number })[];
  enemies(): readonly Enemy[];
  /** A robot type's body scale (ENEMY_SCALE). */
  scale(e: Enemy): number;
  hitEnemy(e: Enemy, at: THREE.Vector3, dir: THREE.Vector3, round: RoundInfo): void;
  /** A prop (null = the ground). */
  hitWorld(at: THREE.Vector3, dir: THREE.Vector3, prop: (JeepObstacle & { height?: number }) | null, round: RoundInfo): void;
}

/** Muzzle velocity (units / s) and how far a round carries before it is spent. */
const SPEED: Record<string, number> = {
  pistol: 135, smg: 150, rifle: 185, shotgun: 125, sniper: 310, minigun: 175, mounted: 190,
};
const MAX_RANGE = 140;

interface Round {
  mesh: THREE.Object3D | null;
  pos: THREE.Vector3;
  dir: THREE.Vector3;
  speed: number;
  left: number;
  info: RoundInfo;
}

const _prev = new THREE.Vector3();
const _hit = new THREE.Vector3();
const _NEG_Z = new THREE.Vector3(0, 0, -1);

export class SquadBallistics {
  private readonly host: BallisticsHost;
  private readonly live: Round[] = [];
  private readonly pool: Round[] = [];
  /** Harness readout: rounds fired / rounds that struck a robot. */
  fired = 0;
  struck = 0;

  constructor(host: BallisticsHost) {
    this.host = host;
  }

  /** Fire one round from `from` along unit `dir`. */
  fire(from: THREE.Vector3, dir: THREE.Vector3, info: RoundInfo): void {
    const r = this.pool.pop() ?? {
      mesh: null, pos: new THREE.Vector3(), dir: new THREE.Vector3(), speed: 0, left: 0,
      info: { weapon: '', damage: 0, heavy: false, aggro: null, shooter: '' },
    };
    r.pos.copy(from);
    r.dir.copy(dir).normalize();
    r.speed = SPEED[info.weapon] ?? SPEED.rifle;
    r.left = MAX_RANGE;
    r.info.weapon = info.weapon;
    r.info.damage = info.damage;
    r.info.heavy = info.heavy;
    r.info.aggro = info.aggro;
    r.info.shooter = info.shooter;
    const mesh = this.host.acquire(info.weapon);
    mesh.position.copy(from);
    mesh.quaternion.setFromUnitVectors(_NEG_Z, r.dir);
    r.mesh = mesh;
    this.live.push(r);
    this.fired++;
  }

  update(dt: number): void {
    if (dt <= 0) return;
    const h = this.host;
    for (let i = this.live.length - 1; i >= 0; i--) {
      const r = this.live[i];
      const step = Math.min(r.left, r.speed * dt);
      _prev.copy(r.pos);
      r.pos.addScaledVector(r.dir, step);
      r.left -= step;
      if (r.mesh) r.mesh.position.copy(r.pos);
      const sx = r.pos.x - _prev.x, sy = r.pos.y - _prev.y, sz = r.pos.z - _prev.z;
      const L2 = sx * sx + sz * sz;

      // ── Robots (nearest contact along the segment) ──
      let tBest = 1.1;
      let hitE: Enemy | null = null;
      const list = h.enemies();
      for (let k = 0; k < list.length; k++) {
        const e = list[k];
        if (e.dead || e.health <= 0 || e.hijacked) continue;
        const p = e.mesh.position;
        let t = L2 > 1e-8 ? ((p.x - _prev.x) * sx + (p.z - _prev.z) * sz) / L2 : 0;
        t = t < 0 ? 0 : t > 1 ? 1 : t;
        if (t >= tBest) continue;
        const cx = _prev.x + sx * t - p.x, cz = _prev.z + sz * t - p.z;
        const sc = h.scale(e);
        const R = Math.max(1.1, 1.1 * sc);
        if (cx * cx + cz * cz > R * R) continue;
        const y = _prev.y + sy * t;
        if (y < p.y - 0.4 || y > p.y + 2.8 * sc) continue;
        tBest = t;
        hitE = e;
      }

      // ── Cover: trees (trunk core), rocks, walls; low cover only up to its height ──
      let tWorld = 1.1;
      let hitProp: (JeepObstacle & { height?: number }) | null = null;
      const midX = (_prev.x + r.pos.x) * 0.5, midZ = (_prev.z + r.pos.z) * 0.5;
      const props = h.props(midX, midZ, Math.sqrt(L2) * 0.5 + 5);
      for (let k = 0; k < props.length; k++) {
        const o = props[k];
        if (!o.collidable || o.type === 'bush' || o.type === 'water') continue;
        let t = L2 > 1e-8 ? ((o.x - _prev.x) * sx + (o.z - _prev.z) * sz) / L2 : 0;
        t = t < 0 ? 0 : t > 1 ? 1 : t;
        if (t >= tWorld) continue;
        const cx = _prev.x + sx * t - o.x, cz = _prev.z + sz * t - o.z;
        const br = o.type === 'tree' ? Math.min(o.radius, 0.95) : o.radius;
        if (cx * cx + cz * cz >= br * br) continue;
        if (o.height !== undefined && _prev.y + sy * t > h.groundY(o.x, o.z) + o.height) continue;
        tWorld = t;
        hitProp = o;
      }

      // ── Ground ──
      const g0 = h.groundY(_prev.x, _prev.z);
      const g1 = h.groundY(r.pos.x, r.pos.z);
      const a0 = _prev.y - g0, a1 = r.pos.y - g1;
      if (a1 < 0 && a0 >= 0) {
        const t = a0 / Math.max(1e-6, a0 - a1);
        if (t < tWorld) { tWorld = t; hitProp = null; }
      }

      if (hitE && tBest <= tWorld) {
        _hit.set(_prev.x + sx * tBest, _prev.y + sy * tBest, _prev.z + sz * tBest);
        this.struck++;
        h.hitEnemy(hitE, _hit, r.dir, r.info);
        this.retire(i);
        continue;
      }
      if (tWorld <= 1) {
        _hit.set(_prev.x + sx * tWorld, _prev.y + sy * tWorld, _prev.z + sz * tWorld);
        if (!hitProp) _hit.y = h.groundY(_hit.x, _hit.z) + 0.03;
        h.hitWorld(_hit, r.dir, hitProp, r.info);
        this.retire(i);
        continue;
      }
      if (r.left <= 0) this.retire(i);
    }
  }

  private retire(i: number): void {
    const r = this.live[i];
    const last = this.live.pop()!;
    if (i < this.live.length) this.live[i] = last;
    if (r.mesh) { this.host.release(r.mesh); r.mesh = null; }
    r.info.aggro = null;
    if (this.pool.length < 64) this.pool.push(r);
  }

  /** Rounds in flight (harness). */
  get inFlight(): number { return this.live.length; }

  dispose(): void {
    for (let i = this.live.length - 1; i >= 0; i--) this.retire(i);
    this.pool.length = 0;
  }
}
