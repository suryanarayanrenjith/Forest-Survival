/**
 * STORY PROPS — the in-world markers a chapter needs:
 *   • a tall light beam + ground ring over the live objective (visible over
 *     the canopy from far off, so "go here" never depends on the HUD alone);
 *   • glowing collectibles (data cores, logs) for collect objectives;
 *   • a relay mast's feed cable — junction box at the objective, a glowing
 *     line along the ground to the mast's pad, pulses running toward it — so
 *     "cut the feed out here" reads at a glance as cutting THAT mast.
 *
 * Everything is MeshBasicMaterial, additive, fog-free and tone-map-free — the
 * same program the enemy bolt glow already links during warmup — so showing a
 * marker mid-chapter can never trigger a shader compile. Meshes are built once
 * per run and re-used; nothing is created or disposed per objective.
 */
import * as THREE from 'three';
import type { StoryPropsApi } from './StoryDirector';

const MAX_ITEMS = 4;
/** Feed-cable resolution (points along the ground). */
const FEED_SEGS = 48;
const FEED_PULSES = 3;
/** The cable stops at the mast's pad edge. */
const FEED_PAD = 6;

function glowMat(color: number, opacity: number, side: THREE.Side = THREE.FrontSide): THREE.MeshBasicMaterial {
  return new THREE.MeshBasicMaterial({
    color, transparent: true, opacity, blending: THREE.AdditiveBlending,
    depthWrite: false, toneMapped: false, fog: false, side,
  });
}

export class StoryProps implements StoryPropsApi {
  private readonly group = new THREE.Group();
  private readonly beaconGroup = new THREE.Group();
  private readonly beamOuter: THREE.Mesh;
  private readonly beamInner: THREE.Mesh;
  private readonly ring: THREE.Mesh;
  private readonly ringMat: THREE.MeshBasicMaterial;
  private readonly beamOuterMat: THREE.MeshBasicMaterial;
  private readonly beamInnerMat: THREE.MeshBasicMaterial;
  private readonly itemMeshes: THREE.Group[] = [];
  private readonly itemMat: THREE.MeshBasicMaterial;
  private readonly itemHaloMat: THREE.MeshBasicMaterial;
  private readonly itemBeamMat: THREE.MeshBasicMaterial;
  private readonly geos: THREE.BufferGeometry[] = [];
  private readonly feedGeo: THREE.BufferGeometry;
  private readonly feedPos: Float32Array;
  private readonly feedLine: THREE.Mesh;
  private readonly feedBox: THREE.Mesh;
  private readonly feedPulses: THREE.Mesh[] = [];
  private readonly feedMat: THREE.MeshBasicMaterial;
  private readonly feedBoxMat: THREE.MeshBasicMaterial;
  private readonly feedPulseMat: THREE.MeshBasicMaterial;
  private feedOn = false;
  private beaconOn = false;
  private ringRadius = 16;
  private beaconX = 0;
  private beaconZ = 0;
  private readonly groundY: (x: number, z: number) => number;

  constructor(scene: THREE.Scene, groundY: (x: number, z: number) => number) {
    this.groundY = groundY;
    this.group.name = 'storyProps';
    this.group.userData.kind = 'mapfx';

    const beamGeo = new THREE.CylinderGeometry(1, 1, 1, 14, 1, true);
    const ringGeo = new THREE.RingGeometry(0.9, 1, 64);
    ringGeo.rotateX(-Math.PI / 2);
    this.geos.push(beamGeo, ringGeo);

    this.beamOuterMat = glowMat(0x2ee8b4, 0.12, THREE.DoubleSide);
    this.beamInnerMat = glowMat(0x2ee8b4, 0.45, THREE.DoubleSide);
    this.ringMat = glowMat(0x2ee8b4, 0.55, THREE.DoubleSide);
    this.beamOuter = new THREE.Mesh(beamGeo, this.beamOuterMat);
    this.beamOuter.scale.set(1.6, 90, 1.6);
    this.beamInner = new THREE.Mesh(beamGeo, this.beamInnerMat);
    this.beamInner.scale.set(0.35, 90, 0.35);
    this.ring = new THREE.Mesh(ringGeo, this.ringMat);
    for (const m of [this.beamOuter, this.beamInner, this.ring]) {
      m.frustumCulled = false;
      m.renderOrder = 20;
    }
    this.beaconGroup.add(this.beamOuter, this.beamInner, this.ring);
    this.beaconGroup.visible = false;
    this.group.add(this.beaconGroup);

    // Collectibles: a spinning octahedron core, a soft halo and a thin beam.
    const coreGeo = new THREE.OctahedronGeometry(0.75, 0);
    const haloGeo = new THREE.SphereGeometry(1.5, 14, 10);
    this.geos.push(coreGeo, haloGeo);
    this.itemMat = glowMat(0xffd166, 0.95);
    this.itemHaloMat = glowMat(0xfbbf24, 0.22);
    this.itemBeamMat = glowMat(0xfbbf24, 0.3, THREE.DoubleSide);
    for (let i = 0; i < MAX_ITEMS; i++) {
      const g = new THREE.Group();
      const core = new THREE.Mesh(coreGeo, this.itemMat);
      core.name = 'core';
      const halo = new THREE.Mesh(haloGeo, this.itemHaloMat);
      const beam = new THREE.Mesh(beamGeo, this.itemBeamMat);
      beam.scale.set(0.18, 26, 0.18);
      beam.position.y = 13;
      for (const m of [core, halo, beam]) { m.frustumCulled = false; m.renderOrder = 20; }
      g.add(core, halo, beam);
      g.visible = false;
      this.itemMeshes.push(g);
      this.group.add(g);
    }

    // Feed cable: two crossed ribbons (flat + upright) so it reads from any
    // angle, rewritten in place per objective (no geometry churn).
    this.feedPos = new Float32Array((FEED_SEGS + 1) * 4 * 3);
    this.feedGeo = new THREE.BufferGeometry();
    this.feedGeo.setAttribute('position', new THREE.BufferAttribute(this.feedPos, 3).setUsage(THREE.DynamicDrawUsage));
    const idx: number[] = [];
    for (let i = 0; i < FEED_SEGS; i++) {
      const a = i * 4, b = a + 4;
      idx.push(a, b, a + 1, a + 1, b, b + 1, a + 2, b + 2, a + 3, a + 3, b + 2, b + 3);
    }
    this.feedGeo.setIndex(idx);
    const boxGeo = new THREE.BoxGeometry(1.5, 1.1, 1.1);
    this.geos.push(this.feedGeo, boxGeo);
    this.feedMat = glowMat(0xc084fc, 0.5, THREE.DoubleSide);
    this.feedBoxMat = glowMat(0xc084fc, 0.6);
    this.feedPulseMat = glowMat(0xf5e1ff, 0.9);
    this.feedLine = new THREE.Mesh(this.feedGeo, this.feedMat);
    this.feedBox = new THREE.Mesh(boxGeo, this.feedBoxMat);
    for (let i = 0; i < FEED_PULSES; i++) {
      const m = new THREE.Mesh(haloGeo, this.feedPulseMat);
      m.scale.setScalar(0.24);
      this.feedPulses.push(m);
    }
    for (const m of [this.feedLine, this.feedBox, ...this.feedPulses]) {
      m.frustumCulled = false;
      m.renderOrder = 20;
      m.visible = false;
      this.group.add(m);
    }
    scene.add(this.group);
  }

  feed(fromX: number, fromZ: number, mastX: number, mastZ: number, color: number): void {
    const dx = mastX - fromX, dz = mastZ - fromZ;
    const len = Math.hypot(dx, dz);
    if (len <= FEED_PAD + 1) { this.clearFeed(); return; }
    const run = len - FEED_PAD;
    const ux = dx / len, uz = dz / len;
    // Perpendicular for the flat ribbon's width.
    const px = -uz * 0.16, pz = ux * 0.16;
    const P = this.feedPos;
    for (let i = 0; i <= FEED_SEGS; i++) {
      const t = (i / FEED_SEGS) * run;
      const x = fromX + ux * t, z = fromZ + uz * t;
      const y = this.groundY(x, z) + 0.14;
      const o = i * 12;
      P[o] = x + px; P[o + 1] = y; P[o + 2] = z + pz;
      P[o + 3] = x - px; P[o + 4] = y; P[o + 5] = z - pz;
      P[o + 6] = x; P[o + 7] = y - 0.1; P[o + 8] = z;
      P[o + 9] = x; P[o + 10] = y + 0.22; P[o + 11] = z;
    }
    const attr = this.feedGeo.getAttribute('position') as THREE.BufferAttribute;
    attr.needsUpdate = true;
    this.feedGeo.computeBoundingSphere();
    this.feedMat.color.setHex(color);
    this.feedBoxMat.color.setHex(color);
    this.feedBox.position.set(fromX, this.groundY(fromX, fromZ) + 0.55, fromZ);
    this.feedBox.rotation.y = Math.atan2(ux, uz);
    this.feedOn = true;
    this.feedLine.visible = true;
    this.feedBox.visible = true;
    for (const m of this.feedPulses) m.visible = true;
  }

  clearFeed(): void {
    this.feedOn = false;
    this.feedLine.visible = false;
    this.feedBox.visible = false;
    for (const m of this.feedPulses) m.visible = false;
  }

  beacon(x: number, z: number, color: number, radius: number): void {
    this.beaconOn = true;
    this.beaconX = x;
    this.beaconZ = z;
    this.ringRadius = Math.max(3, radius);
    this.beamOuterMat.color.setHex(color);
    this.beamInnerMat.color.setHex(color);
    this.ringMat.color.setHex(color);
    this.ring.scale.set(this.ringRadius, 1, this.ringRadius);
    this.placeBeacon();
    this.beaconGroup.visible = true;
  }

  clearBeacon(): void {
    this.beaconOn = false;
    this.beaconGroup.visible = false;
  }

  items(points: { x: number; z: number }[]): void {
    for (let i = 0; i < MAX_ITEMS; i++) {
      const g = this.itemMeshes[i];
      const p = points[i];
      if (!p) { g.visible = false; continue; }
      g.position.set(p.x, this.groundY(p.x, p.z) + 2.4, p.z);
      g.userData.baseY = g.position.y;
      g.visible = true;
    }
  }

  takeItem(i: number): void {
    const g = this.itemMeshes[i];
    if (g) g.visible = false;
  }

  clearItems(): void {
    for (const g of this.itemMeshes) g.visible = false;
  }

  private placeBeacon(): void {
    const y = this.groundY(this.beaconX, this.beaconZ);
    this.beaconGroup.position.set(this.beaconX, y, this.beaconZ);
    this.beamOuter.position.y = 45;
    this.beamInner.position.y = 45;
    this.ring.position.y = 0.35;
  }

  /** Per frame: pulse the beacon, spin and bob the cores, keep both on the ground. */
  update(timeSec: number, playerX: number, playerZ: number): void {
    if (this.beaconOn) {
      this.placeBeacon();
      const pulse = 0.5 + 0.5 * Math.sin(timeSec * 2.4);
      // Fade the beam as you arrive so it never whites out the screen.
      const d = Math.hypot(playerX - this.beaconX, playerZ - this.beaconZ);
      const near = Math.min(1, Math.max(0.2, (d - this.ringRadius * 0.5) / 60));
      this.beamOuterMat.opacity = (0.07 + pulse * 0.06) * near;
      this.beamInnerMat.opacity = (0.28 + pulse * 0.2) * near;
      this.ringMat.opacity = 0.35 + pulse * 0.3;
      this.ring.rotation.y = timeSec * 0.4;
    }
    if (this.feedOn) {
      // Current pulses run out along the cable toward the mast.
      const P = this.feedPos;
      for (let k = 0; k < FEED_PULSES; k++) {
        const f = (timeSec * 0.3 + k / FEED_PULSES) % 1;
        const i = Math.min(FEED_SEGS, Math.round(f * FEED_SEGS)) * 12;
        this.feedPulses[k].position.set(P[i + 9], P[i + 10] - 0.05, P[i + 11]);
      }
      const hum = 0.5 + 0.5 * Math.sin(timeSec * 3.1);
      this.feedMat.opacity = 0.32 + hum * 0.2;
      this.feedBoxMat.opacity = 0.42 + hum * 0.3;
    }
    for (let i = 0; i < MAX_ITEMS; i++) {
      const g = this.itemMeshes[i];
      if (!g.visible) continue;
      const base = (g.userData.baseY as number | undefined) ?? g.position.y;
      g.position.y = base + Math.sin(timeSec * 2 + i) * 0.35;
      const core = g.children[0];
      core.rotation.y = timeSec * 1.6 + i;
      core.rotation.x = Math.sin(timeSec * 0.9 + i) * 0.4;
    }
  }

  /** Warmup: show every marker once so the compile pass sees them. */
  prewarm(x: number, z: number): void {
    this.beacon(x, z, 0x2ee8b4, 6);
    this.items([{ x, z }]);
    this.feed(x, z, x + 20, z, 0xc084fc);
  }

  endPrewarm(): void {
    this.clearBeacon();
    this.clearItems();
    this.clearFeed();
  }

  dispose(): void {
    this.group.removeFromParent();
    this.geos.forEach((g) => g.dispose());
    [this.beamOuterMat, this.beamInnerMat, this.ringMat, this.itemMat, this.itemHaloMat, this.itemBeamMat,
      this.feedMat, this.feedBoxMat, this.feedPulseMat].forEach((m) => m.dispose());
  }
}
