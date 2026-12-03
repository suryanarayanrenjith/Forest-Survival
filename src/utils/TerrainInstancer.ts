import * as THREE from 'three';

/**
 * TERRAIN INSTANCER — GPU-instanced static world props.
 *
 * THE single biggest renderer win in the game. The chunk streamer scatters
 * thousands of trees / rocks / bushes, and each one was a Group of 1-6
 * individual Meshes added straight to the scene. With the 5×5 chunk grid a
 * forest map holds ~10,000+ scene meshes, and every one is a separate draw
 * call (then again in the shadow pass). WebGL is CPU-bound long before that —
 * the observed 10-15 FPS on even strong hardware was almost entirely command
 * submission overhead, not GPU work.
 *
 * BiomeSystem already dedupes geometries + materials aggressively (shared
 * pools), so visually-identical parts differ ONLY by transform — the textbook
 * case for THREE.InstancedMesh. This class absorbs a prop's meshes into
 * per-(geometry, material, shadow-flags) InstancedMesh batches:
 *
 *   • add(root)    — bakes every Mesh leaf's world matrix into a batch slot.
 *                    The Group itself is never added to the scene. Returns
 *                    false (caller falls back to scene.add) when the prop
 *                    contains anything non-batchable (Points, custom shader
 *                    materials, nested InstancedMesh like the grass fields).
 *   • remove(root) — frees the prop's slots via swap-remove, keeping every
 *                    batch's instance list dense.
 *
 * Rendering output is pixel-identical: same geometry, same materials, same
 * world transforms — just ~50 draw calls instead of ~8,000. Batches are
 * created with frustumCulled = false because their instances span the whole
 * loaded world; the vertex cost of off-screen instances is trivial next to
 * the draw-call savings.
 *
 * PER-INSTANCE CULLING (2026-12). "Trivial" stopped being true once the props
 * became organic meshes: measured in-game on an integrated GPU, the props cost
 * ~6.6 ms a frame — every instance of the 500 m streamed world run through the
 * vertex shader TWICE (camera + shadow pass), most of them behind the player.
 * Each batch now keeps its full instance list in a CPU STORE (+ a bounding
 * sphere per instance) and `cull(camera)` compacts only the instances that can
 * matter into the GPU buffer: inside a frustum widened past the real one, OR
 * within a near radius (a tree just behind you still throws its shadow into
 * view). It re-culls only when the view has turned / moved enough to approach
 * that margin (or a batch changed), so the steady state costs nothing, and the
 * same draw-call count is kept (still one InstancedMesh per batch).
 */

interface SlotRef {
  batch: Batch;
  index: number;
}

interface Batch {
  mesh: THREE.InstancedMesh;
  geometry: THREE.BufferGeometry;
  material: THREE.Material;
  castShadow: boolean;
  receiveShadow: boolean;
  capacity: number;
  count: number;
  /** Owner record per live slot — lets swap-remove repoint the moved slot. */
  owners: (SlotRef | null)[];
  /** Every live instance's matrix (the GPU buffer holds only the culled subset). */
  store: Float32Array;
  /** Per instance world bounding sphere: cx, cy, cz, r. */
  spheres: Float32Array;
  /** Geometry bounding sphere (local) — centre + radius. */
  geoCenter: THREE.Vector3;
  geoRadius: number;
}

// Culling tuning: the test frustum is the camera's widened by CULL_MARGIN_DEG
// on every side, so a turn of up to RECULL_TURN_DEG never reveals an
// unculled edge before the next pass; anything within NEAR_KEEP metres is
// always drawn (shadows from behind, fast flicks, the player's surroundings).
const CULL_MARGIN_DEG = 14;
const RECULL_TURN_DEG = 9;
const RECULL_MOVE = 5;
const RECULL_MAX_S = 0.4;
const NEAR_KEEP = 70;

const INITIAL_CAPACITY = 256;

export class TerrainInstancer {
  private readonly scene: THREE.Scene;
  private readonly batches = new Map<string, Batch>();
  private readonly handles = new Map<THREE.Object3D, SlotRef[]>();
  private readonly _v = new THREE.Vector3();
  // Culling state.
  private dirty = true;
  private readonly cullCam = new THREE.PerspectiveCamera();
  private readonly frustum = new THREE.Frustum();
  private readonly _pm = new THREE.Matrix4();
  private readonly lastPos = new THREE.Vector3(1e9, 0, 0);
  private readonly lastDir = new THREE.Vector3();
  private readonly _dir = new THREE.Vector3();
  private lastCullAt = 0;
  /** Instances drawn / stored after the last cull (dev stats). */
  stats = { drawn: 0, total: 0, culls: 0 };
  /** Set false to draw every instance (no culling). */
  cullingEnabled = true;

  constructor(scene: THREE.Scene) {
    this.scene = scene;
  }

  /**
   * Absorb `root` (a prop Group/Mesh positioned in world space) into the
   * instance batches. Returns false — with NO side effects — when any part
   * of the prop can't be expressed as an instance, so the caller can
   * scene.add() it unchanged.
   */
  add(root: THREE.Object3D): boolean {
    // The prop was built standalone (never scene-attached), so compute its
    // world matrices in isolation before reading leaf transforms.
    root.updateMatrixWorld(true);

    const leaves: THREE.Mesh[] = [];
    let batchable = true;
    root.traverse((obj) => {
      if (!batchable) return;
      const anyObj = obj as THREE.Object3D & {
        isMesh?: boolean; isInstancedMesh?: boolean; isPoints?: boolean;
        isSprite?: boolean; isLine?: boolean; isLight?: boolean;
      };
      if (anyObj.isInstancedMesh || anyObj.isPoints || anyObj.isSprite || anyObj.isLine || anyObj.isLight) {
        batchable = false;
        return;
      }
      if (anyObj.isMesh) {
        const mesh = obj as THREE.Mesh;
        const mat = mesh.material;
        // Only plain single MeshStandardMaterials are safe to instance —
        // anything custom (water shaders etc.) keeps its original mesh.
        if (Array.isArray(mat) || (mat as THREE.Material).type !== 'MeshStandardMaterial') {
          batchable = false;
          return;
        }
        leaves.push(mesh);
      }
    });

    if (!batchable || leaves.length === 0) return false;

    const refs: SlotRef[] = [];
    for (const leaf of leaves) {
      const batch = this.getBatch(leaf);
      this.ensureCapacity(batch);
      const index = batch.count++;
      leaf.matrixWorld.toArray(batch.store, index * 16);
      const c = this._v.copy(batch.geoCenter).applyMatrix4(leaf.matrixWorld);
      const o = index * 4;
      batch.spheres[o] = c.x; batch.spheres[o + 1] = c.y; batch.spheres[o + 2] = c.z;
      batch.spheres[o + 3] = batch.geoRadius * leaf.matrixWorld.getMaxScaleOnAxis();
      const ref: SlotRef = { batch, index };
      batch.owners[index] = ref;
      refs.push(ref);
    }

    this.handles.set(root, refs);
    this.dirty = true;
    return true;
  }

  /** Free every slot owned by `root`. Returns false if it was never batched. */
  remove(root: THREE.Object3D): boolean {
    const refs = this.handles.get(root);
    if (!refs) return false;
    for (const ref of refs) this.freeSlot(ref);
    this.handles.delete(root);
    return true;
  }

  private freeSlot(ref: SlotRef): void {
    const batch = ref.batch;
    const last = batch.count - 1;
    if (ref.index !== last) {
      // Swap the last live instance into the freed slot to stay dense.
      batch.store.copyWithin(ref.index * 16, last * 16, last * 16 + 16);
      batch.spheres.copyWithin(ref.index * 4, last * 4, last * 4 + 4);
      const moved = batch.owners[last];
      batch.owners[ref.index] = moved;
      if (moved) moved.index = ref.index;
    }
    batch.owners[last] = null;
    batch.count--;
    this.dirty = true;
  }

  /**
   * Compact the instances that can be seen (or can shadow what is seen) into
   * each batch's GPU buffer. Call once per frame before rendering; it only
   * does work when the view has turned / moved past the margins, a batch
   * changed, or RECULL_MAX_S has elapsed.
   */
  cull(camera: THREE.PerspectiveCamera, force = false): void {
    const now = performance.now();
    camera.getWorldDirection(this._dir);
    const turned = this.lastDir.dot(this._dir) < Math.cos(THREE.MathUtils.degToRad(RECULL_TURN_DEG));
    const moved = this.lastPos.distanceToSquared(camera.position) > RECULL_MOVE * RECULL_MOVE;
    if (!force && !this.dirty && !turned && !moved && now - this.lastCullAt < RECULL_MAX_S * 1000) return;
    this.dirty = false;
    this.lastCullAt = now;
    this.lastPos.copy(camera.position);
    this.lastDir.copy(this._dir);
    this.stats.culls++;

    // Widened test frustum: same pose, every side pushed out by the margin.
    const cc = this.cullCam;
    const vHalf = THREE.MathUtils.degToRad(camera.fov / 2);
    const hHalf = Math.atan(Math.tan(vHalf) * camera.aspect);
    const m = THREE.MathUtils.degToRad(CULL_MARGIN_DEG);
    const vW = Math.min(vHalf + m, THREE.MathUtils.degToRad(85));
    const hW = Math.min(hHalf + m, THREE.MathUtils.degToRad(85));
    cc.fov = THREE.MathUtils.radToDeg(vW * 2);
    cc.aspect = Math.tan(hW) / Math.tan(vW);
    cc.near = camera.near;
    cc.far = camera.far;
    cc.position.copy(camera.position);
    cc.quaternion.copy(camera.quaternion);
    cc.updateMatrixWorld(true);
    cc.updateProjectionMatrix();
    this._pm.multiplyMatrices(cc.projectionMatrix, cc.matrixWorldInverse);
    this.frustum.setFromProjectionMatrix(this._pm);
    const planes = this.frustum.planes;
    const px = camera.position.x, py = camera.position.y, pz = camera.position.z;
    const near2 = NEAR_KEEP * NEAR_KEEP;
    let drawn = 0, total = 0;

    this.batches.forEach((batch) => {
      const dst = batch.mesh.instanceMatrix.array as Float32Array;
      const src = batch.store;
      const sp = batch.spheres;
      let n = 0;
      if (!this.cullingEnabled) {
        dst.set(src.subarray(0, batch.count * 16));
        n = batch.count;
      } else {
        for (let i = 0; i < batch.count; i++) {
          const o = i * 4;
          const cx = sp[o], cy = sp[o + 1], cz = sp[o + 2], r = sp[o + 3];
          const dx = cx - px, dy = cy - py, dz = cz - pz;
          let keep = dx * dx + dy * dy + dz * dz <= near2;
          if (!keep) {
            keep = true;
            for (let k = 0; k < 6; k++) {
              const pl = planes[k];
              if (pl.normal.x * cx + pl.normal.y * cy + pl.normal.z * cz + pl.constant < -r) { keep = false; break; }
            }
          }
          if (keep) {
            if (n !== i) dst.set(src.subarray(i * 16, i * 16 + 16), n * 16);
            else if (dst !== src) dst.set(src.subarray(i * 16, i * 16 + 16), n * 16);
            n++;
          }
        }
      }
      batch.mesh.count = n;
      const attr = batch.mesh.instanceMatrix;
      attr.clearUpdateRanges();
      attr.addUpdateRange(0, Math.max(16, n * 16));
      attr.needsUpdate = true;
      drawn += n;
      total += batch.count;
    });
    this.stats.drawn = drawn;
    this.stats.total = total;
  }

  private getBatch(leaf: THREE.Mesh): Batch {
    const material = leaf.material as THREE.Material;
    const key = `${leaf.geometry.uuid}|${material.uuid}|${leaf.castShadow ? 1 : 0}${leaf.receiveShadow ? 1 : 0}`;
    let batch = this.batches.get(key);
    if (!batch) {
      batch = this.createBatch(leaf.geometry, material, leaf.castShadow, leaf.receiveShadow);
      this.batches.set(key, batch);
    }
    return batch;
  }

  private createBatch(
    geometry: THREE.BufferGeometry,
    material: THREE.Material,
    castShadow: boolean,
    receiveShadow: boolean,
  ): Batch {
    const mesh = this.buildInstancedMesh(geometry, material, castShadow, receiveShadow, INITIAL_CAPACITY);
    if (!geometry.boundingSphere) geometry.computeBoundingSphere();
    const bs = geometry.boundingSphere!;
    return {
      mesh,
      geometry,
      material,
      castShadow,
      receiveShadow,
      capacity: INITIAL_CAPACITY,
      count: 0,
      owners: new Array(INITIAL_CAPACITY).fill(null),
      store: new Float32Array(INITIAL_CAPACITY * 16),
      spheres: new Float32Array(INITIAL_CAPACITY * 4),
      geoCenter: bs.center.clone(),
      geoRadius: bs.radius,
    };
  }

  private buildInstancedMesh(
    geometry: THREE.BufferGeometry,
    material: THREE.Material,
    castShadow: boolean,
    receiveShadow: boolean,
    capacity: number,
  ): THREE.InstancedMesh {
    const mesh = new THREE.InstancedMesh(geometry, material, capacity);
    mesh.count = 0;
    // Instances are scattered across the whole loaded world — a single
    // bounding test would cull visible props, so cull at the instance
    // shader's expense instead (trivial for low-poly props).
    mesh.frustumCulled = false;
    mesh.castShadow = castShadow;
    mesh.receiveShadow = receiveShadow;
    // Slots churn as chunks stream in/out.
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    mesh.matrixAutoUpdate = false;
    mesh.userData.kind = 'props';
    this.scene.add(mesh);
    return mesh;
  }

  private ensureCapacity(batch: Batch): void {
    if (batch.count < batch.capacity) return;
    const newCapacity = batch.capacity * 2;
    const fresh = this.buildInstancedMesh(
      batch.geometry, batch.material, batch.castShadow, batch.receiveShadow, newCapacity,
    );
    const store = new Float32Array(newCapacity * 16);
    store.set(batch.store.subarray(0, batch.count * 16));
    batch.store = store;
    const spheres = new Float32Array(newCapacity * 4);
    spheres.set(batch.spheres.subarray(0, batch.count * 4));
    batch.spheres = spheres;
    // Until the next cull, draw everything (the new buffer starts empty).
    (fresh.instanceMatrix.array as Float32Array).set(store.subarray(0, batch.count * 16));
    fresh.count = batch.count;
    fresh.instanceMatrix.needsUpdate = true;
    this.dirty = true;
    this.scene.remove(batch.mesh);
    batch.mesh.dispose(); // frees only the instance attributes — geo/mat are shared
    batch.mesh = fresh;
    batch.capacity = newCapacity;
    batch.owners.length = newCapacity;
    for (let i = batch.count; i < newCapacity; i++) batch.owners[i] = null;
  }

  /** Tear down every batch (geometries/materials are shared — not disposed). */
  dispose(): void {
    this.batches.forEach((batch) => {
      this.scene.remove(batch.mesh);
      batch.mesh.dispose();
    });
    this.batches.clear();
    this.handles.clear();
  }
}
