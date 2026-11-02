import * as THREE from 'three';
import type { StormKind } from './WeatherSystem';

/**
 * WEATHER COAT — every map's calamity leaves its mark on everything in it.
 * =======================================================================
 *
 * Each map's storm species physically COATS whatever stands out in it —
 * robots, player avatars, the weapon in your hands, pickups, crates, bark and
 * stone — and the coat builds while the front blows, then lingers and wears
 * off after it passes:
 *
 *   rain       (forest / outpost / ruins) — a water FILM that darkens + glosses
 *              porous paint, BEADED droplets on upward faces, RIVULETS running
 *              down the sides while it pours.
 *   sandstorm  (desert)  — wind-driven dust banks up on windward faces and tops,
 *              dulls paint and metal to matte, grains skate over the windward
 *              plating while the gale blows.
 *   blizzard   (tundra)  — snow settles in caps on everything facing the sky
 *              and packs onto windward faces, rime frosts the rest; crystal
 *              glints catch the real sun.
 *   ashfall    (wasteland) — grey ash smothers tops, soot dulls everything,
 *              live embers smoulder in the ash while it falls.
 *   spores     (swamp)   — a glossy bioluminescent slime with glowing spore
 *              clusters that pulse — coated robots glow in the murk.
 *   wisps      (twilight vale) — a spectral sheen: a violet rim glow that
 *              breathes, and luminous motes drifting up over every surface.
 *
 * ZERO NEW PROGRAMS: the code is injected into each material's EXISTING
 * onBeforeCompile (robot armour, weapon finish, item atlas, props) behind a
 * uniform branch, and each injector folds `coatKey()` into its program cache
 * key — so the warmup still compiles everything up front and nothing links
 * mid-fight. Only the run's ONE storm species is compiled in. Medium preset
 * and up only (App gates it per run): below that the code isn't compiled.
 */

let _enabled = false;
let _kind: StormKind = 'rain';
let _dropTex: THREE.DataTexture | null = null;
let _noiseTex: THREE.DataTexture | null = null;

export const coatUniforms = {
  /** 0..1 how coated surfaces are (builds with the storm, lingers after it). */
  uWet: { value: 0 },
  /** 0..1 the storm actually falling / blowing right now. */
  uRainFall: { value: 0 },
  uWetTime: { value: 0 },
  /** World-space direction the wind blows TOWARD (unit, horizontal). */
  uCoatWind: { value: new THREE.Vector3(1, 0, 0) },
  tWetDrops: { value: null as THREE.Texture | null },
  tCoatNoise: { value: null as THREE.Texture | null },
};

/**
 * Per run, BEFORE the scene compiles: on (Medium+) or off, and which storm
 * species this map's coat is.
 */
export function setWeatherCoatKind(on: boolean, kind: StormKind): void {
  _enabled = on;
  _kind = kind;
  if (!on) return;
  coatUniforms.tWetDrops.value = getDropTexture();
  if (kind !== 'rain') coatUniforms.tCoatNoise.value = getNoiseTexture();
}

export function weatherCoatEnabled(): boolean {
  return _enabled;
}

/** Program-cache-key suffix for every material that injects the coat. */
export function coatKey(): string {
  return _enabled ? `+coat-${_kind}` : '';
}

/**
 * Per frame: the coat amount, the live storm, the wind (world x/z it blows
 * toward) and the clock.
 */
export function setWeatherCoat(amount: number, falling: number, windX: number, windZ: number, time: number): void {
  coatUniforms.uWet.value = _enabled ? amount : 0;
  coatUniforms.uRainFall.value = _enabled ? falling : 0;
  coatUniforms.uWetTime.value = time % 1000;
  const l = Math.hypot(windX, windZ);
  if (l > 1e-4) coatUniforms.uCoatWind.value.set(windX / l, 0, windZ / l);
}

// ── Droplet / rivulet texture (256², tileable) ──────────────────────────────
// RG = bead normal (0.5 = flat; +v rows, flipY false), B = bead coverage,
// A = rivulet coverage (vertical streaks, tiling top-to-bottom).
function getDropTexture(): THREE.DataTexture {
  if (_dropTex) return _dropTex;
  const N = 256;
  const nx = new Float32Array(N * N);
  const ny = new Float32Array(N * N);
  const bead = new Float32Array(N * N);
  const riv = new Float32Array(N * N);
  let seed = 0x9e3779b9;
  const rnd = () => {
    seed = (Math.imul(seed ^ (seed >>> 15), 0x2c1b3c6d) + 0x6d2b79f5) >>> 0;
    return seed / 4294967296;
  };
  // Beads: domes whose normals tilt outward from their centre.
  for (let k = 0; k < 230; k++) {
    const cx = rnd() * N, cy = rnd() * N;
    const r = 1.8 + Math.pow(rnd(), 2.2) * 7.5;
    const ri = Math.ceil(r) + 1;
    for (let y = -ri; y <= ri; y++) {
      for (let x = -ri; x <= ri; x++) {
        const dx = x + 0.5 - (cx % 1), dy = y + 0.5 - (cy % 1);
        const d = Math.hypot(dx, dy) / r;
        if (d >= 1) continue;
        const px = (Math.floor(cx) + x + N) % N, py = (Math.floor(cy) + y + N) % N;
        const i = py * N + px;
        const m = Math.min(1, (1 - d) * 4); // soft-ish rim
        if (m > bead[i]) {
          bead[i] = m;
          const tilt = d * 0.95;
          nx[i] = (dx / Math.max(1e-3, d * r)) * tilt;
          ny[i] = (dy / Math.max(1e-3, d * r)) * tilt;
        }
      }
    }
  }
  // Rivulets: thin wavering columns, broken into runs, each run ending in a
  // fatter head where the water gathers before it drips on.
  for (let k = 0; k < 46; k++) {
    const x0 = rnd() * N;
    const w = 0.7 + rnd() * 1.3;
    const ph = rnd() * 6.283;
    let y = rnd() * N;
    const total = N * (0.5 + rnd() * 0.8);
    for (let run = 0; run < total;) {
      const len = 18 + rnd() * 70;
      const gap = 10 + rnd() * 50;
      const inten = 0.5 + rnd() * 0.5;
      for (let s = 0; s < len; s++) {
        const yy = Math.floor(y + s) % N;
        const xc = x0 + Math.sin((y + s) * 0.045 + ph) * 1.6;
        const head = s > len - 5 ? 1.7 : 1; // the drip head
        for (let dx = -3; dx <= 3; dx++) {
          const px = (Math.floor(xc) + dx + N) % N;
          const c = Math.max(0, 1 - Math.abs(px + 0.5 - xc) / (w * head));
          const i = yy * N + px;
          riv[i] = Math.max(riv[i], c * inten);
        }
      }
      y += len + gap;
      run += len + gap;
    }
  }
  const data = new Uint8Array(N * N * 4);
  for (let i = 0; i < N * N; i++) {
    const o = i * 4;
    data[o] = Math.round((0.5 + nx[i] * 0.5) * 255);
    data[o + 1] = Math.round((0.5 + ny[i] * 0.5) * 255);
    data[o + 2] = Math.round(bead[i] * 255);
    data[o + 3] = Math.round(Math.min(1, riv[i]) * 255);
  }
  _dropTex = makeTex(data, N, 'wetDrops');
  return _dropTex;
}

// ── Coat noise (256², tileable) ─────────────────────────────────────────────
// R = soft fbm, G = fine grain, B = sparse sparkle/speck field, A = broad
// patches (where a coat drifts deep vs thin).
function getNoiseTexture(): THREE.DataTexture {
  if (_noiseTex) return _noiseTex;
  const N = 256;
  let seed = 0x2545f491;
  const rnd = () => {
    seed = (Math.imul(seed ^ (seed >>> 15), 0x2c1b3c6d) + 0x6d2b79f5) >>> 0;
    return seed / 4294967296;
  };
  // Tileable value noise: a lattice that wraps at `cells`.
  const lattice = (cells: number) => {
    const l = new Float32Array(cells * cells);
    for (let i = 0; i < l.length; i++) l[i] = rnd();
    return (x: number, y: number) => {
      const fx0 = (x / N) * cells, fy0 = (y / N) * cells;
      const xi = Math.floor(fx0), yi = Math.floor(fy0);
      let fx = fx0 - xi, fy = fy0 - yi;
      fx = fx * fx * (3 - 2 * fx);
      fy = fy * fy * (3 - 2 * fy);
      const x0 = xi % cells, y0 = yi % cells, x1 = (x0 + 1) % cells, y1 = (y0 + 1) % cells;
      const a = l[y0 * cells + x0], b = l[y0 * cells + x1], c = l[y1 * cells + x0], d = l[y1 * cells + x1];
      return a + (b - a) * fx + (c - a) * fy * (1 - fx) + (d - b) * fx * fy;
    };
  };
  const o1 = lattice(8), o2 = lattice(16), o3 = lattice(32), o4 = lattice(64);
  const p1 = lattice(4), p2 = lattice(8);
  const g = lattice(128);
  const spark = new Float32Array(N * N);
  for (let k = 0; k < 520; k++) {
    const cx = rnd() * N, cy = rnd() * N, r = 0.8 + rnd() * 1.6, v = 0.75 + rnd() * 0.25;
    for (let y = -3; y <= 3; y++) {
      for (let x = -3; x <= 3; x++) {
        const px = (Math.floor(cx) + x + N) % N, py = (Math.floor(cy) + y + N) % N;
        const d = Math.hypot(x + 0.5 - (cx % 1), y + 0.5 - (cy % 1)) / r;
        if (d < 1) spark[py * N + px] = Math.max(spark[py * N + px], v * (1 - d * d));
      }
    }
  }
  const data = new Uint8Array(N * N * 4);
  for (let y = 0; y < N; y++) {
    for (let x = 0; x < N; x++) {
      const i = y * N + x, o = i * 4;
      const fbm = o1(x, y) * 0.5 + o2(x, y) * 0.25 + o3(x, y) * 0.15 + o4(x, y) * 0.1;
      data[o] = Math.round(fbm * 255);
      data[o + 1] = Math.round((g(x, y) * 0.6 + rnd() * 0.4) * 255);
      data[o + 2] = Math.round(spark[i] * 255);
      data[o + 3] = Math.round((p1(x, y) * 0.65 + p2(x, y) * 0.35) * 255);
    }
  }
  _noiseTex = makeTex(data, N, 'coatNoise');
  return _noiseTex;
}

function makeTex(data: Uint8Array, N: number, name: string): THREE.DataTexture {
  const tex = new THREE.DataTexture(data, N, N, THREE.RGBAFormat, THREE.UnsignedByteType);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.NoColorSpace;
  tex.generateMipmaps = true;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.anisotropy = 4;
  tex.name = name;
  tex.needsUpdate = true;
  return tex;
}

export interface CoatOptions {
  /**
   * 'world' — the coat pinned in world space (robots, props, pickups).
   * 'view'  — pinned in VIEW space, for the camera-held weapon: the coat stays
   *           on the gun as you turn, and gravity / wind stay world-true.
   */
  space: 'world' | 'view';
  /** Rain only: apply the soak darkening + gloss (false where the material already does). */
  film?: boolean;
  /** Pattern scale (texture repeats per world unit). */
  scale?: number;
}

type ShaderLike = { vertexShader: string; fragmentShader: string; uniforms: Record<string, { value: unknown }> };

// ── Per-species coat bodies (run after <metalnessmap_fragment>) ─────────────
// In scope: wN / wUp / upF / windF (unit normal, up, how much it faces the
// sky / the incoming wind), sAx / tAx (a frame around up), P (scaled coat
// position), ph (height along up), bw (triplanar weights), cn (triplanar coat
// noise). They set fsCoatFlat (how much the coat buries the plating's normal
// detail) and fsCoatGlow / fsCoatRim (light it gives off, added after the
// emissive map).
const COAT_BODY: Record<Exclude<StormKind, 'rain'>, string> = {
  sandstorm: `
    float dep = clamp(max(upF, 0.0) * 1.1 + windF * 0.5, 0.0, 1.0);
    float m = uWet * smoothstep(0.25, 0.9, dep * 0.85 + cn.a * 0.55 - 0.3);
    float film = uWet * 0.3;   // fine dust settles on everything
    vec3 dust = vec3(0.70, 0.56, 0.39) * (0.84 + 0.3 * cn.g);
    // Grains skating downwind over the windward plating while it blows.
    vec3 wAx = normalize(cross(wUp, fsWind) + wUp * 1e-4);
    float skate = texture2D(tCoatNoise, vec2(dot(P, fsWind) * 1.6 - uWetTime * 2.2, dot(P, wAx) * 5.0 + ph * 0.6)).g;
    float run = smoothstep(0.62, 0.9, skate) * windF * uRainFall;
    diffuseColor.rgb = mix(diffuseColor.rgb, dust, clamp(m * 0.88 + film * 0.35 + run * 0.4, 0.0, 1.0));
    roughnessFactor = mix(roughnessFactor, 0.97, clamp(m + film, 0.0, 1.0));
    metalnessFactor = mix(metalnessFactor, 0.0, clamp(m * 0.9 + film * 0.45, 0.0, 1.0));
    fsCoatFlat = m * 0.6;`,
  blizzard: `
    // Snow caps grow up from the flattest tops as the coat deepens; packed
    // snow on the windward faces; rime frost on everything.
    float cap = smoothstep(0.18, 0.7, upF + (cn.a - 0.5) * 0.55 - (1.0 - uWet) * 0.9);
    float drift = windF * smoothstep(0.45, 0.9, cn.r + uWet * 0.3) * uWet * 0.55;
    float m = clamp(max(cap, drift), 0.0, 1.0);
    float rime = uWet * (0.2 + 0.25 * cn.r);
    diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.78, 0.84, 0.9), rime * 0.45);
    diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.9, 0.93, 0.97) * (0.92 + 0.08 * cn.g), m);
    roughnessFactor = mix(mix(roughnessFactor, 0.58, rime), 0.8, m);
    metalnessFactor = mix(metalnessFactor, 0.0, max(m, rime * 0.6));
    // Ice crystals: near-mirror points that glint in the real sun.
    roughnessFactor = mix(roughnessFactor, 0.06, smoothstep(0.86, 0.98, cn.b) * m);
    fsCoatFlat = m * 0.85;`,
  ashfall: `
    float dep = clamp(max(upF, 0.0) * 1.15 + windF * 0.35, 0.0, 1.0);
    float m = uWet * smoothstep(0.2, 0.9, dep * 0.85 + cn.a * 0.5 - 0.25);
    float soot = uWet * 0.32;
    vec3 ash = mix(vec3(0.2, 0.19, 0.18), vec3(0.44, 0.42, 0.4), cn.g);
    diffuseColor.rgb *= 1.0 - soot * 0.45;
    diffuseColor.rgb = mix(diffuseColor.rgb, ash, m * 0.9);
    roughnessFactor = mix(roughnessFactor, 0.98, clamp(m + soot, 0.0, 1.0));
    metalnessFactor = mix(metalnessFactor, 0.0, clamp(m + soot * 0.5, 0.0, 1.0));
    fsCoatFlat = m * 0.5;
    // Live embers smouldering in the ash while it still falls.
    float ember = smoothstep(0.55, 0.9, coatSpeck(P * 0.16, sAx, tAx, ph * 0.16, bw)) * m;
    float flick = 0.55 + 0.45 * sin(uWetTime * 7.0 + cn.r * 40.0);
    fsCoatGlow = vec3(1.0, 0.34, 0.07) * ember * flick * (0.35 + 0.65 * uRainFall) * 1.8;`,
  spores: `
    float m = uWet * (0.4 + 0.6 * clamp(max(upF, 0.0) + 0.25, 0.0, 1.0)) * smoothstep(0.2, 0.7, cn.a + 0.18);
    vec3 slime = vec3(0.16, 0.27, 0.1);
    diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * 0.5 + slime * 0.6, m * 0.75);
    // Glossy slime creeping slowly down the sides (gloss only — it's clear).
    float creep = texture2D(tWetDrops, vec2(dot(P, sAx) * 1.1, ph * 0.22 + uWetTime * 0.05)).a * (bw.x + bw.z);
    roughnessFactor = mix(roughnessFactor, 0.2, clamp(m + creep * uWet * 0.4, 0.0, 1.0) * 0.85);
    metalnessFactor = mix(metalnessFactor, 0.0, m * 0.6);
    // Bioluminescent spore clusters, breathing slowly.
    float spot = smoothstep(0.5, 0.88, coatSpeck(P * 0.2, sAx, tAx, ph * 0.2, bw)) * smoothstep(0.25, 0.6, cn.a) * uWet;
    float pulse = 0.6 + 0.4 * sin(uWetTime * 1.7 + cn.r * 25.0);
    fsCoatGlow = vec3(0.45, 1.0, 0.35) * spot * pulse * 1.6;`,
  wisps: `
    float m = uWet;
    float lum = dot(diffuseColor.rgb, vec3(0.299, 0.587, 0.114));
    diffuseColor.rgb = mix(diffuseColor.rgb, vec3(lum) * vec3(0.84, 0.84, 1.0), m * 0.25);
    roughnessFactor = mix(roughnessFactor, roughnessFactor * 0.75, m);
    // Luminous motes drifting up over the surface.
    float mote = texture2D(tCoatNoise, vec2(dot(P, sAx) * 0.12 + dot(P, tAx) * 0.05, ph * 0.12 - uWetTime * 0.035)).b;
    fsCoatGlow = vec3(0.66, 0.46, 1.0) * smoothstep(0.45, 0.85, mote) * m * 1.4;
    fsCoatRim = m;`,
};

const COAT_HEAD = `uniform vec3 uCoatWind;
uniform sampler2D tCoatNoise;
// The speck field (B) at a COARSE scale, triplanar: spore clusters, embers
// and motes big enough to read at fighting distance.
float coatSpeck(vec3 Q, vec3 sAx, vec3 tAx, float qh, vec3 bw) {
  return texture2D(tCoatNoise, vec2(dot(Q, sAx), dot(Q, tAx))).b * bw.y
    + texture2D(tCoatNoise, vec2(dot(Q, sAx), qh)).b * bw.x
    + texture2D(tCoatNoise, vec2(dot(Q, tAx), qh)).b * bw.z;
}
`;

/**
 * Inject the run's weather coat into a MeshStandardMaterial's shader (call
 * from its onBeforeCompile). No-op unless the coat is enabled for this run.
 */
export function injectWeatherCoat(shader: ShaderLike, opts: CoatOptions): void {
  if (!_enabled) return;
  const view = opts.space === 'view';
  const rain = _kind === 'rain';
  const sc = (opts.scale ?? (view ? 1.3 : 0.6)).toFixed(3);
  shader.uniforms.uWet = coatUniforms.uWet;
  shader.uniforms.uRainFall = coatUniforms.uRainFall;
  shader.uniforms.uWetTime = coatUniforms.uWetTime;
  shader.uniforms.tWetDrops = coatUniforms.tWetDrops;
  if (!rain) {
    shader.uniforms.uCoatWind = coatUniforms.uCoatWind;
    shader.uniforms.tCoatNoise = coatUniforms.tCoatNoise;
  }

  const vertBody = view
    ? `vWetPos = mvPosition.xyz;
       vWetNrm = normalize(transformedNormal);`
    : `#ifdef USE_INSTANCING
         vWetPos = (modelMatrix * instanceMatrix * vec4(transformed, 1.0)).xyz;
         vWetNrm = normalize(mat3(modelMatrix) * mat3(instanceMatrix) * objectNormal);
       #else
         vWetPos = (modelMatrix * vec4(transformed, 1.0)).xyz;
         vWetNrm = normalize(mat3(modelMatrix) * objectNormal);
       #endif`;
  shader.vertexShader = 'varying vec3 vWetPos;\nvarying vec3 vWetNrm;\n' + shader.vertexShader.replace(
    '#include <worldpos_vertex>',
    `#include <worldpos_vertex>\n{\n${vertBody}\n}`,
  );

  // In 'view' space, "up" (and the wind) are world directions carried into view space.
  const upExpr = view ? 'normalize((viewMatrix * vec4(0.0, 1.0, 0.0, 0.0)).xyz)' : 'vec3(0.0, 1.0, 0.0)';
  const windExpr = view ? 'normalize((viewMatrix * vec4(uCoatWind, 0.0)).xyz)' : 'uCoatWind';
  const toView = view ? 'fsWetOff' : '(viewMatrix * vec4(fsWetOff, 0.0)).xyz';
  const fragHead = `uniform float uWet;
uniform float uRainFall;
uniform float uWetTime;
uniform sampler2D tWetDrops;
${rain ? '' : COAT_HEAD}varying vec3 vWetPos;
varying vec3 vWetNrm;
`;
  // The frame every coat shares: up-aligned axes + triplanar weights.
  const frame = `
    vec3 wN = normalize(vWetNrm);
    vec3 wUp = ${upExpr};
    float upF = dot(wN, wUp);
    vec3 sAx = abs(wUp.x) < 0.9 ? normalize(cross(wUp, vec3(1.0, 0.0, 0.0))) : vec3(0.0, 0.0, 1.0);
    vec3 tAx = cross(sAx, wUp);
    vec3 P = vWetPos * ${sc};
    float ph = dot(P, wUp);
    vec2 topUv = vec2(dot(P, sAx), dot(P, tAx));
    vec3 bw = abs(vec3(dot(wN, tAx), upF, dot(wN, sAx)));
    bw = bw * bw * bw * bw;
    bw /= max(bw.x + bw.y + bw.z, 1e-4);`;

  let fragBodyA: string;
  let fragBodyB: string;
  let fragBodyC = '';
  if (rain) {
    const filmBody = opts.film !== false
      ? `// Soaked paint / polymer / wood goes darker and DEEPER in colour (water
         // fills the micro-pores, so less light scatters back white); metal less.
         float fsPorous = 1.0 - metalnessFactor * 0.6;
         float fsL = dot(diffuseColor.rgb, vec3(0.2126, 0.7152, 0.0722));
         diffuseColor.rgb = max(mix(vec3(fsL), diffuseColor.rgb, 1.0 + 0.3 * fsWetAmt * fsPorous), 0.0)
           * (1.0 - fsWetAmt * 0.4 * fsPorous);
         roughnessFactor = mix(roughnessFactor, max(0.06, roughnessFactor * 0.38), fsWetAmt);`
      : '';
    fragBodyA = `
  vec3 fsWetOff = vec3(0.0);
  float fsWetAmt = 0.0;
  if (uWet > 0.002) {
    ${frame}
    // Undersides stay drier than faces turned to the sky.
    fsWetAmt = uWet * mix(0.45, 1.0, smoothstep(-0.7, 0.25, upF));
    vec4 bTop = texture2D(tWetDrops, topUv);
    float beadM = bTop.b * bw.y * step(0.0, upF);
    vec2 beadN = (bTop.rg * 2.0 - 1.0) * beadM;
    // Running water down the sides while rain falls (scrolls with gravity).
    float stA = texture2D(tWetDrops, vec2(dot(P, sAx) * 1.3, ph * 0.32 + uWetTime * 0.42)).a;
    float stB = texture2D(tWetDrops, vec2(dot(P, tAx) * 1.3 + 0.37, ph * 0.32 + uWetTime * 0.42)).a;
    float streakM = min(1.0, (stA * bw.x + stB * bw.z) * uRainFall * 1.5);
    fsWetOff = (sAx * beadN.x + tAx * beadN.y) * 0.9;
    ${filmBody}
    roughnessFactor = mix(roughnessFactor, 0.035, clamp(beadM + streakM, 0.0, 1.0) * fsWetAmt);
    // A bead is a lens: it darkens what lies under it; a rivulet a little too.
    diffuseColor.rgb *= 1.0 - (beadM * 0.3 + streakM * 0.18) * fsWetAmt;
  }
`;
    fragBodyB = `
  if (fsWetAmt > 0.0) normal = normalize(normal + ${toView} * fsWetAmt);
`;
  } else {
    fragBodyA = `
  float fsCoatFlat = 0.0;
  vec3 fsCoatGlow = vec3(0.0);
  float fsCoatRim = 0.0;
  if (uWet > 0.002) {
    ${frame}
    vec3 fsWind = ${windExpr};
    float windF = max(dot(wN, -fsWind), 0.0);
    vec4 cn = texture2D(tCoatNoise, topUv) * bw.y
      + texture2D(tCoatNoise, vec2(dot(P, sAx), ph)) * bw.x
      + texture2D(tCoatNoise, vec2(dot(P, tAx), ph)) * bw.z;
    ${COAT_BODY[_kind as Exclude<StormKind, 'rain'>]}
  }
`;
    // A deep coat buries the plating's fine normal detail (snow is smooth).
    fragBodyB = `
  if (fsCoatFlat > 0.0) normal = normalize(mix(normal, nonPerturbedNormal, fsCoatFlat));
`;
    fragBodyC = _kind === 'wisps'
      ? `
  totalEmissiveRadiance += fsCoatGlow;
  if (fsCoatRim > 0.0) {
    float rim = pow(1.0 - clamp(dot(normal, normalize(vViewPosition)), 0.0, 1.0), 3.0);
    totalEmissiveRadiance += vec3(0.55, 0.38, 0.95) * rim * fsCoatRim * (0.55 + 0.45 * sin(uWetTime * 1.3 + vWetPos.y * 0.8)) * 1.5;
  }
`
      : `
  totalEmissiveRadiance += fsCoatGlow;
`;
  }
  let frag = fragHead + shader.fragmentShader
    .replace('#include <metalnessmap_fragment>', `#include <metalnessmap_fragment>\n${fragBodyA}`)
    .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>\n${fragBodyB}`);
  if (fragBodyC) {
    frag = frag.replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>\n${fragBodyC}`);
  }
  shader.fragmentShader = frag;
}
