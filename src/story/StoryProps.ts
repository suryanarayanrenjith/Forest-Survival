/**
 * STORY PROPS — the in-world markers a chapter needs:
 *   • a tall light beam + ground ring over the live objective (visible over
 *     the canopy from far off, so "go here" never depends on the HUD alone);
 *   • glowing collectibles (data cores, logs) for collect objectives;
 *   • a relay mast's feed cable — junction box at the objective, a glowing
 *     line along the ground to the mast's pad, pulses running toward it — so
 *     "cut the feed out here" reads at a glance as cutting THAT mast;
 *   • a FIELD TERMINAL at every interact objective: a weathered steel
 *     cabinet (the squad's own armour surface) whose door swings open as you
 *     work, a column of LEDs that fills red → amber → green with the job, a
 *     status screen and roof strobe that flash white on a splice-sync spike,
 *     and a spray of sparks when a sync locks;
 *   • collectibles in a lit steel cage around the glowing core.
 *
 * The glows are MeshBasicMaterial, additive, fog-free and tone-map-free — the
 * same program the enemy bolt glow already links during warmup; the lit parts
 * use the characters' shared armour material (mat()). prewarm() shows every
 * piece behind the loader, so nothing compiles mid-chapter. Meshes are built
 * once per run and re-used; nothing is created or disposed per objective.
 */
import * as THREE from 'three';
import type { StoryPropsApi } from './StoryDirector';
import { chamfer, mat } from '../utils/CharacterModels';

const MAX_ITEMS = 4;
/** Feed-cable resolution (points along the ground). */
const FEED_SEGS = 48;
const FEED_PULSES = 3;
/** The cable stops at the mast's pad edge. */
const FEED_PAD = 6;
/** The terminal's progress LEDs, and the sparks a locked sync throws. */
const TERM_LEDS = 8;
const SPARKS = 14;
const LED_OFF = 0x2a1410;
/** The terminal is modelled in metres; world units are ~0.5 m. */
const TERM_SCALE = 1.85;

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
  // ── Field terminal ──
  private readonly term = new THREE.Group();
  private readonly termDoor = new THREE.Group();
  private readonly termLeds: THREE.Mesh[] = [];
  private readonly ledMats: THREE.MeshBasicMaterial[] = [];
  private readonly screenMat: THREE.MeshBasicMaterial;
  private readonly lampMat: THREE.MeshBasicMaterial;
  private readonly lamp: THREE.Mesh;
  private readonly sparkMat: THREE.MeshBasicMaterial;
  private readonly sparks: THREE.Mesh[] = [];
  private readonly sparkVel = new Float32Array(SPARKS * 3);
  private readonly litMats: THREE.Material[] = [];
  private termOn = false;
  private termFrac = 0;
  private termSpike = false;
  private termFlash = 0;
  private termFlashPrev = 0;
  private doorAngle = 0;
  private sparkT = 0;
  private lastT = 0;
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

    // ── Lit hardware (the squad's armour material: one shared program) ──
    const paint = mat(0x56604f, { metal: 0.55, rough: 0.58 }, this.litMats);
    const steel = mat(0x2b2f33, { metal: 0.7, rough: 0.5 }, this.litMats);
    const hazard = mat(0xc49a2a, { metal: 0.35, rough: 0.62 }, this.litMats);
    const rubber = mat(0x161718, { rough: 0.92 }, this.litMats);

    // Collectibles: the glowing core rides inside a small steel cage.
    const capGeo = new THREE.CylinderGeometry(0.46, 0.5, 0.14, 10);
    const rodGeo = new THREE.CylinderGeometry(0.035, 0.035, 1.05, 6);
    this.geos.push(capGeo, rodGeo);
    for (const g of this.itemMeshes) {
      const cage = new THREE.Group();
      cage.name = 'cage';
      const lo = new THREE.Mesh(capGeo, steel); lo.position.y = -0.58;
      const hi = new THREE.Mesh(capGeo, steel); hi.position.y = 0.58; hi.rotation.x = Math.PI;
      cage.add(lo, hi);
      for (let k = 0; k < 3; k++) {
        const r = new THREE.Mesh(rodGeo, paint);
        const a = (k / 3) * Math.PI * 2;
        r.position.set(Math.cos(a) * 0.4, 0, Math.sin(a) * 0.4);
        cage.add(r);
      }
      cage.traverse((o) => { (o as THREE.Mesh).castShadow = true; });
      g.add(cage);
      (g.children[0] as THREE.Mesh).scale.setScalar(0.48); // the core, snug in its cage
    }

    // Field terminal: plinth, cabinet, roof, a door on a hinge, LEDs behind it,
    // a status screen above, a roof strobe and a whip antenna, its feed conduit.
    const T = this.term;
    T.add(chamfer(1.5, 0.2, 1.05, steel, 0.05, 0, 0.1, 0));
    T.add(chamfer(0.32, 0.06, 1.02, hazard, 0.02, -0.6, 0.22, 0));
    T.add(chamfer(0.32, 0.06, 1.02, hazard, 0.02, 0.6, 0.22, 0));
    T.add(chamfer(1.12, 1.62, 0.72, paint, 0.06, 0, 1.01, 0));
    T.add(chamfer(1.26, 0.1, 0.86, steel, 0.035, 0, 1.87, 0));
    // Back-of-cabinet conduit into the ground.
    const pipeGeo = new THREE.CylinderGeometry(0.09, 0.09, 1.3, 8);
    this.geos.push(pipeGeo);
    const pipe = new THREE.Mesh(pipeGeo, rubber);
    pipe.position.set(0.32, 0.55, -0.44);
    T.add(pipe);
    // Whip antenna.
    const whipGeo = new THREE.CylinderGeometry(0.015, 0.025, 1.4, 5);
    this.geos.push(whipGeo);
    const whip = new THREE.Mesh(whipGeo, steel);
    whip.position.set(-0.42, 2.6, -0.2);
    T.add(whip);
    // Front: a recessed status screen up top (always visible) …
    const plane = new THREE.PlaneGeometry(1, 1);
    this.geos.push(plane);
    T.add(chamfer(0.82, 0.38, 0.06, steel, 0.02, 0, 1.6, 0.36));
    this.screenMat = glowMat(0xffb24a, 0.85);
    const screen = new THREE.Mesh(plane, this.screenMat);
    screen.scale.set(0.7, 0.27, 1);
    screen.position.set(0, 1.6, 0.395);
    T.add(screen);
    // … and the LED column + circuit board the door hides.
    const ledGeo = new THREE.BoxGeometry(0.5, 0.075, 0.02);
    this.geos.push(ledGeo);
    T.add(chamfer(0.86, 1.08, 0.04, steel, 0.015, 0, 0.82, 0.35));
    for (let k = 0; k < TERM_LEDS; k++) {
      const lm = glowMat(LED_OFF, 0.95);
      const led = new THREE.Mesh(ledGeo, lm);
      led.position.set(0, 0.42 + k * 0.11, 0.38);
      this.ledMats.push(lm);
      this.termLeds.push(led);
      T.add(led);
    }
    // The door, hinged on its left edge.
    this.termDoor.position.set(-0.47, 0.82, 0.4);
    const door = chamfer(0.94, 1.14, 0.05, paint, 0.02, 0.47, 0, 0);
    const handle = chamfer(0.05, 0.22, 0.06, steel, 0.015, 0.86, 0, 0.05);
    const vent = chamfer(0.5, 0.05, 0.02, steel, 0.01, 0.47, 0.38, 0.03);
    this.termDoor.add(door, handle, vent);
    T.add(this.termDoor);
    // Roof strobe.
    this.lampMat = glowMat(0xffb24a, 0.9);
    this.lamp = new THREE.Mesh(haloGeo, this.lampMat);
    this.lamp.scale.setScalar(0.05);
    this.lamp.position.set(0.36, 2.0, 0.1);
    T.add(this.lamp);
    T.traverse((o) => {
      const m = o as THREE.Mesh;
      if (!m.isMesh) return;
      const glow = m.material instanceof THREE.MeshBasicMaterial;
      m.castShadow = !glow;
      m.receiveShadow = false;
    });
    // Built in metres; the world runs ~2 units to the metre.
    T.scale.setScalar(TERM_SCALE);
    T.visible = false;
    this.group.add(T);

    // Sparks for a locked sync: tiny hot motes, flung and dropped.
    this.sparkMat = glowMat(0xd6f4ff, 1);
    for (let k = 0; k < SPARKS; k++) {
      const sp = new THREE.Mesh(haloGeo, this.sparkMat);
      sp.visible = false;
      sp.frustumCulled = false;
      sp.renderOrder = 21;
      this.sparks.push(sp);
      this.group.add(sp);
    }
    scene.add(this.group);
  }

  terminal(x: number, z: number, heading: number): void {
    this.term.position.set(x, this.groundY(x, z), z);
    this.term.rotation.y = heading;
    this.term.visible = true;
    this.termOn = true;
    this.termFrac = 0;
    this.termSpike = false;
    this.termFlash = 0;
    this.termFlashPrev = 0;
    this.doorAngle = 0;
    this.termDoor.rotation.y = 0;
  }

  terminalState(frac: number, spike: boolean, flash: number): void {
    this.termFrac = frac;
    this.termSpike = spike;
    this.termFlash = flash;
  }

  clearTerminal(): void {
    this.termOn = false;
    this.term.visible = false;
    for (const sp of this.sparks) sp.visible = false;
    this.sparkT = 0;
  }

  /** Throw a fan of sparks out of the open cabinet. */
  private burstSparks(): void {
    const T = this.term;
    const s = Math.sin(T.rotation.y), c = Math.cos(T.rotation.y);
    for (let k = 0; k < SPARKS; k++) {
      const sp = this.sparks[k];
      sp.position.set(T.position.x + s * 0.45 * TERM_SCALE, T.position.y + (0.9 + Math.random() * 0.5) * TERM_SCALE, T.position.z + c * 0.45 * TERM_SCALE);
      const a = (Math.random() - 0.5) * 2.2;
      const v = 2.5 + Math.random() * 3.5;
      // Out of the cabinet's front (local +z), fanned sideways.
      this.sparkVel[k * 3] = (s * Math.cos(a) + c * Math.sin(a)) * v;
      this.sparkVel[k * 3 + 1] = 1.5 + Math.random() * 3;
      this.sparkVel[k * 3 + 2] = (c * Math.cos(a) - s * Math.sin(a)) * v;
      sp.scale.setScalar(0.05 + Math.random() * 0.04);
      sp.visible = true;
    }
    this.sparkT = 0.7;
  }

  private updateTerminal(t: number, dt: number): void {
    const f = this.termFrac;
    // Door: swings open as soon as work starts (a soft spring), shut while idle.
    const target = f > 0.001 ? -1.95 : 0;
    this.doorAngle += (target - this.doorAngle) * Math.min(1, dt * 5);
    this.termDoor.rotation.y = this.doorAngle;
    // LEDs fill bottom-up, red → amber → green; the next one blinks.
    const lit = f * TERM_LEDS;
    for (let k = 0; k < TERM_LEDS; k++) {
      const m = this.ledMats[k];
      if (k < Math.floor(lit)) {
        const q = k / (TERM_LEDS - 1);
        m.color.setRGB(q < 0.5 ? 1 : 1 - (q - 0.5) * 1.6, q < 0.5 ? 0.25 + q * 1.3 : 0.9, 0.18);
      } else if (k === Math.floor(lit) && f > 0) {
        const on = Math.sin(t * 14) > 0 ? 1 : 0.25;
        m.color.setRGB(on, on * 0.55, 0.1);
      } else {
        m.color.setHex(LED_OFF);
      }
    }
    // Screen + strobe: amber idle, cyan at work, white strobe on a spike, green when done.
    const strobe = this.termSpike ? (Math.sin(t * 38) > 0 ? 1 : 0.2) : 0;
    if (this.termSpike) this.screenMat.color.setRGB(0.85 + strobe * 0.15, 0.9 + strobe * 0.1, 1);
    else if (f >= 0.999) this.screenMat.color.setHex(0x5cff9c);
    else if (f > 0) this.screenMat.color.setRGB(0.18 + this.termFlash * 0.8, 0.78 + this.termFlash * 0.2, 1);
    else this.screenMat.color.setHex(0xffb24a);
    this.screenMat.opacity = 0.7 + Math.sin(t * (f > 0 ? 9 : 2.2)) * 0.12 + this.termFlash * 0.2;
    this.lampMat.color.setHex(this.termSpike ? 0xffffff : f > 0 ? 0x5cc8ff : 0xffb24a);
    this.lamp.scale.setScalar(this.termSpike ? 0.045 + strobe * 0.045 : 0.04 + (Math.sin(t * 4) > 0.6 ? 0.02 : 0));
    // A sync just locked (flash rose): sparks.
    if (this.termFlash > 0.9 && this.termFlashPrev <= 0.9) this.burstSparks();
    this.termFlashPrev = this.termFlash;
  }

  private updateSparks(dt: number): void {
    if (this.sparkT <= 0) return;
    this.sparkT -= dt;
    const fade = Math.max(0, this.sparkT / 0.7);
    for (let k = 0; k < SPARKS; k++) {
      const sp = this.sparks[k];
      if (!sp.visible) continue;
      this.sparkVel[k * 3 + 1] -= 9.8 * dt;
      sp.position.x += this.sparkVel[k * 3] * dt;
      sp.position.y += this.sparkVel[k * 3 + 1] * dt;
      sp.position.z += this.sparkVel[k * 3 + 2] * dt;
      sp.scale.multiplyScalar(0.985);
      if (this.sparkT <= 0 || fade <= 0) sp.visible = false;
    }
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
    const dt = Math.min(0.1, Math.max(0, timeSec - this.lastT));
    this.lastT = timeSec;
    if (this.termOn) this.updateTerminal(timeSec, dt);
    this.updateSparks(dt);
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
      const cage = g.children[3];
      if (cage) cage.rotation.y = -timeSec * 0.5 + i;
    }
  }

  /** Warmup: show every marker once so the compile pass sees them. */
  prewarm(x: number, z: number): void {
    this.beacon(x, z, 0x2ee8b4, 6);
    this.items([{ x, z }]);
    this.feed(x, z, x + 20, z, 0xc084fc);
    this.terminal(x + 4, z + 3, 0);
    this.terminalState(0.5, true, 1);
    this.burstSparks();
  }

  endPrewarm(): void {
    this.clearBeacon();
    this.clearItems();
    this.clearFeed();
    this.clearTerminal();
  }

  dispose(): void {
    this.group.removeFromParent();
    this.geos.forEach((g) => g.dispose());
    [this.beamOuterMat, this.beamInnerMat, this.ringMat, this.itemMat, this.itemHaloMat, this.itemBeamMat,
      this.feedMat, this.feedBoxMat, this.feedPulseMat, this.screenMat, this.lampMat, this.sparkMat,
      ...this.ledMats, ...this.litMats].forEach((m) => m.dispose());
    // chamfer() parts own their geometry.
    this.term.traverse((o) => { const m = o as THREE.Mesh; if (m.isMesh && !this.geos.includes(m.geometry)) m.geometry.dispose(); });
  }
}
