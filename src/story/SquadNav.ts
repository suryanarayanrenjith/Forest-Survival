/**
 * SQUAD NAVIGATION — how a Warden gets from here to there through a forest.
 *
 * Local steering alone ("bend round the trunk in front of you") walks into
 * dead ends: two trunks a body-width apart, a crescent of rocks, a grove on
 * the far side of the player. The squad used to wedge itself in exactly those
 * places and shuffle there forever. This module gives them a plan:
 *
 *   lineFree   — is the straight walk clear for a body (every trunk and rock
 *                inflated by the body's radius)?
 *   plan       — when it isn't: an A* path over a small local grid (cells of
 *                1.25 units, obstacles inflated, no corner-cutting), then
 *                string-pulled into a few straight legs. A goal inside a prop
 *                is moved to the nearest free cell; a start wedged inside an
 *                inflated prop starts from the nearest free cell.
 *   nearestFree — the closest spot a body actually fits.
 *
 * Everything is allocation-free per call (typed arrays sized once); a plan
 * costs well under a millisecond and runs at most a couple of times a second
 * per Warden.
 */

export interface NavObstacle { x: number; z: number; radius: number; collidable: boolean; type?: string }
export type ObstacleQuery = (x: number, z: number, r: number) => readonly NavObstacle[];

/** Grid cell (units). Fine enough to find a body-wide gap between two trunks. */
const CELL = 1.25;
/** Max grid side (cells) — a 120-unit window. */
const MAX_N = 96;
/** Margin round the start/goal box (units). */
const PAD = 12;
const MAX_OBS = 512;
const MAX_EXPAND = 7000;
const SQRT2 = Math.SQRT2;

export class SquadNav {
  private readonly query: ObstacleQuery;
  // Local copy of the obstacles (the host's query returns a shared scratch array).
  private readonly ox = new Float32Array(MAX_OBS);
  private readonly oz = new Float32Array(MAX_OBS);
  private readonly or = new Float32Array(MAX_OBS);
  private on = 0;
  // Grid.
  private readonly blocked = new Uint8Array(MAX_N * MAX_N);
  private readonly g = new Float32Array(MAX_N * MAX_N);
  private readonly f = new Float32Array(MAX_N * MAX_N);
  private readonly parent = new Int32Array(MAX_N * MAX_N);
  private readonly state = new Uint8Array(MAX_N * MAX_N); // 0 new, 1 open, 2 closed
  private readonly heap = new Int32Array(MAX_N * MAX_N * 2);
  private heapN = 0;
  private readonly cells = new Int32Array(MAX_N * MAX_N);
  private gx0 = 0; private gz0 = 0; private gw = 0; private gh = 0;
  /** Plans run (harness readout). */
  plans = 0;

  constructor(query: ObstacleQuery) {
    this.query = query;
  }

  /** Copy the obstacles around (x, z) into the local arrays. */
  private load(x: number, z: number, r: number): void {
    const list = this.query(x, z, r);
    let n = 0;
    for (let k = 0; k < list.length && n < MAX_OBS; k++) {
      const o = list[k];
      if (!o.collidable) continue;
      this.ox[n] = o.x; this.oz[n] = o.z; this.or[n] = o.radius;
      n++;
    }
    this.on = n;
  }

  /** True when a body of radius `clear` stands free at (x, z). */
  free(x: number, z: number, clear: number): boolean {
    this.load(x, z, clear + 8);
    return this.freeLoaded(x, z, clear);
  }

  private freeLoaded(x: number, z: number, clear: number): boolean {
    for (let k = 0; k < this.on; k++) {
      const r = this.or[k] + clear;
      const dx = x - this.ox[k], dz = z - this.oz[k];
      if (dx * dx + dz * dz < r * r) return false;
    }
    return true;
  }

  /**
   * Is the straight walk from A to B clear for a body of radius `clear`?
   * A prop the walker already overlaps only blocks if the walk heads INTO it
   * (so a Warden pressed against a trunk can still step away from it).
   */
  lineFree(ax: number, az: number, bx: number, bz: number, clear: number): boolean {
    const mx = (ax + bx) / 2, mz = (az + bz) / 2;
    const half = Math.hypot(bx - ax, bz - az) / 2;
    this.load(mx, mz, half + clear + 6);
    return this.lineLoaded(ax, az, bx, bz, clear);
  }

  private lineLoaded(ax: number, az: number, bx: number, bz: number, clear: number): boolean {
    const sx = bx - ax, sz = bz - az;
    const L2 = sx * sx + sz * sz;
    for (let k = 0; k < this.on; k++) {
      const r = this.or[k] + clear;
      const cx = this.ox[k], cz = this.oz[k];
      const qx = ax - cx, qz = az - cz;
      if (qx * qx + qz * qz < r * r) {
        // Already inside: fine only while moving away from its centre.
        if (qx * sx + qz * sz < 0) return false;
        continue;
      }
      let u = L2 > 1e-6 ? ((cx - ax) * sx + (cz - az) * sz) / L2 : 0;
      u = u < 0 ? 0 : u > 1 ? 1 : u;
      const dx = ax + sx * u - cx, dz = az + sz * u - cz;
      if (dx * dx + dz * dz < r * r) return false;
    }
    return true;
  }

  /**
   * The free spot nearest (x, z) for a body of radius `clear` (rings out to
   * `maxR`). Writes into `out`; false when nothing fits.
   */
  nearestFree(x: number, z: number, clear: number, out: { x: number; z: number }, maxR = 9): boolean {
    this.load(x, z, maxR + clear + 6);
    if (this.freeLoaded(x, z, clear)) { out.x = x; out.z = z; return true; }
    for (let r = 1; r <= maxR; r += 1) {
      const steps = Math.max(8, Math.round(r * 5));
      const off = (r * 0.37) % 1;
      for (let s = 0; s < steps; s++) {
        const a = ((s + off) / steps) * Math.PI * 2;
        const px = x + Math.sin(a) * r, pz = z + Math.cos(a) * r;
        if (this.freeLoaded(px, pz, clear)) { out.x = px; out.z = pz; return true; }
      }
    }
    return false;
  }

  /**
   * A* from A to B for a body of radius `clear`. Writes waypoints (x, z
   * pairs, the first leg's end first, B — or the nearest free point to it —
   * last) into `out` and returns their count; 0 = the straight walk is clear
   * (no plan needed); −1 = no way through inside the window; −2 = too far for
   * a local plan.
   */
  plan(ax: number, az: number, bx: number, bz: number, clear: number, out: Float32Array): number {
    const maxPts = out.length >> 1;
    const span = MAX_N * CELL;
    const minX = Math.min(ax, bx) - PAD, maxX = Math.max(ax, bx) + PAD;
    const minZ = Math.min(az, bz) - PAD, maxZ = Math.max(az, bz) + PAD;
    if (maxX - minX > span || maxZ - minZ > span) return -2;
    this.plans++;
    const cx = (minX + maxX) / 2, cz = (minZ + maxZ) / 2;
    this.load(cx, cz, Math.hypot(maxX - minX, maxZ - minZ) / 2 + clear + 6);
    if (this.lineLoaded(ax, az, bx, bz, clear)) return 0;
    const W = this.gw = Math.min(MAX_N, Math.ceil((maxX - minX) / CELL) + 1);
    const H = this.gh = Math.min(MAX_N, Math.ceil((maxZ - minZ) / CELL) + 1);
    this.gx0 = minX; this.gz0 = minZ;
    const N = W * H;
    const blocked = this.blocked;
    blocked.fill(0, 0, N);
    // Rasterise the inflated props.
    for (let k = 0; k < this.on; k++) {
      const r = this.or[k] + clear;
      const r2 = r * r;
      const i0 = Math.max(0, Math.floor((this.ox[k] - r - minX) / CELL));
      const i1 = Math.min(W - 1, Math.ceil((this.ox[k] + r - minX) / CELL));
      const j0 = Math.max(0, Math.floor((this.oz[k] - r - minZ) / CELL));
      const j1 = Math.min(H - 1, Math.ceil((this.oz[k] + r - minZ) / CELL));
      for (let j = j0; j <= j1; j++) {
        const wz = minZ + j * CELL - this.oz[k];
        for (let i = i0; i <= i1; i++) {
          const wx = minX + i * CELL - this.ox[k];
          if (wx * wx + wz * wz < r2) blocked[j * W + i] = 1;
        }
      }
    }
    let s = this.cellOf(ax, az), t = this.cellOf(bx, bz);
    if (blocked[s]) s = this.nearestOpen(s, 5);
    let goalMoved = false;
    if (blocked[t]) { t = this.nearestOpen(t, 7); goalMoved = true; }
    if (s < 0 || t < 0) return -1;
    if (s === t) {
      out[0] = goalMoved ? this.wx(t) : bx; out[1] = goalMoved ? this.wz(t) : bz;
      return 1;
    }
    // A*.
    const gS = this.g, fS = this.f, par = this.parent, st = this.state;
    st.fill(0, 0, N);
    this.heapN = 0;
    const tx = t % W, tz = (t / W) | 0;
    const hOf = (c: number) => {
      const dx = Math.abs((c % W) - tx), dz = Math.abs(((c / W) | 0) - tz);
      return (dx + dz + (SQRT2 - 2) * Math.min(dx, dz));
    };
    gS[s] = 0; fS[s] = hOf(s); par[s] = -1; st[s] = 1;
    this.push(s);
    let found = false;
    let expanded = 0;
    while (this.heapN > 0) {
      const c = this.pop();
      if (st[c] === 2) continue;
      st[c] = 2;
      if (c === t) { found = true; break; }
      if (++expanded > MAX_EXPAND) break;
      const ci = c % W, cj = (c / W) | 0;
      for (let dj = -1; dj <= 1; dj++) {
        const nj = cj + dj;
        if (nj < 0 || nj >= H) continue;
        for (let di = -1; di <= 1; di++) {
          if (di === 0 && dj === 0) continue;
          const ni = ci + di;
          if (ni < 0 || ni >= W) continue;
          const n = nj * W + ni;
          if (blocked[n] || st[n] === 2) continue;
          const diag = di !== 0 && dj !== 0;
          // No corner-cutting past a prop.
          if (diag && (blocked[cj * W + ni] || blocked[nj * W + ci])) continue;
          const ng = gS[c] + (diag ? SQRT2 : 1);
          if (st[n] === 1 && ng >= gS[n]) continue;
          gS[n] = ng; fS[n] = ng + hOf(n); par[n] = c; st[n] = 1;
          this.push(n);
        }
      }
    }
    if (!found) return -1;
    // Cells start → goal.
    let len = 0;
    for (let c = t; c !== -1 && len < N; c = par[c]) this.cells[len++] = c;
    // String-pull: from where we stand, jump to the farthest cell still in clear view.
    let n = 0;
    let fx = ax, fz = az;
    let i = len - 1; // start cell
    while (i > 0 && n < maxPts) {
      let best = i - 1;
      const stop = Math.max(0, i - 48);
      for (let k = i - 1; k >= stop; k--) {
        const c = this.cells[k];
        if (this.lineLoaded(fx, fz, this.wx(c), this.wz(c), clear * 0.92)) best = k; else if (k < best - 6) break;
      }
      const c = this.cells[best];
      const last = best === 0;
      const px = last && !goalMoved ? bx : this.wx(c), pz = last && !goalMoved ? bz : this.wz(c);
      out[n * 2] = px; out[n * 2 + 1] = pz;
      n++;
      fx = px; fz = pz;
      i = best;
    }
    return n;
  }

  private cellOf(x: number, z: number): number {
    const i = Math.max(0, Math.min(this.gw - 1, Math.round((x - this.gx0) / CELL)));
    const j = Math.max(0, Math.min(this.gh - 1, Math.round((z - this.gz0) / CELL)));
    return j * this.gw + i;
  }
  private wx(c: number): number { return this.gx0 + (c % this.gw) * CELL; }
  private wz(c: number): number { return this.gz0 + ((c / this.gw) | 0) * CELL; }

  /** The nearest unblocked cell within `rad` rings (−1 = none). */
  private nearestOpen(c: number, rad: number): number {
    const W = this.gw, H = this.gh;
    const ci = c % W, cj = (c / W) | 0;
    let best = -1, bd = Infinity;
    for (let dj = -rad; dj <= rad; dj++) {
      const j = cj + dj;
      if (j < 0 || j >= H) continue;
      for (let di = -rad; di <= rad; di++) {
        const i = ci + di;
        if (i < 0 || i >= W) continue;
        const n = j * W + i;
        if (this.blocked[n]) continue;
        const d = di * di + dj * dj;
        if (d < bd) { bd = d; best = n; }
      }
    }
    return best;
  }

  // Binary min-heap on f.
  private push(c: number): void {
    const h = this.heap, f = this.f;
    if (this.heapN >= h.length) return;
    let k = this.heapN++;
    h[k] = c;
    while (k > 0) {
      const p = (k - 1) >> 1;
      if (f[h[p]] <= f[h[k]]) break;
      const tmp = h[p]; h[p] = h[k]; h[k] = tmp;
      k = p;
    }
  }
  private pop(): number {
    const h = this.heap, f = this.f;
    const top = h[0];
    const last = h[--this.heapN];
    if (this.heapN > 0) {
      h[0] = last;
      let k = 0;
      for (;;) {
        const l = k * 2 + 1, r = l + 1;
        let m = k;
        if (l < this.heapN && f[h[l]] < f[h[m]]) m = l;
        if (r < this.heapN && f[h[r]] < f[h[m]]) m = r;
        if (m === k) break;
        const tmp = h[m]; h[m] = h[k]; h[k] = tmp;
        k = m;
      }
    }
    return top;
  }
}
