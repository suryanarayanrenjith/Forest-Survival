/**
 * STORY PROPS — the in-world markers a chapter needs:
 *   • a tall light beam + ground ring over the live objective (visible over
 *     the canopy from far off, so "go here" never depends on the HUD alone);
 *   • glowing collectibles (data cores, logs) for collect objectives.
 *
 * Everything is MeshBasicMaterial, additive, fog-free and tone-map-free — the
 * same program the enemy bolt glow already links during warmup — so showing a
 * marker mid-chapter can never trigger a shader compile. Meshes are built once
 * per run and re-used; nothing is created or disposed per objective.
 */
import * as THREE from 'three';
import type { StoryPropsApi } from './StoryDirector';

const MAX_ITEMS = 4;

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
    scene.add(this.group);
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
  }

  endPrewarm(): void {
    this.clearBeacon();
    this.clearItems();
  }

  dispose(): void {
    this.group.removeFromParent();
    this.geos.forEach((g) => g.dispose());
    [this.beamOuterMat, this.beamInnerMat, this.ringMat, this.itemMat, this.itemHaloMat, this.itemBeamMat].forEach((m) => m.dispose());
  }
}
