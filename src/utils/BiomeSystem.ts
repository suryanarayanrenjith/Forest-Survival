import * as THREE from 'three';
import { BAKED_NOISE_GLSL, getNoiseGradientTexture, getNoiseTexture } from './NoiseTextures';
import { injectWeatherCoat, coatKey } from './WeatherCoat';
import { coniferLayer, foliageClump, mound, organicRock, organicTrunk } from './PropGeometry';
import type { TerrainObject } from '../types/game';

export type BiomeType = 'forest' | 'volcanic' | 'tundra' | 'desert' | 'swamp' | 'military' | 'ruins' | 'twilight';

// ─────────────────────────────────────────────────────────────────────────────
// PROCEDURAL PROP SURFACE DETAIL (shared shader injection)
//
// The world props (rocks, trunks, boulders, snow, logs, foliage masses) are
// flat-shaded solid-colour meshes — the deliberate low-poly silhouette, but the
// fills read as plasticky and uniform up close. This injects a SUBTLE, purely
// ALBEDO-domain weathering pass (macro tonal blotches + cavity darkening + fine
// micro-grit) so every solid surface gains material "tooth" and grounded depth
// while the palette, silhouettes and shadows stay identical (no vertex
// changes → the instanced depth/shadow material is untouched). A derivative
// bump (PROP_DETAIL_NORMAL_BODY) turns the same height field into lit relief.
//
// It is keyed to WORLD space (so detail doesn't swim as instances stream) and
// fwidth-antialiased + distance-faded so it never shimmers and costs nothing in
// the far field. Two shared static uniforms drive strength/frequency, so EVERY
// pooled material references the same holders — zero per-material/per-frame cost,
// pooling preserved. Strength is 0 on the Low preset (injection skipped).
//
// `vPropWP` is built from `transformed` BEFORE three's instancing multiply, so
// it is recomputed here as modelMatrix·instanceMatrix·position to land in world
// space for both instanced batches and the rare standalone fallback mesh.
// ─────────────────────────────────────────────────────────────────────────────
const PROP_DETAIL_VERT_HEAD = 'varying vec3 vPropWP;\n';
const PROP_DETAIL_VERT_BODY = /* glsl */ `
  #ifdef USE_INSTANCING
    vPropWP = ( modelMatrix * instanceMatrix * vec4( transformed, 1.0 ) ).xyz;
  #else
    vPropWP = ( modelMatrix * vec4( transformed, 1.0 ) ).xyz;
  #endif
`;
const PROP_DETAIL_FRAG_HEAD = /* glsl */ `
  varying vec3 vPropWP;
  uniform float uPropDetailStr;
  uniform float uPropDetailFreq;
  uniform float uPropWet;
  // Baked noise (NoiseTextures.ts) — one fetch instead of a 3-octave
  // procedural fBm; same statistics, a fraction of the fragment cost.
  ${BAKED_NOISE_GLSL}
  float pdNoise( vec2 p ) { return bnNoise( p ); }
  float pdFbm( vec2 p ) { return bnFbmG( p ); }
`;
const PROP_DETAIL_FRAG_BODY = /* glsl */ `
  // Relief height (metres) for the bump pass that runs once the normal exists
  // (PROP_DETAIL_NORMAL_BODY). Declared outside the block so it survives it.
  float pdH = 0.0;
  {
    vec3 pdBase = diffuseColor.rgb;
    vec2 pdWP = vPropWP.xz;
    // Fold Y into a 2D coord so vertical faces (trunks / boulder sides) get
    // variation too without paying for full triplanar sampling.
    vec2 pdWPv = vec2( vPropWP.x + vPropWP.y, vPropWP.z + vPropWP.y );
    float pdNear = 1.0 - smoothstep( 40.0, 130.0, length( vViewPosition ) );
    vec2 pdFw = fwidth( pdWPv );
    float pdAA = 1.0 - smoothstep( 0.5, 2.2, max( pdFw.x, pdFw.y ) * uPropDetailFreq );
    float pdMicro = pdNear * pdAA;
    // Macro weathering — broad tonal blotches break the flat fill. Slightly
    // wider swing than the first pass so mid-distance props keep visible
    // material variation instead of flattening back to a single fill.
    float pdMacro = pdFbm( pdWP * 0.25 * uPropDetailFreq + 7.0 );
    diffuseColor.rgb *= mix( 0.88, 1.11, pdMacro );
    // Cavity AO — gently darken creases for grounded depth (floored so dark
    // biomes never muddy).
    float pdCav = pdFbm( pdWPv * 0.7 * uPropDetailFreq + 19.0 );
    diffuseColor.rgb *= 0.9 + 0.1 * smoothstep( 0.2, 0.85, pdCav );
    // Micro grit — fine grain, antialiased so it resolves flat in the distance.
    float pdGrit = pdNoise( pdWPv * 3.1 * uPropDetailFreq );
    diffuseColor.rgb *= 1.0 + ( pdGrit - 0.5 ) * 0.15 * pdMicro;
    // Relief: hand-sized knobs + the cavity field + fine grit, as a height
    // field — creases sit IN the cavities so light and albedo agree. Faded with
    // distance (derivatives alias in the far field) and by the tier strength.
    float pdRel = bnFbmA( pdWPv * 1.7 * uPropDetailFreq + 4.0 );
    pdH = ( ( pdRel - 0.5 ) * 0.16 + ( pdCav - 0.5 ) * 0.18 + ( pdGrit - 0.5 ) * 0.035 * pdMicro )
        * uPropDetailStr * ( 1.0 - smoothstep( 25.0, 90.0, length( vViewPosition ) ) );
    // GROUND-CONTACT OCCLUSION — darken the band where the prop meets the
    // terrain (world y 0 → ~1.3m) so every trunk/rock/wall reads as SEATED in
    // the ground with a soft contact shadow instead of pasted onto it. This is
    // the single strongest "grounded AAA prop" cue and costs one smoothstep —
    // no noise taps, no lighting-path changes. Glowing/emissive materials are
    // already exempt from this whole pass (they skip the injection).
    float pdContact = smoothstep( 0.1, 1.3, vPropWP.y );
    diffuseColor.rgb *= 0.8 + 0.2 * pdContact;
    // Tier strength blends the whole weathering pass in (0 = original colour).
    diffuseColor.rgb = mix( pdBase, diffuseColor.rgb, uPropDetailStr );
    // Rain-soaked: wet bark / stone darkens (the gloss is in roughness below).
    diffuseColor.rgb *= 1.0 - uPropWet * 0.26;
  }
`;

// Bump from the relief height field via screen-space derivatives (Mikkelsen's
// surface-gradient method, unnormalised so the relief keeps its world scale at
// any distance). No tangents, no UVs, no texture — every pooled prop gets real
// light-catching stone grain, bark knots and concrete pitting for ~10 ALU.
const PROP_DETAIL_NORMAL_BODY = /* glsl */ `
  {
    vec3 pdSx = dFdx( -vViewPosition );
    vec3 pdSy = dFdy( -vViewPosition );
    vec3 pdR1 = cross( pdSy, normal );
    vec3 pdR2 = cross( normal, pdSx );
    float pdDet = dot( pdSx, pdR1 ) * faceDirection;
    vec3 pdGrad = sign( pdDet ) * ( dFdx( pdH ) * pdR1 + dFdy( pdH ) * pdR2 );
    normal = normalize( abs( pdDet ) * normal - pdGrad );
  }
`;

// ─────────────────────────────────────────────────────────────────────────────
// DYNAMIC AMBIENCE SHADER PASS (High/Ultra only)
//
// Two OPTIONAL per-material effects layered on top of the prop-detail pass,
// composed into the SAME single onBeforeCompile so pooling / instancing is
// untouched (materials stay plain MeshStandardMaterials → TerrainInstancer
// still batches them):
//
//   • WIND SWAY  — vertex-domain displacement that bends foliage in a living
//     breeze: forest canopies roll, frozen pines shiver, swamp moss dangles,
//     twilight branches claw at the sky. The phase is derived from each
//     instance's world XZ origin, so every tree sways to its own rhythm while
//     stacked parts (canopy layers, snow caps) share one coherent motion. A
//     shared `uWindStrength` uniform is driven by the live weather front each
//     frame — a rolling storm visibly thrashes the vegetation. Displacement is
//     colour-pass only (the depth/shadow program is untouched); amplitudes are
//     small enough that static shadows never read as wrong.
//
//   • GLOW PULSE — fragment-domain emissive breathing for every light-emitting
//     prop: magma veins throb, embers flicker, swamp fungi and toxin pools
//     bloom, twilight wisps and runes breathe. The phase field is keyed to
//     world position, so large emitters (lava pools) get slow travelling waves
//     of light instead of a uniform blink.
//
// Both effects bake their tuning constants into the generated GLSL (no
// per-material uniforms) and share exactly TWO uniform holders — the wind
// clock and the gust strength — so the per-frame cost is two float writes.
// Gated OFF below High (detailLevel < 1.0): low tiers compile the exact same
// programs as before this pass existed.
//
// NOTE: materials with different baked constants generate DIFFERENT programs
// from the same onBeforeCompile source, so each dynamic material sets an
// explicit customProgramCacheKey — without it three.js would hash the shared
// closure source and collide two configs onto one program.
// ─────────────────────────────────────────────────────────────────────────────
interface WindConfig {
  /** Lateral sway amplitude at full mask, in prop-local units (≈ metres). */
  amp: number;
  /** Local-Y band the sway mask ramps across (0 at y0 → full at y1). */
  y0: number;
  y1: number;
  /** Base oscillation speed (rad/s of the primary gust sine). */
  speed: number;
  /** Optional vertical bob amplitude (floating wisps / orbs). */
  bob?: number;
}
interface PulseConfig {
  /** Breathing speed (rad/s). */
  speed: number;
  /** Swing depth: emissive scales across [1-depth .. 1+depth]. */
  depth: number;
}
/** Canopy shading (Medium+): a crown-occlusion gradient along the part's
 *  local height plus backlit sun translucency. */
interface FoliageConfig {
  /** Local-Y band the crown gradient spans (0 = shaded underside → 1 = tip). */
  y0: number;
  y1: number;
  /** Strength of the light transmitted through backlit leaves. */
  translucency: number;
}
interface DynamicFx {
  wind?: WindConfig;
  pulse?: PulseConfig;
  foliage?: FoliageConfig;
}

/** GLSL float literal. */
const gf = (n: number) => n.toFixed(4);

function windVertBody(w: WindConfig): string {
  return /* glsl */ `
  {
    #ifdef USE_INSTANCING
      vec3 dynWO = ( modelMatrix * instanceMatrix * vec4( 0.0, 0.0, 0.0, 1.0 ) ).xyz;
    #else
      vec3 dynWO = modelMatrix[3].xyz;
    #endif
    // Phase from the instance's world XZ only (never Y) — parts stacked on one
    // trunk share a phase, so a whole tree sways as a single connected body.
    float dynPh = dynWO.x * 0.37 + dynWO.z * 0.29;
    float dynMask = smoothstep( ${gf(w.y0)}, ${gf(w.y1)}, transformed.y ) * uWindStrength;
    float dynG = sin( uWindTime * ${gf(w.speed)} + dynPh )
               + 0.55 * sin( uWindTime * ${gf(w.speed * 1.86)} + dynPh * 1.7 );
    transformed.x += dynG * ${gf(w.amp)} * dynMask;
    transformed.z += cos( uWindTime * ${gf(w.speed * 0.77)} + dynPh * 1.3 ) * ${gf(w.amp * 0.62)} * dynMask;
    ${w.bob ? `transformed.y += sin( uWindTime * ${gf(w.speed * 1.31)} + dynPh * 2.1 ) * ${gf(w.bob)} * uWindStrength;` : ''}
  }
`;
}

function pulseFragBody(p: PulseConfig): string {
  return /* glsl */ `
  {
    float dynPPh = vPropWP.x * 0.9 + vPropWP.z * 0.8 + vPropWP.y * 0.5;
    float dynPw = 0.5 + 0.5 * sin( uWindTime * ${gf(p.speed)} + dynPPh );
    dynPw *= dynPw;
    totalEmissiveRadiance *= ${gf(1 - p.depth)} + ${gf(p.depth * 2)} * dynPw;
  }
`;
}

function foliageVertBody(f: FoliageConfig): string {
  return `
  vFoliageH = smoothstep( ${gf(f.y0)}, ${gf(f.y1)}, transformed.y );
`;
}

const FOLIAGE_COLOR_BODY = /* glsl */ `
  // Crown occlusion: the underside and inner layers of every canopy part sit
  // in their own shade, the tips catch the sky — stacked low-poly tiers read
  // as modelled volumes instead of flat-lit cones.
  diffuseColor.rgb *= mix( 0.5, 1.1, vFoliageH );
`;

function foliageLightBody(f: FoliageConfig): string {
  return /* glsl */ `
  {
    // Backlit translucency: sunlight transmitted through leaves when the sun
    // sits behind the canopy from the viewer — the glowing-edge canopy of
    // real forests. Self-shadowed back faces keep a floor of the effect.
    vec3 fSun = normalize( ( viewMatrix * vec4( uFoliageSunDir, 0.0 ) ).xyz );
    float fBack = pow( saturate( dot( -geometryViewDir, fSun ) ), 4.0 );
    float fThin = 0.45 + 0.55 * saturate( -dot( geometryNormal, fSun ) );
    #ifdef FS_SUN_SHADOW
    float fVis = mix( 0.3, 1.0, fsSunShadow );
    #else
    float fVis = 1.0;
    #endif
    reflectedLight.directDiffuse += uFoliageSunColor * diffuseColor.rgb * fBack * fThin * fVis * ${gf(f.translucency)} * ( 0.4 + 0.6 * vFoliageH );
  }
`;
}

interface BiomeConfig {
  groundColor: number;
  groundEmissive: number;
  groundRoughness: number;
  groundMetalness: number;
  treeDensity: number;
  rockDensity: number;
  bushDensity: number;
  vegetationColors: {
    tree: number[];
    bush: number[];
  };
}

// ─────────────────────────────────────────────────────────────────────────────
// Shared resource pools.
//
// The old BiomeSystem allocated a fresh `MeshStandardMaterial` and matching
// `BufferGeometry` for every single tree / rock / bush in every chunk. With a
// 3x3 chunk load radius and a forest biome (~40 trees, ~35 bushes, ~15 rocks
// per chunk × 4-5 sub-meshes each), the world easily creates 1500+ unique
// materials and 1500+ unique geometries — burning RAM, hammering the shader
// cache and shredding draw-call sort coherence.
//
// We deduplicate aggressively: any material with the same options reuses one
// instance, and any geometry built from the same constructor + args reuses
// one instance. Per-object visual variety still comes through via mesh
// transforms (scale, rotation, position) which are free.
//
// All pools live on the BiomeSystem instance so they're released for GC when
// the game scene tears down, no leaks between runs.
// ─────────────────────────────────────────────────────────────────────────────

type StdMatOpts = THREE.MeshStandardMaterialParameters;

function hashStdMatOpts(o: StdMatOpts): string {
  return [
    'std',
    o.color ?? 0,
    o.emissive ?? 0,
    o.emissiveIntensity ?? 0,
    o.roughness ?? 1,
    o.metalness ?? 0,
    o.flatShading ? 1 : 0,
    o.vertexColors ? 1 : 0,
    o.transparent ? 1 : 0,
    o.opacity ?? 1,
    o.side ?? 0,
  ].join(':');
}

/**
 * AAA MATERIAL GRADING — a physically plausible surface response for every
 * prop that goes through the pool.
 *
 *  • "Readability" self-emission (emissive ≈ the albedo at ≤ 0.3 intensity)
 *    lit every bark, rock and leaf surface from the inside, putting a grey
 *    floor under every shadow in the world. It is cut to 30%. Genuine emitters
 *    (lava, embers, fungi, runes, wisps — all above 0.3) are untouched.
 *  • Opaque dielectrics get a 0.7 roughness floor: glossy foliage, bark and
 *    rock mirrored the sky into pale plastic highlights (the white-tipped
 *    canopy cones). Metals, glass, ice and water keep their authored gloss.
 */
function gradeMaterial(o: StdMatOpts): StdMatOpts {
  const emissiveI = o.emissive !== undefined ? (o.emissiveIntensity ?? 1) : 0;
  const glowing = emissiveI > 0.3;
  const opaque = !o.transparent && (o.opacity ?? 1) >= 0.99;
  const dielectric = (o.metalness ?? 0) < 0.3;
  const out: StdMatOpts = { ...o };
  if (!glowing && o.emissive !== undefined) out.emissiveIntensity = emissiveI * 0.3;
  if (opaque && dielectric && !glowing) out.roughness = Math.max(o.roughness ?? 1, 0.7);
  return out;
}

export class BiomeSystem {
  private biomeConfigs: Map<BiomeType, BiomeConfig>;

  private matPool = new Map<string, THREE.Material>();
  private geoPool = new Map<string, THREE.BufferGeometry>();

  // Shared static uniforms for the procedural prop-detail shader. One pair of
  // holders referenced by every detailed material → no per-material state.
  private propDetailUniforms = {
    uPropDetailStr: { value: 0 },
    uPropDetailFreq: { value: 1.0 },
    uPropWet: { value: 0 },
  };

  // Live gust multiplier for the dynamic wind pass (1 = calm baseline). One
  // shared holder referenced by every swaying material AND the grass — driven
  // per-frame from the weather front via updateWind(). The wind CLOCK is the
  // existing grassTime holder, so foliage and grass move to one shared breeze.
  private windStrength = { value: 1.0 };
  // True on High/Ultra (terrainDetail 1.0) — gates the wind-sway + glow-pulse
  // shader work entirely so Medium and below compile the exact pre-pass
  // programs and pay zero extra vertex/fragment cost.
  private dynamicFxOn = false;
  // True on Medium+ (terrainDetail >= 0.82): canopy crown gradient + backlit
  // translucency. Low tiers compile the plain programs.
  private foliageOn = false;
  // Shared sun holders for the foliage translucency (written once per frame).
  private foliageSunDir = { value: new THREE.Vector3(0, 1, 0) };
  private foliageSunColor = { value: new THREE.Color(1, 1, 1) };

  /** Reuse a MeshStandardMaterial with the given options, or create + cache it.
   *  `dyn` optionally layers the High/Ultra-only wind-sway / glow-pulse pass —
   *  ignored on lower tiers so the pooled material stays byte-identical. */
  private mat(rawOpts: StdMatOpts, dyn?: DynamicFx): THREE.MeshStandardMaterial {
    const opts = gradeMaterial(rawOpts);
    const fx = this.dynamicFxOn ? dyn : undefined;
    const foliage = this.foliageOn ? dyn?.foliage : undefined;
    const fxKey = (fx
      ? `|w:${fx.wind ? [fx.wind.amp, fx.wind.y0, fx.wind.y1, fx.wind.speed, fx.wind.bob ?? 0].join(',') : '-'}` +
        `|p:${fx.pulse ? [fx.pulse.speed, fx.pulse.depth].join(',') : '-'}`
      : '') + (foliage ? `|f:${[foliage.y0, foliage.y1, foliage.translucency].join(',')}` : '');
    const key = hashStdMatOpts(opts) + fxKey;
    const cached = this.matPool.get(key);
    if (cached) return cached as THREE.MeshStandardMaterial;
    const fresh = new THREE.MeshStandardMaterial(opts);
    // Enrich SOLID surfaces (rock/bark/snow/log/foliage mass) with subtle
    // procedural weathering. Skip glows / transparent / strongly-emissive mats
    // (lava veins, crystals, embers, ice, water) where grain would read wrong.
    const wantDetail =
      this.propDetailUniforms.uPropDetailStr.value > 0 &&
      !opts.transparent &&
      (opts.opacity ?? 1) >= 0.99 &&
      (opts.emissiveIntensity ?? 0) <= 0.3;
    if (wantDetail || fx?.wind || fx?.pulse || foliage) {
      this.applyDynamicShader(fresh, wantDetail, fx?.wind, fx?.pulse, foliage);
    }
    this.matPool.set(key, fresh);
    return fresh;
  }

  /** Compose the weathering / wind-sway / glow-pulse passes into ONE
   *  onBeforeCompile (a material can only hold one, and props can need any
   *  combination — e.g. twilight bark takes weathering AND branch sway). */
  private applyDynamicShader(
    mat: THREE.MeshStandardMaterial,
    detail: boolean,
    wind?: WindConfig,
    pulse?: PulseConfig,
    foliage?: FoliageConfig,
  ): void {
    // The pulse phase field reads the world-position varying the detail pass
    // introduced, so emit that plumbing for either consumer.
    const needWP = detail || !!pulse;
    mat.onBeforeCompile = (shader) => {
      if (detail) {
        shader.uniforms.uPropDetailStr = this.propDetailUniforms.uPropDetailStr;
        shader.uniforms.uPropDetailFreq = this.propDetailUniforms.uPropDetailFreq;
        shader.uniforms.uPropWet = this.propDetailUniforms.uPropWet;
        shader.uniforms.uBakedNoise = { value: getNoiseTexture() };
        shader.uniforms.uBakedNoiseGrad = { value: getNoiseGradientTexture() };
      }
      if (wind || pulse) shader.uniforms.uWindTime = this.grassTime;
      if (wind) shader.uniforms.uWindStrength = this.windStrength;
      if (foliage) {
        shader.uniforms.uFoliageSunDir = this.foliageSunDir;
        shader.uniforms.uFoliageSunColor = this.foliageSunColor;
      }

      let vertHead = '';
      if (needWP) vertHead += PROP_DETAIL_VERT_HEAD;
      if (wind || pulse) vertHead += 'uniform float uWindTime;\n';
      if (wind) vertHead += 'uniform float uWindStrength;\n';
      if (foliage) vertHead += 'varying float vFoliageH;\n';
      // ORDER MATTERS: vPropWP + the crown height are captured BEFORE the wind
      // displacement so the weathering noise, pulse field and canopy gradient
      // stay pinned to the surface instead of swimming as the geometry sways.
      let vertBody = '';
      if (needWP) vertBody += PROP_DETAIL_VERT_BODY;
      if (foliage) vertBody += foliageVertBody(foliage);
      if (wind) vertBody += windVertBody(wind);
      shader.vertexShader = vertHead + shader.vertexShader.replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>\n${vertBody}`,
      );

      let fragHead = '';
      if (detail) fragHead += PROP_DETAIL_FRAG_HEAD;
      else if (pulse) fragHead += 'varying vec3 vPropWP;\n';
      if (pulse) fragHead += 'uniform float uWindTime;\n';
      if (foliage) fragHead += 'varying float vFoliageH;\nuniform vec3 uFoliageSunDir;\nuniform vec3 uFoliageSunColor;\n';
      let frag = shader.fragmentShader;
      if (detail) {
        frag = frag.replace(
          '#include <color_fragment>',
          `#include <color_fragment>\n${PROP_DETAIL_FRAG_BODY}`,
        );
        // Wet surfaces turn glossy in the rain.
        frag = frag.replace(
          '#include <roughnessmap_fragment>',
          '#include <roughnessmap_fragment>\n  roughnessFactor *= 1.0 - uPropWet * 0.5;',
        );
        frag = frag.replace(
          '#include <normal_fragment_maps>',
          `#include <normal_fragment_maps>\n${PROP_DETAIL_NORMAL_BODY}`,
        );
      }
      if (foliage) {
        frag = frag.replace(
          '#include <color_fragment>',
          `#include <color_fragment>\n${FOLIAGE_COLOR_BODY}`,
        );
        frag = frag.replace(
          '#include <lights_fragment_end>',
          `#include <lights_fragment_end>\n${foliageLightBody(foliage)}`,
        );
      }
      if (pulse) {
        frag = frag.replace(
          '#include <emissivemap_fragment>',
          `#include <emissivemap_fragment>\n${pulseFragBody(pulse)}`,
        );
      }
      shader.fragmentShader = fragHead + frag;
      // The weather coat on bark and stone (Medium+): rain beads + running
      // streaks (the soak darkening / gloss is already uPropWet's job above,
      // so the rain film is off), or dust / snow caps / ash / spores / wisps.
      if (detail) injectWeatherCoat(shader, { space: 'world', film: false });
    };
    // Distinct baked constants ⇒ distinct generated GLSL from one shared
    // closure source — key the program cache on the actual config (NOT the
    // material colour) so same-config materials still share one program.
    const progKey =
      `biomeDyn|d${detail ? 1 : 0}` +
      `|w${wind ? [wind.amp, wind.y0, wind.y1, wind.speed, wind.bob ?? 0].join(',') : '-'}` +
      `|p${pulse ? [pulse.speed, pulse.depth].join(',') : '-'}` +
      `|f${foliage ? [foliage.y0, foliage.y1, foliage.translucency].join(',') : '-'}`;
    mat.customProgramCacheKey = () => progKey + (detail ? coatKey() : '');
  }

  /**
   * Reuse a geometry built by `factory`, or create + cache it.
   * `key` identifies the exact geometry — same key always yields the same
   * instance, so per-object scaling must be done on the mesh, not the geo.
   */
  private geo<T extends THREE.BufferGeometry>(key: string, factory: () => T): T {
    const cached = this.geoPool.get(key);
    if (cached) return cached as T;
    const fresh = factory();
    this.geoPool.set(key, fresh);
    return fresh;
  }

  // Heights/radii are 1 by default; meshes scale to the desired size.
  private unitCyl(rTop: number, rBot: number, radial: number, key: string): THREE.CylinderGeometry {
    return this.geo(`cyl:${key}`, () => new THREE.CylinderGeometry(rTop, rBot, 1, radial)) as THREE.CylinderGeometry;
  }
  private unitCone(radius: number, radial: number, key: string): THREE.ConeGeometry {
    return this.geo(`cone:${key}`, () => new THREE.ConeGeometry(radius, 1, radial)) as THREE.ConeGeometry;
  }
  private unitBox(key: string): THREE.BoxGeometry {
    return this.geo(`box:${key}`, () => new THREE.BoxGeometry(1, 1, 1)) as THREE.BoxGeometry;
  }
  private unitSphere(radial: number, segs: number, key: string): THREE.SphereGeometry {
    return this.geo(`sph:${key}`, () => new THREE.SphereGeometry(1, radial, segs)) as THREE.SphereGeometry;
  }
  private unitDodec(detail: number): THREE.DodecahedronGeometry {
    return this.geo(`dodec:${detail}`, () => new THREE.DodecahedronGeometry(1, detail)) as THREE.DodecahedronGeometry;
  }
  private unitOcta(detail: number): THREE.OctahedronGeometry {
    return this.geo(`octa:${detail}`, () => new THREE.OctahedronGeometry(1, detail)) as THREE.OctahedronGeometry;
  }
  private unitIco(detail: number): THREE.IcosahedronGeometry {
    return this.geo(`ico:${detail}`, () => new THREE.IcosahedronGeometry(1, detail)) as THREE.IcosahedronGeometry;
  }
  private unitTet(detail: number): THREE.TetrahedronGeometry {
    return this.geo(`tet:${detail}`, () => new THREE.TetrahedronGeometry(1, detail)) as THREE.TetrahedronGeometry;
  }
  private circle(radius: number, segs: number): THREE.CircleGeometry {
    return this.geo(`circ:${radius}:${segs}`, () => new THREE.CircleGeometry(radius, segs)) as THREE.CircleGeometry;
  }
  private torus(r: number, t: number, ts: number, rs: number): THREE.TorusGeometry {
    return this.geo(`torus:${r}:${t}:${ts}:${rs}`, () => new THREE.TorusGeometry(r, t, ts, rs)) as THREE.TorusGeometry;
  }

  // Per-biome grass tint + density (0 = none). Shared geometry + per-biome
  // materials keep thousands of instanced blades cheap to render.
  private grassConfigs: Record<BiomeType, { color: number; density: number }> = {
    forest:   { color: 0x3a6e2c, density: 1.0 },
    volcanic: { color: 0x3a2218, density: 0.12 },
    tundra:   { color: 0x9ab0a8, density: 0 },     // snow & ice — no grass grows here
    desert:   { color: 0xc2a866, density: 0.22 },
    swamp:    { color: 0x4c6a32, density: 0.95 },
    military: { color: 0x5e6e3e, density: 0.5 },
    ruins:    { color: 0x52823a, density: 0.66 },
    // Twilight vale — sparse dusk grass with deep purple-blue tint.
    twilight: { color: 0x3a2a55, density: 0.55 },
  };
  private grassGeo: THREE.BufferGeometry | null = null;
  private grassMaterials: Map<BiomeType, THREE.MeshStandardMaterial> = new Map();
  // Shared time uniform driving the grass wind sway (updated each frame)
  private grassTime = { value: 0 };
  // The breeze's heading (unit XZ): gust bands roll across the lawn along it,
  // and the LeafSystem drifts leaves the same way. Veers slowly.
  private windDir = { value: new THREE.Vector2(0.8, 0.6) };
  // Bodies pressing the grass flat: xy = XZ position, z = radius, w = strength.
  // Slot 0 = the player now, 1-3 = the player's recent trail (blades spring
  // back as it fades), 4-7 = the nearest robots.
  private grassTrample = { value: Array.from({ length: 8 }, () => new THREE.Vector4(0, 0, 1, 0)) };
  private grassCam = { value: new THREE.Vector3() };
  // Tufts shrink to nothing between these camera distances, so chunk
  // streaming never pops a field in and far blades never shimmer.
  private grassFade = { value: new THREE.Vector2(70, 95) };
  private trail: Array<{ x: number; z: number; age: number }> = [];
  private trailTimer = 0;

  // True on Medium+ terrainDetail — gates the EXTRA prop dressing parts (root
  // flares, moss caps, sand skirts). They're built from POOLED geometries +
  // materials, so the instancer folds them into existing batches (more
  // instances, zero new draw calls) — but the low tiers still skip the scatter
  // CPU + vertex cost entirely.
  private richProps = false;

  // ── Organic prop geometry (PropGeometry.ts) ──────────────────────────────
  // Trees, rocks, brush and drifts are built from deterministic organic shapes
  // instead of raw primitives. Each kind exists as a handful of pooled
  // VARIANTS (per-prop choice = seeded Math.random, so MP clients agree), and
  // the tessellation follows the graphics tier: 2 = High/Ultra, 1 = Medium,
  // 0 = Low and below (close to the old primitive triangle counts).
  private geoTier = 2;
  private static readonly ROCK_VARIANTS = 4;
  private static readonly UP = new THREE.Vector3(0, 1, 0);
  private static readonly _dir = new THREE.Vector3();

  /** Chiselled rock, foot at y = -0.4, horizontal radius 1. Size class sets
   *  the tessellation: 'block' (stacked strata, rubble, pebbles — 80 tris),
   *  'rock' (320 on Medium+), 'boulder' (1280 on Medium+). */
  private rockGeo(variant: number, size: 'block' | 'rock' | 'boulder' = 'rock'): THREE.BufferGeometry {
    const v = variant % BiomeSystem.ROCK_VARIANTS;
    const hi = this.geoTier >= 1;
    const detail = size === 'block' ? 1 : size === 'boulder' ? (hi ? 3 : 2) : (hi ? 2 : 1);
    return this.geo(`orock:${v}:${detail}`, () => organicRock(v, detail, true));
  }
  /** Conifer branch skirt with its radius BAKED in (so wind amplitudes stay
   *  in metres) — apex +0.5, drooping rim ≈ -0.5..-0.7, scale Y for height. */
  private coniferGeo(variant: number, radius: number, key: string): THREE.BufferGeometry {
    const radial = this.geoTier >= 2 ? 12 : this.geoTier === 1 ? 10 : 8;
    return this.geo(`conifer:${key}:${radial}`, () => coniferLayer(variant, radial).scale(radius, 1, radius));
  }
  /** Lobed foliage clump fitted to a unit sphere — 6-8 low-poly lobes
   *  (~140 tris) on every tier: bushes + crowns number in the thousands, so
   *  the silhouette comes from the lobe count, never the tessellation. */
  private clumpGeo(variant: number): THREE.BufferGeometry {
    return this.geo(`clump:${variant}`, () => foliageClump(variant, 0));
  }
  /** Wind-shaped heap, unit radius, base at y = 0. */
  private moundGeo(variant: number): THREE.BufferGeometry {
    return this.geo(`mound:${variant}`, () => mound(variant));
  }
  /** Bent, bulging, root-flared bark column (height 1, like unitCyl). */
  private trunkGeo(rTop: number, rBot: number, variant: number, key: string): THREE.BufferGeometry {
    const radial = this.geoTier >= 2 ? 9 : this.geoTier === 1 ? 8 : 6;
    return this.geo(`otrunk:${key}:${variant}:${radial}`, () => organicTrunk(rTop, rBot, variant, radial));
  }
  /** A pooled primitive carrying a white `color` attribute, for parts that
   *  share a vertexColors material (a vertex-coloured material on geometry
   *  WITHOUT the attribute reads (0,0,0) — solid black). */
  private vcGeo(key: string, factory: () => THREE.BufferGeometry): THREE.BufferGeometry {
    return this.geo(`vc:${key}`, () => {
      const g = factory();
      const n = g.getAttribute('position').count;
      g.setAttribute('color', new THREE.BufferAttribute(new Float32Array(n * 3).fill(1), 3));
      return g;
    });
  }

  constructor(_scene: THREE.Scene, detailLevel = 1) {
    this.biomeConfigs = new Map();
    this.initializeBiomes();
    // Tier the procedural prop-detail strength off the graphics preset's
    // terrainDetail: full on High/Ultra (1.0), eased on Medium (0.85), OFF on
    // Low (0.62) so weak hardware skips the extra fragment work entirely.
    this.propDetailUniforms.uPropDetailStr.value =
      detailLevel >= 1.0 ? 1.0 : detailLevel >= 0.82 ? 0.75 : 0.0;
    this.richProps = detailLevel >= 0.82;
    this.geoTier = detailLevel >= 1.0 ? 2 : detailLevel >= 0.82 ? 1 : 0;
    // Wind sway + emissive glow pulses are a High/Ultra-only luxury — below
    // that the props stay static and the shader programs stay unchanged.
    this.dynamicFxOn = detailLevel >= 1.0;
    this.foliageOn = detailLevel >= 0.82;
    if (detailLevel >= 1.0) this.grassFade.value.set(70, 95);
    else if (detailLevel >= 0.82) this.grassFade.value.set(55, 76);
    else this.grassFade.value.set(38, 54);
  }

  /** Rain soak on weathered props (0 dry … 1 drenched). Once per frame. */
  setPropWetness(w: number) {
    this.propDetailUniforms.uPropWet.value = w;
  }

  /** Feed the canopy translucency the live key light (once per frame). */
  setFoliageSun(direction: THREE.Vector3, color: THREE.Color, intensity: number) {
    this.foliageSunDir.value.copy(direction).normalize();
    this.foliageSunColor.value.copy(color).multiplyScalar(intensity);
  }

  /** Release every pooled resource. Called when the game scene tears down. */
  dispose() {
    this.matPool.forEach((m) => m.dispose());
    this.geoPool.forEach((g) => g.dispose());
    this.matPool.clear();
    this.geoPool.clear();
    this.grassMaterials.forEach((m) => m.dispose());
    this.grassMaterials.clear();
    if (this.grassGeo) { this.grassGeo.dispose(); this.grassGeo = null; }
  }

  /** Advance the shared wind clock + gust strength — call once per frame.
   *  `strength` (1 = calm baseline) is driven from the live weather front so a
   *  rolling storm visibly thrashes foliage and grass; below High the gust is
   *  pinned to 1 so lower tiers keep the original steady grass sway. */
  updateWind(time: number, strength = 1) {
    this.grassTime.value = time;
    this.windStrength.value = this.dynamicFxOn ? strength : 1;
    const a = 0.65 + Math.sin(time * 0.021) * 0.8 + Math.sin(time * 0.057 + 1.3) * 0.3;
    this.windDir.value.set(Math.cos(a), Math.sin(a));
  }

  /** Distance at which grass tufts have fully faded out. */
  getGrassFadeEnd(): number {
    return this.grassFade.value.y;
  }

  /** Override the grass fade band (dev A/B). */
  setGrassFade(start: number, end: number): void {
    this.grassFade.value.set(start, end);
  }

  /** Current breeze heading (unit XZ) — shared with the leaves. */
  getWindDir(): THREE.Vector2 {
    return this.windDir.value;
  }

  /**
   * Feed the grass who is standing in it (once per frame). `bodies` holds up
   * to four robots as flat x, z pairs. The player's recent footprints decay
   * over ~0.8 s, so trampled blades spring back behind them.
   */
  updateGrassContact(
    dt: number, camX: number, camY: number, camZ: number, grounded: boolean,
    bodies: Float32Array, bodyCount: number,
  ): void {
    this.grassCam.value.set(camX, camY, camZ);
    const t = this.grassTrample.value;
    t[0].set(camX, camZ, 1.6, grounded ? 1 : 0);
    this.trailTimer -= dt;
    if (this.trailTimer <= 0) {
      this.trailTimer = 0.2;
      const last = this.trail[0];
      if (grounded && (!last || Math.hypot(camX - last.x, camZ - last.z) > 0.4)) {
        // Recycle the oldest slot instead of allocating a new footprint.
        const slot = this.trail.length >= 3 ? this.trail.pop()! : { x: 0, z: 0, age: 0 };
        slot.x = camX; slot.z = camZ; slot.age = 0;
        this.trail.unshift(slot);
      }
    }
    for (let i = 0; i < 3; i++) {
      const p = this.trail[i];
      if (p) {
        p.age += dt;
        const k = Math.max(0, 1 - p.age / 0.85);
        t[1 + i].set(p.x, p.z, 1.5, k * k);
      } else t[1 + i].w = 0;
    }
    for (let i = 0; i < 4; i++) {
      if (i < bodyCount) t[4 + i].set(bodies[i * 2], bodies[i * 2 + 1], 1.9, 1);
      else t[4 + i].w = 0;
    }
  }

  /**
   * One grass TUFT: a fan of nine curved, tapered blades (3 segments each)
   * rooted in a small clump. Blades lean out and droop toward the tip, and
   * their faces turn outward round the clump, so it reads as a plant from
   * every side and from above instead of a flat card. Normals are bent
   * toward the sky (like the ground beneath), so the lawn shades softly and
   * consistently rather than flashing dark on the blades' back faces.
   * `aGrass`: x = height along the blade (0 root … 1 tip), y = blade random.
   */
  private getGrassGeometry(): THREE.BufferGeometry {
    if (this.grassGeo) return this.grassGeo;
    const BLADES = 9, SEG = 3;
    let seed = 0x9e3779b9;
    const rnd = () => {
      seed = (Math.imul(seed ^ (seed >>> 15), 0x2c1b3c6d) + 0x6d2b79f5) >>> 0;
      return seed / 4294967296;
    };
    const pos: number[] = [], nrm: number[] = [], attr: number[] = [], idx: number[] = [];
    for (let b = 0; b < BLADES; b++) {
      const th = (b / BLADES) * Math.PI * 2 + (rnd() - 0.5) * 0.7;
      const dx = Math.cos(th), dz = Math.sin(th);
      const sx = -dz, sz = dx;                       // width axis (tangent)
      const inner = b % 3 === 0;                     // a few upright core blades
      const h = inner ? 0.86 + rnd() * 0.34 : 0.58 + rnd() * 0.42;
      const lean = inner ? 0.06 + rnd() * 0.1 : 0.16 + rnd() * 0.3;
      const droop = inner ? 0.05 + rnd() * 0.1 : 0.14 + rnd() * 0.3;
      const w = 0.032 + rnd() * 0.02;
      const r0 = 0.03 + rnd() * 0.1;
      const br = rnd();
      // Normal: mostly sky, a little outward.
      let nx = dx * 0.38, ny = 1, nz = dz * 0.38;
      const nl = 1 / Math.hypot(nx, ny, nz);
      nx *= nl; ny *= nl; nz *= nl;
      const base = pos.length / 3;
      for (let k = 0; k <= SEG; k++) {
        const t = k / SEG;
        const out = r0 + (lean * t + droop * t * t) * h;
        const y = h * (t - droop * 0.35 * t * t);
        const cx = dx * out, cz = dz * out;
        if (k < SEG) {
          const hw = w * (1 - 0.72 * t);
          pos.push(cx - sx * hw, y, cz - sz * hw, cx + sx * hw, y, cz + sz * hw);
          nrm.push(nx, ny, nz, nx, ny, nz);
          attr.push(t, br, t, br);
        } else {
          pos.push(cx, y, cz);
          nrm.push(nx, ny, nz);
          attr.push(1, br);
        }
      }
      for (let k = 0; k < SEG - 1; k++) {
        const a = base + k * 2;
        idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
      }
      const a = base + (SEG - 1) * 2;
      idx.push(a, a + 1, a + 2);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(nrm, 3));
    g.setAttribute('aGrass', new THREE.Float32BufferAttribute(attr, 2));
    g.setIndex(idx);
    g.computeBoundingSphere();
    this.grassGeo = g;
    return g;
  }

  /** Per-biome grass material: wind, trampling, distance fade, root-to-tip
   *  shading and backlit translucency, all in one shared program. */
  private getGrassMaterial(biome: BiomeType): THREE.MeshStandardMaterial {
    const cached = this.grassMaterials.get(biome);
    if (cached) return cached;
    const mat = new THREE.MeshStandardMaterial({
      color: this.grassConfigs[biome].color,
      // Matte, non-metallic blades — grass shouldn't throw sharp specular
      // glints. The faint emissive only keeps it readable at night.
      roughness: 0.88,
      metalness: 0.0,
      emissive: this.grassConfigs[biome].color,
      emissiveIntensity: 0.04,
      side: THREE.DoubleSide,
    });
    mat.onBeforeCompile = (shader) => {
      shader.uniforms.uTime = this.grassTime;
      shader.uniforms.uWindStrength = this.windStrength;
      shader.uniforms.uWindDir = this.windDir;
      shader.uniforms.uTrample = this.grassTrample;
      shader.uniforms.uGrassCam = this.grassCam;
      shader.uniforms.uGrassFade = this.grassFade;
      shader.vertexShader = `attribute vec2 aGrass;
uniform float uTime;
uniform float uWindStrength;
uniform vec2 uWindDir;
uniform vec4 uTrample[8];
uniform vec3 uGrassCam;
uniform vec2 uGrassFade;
varying float vBladeH;
varying float vBladeR;
` + shader.vertexShader;
      shader.vertexShader = shader.vertexShader.replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        {
          vBladeH = aGrass.x;
          vBladeR = aGrass.y;
          // Grass meshes sit at the origin, so instance space IS world space.
          vec3 gRoot = instanceMatrix[3].xyz;
          vec3 gC0 = instanceMatrix[0].xyz, gC1 = instanceMatrix[1].xyz, gC2 = instanceMatrix[2].xyz;
          float gH = transformed.y * length(gC1);                // world height above the root
          // Gust bands roll across the field along the breeze; each blade
          // also flutters on its own.
          float gBand = sin(dot(gRoot.xz, uWindDir) * 0.09 - uTime * 1.7) * 0.5 + 0.5;
          float gBand2 = sin(dot(gRoot.xz, vec2(-uWindDir.y, uWindDir.x)) * 0.05 + uTime * 0.6) * 0.5 + 0.5;
          float gBend = (0.1 + 0.26 * gBand * gBand + 0.06 * gBand2) * (0.55 + 0.45 * uWindStrength);
          float gFl = sin(uTime * (5.5 + aGrass.y * 3.0) + aGrass.y * 37.0 + gRoot.x * 0.7 + gRoot.z * 0.5);
          vec2 gSide = vec2(-uWindDir.y, uWindDir.x);
          vec2 gD = (uWindDir * gBend + gSide * gFl * 0.035 * uWindStrength + uWindDir * gFl * 0.025) * gH * aGrass.x;
          float gDown = 0.0;
          // Trampling: blades bow away from whoever stands in them (only
          // tufts near the player can be touched — skip the loop elsewhere).
          if (distance(gRoot.xz, uGrassCam.xz) < 36.0)
          for (int i = 0; i < 8; i++) {
            vec4 tp = uTrample[i];
            if (tp.w <= 0.0) continue;
            vec2 tv = gRoot.xz - tp.xy;
            float td = length(tv);
            float tf = (1.0 - smoothstep(tp.z * 0.25, tp.z, td)) * tp.w;
            if (tf <= 0.0) continue;
            vec2 tdir = td > 1e-3 ? tv / td : uWindDir;
            gD += tdir * tf * gH * 0.85 * aGrass.x;
            gDown = max(gDown, tf);
          }
          // Keep the blade's length roughly constant as it bends.
          float gDy = -0.5 * dot(gD, gD) / max(gH, 0.05) - gDown * gH * 0.45;
          vec3 gW = vec3(gD.x, gDy, gD.y);
          // World offset → instance space (orthogonal-column inverse).
          transformed += vec3(dot(gC0, gW) / dot(gC0, gC0), dot(gC1, gW) / dot(gC1, gC1), dot(gC2, gW) / dot(gC2, gC2));
          // Distance fade: the tuft shrinks into its root.
          float gFade = 1.0 - smoothstep(uGrassFade.x, uGrassFade.y, distance(gRoot, uGrassCam));
          transformed *= gFade;
        }`,
      );
      shader.fragmentShader = `varying float vBladeH;
varying float vBladeR;
` + shader.fragmentShader;
      shader.fragmentShader = shader.fragmentShader.replace(
        '#include <color_fragment>',
        `#include <color_fragment>
        // Shaded, earthy roots → lit blades → sun-bleached tips, plus a
        // per-blade value shift so no two blades match.
        diffuseColor.rgb *= mix(0.38, 1.0, smoothstep(0.0, 0.6, vBladeH));
        diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * vec3(1.2, 1.14, 0.74), vBladeH * vBladeH * 0.5);
        diffuseColor.rgb *= 0.86 + 0.28 * vBladeR;`,
      );
      // Both faces take the sky-bent normal (no back-face flip), so a blade
      // never goes dark just because its far side faces the camera.
      shader.fragmentShader = shader.fragmentShader.replace(
        '#include <normal_fragment_begin>',
        `#include <normal_fragment_begin>
        normal = normalize( vNormal );`,
      );
      shader.fragmentShader = shader.fragmentShader.replace(
        '#include <lights_fragment_end>',
        `#include <lights_fragment_end>
        #if NUM_DIR_LIGHTS > 0
        {
          #ifdef FS_SUN_SHADOW
          float gSh = fsSunShadow;
          #else
          float gSh = 1.0;
          #endif
          // Backlit blades glow — light through the thin tips.
          float gT = saturate( dot( -geometryViewDir, directionalLights[ 0 ].direction ) );
          reflectedLight.indirectDiffuse += diffuseColor.rgb * directionalLights[ 0 ].color
            * ( gT * gT * gT ) * 0.42 * vBladeH * gSh;
        }
        #endif`,
      );
    };
    mat.customProgramCacheKey = () => 'grassTuft2';
    this.grassMaterials.set(biome, mat);
    return mat;
  }

  /**
   * Builds a chunk-sized field of instanced grass tufts. Returns a single
   * TerrainObject (one InstancedMesh = one draw call) so the existing chunk
   * culling can stream it in and out. Returns null for biomes with no grass.
   * Tufts grow in PATCHES (a few clumps together), like real ground cover.
   */
  createGrassField(
    startX: number, startZ: number, size: number, biome: BiomeType, detailMult = 1,
    /** Leave bare ground where this returns true (the story road's track). */
    skip?: (x: number, z: number) => boolean,
  ): TerrainObject | null {
    const density = this.grassConfigs[biome].density;
    if (density <= 0) return null;

    // 760 tufts per 100×100 at full density, scaled to this field's area.
    const count = Math.floor(760 * (size * size) / 10000 * density * Math.max(0.4, detailMult));
    if (count < 6) return null;

    const mesh = new THREE.InstancedMesh(this.getGrassGeometry(), this.getGrassMaterial(biome), count);
    mesh.receiveShadow = true;
    mesh.castShadow = false;
    mesh.frustumCulled = true;
    mesh.userData.kind = 'grass';

    const m = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const pos = new THREE.Vector3();
    const scl = new THREE.Vector3();
    const up = new THREE.Vector3(0, 1, 0);
    const col = new THREE.Color();
    const base = new THREE.Color(this.grassConfigs[biome].color);
    const hsl = { h: 0, s: 0, l: 0 };
    base.getHSL(hsl);
    let placed = 0;
    // Patches hold ≥3 tufts, so `count` patch attempts is never reached
    // unless `skip` rejects them — then it bounds a field that is all road.
    let patches = 0;
    while (placed < count && patches++ < count) {
      const cx = startX + Math.random() * size;
      const cz = startZ + Math.random() * size;
      const patch = 3 + Math.floor(Math.random() * 6);
      const spread = 0.8 + Math.random() * 1.6;
      // A patch shares a hue; dry patches go straw-coloured.
      const dry = Math.random() < 0.18 ? 0.35 + Math.random() * 0.4 : 0;
      if (skip && skip(cx, cz)) continue;
      for (let b = 0; b < patch && placed < count; b++) {
        const a = Math.random() * Math.PI * 2, r = Math.sqrt(Math.random()) * spread;
        pos.set(cx + Math.cos(a) * r, 0, cz + Math.sin(a) * r);
        q.setFromAxisAngle(up, Math.random() * Math.PI * 2);
        // Bigger in the patch centre, smaller round its rim.
        const s = (0.75 + Math.random() * 0.55) * (1.15 - 0.35 * (r / spread));
        scl.set(s, s * (0.8 + Math.random() * 0.55), s);
        m.compose(pos, q, scl);
        mesh.setMatrixAt(placed, m);
        col.setHSL(
          hsl.h + (Math.random() - 0.5) * 0.035 - dry * 0.06,
          THREE.MathUtils.clamp(hsl.s * (0.85 + Math.random() * 0.3) * (1 - dry * 0.45), 0, 1),
          THREE.MathUtils.clamp(hsl.l * (0.88 + Math.random() * 0.26) * (1 + dry * 0.55), 0, 1),
        );
        // instanceColor MULTIPLIES the material colour: store the ratio.
        col.setRGB(col.r / Math.max(base.r, 1e-3), col.g / Math.max(base.g, 1e-3), col.b / Math.max(base.b, 1e-3));
        mesh.setColorAt(placed, col);
        placed++;
      }
    }
    mesh.count = placed;
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;

    return {
      mesh, x: startX + size / 2, z: startZ + size / 2,
      type: 'bush', collidable: false, radius: size / 2,
    };
  }

  private initializeBiomes() {
    this.biomeConfigs.set('forest', {
      groundColor: 0x2d5a2d,
      groundEmissive: 0x1a3a1a,
      groundRoughness: 0.9,
      groundMetalness: 0.05,
      treeDensity: 0.4,
      rockDensity: 0.15,
      bushDensity: 0.35,
      vegetationColors: { tree: [0x1a7a1a, 0x0f5d0f, 0x0d4d0d, 0x246a24], bush: [0x1a6a1a, 0x156515, 0x2a7a2a] }
    });

    this.biomeConfigs.set('volcanic', {
      groundColor: 0x1a1210,
      groundEmissive: 0x2a0800,
      groundRoughness: 0.95,
      groundMetalness: 0.15,
      treeDensity: 0.12,
      rockDensity: 0.40,
      bushDensity: 0.18,
      vegetationColors: { tree: [0x1a1210, 0x2a1a10, 0x0d0908], bush: [0xff4400, 0xcc3300, 0xff6600] }
    });

    this.biomeConfigs.set('tundra', {
      groundColor: 0xd0e0f0,
      groundEmissive: 0xa0c0d0,
      groundRoughness: 0.4,
      groundMetalness: 0.3,
      treeDensity: 0.10,
      rockDensity: 0.30,
      bushDensity: 0.12,
      vegetationColors: { tree: [0x3a6a5a, 0x2a5a4a, 0x4a7a6a], bush: [0xc0d8e8, 0xb0c8d8, 0xd0e8f8] }
    });

    this.biomeConfigs.set('desert', {
      groundColor: 0xd4a574,
      groundEmissive: 0xa47544,
      groundRoughness: 0.95,
      groundMetalness: 0.0,
      treeDensity: 0.06,
      rockDensity: 0.25,
      bushDensity: 0.10,
      vegetationColors: { tree: [0xb8783c, 0xc48844, 0xa06830], bush: [0x6a5030, 0x5a4020, 0x7a6040] }
    });

    this.biomeConfigs.set('swamp', {
      groundColor: 0x2a3825,
      groundEmissive: 0x1a2818,
      groundRoughness: 0.8,
      groundMetalness: 0.15,
      treeDensity: 0.25,
      rockDensity: 0.10,
      bushDensity: 0.30,
      vegetationColors: { tree: [0x2a4a25, 0x1a3a18, 0x3a5a30], bush: [0x8a4a9a, 0x6a3a7a, 0x5a8a3a] }
    });

    this.biomeConfigs.set('military', {
      groundColor: 0x4a4a42,
      groundEmissive: 0x2a2a24,
      groundRoughness: 0.85,
      groundMetalness: 0.25,
      treeDensity: 0.15,
      rockDensity: 0.25,
      bushDensity: 0.20,
      vegetationColors: { tree: [0x5a5a52, 0x6a6a62, 0x4a4a42], bush: [0x4a5a3a, 0x3a4a2a, 0x5a6a4a] }
    });

    this.biomeConfigs.set('ruins', {
      groundColor: 0x5a5548,
      groundEmissive: 0x3a3530,
      groundRoughness: 0.9,
      groundMetalness: 0.1,
      treeDensity: 0.15,
      rockDensity: 0.35,
      bushDensity: 0.20,
      vegetationColors: { tree: [0x6a6a5a, 0x7a7a6a, 0x5a5a4a], bush: [0x3a6a2a, 0x2a5a1a, 0x4a7a3a] }
    });

    this.biomeConfigs.set('twilight', {
      // Dusk forest floor — deep violet earth with subtle warm undertone
      // from the setting sun.
      groundColor: 0x2a1a35,
      groundEmissive: 0x180e22,
      groundRoughness: 0.78,
      groundMetalness: 0.18,
      treeDensity: 0.32,
      rockDensity: 0.18,
      bushDensity: 0.28,
      // Trees: charred-dark trunks tinted purple. Bushes: glowing
      // bioluminescent fungi / wisp patches.
      vegetationColors: {
        tree: [0x1a0e22, 0x281530, 0x10081a, 0x32183f],
        bush: [0x6a3aa8, 0x3a55c8, 0x7a44d0],
      },
    });
  }

  getBiomeAt(x: number, z: number): BiomeType {
    const scale = 0.001;
    const nx = x * scale;
    const nz = z * scale;
    const noise = this.pseudoNoise(nx, nz);
    if (noise < -0.5) return 'tundra';
    if (noise < -0.2) return 'ruins';
    if (noise < 0.0) return 'forest';
    if (noise < 0.2) return 'desert';
    if (noise < 0.4) return 'swamp';
    return 'volcanic';
  }

  private pseudoNoise(x: number, z: number): number {
    const n = Math.sin(x * 12.9898 + z * 78.233) * 43758.5453;
    const n2 = Math.sin(x * 45.123 + z * 23.456) * 12345.6789;
    return ((n - Math.floor(n)) + (n2 - Math.floor(n2))) / 2 - 0.5;
  }

  getBiomeConfig(biome: BiomeType): BiomeConfig {
    return this.biomeConfigs.get(biome)!;
  }

  /** Stamp what a bullet hits on this prop (impact debris / sound / mark tint). */
  private tag(o: TerrainObject, surface: NonNullable<TerrainObject['surface']>): TerrainObject {
    o.surface = surface;
    return o;
  }

  createTree(x: number, z: number, biome: BiomeType): TerrainObject {
    switch (biome) {
      case 'volcanic': return this.tag(this.createCharredStump(x, z), 'wood');
      case 'tundra': return this.tag(this.createFrozenPine(x, z), 'wood');
      case 'desert': return this.tag(this.createMesaPillar(x, z), 'stone');
      case 'swamp': return this.tag(this.createGnarledTree(x, z), 'wood');
      // The outpost sits in a pine forest and the ruins are overgrown: real
      // trees share the slots with the walls / columns (same materials as the
      // forest pine / swamp crown → no new shader programs).
      case 'military': return Math.random() < 0.42 ? this.tag(this.createForestTree(x, z), 'wood') : this.tag(this.createConcreteWall(x, z), 'stone');
      case 'ruins': return Math.random() < 0.45 ? this.tag(this.createBroadleafTree(x, z), 'wood') : this.tag(this.createStoneColumn(x, z), 'stone');
      case 'twilight': return this.tag(this.createTwilightTree(x, z), 'wood');
      default: return this.tag(this.createForestTree(x, z), 'wood');
    }
  }

  createRock(x: number, z: number, biome: BiomeType): TerrainObject {
    switch (biome) {
      case 'military': return this.tag(this.createSandbagPile(x, z), 'soft');
      case 'volcanic': return this.tag(this.createObsidianShard(x, z), 'stone');
      case 'tundra': return this.tag(this.createIceChunk(x, z), 'stone');
      case 'desert': return this.tag(this.createSandstoneRock(x, z), 'stone');
      case 'swamp': return this.tag(this.createSwampStone(x, z), 'stone');
      case 'ruins': return this.tag(this.createStoneDebris(x, z), 'stone');
      case 'twilight': return this.tag(this.createTwilightStone(x, z), 'stone');
      default: return this.tag(this.createForestRock(x, z), 'stone');
    }
  }

  createBush(x: number, z: number, biome: BiomeType): TerrainObject {
    switch (biome) {
      case 'volcanic': return this.createEmberPatch(x, z);
      case 'tundra': return this.createSnowMound(x, z);
      case 'desert': return this.createDeadShrub(x, z);
      case 'swamp': return this.createPoisonMushrooms(x, z);
      case 'military': return this.tag(this.createSupplyCrate(x, z), 'metal');
      case 'ruins': return this.createVineRubble(x, z);
      case 'twilight': return this.createTwilightWisp(x, z);
      default: return this.createForestBush(x, z);
    }
  }

  createBoulder(x: number, z: number, biome: BiomeType): TerrainObject {
    switch (biome) {
      case 'swamp': return this.tag(this.createMudMound(x, z), 'soft');
      case 'volcanic': return this.tag(this.createVolcanicBoulder(x, z), 'stone');
      case 'tundra': return this.tag(this.createIceWall(x, z), 'stone');
      case 'desert': return this.tag(this.createSandstoneArch(x, z), 'stone');
      case 'military': return this.tag(this.createBunker(x, z), 'stone');
      case 'ruins': return this.tag(this.createBrokenWall(x, z), 'stone');
      case 'twilight': return this.tag(this.createTwilightMonolith(x, z), 'stone');
      default: return this.tag(this.createForestBoulder(x, z), 'stone');
    }
  }

  /**
   * Scavenger-site set dressing (WorldGen supply caches / outposts), the same
   * military kit on every map. Site crates are SOLID (the stock crate is a
   * walk-through decoration) so you take cover behind them, not inside them.
   */
  createSitePiece(piece: 'crate' | 'sandbags' | 'barrels' | 'wall' | 'bunker', x: number, z: number, rotY?: number): TerrainObject {
    let o: TerrainObject;
    switch (piece) {
      case 'crate': {
        const c = this.createSupplyCrate(x, z);
        o = { ...c, type: 'rock', collidable: true, radius: c.radius * 0.72, height: c.radius };
        break;
      }
      case 'sandbags': o = this.createSandbagPile(x, z); break;
      case 'barrels': o = this.createBarrelCluster(x, z); break;
      case 'wall': o = this.createConcreteWall(x, z); break;
      default: o = this.createBunker(x, z); break;
    }
    o.surface = piece === 'sandbags' ? 'soft' : piece === 'crate' || piece === 'barrels' ? 'metal' : 'stone';
    if (rotY !== undefined) o.mesh.rotation.y = rotY;
    return o;
  }

  createSpecialFeature(x: number, z: number, biome: BiomeType): TerrainObject | null {
    const roll = Math.random();
    switch (biome) {
      case 'forest':
        if (roll < 0.3) return this.tag(this.createFallenLog(x, z), 'wood');
        if (roll < 0.5) return this.createMushroomCluster(x, z);
        return null;
      case 'volcanic':
        if (roll < 0.35) return this.createLavaPool(x, z);
        if (roll < 0.5) return this.createSmokeVent(x, z);
        return null;
      case 'tundra':
        if (roll < 0.3) return this.createFrozenPond(x, z);
        if (roll < 0.5) return this.tag(this.createIcicleCluster(x, z), 'stone');
        return null;
      case 'desert':
        if (roll < 0.3) return this.tag(this.createCactus(x, z), 'soft');
        if (roll < 0.5) return this.createSandDune(x, z);
        return null;
      case 'swamp':
        if (roll < 0.35) return this.createToxicPool(x, z);
        if (roll < 0.5) return this.tag(this.createHollowLog(x, z), 'wood');
        return null;
      case 'military':
        if (roll < 0.25) return this.tag(this.createWatchtowerFrame(x, z), 'metal');
        if (roll < 0.45) return this.tag(this.createBarrelCluster(x, z), 'metal');
        return null;
      case 'ruins':
        if (roll < 0.25) return this.tag(this.createArchedDoorway(x, z), 'stone');
        if (roll < 0.45) return this.tag(this.createStatue(x, z), 'stone');
        return null;
      case 'twilight':
        if (roll < 0.32) return this.tag(this.createTwilightShrine(x, z), 'stone');
        if (roll < 0.52) return this.tag(this.createTwilightFallenLog(x, z), 'wood');
        return null;
      default: return null;
    }
  }

  updateGroundMaterial(
    ground: THREE.Mesh,
    biome: BiomeType,
    override?: {
      color?: number;
      emissive?: number;
      roughness?: number;
      metalness?: number;
    },
  ) {
    const config = this.getBiomeConfig(biome);
    if (ground.material instanceof THREE.MeshStandardMaterial) {
      ground.material.color.setHex(override?.color ?? config.groundColor);
      ground.material.emissive.setHex(override?.emissive ?? config.groundEmissive);
      ground.material.roughness = override?.roughness ?? config.groundRoughness;
      ground.material.metalness = override?.metalness ?? config.groundMetalness;
    }
  }


  private createForestTree(x: number, z: number): TerrainObject {
    const group = new THREE.Group();
    const height = 8 + Math.random() * 5;
    const trunkMat = this.mat({ color: 0x5a3e2a, vertexColors: true, roughness: 0.95, metalness: 0.0, emissive: 0x140d06, emissiveIntensity: 0.1 });
    const trunk = new THREE.Mesh(this.trunkGeo(0.3, 0.7, Math.floor(Math.random() * 3), 'forest'), trunkMat);
    trunk.scale.set(1, height, 1);
    trunk.castShadow = true; trunk.receiveShadow = true;
    group.add(trunk);
    // Root flares (Medium+): short tilted cones splaying from the trunk base
    // seat the tree into the humus — real trees never rise from a clean
    // cylinder. Pooled geo + the trunk material → pure instancer batch fill.
    if (this.richProps) {
      const rootGeo = this.vcGeo('rootFlare', () => new THREE.ConeGeometry(0.5, 1, 5));
      const rootCount = 3 + Math.floor(Math.random() * 2);
      for (let i = 0; i < rootCount; i++) {
        const a = (i / rootCount) * Math.PI * 2 + Math.random() * 0.7;
        const root = new THREE.Mesh(rootGeo, trunkMat);
        root.scale.set(0.55 + Math.random() * 0.3, 1.0 + Math.random() * 0.5, 0.55);
        root.position.set(Math.cos(a) * 0.62, -height / 2 + 0.32, Math.sin(a) * 0.62);
        root.rotation.set(Math.sin(a) * 0.5, 0, -Math.cos(a) * 0.5);
        root.castShadow = true; root.receiveShadow = true;
        group.add(root);
      }
    }
    // Layered crown — 4 drooping branch skirts (jagged tip silhouette, shaded
    // underside), one pooled geometry + one material per layer.
    const canopyPalette = [0x0e4d1c, 0x166327, 0x1f7c33, 0x32953f];
    const layers = 4;
    for (let i = 0; i < layers; i++) {
      const t = i / (layers - 1);
      const color = canopyPalette[i];
      const layerRadius = 4.2 - i * 0.85;
      const layerHeight = 4.4 - i * 0.7;
      // Wind: the whole crown rolls in the breeze — the signature deep-forest
      // "trees moving in the wind" motion. Same config on every layer + the
      // per-tree XZ phase keeps the stacked skirts swaying as one canopy.
      const layerMat = this.mat({
        color, vertexColors: true, roughness: 0.62 - t * 0.08, metalness: 0.04,
        emissive: color, emissiveIntensity: 0.12 + t * 0.10,
      }, { wind: { amp: 0.15, y0: -0.5, y1: 0.5, speed: 0.9 }, foliage: { y0: -0.5, y1: 0.5, translucency: 0.22 } });
      const layer = new THREE.Mesh(this.coniferGeo(i, layerRadius, `forest${i}`), layerMat);
      layer.scale.set(1, layerHeight, 1);
      layer.position.y = height / 2 + 0.3 + i * 2.7;
      layer.rotation.y = Math.random() * Math.PI * 2;
      layer.castShadow = true; layer.receiveShadow = true;
      group.add(layer);
    }
    group.position.set(x, height / 2, z);
    // Leaves shed from the underside of the crown's lower layers.
    const canopy = { y0: height - 1.4, y1: height + 4.5, r: 3.4 };
    return { mesh: group, x, z, type: 'tree', collidable: true, radius: 2.5, height: 99, canopy };
  }


  private createForestRock(x: number, z: number): TerrainObject {
    const size = 0.8 + Math.random() * 1.5;
    const rockMat = this.mat({ color: 0x6a786a, vertexColors: true, roughness: 0.8, metalness: 0.04, emissive: 0x2a3a2a, emissiveIntensity: 0.06 });
    const rock = new THREE.Mesh(this.rockGeo(Math.floor(Math.random() * BiomeSystem.ROCK_VARIANTS)), rockMat);
    rock.scale.set(size, size * (0.8 + Math.random() * 0.45), size);
    rock.castShadow = true; rock.receiveShadow = true;
    // Seated, never tumbled: the flat foot beds into the soil (a random 3-axis
    // spin used to stand rocks on a corner). Slight tilt only.
    rock.rotation.set((Math.random() - 0.5) * 0.22, Math.random() * Math.PI * 2, (Math.random() - 0.5) * 0.22);
    rock.position.set(x, rock.scale.y * 0.34, z);
    return { mesh: rock, x, z, type: 'rock', collidable: true, radius: size + 0.5, height: size * 1.5 };
  }


  private createForestBush(x: number, z: number): TerrainObject {
    const group = new THREE.Group();
    const bushSize = 0.8 + Math.random() * 0.6;
    const colors = [0x1d5a20, 0x184f1c, 0x2a6427];
    // One lobed clump (+ a smaller offshoot on Medium+). The clump shape is
    // paired with its colour, so the bush kinds stay at 3 instancer batches.
    const k = Math.floor(Math.random() * colors.length);
    const color = colors[k];
    const bushMat = this.mat(
      { color, vertexColors: true, roughness: 0.6, metalness: 0.04, emissive: color, emissiveIntensity: 0.14 },
      { wind: { amp: 0.06, y0: -0.1, y1: 1.0, speed: 1.3 }, foliage: { y0: -1.0, y1: 1.0, translucency: 0.2 } },
    );
    const geo = this.clumpGeo(k);
    const main = new THREE.Mesh(geo, bushMat);
    const ms = bushSize * 1.3;
    main.scale.set(ms, ms * 0.78, ms);
    main.position.y = ms * 0.56;
    main.rotation.y = Math.random() * Math.PI * 2;
    main.castShadow = true; main.receiveShadow = true;
    group.add(main);
    if (this.richProps) {
      const s = bushSize * (0.6 + Math.random() * 0.25);
      const a = Math.random() * Math.PI * 2;
      const off = new THREE.Mesh(geo, bushMat);
      off.scale.set(s, s * 0.78, s);
      off.position.set(Math.cos(a) * bushSize * 0.85, s * 0.5, Math.sin(a) * bushSize * 0.85);
      off.rotation.y = Math.random() * Math.PI * 2;
      off.castShadow = true; off.receiveShadow = true;
      group.add(off);
    }
    group.position.set(x, 0, z);
    return { mesh: group, x, z, type: 'bush', collidable: false, radius: bushSize };
  }


  private createForestBoulder(x: number, z: number): TerrainObject {
    const size = 2.5 + Math.random() * 2;
    const boulderMat = this.mat({ color: 0x6c6c68, vertexColors: true, roughness: 0.82, metalness: 0.04, emissive: 0x2a2a2a, emissiveIntensity: 0.10 });
    const boulder = new THREE.Mesh(this.rockGeo(Math.floor(Math.random() * BiomeSystem.ROCK_VARIANTS), 'boulder'), boulderMat);
    boulder.scale.set(size, size * (0.8 + Math.random() * 0.35), size);
    boulder.castShadow = true; boulder.receiveShadow = true;
    boulder.rotation.set((Math.random() - 0.5) * 0.16, Math.random() * Math.PI * 2, (Math.random() - 0.5) * 0.16);
    boulder.position.y = boulder.scale.y * 0.34;
    // Talus pebbles (Medium+): shed fragments seated at the boulder's foot —
    // reads as geology, not a dropped polyhedron. Same geometry + material →
    // batch fill. Kept inside the collision radius (size + 1).
    const group = new THREE.Group();
    group.add(boulder);
    if (this.richProps) {
      const pebbleGeo = this.rockGeo(Math.floor(Math.random() * BiomeSystem.ROCK_VARIANTS), 'block');
      for (let i = 0; i < 3; i++) {
        const a = Math.random() * Math.PI * 2;
        const ps = size * (0.1 + Math.random() * 0.1);
        const pebble = new THREE.Mesh(pebbleGeo, boulderMat);
        pebble.scale.set(ps, ps * 0.8, ps);
        pebble.position.set(Math.cos(a) * size * 0.98, ps * 0.24, Math.sin(a) * size * 0.98);
        pebble.rotation.set((Math.random() - 0.5) * 0.4, Math.random() * Math.PI * 2, (Math.random() - 0.5) * 0.4);
        pebble.castShadow = true; pebble.receiveShadow = true;
        group.add(pebble);
      }
    }
    group.position.set(x, 0, z);
    return { mesh: group, x, z, type: 'boulder', collidable: true, radius: size + 1, height: size * 1.2 };
  }


  private createFallenLog(x: number, z: number): TerrainObject {
    const group = new THREE.Group();
    const length = 4 + Math.random() * 4;
    // Smooth closed bark cylinder (the relief pass supplies the bark grain).
    const logMat = this.mat({ color: 0x523b24, vertexColors: true, roughness: 0.95 });
    const log = new THREE.Mesh(this.vcGeo('fallenLog', () => new THREE.CylinderGeometry(0.5, 0.6, 1, 10)), logMat);
    log.scale.set(1, length, 1);
    log.rotation.z = Math.PI / 2; log.position.y = 0.48;
    log.castShadow = true; log.receiveShadow = true;
    group.add(log);
    // A moss cushion along the top, plus one draped over the flank.
    const mossMat = this.mat({ color: 0x2f7030, vertexColors: true, emissive: 0x1a4a1a, emissiveIntensity: 0.15 });
    const moss = new THREE.Mesh(this.clumpGeo(1), mossMat);
    moss.position.set((Math.random() - 0.5) * length * 0.3, 0.93, 0);
    moss.scale.set(Math.min(1.6, length * 0.25), 0.26, 0.55);
    group.add(moss);
    const moss2 = new THREE.Mesh(this.clumpGeo(2), mossMat);
    moss2.position.set((Math.random() - 0.5) * length * 0.5, 0.62, 0.42);
    moss2.scale.set(0.7, 0.32, 0.4);
    group.add(moss2);
    group.position.set(x, 0, z); group.rotation.y = Math.random() * Math.PI;
    return { mesh: group, x, z, type: 'tree', collidable: true, radius: 2, height: 1.5 };
  }

  private createMushroomCluster(x: number, z: number): TerrainObject {
    const group = new THREE.Group();
    const stemMat = this.mat({ color: 0xddc8a0, flatShading: true });
    const capRed = this.mat({ color: 0xcc3322, flatShading: true, emissive: 0x331100, emissiveIntensity: 0.15 });
    const capOrange = this.mat({ color: 0xdd8833, flatShading: true, emissive: 0x331100, emissiveIntensity: 0.15 });
    for (let i = 0; i < 3 + Math.floor(Math.random() * 3); i++) {
      const h = 0.5 + Math.random() * 0.8;
      const stem = new THREE.Mesh(this.unitCyl(0.08, 0.1, 5, 'mushStem'), stemMat);
      stem.scale.set(1, h, 1);
      const capRadius = 0.25 + Math.random() * 0.15;
      const cap = new THREE.Mesh(this.unitCone(capRadius, 6, `mushCap${capRadius.toFixed(2)}`), Math.random() > 0.5 ? capRed : capOrange);
      cap.scale.set(1, 0.3, 1);
      cap.position.y = h / 2 + 0.1; cap.rotation.x = Math.PI;
      stem.position.y = h / 2;
      const m = new THREE.Group(); m.add(stem); m.add(cap);
      m.position.set((Math.random() - 0.5) * 1.5, 0, (Math.random() - 0.5) * 1.5);
      group.add(m);
    }
    group.position.set(x, 0, z);
    return { mesh: group, x, z, type: 'bush', collidable: false, radius: 1 };
  }

  private createCharredStump(x: number, z: number): TerrainObject {
    const group = new THREE.Group();
    const height = 3 + Math.random() * 4;
    const trunkMat = this.mat({ color: 0x1c1613, vertexColors: true, roughness: 0.95, metalness: 0.1, emissive: 0x140600, emissiveIntensity: 0.12 });
    const trunk = new THREE.Mesh(this.trunkGeo(0.32, 0.78, Math.floor(Math.random() * 3), 'charred'), trunkMat);
    trunk.scale.set(1, height, 1);
    trunk.castShadow = true; trunk.receiveShadow = true;
    group.add(trunk);
    // Glowing magma veins running up the charred bark — throbbing like a
    // living heat source (glow-pulse pass, High/Ultra).
    const crackMat = this.mat(
      { color: 0x000000, emissive: 0xff5512, emissiveIntensity: 2.2, flatShading: true },
      { pulse: { speed: 1.6, depth: 0.45 } },
    );
    const crackBox = this.unitBox('crackBox');
    for (let i = 0; i < 4; i++) {
      const a = (i / 4) * Math.PI * 2 + Math.random();
      const crackH = height * (0.5 + Math.random() * 0.35);
      const crack = new THREE.Mesh(crackBox, crackMat);
      crack.scale.set(0.09, crackH, 0.09);
      crack.position.set(Math.cos(a) * 0.42, (Math.random() - 0.3) * height * 0.3, Math.sin(a) * 0.42);
      crack.rotation.z = (Math.random() - 0.5) * 0.3;
      group.add(crack);
    }
    const branchMat = this.mat({ color: 0x0c0807, flatShading: true, roughness: 0.95 });
    for (let i = 0; i < 2; i++) {
      const branch = new THREE.Mesh(this.unitCyl(0.05, 0.16, 4, 'charredBranch'), branchMat);
      branch.scale.set(1, 1.5, 1);
      branch.position.set(i === 0 ? 0.5 : -0.5, height * 0.3 * (i + 1), 0);
      branch.rotation.z = (i === 0 ? 1 : -1) * (0.5 + Math.random() * 0.8);
      branch.castShadow = true;
      group.add(branch);
    }
    // Smouldering ember bed at the base — fast flicker, like coals in a draft.
    const emberMat = this.mat(
      { color: 0x000000, emissive: 0xff3a00, emissiveIntensity: 1.6, transparent: true, opacity: 0.55 },
      { pulse: { speed: 2.6, depth: 0.5 } },
    );
    const ember = new THREE.Mesh(this.unitSphere(5, 3, 'emberSph'), emberMat);
    ember.position.y = -height / 2 + 0.25; ember.scale.set(0.85, 0.85 * 0.3, 0.85);
    group.add(ember);
    group.position.set(x, height / 2, z);
    return { mesh: group, x, z, type: 'tree', collidable: true, radius: 2.0, height: 99 };
  }

  private createObsidianShard(x: number, z: number): TerrainObject {
    const size = 1 + Math.random() * 1.5;
    const group = new THREE.Group();
    const shardMat = this.mat({ color: 0x09090c, flatShading: true, roughness: 0.08, metalness: 0.85, emissive: 0x1a0a06, emissiveIntensity: 0.18 });
    const tet = this.unitTet(0);
    const shard = new THREE.Mesh(tet, shardMat);
    shard.scale.setScalar(size);
    shard.castShadow = true; shard.receiveShadow = true;
    shard.rotation.set(Math.random() * 0.5, Math.random() * Math.PI, Math.random() * 0.3);
    group.add(shard);
    const shard2 = new THREE.Mesh(tet, shardMat);
    shard2.scale.setScalar(size * 0.5);
    shard2.position.set(size * 0.7, -size * 0.35, size * 0.3);
    shard2.rotation.set(Math.random(), Math.random() * Math.PI, Math.random());
    shard2.castShadow = true;
    group.add(shard2);
    const glowMat = this.mat(
      { color: 0x000000, emissive: 0xff4a14, emissiveIntensity: 1.4, transparent: true, opacity: 0.5 },
      { pulse: { speed: 1.8, depth: 0.45 } },
    );
    const glow = new THREE.Mesh(this.circle(0.9, 8), glowMat);
    glow.scale.setScalar(size);
    glow.rotation.x = -Math.PI / 2; glow.position.y = -size * 0.55;
    group.add(glow);
    group.position.set(x, size * 0.6, z);
    return { mesh: group, x, z, type: 'rock', collidable: true, radius: size + 0.3, height: size * 1.5 };
  }

  private createEmberPatch(x: number, z: number): TerrainObject {
    const group = new THREE.Group();
    // Scattered coals flicker independently (world-pos phase → each ember in
    // the patch breathes on its own beat).
    const emberFlicker: DynamicFx = { pulse: { speed: 3.2, depth: 0.55 } };
    const emberRed = this.mat({ color: 0xff4400, emissive: 0xff3300, emissiveIntensity: 0.8, flatShading: true }, emberFlicker);
    const emberOrange = this.mat({ color: 0xff6600, emissive: 0xff3300, emissiveIntensity: 0.8, flatShading: true }, emberFlicker);
    const sph = this.unitSphere(3, 2, 'emberPatchSph');
    for (let i = 0; i < 4 + Math.floor(Math.random() * 3); i++) {
      const s = 0.15 + Math.random() * 0.2;
      const ember = new THREE.Mesh(sph, Math.random() > 0.5 ? emberRed : emberOrange);
      ember.scale.setScalar(s);
      ember.position.set((Math.random() - 0.5) * 2, 0.1 + Math.random() * 0.3, (Math.random() - 0.5) * 2);
      group.add(ember);
    }
    group.position.set(x, 0, z);
    return { mesh: group, x, z, type: 'bush', collidable: false, radius: 1.5 };
  }


  private createVolcanicBoulder(x: number, z: number): TerrainObject {
    const size = 2.5 + Math.random() * 2;
    const group = new THREE.Group();
    const boulderMat = this.mat({ color: 0x302019, vertexColors: true, roughness: 0.9, metalness: 0.08 });
    const boulder = new THREE.Mesh(this.rockGeo(Math.floor(Math.random() * BiomeSystem.ROCK_VARIANTS), 'boulder'), boulderMat);
    boulder.scale.set(size, size * (0.85 + Math.random() * 0.35), size);
    boulder.rotation.set((Math.random() - 0.5) * 0.2, Math.random() * Math.PI * 2, (Math.random() - 0.5) * 0.2);
    boulder.position.y = boulder.scale.y * 0.34;
    boulder.castShadow = true; boulder.receiveShadow = true;
    group.add(boulder);
    const veinMat = this.mat(
      { color: 0xff2200, emissive: 0xff4400, emissiveIntensity: 0.8, flatShading: true },
      { pulse: { speed: 1.4, depth: 0.45 } },
    );
    const veinBox = this.unitBox('veinBox');
    for (let i = 0; i < 3; i++) {
      const vein = new THREE.Mesh(veinBox, veinMat);
      vein.scale.set(0.1, size * 0.8, 0.1);
      vein.position.y = size * 0.32;
      vein.rotation.set(Math.random() * Math.PI, Math.random() * Math.PI, Math.random() * Math.PI);
      group.add(vein);
    }
    group.position.set(x, 0, z);
    return { mesh: group, x, z, type: 'boulder', collidable: true, radius: size + 1, height: size * 1.2 };
  }

  private createLavaPool(x: number, z: number): TerrainObject {
    const radius = 2 + Math.random() * 2.5;
    // Slow travelling waves of heat roll across the pool (the world-position
    // pulse phase turns a big emitter into moving light, not a uniform blink).
    const poolMat = this.mat(
      { color: 0xff4400, emissive: 0xff2200, emissiveIntensity: 0.8, roughness: 0.2, metalness: 0.3, transparent: true, opacity: 0.9 },
      { pulse: { speed: 1.0, depth: 0.35 } },
    );
    const pool = new THREE.Mesh(this.circle(1, 12), poolMat);
    pool.scale.setScalar(radius);
    pool.rotation.x = -Math.PI / 2; pool.position.set(x, 0.05, z); pool.receiveShadow = true;
    // Molten rock now behaves like molten rock — see HazardKind.
    return { mesh: pool, x, z, type: 'water', collidable: false, radius, hazard: 'lava' };
  }

  private createSmokeVent(x: number, z: number): TerrainObject {
    const group = new THREE.Group();
    const ringMat = this.mat({ color: 0x2a1a10, flatShading: true, roughness: 0.95 });
    const ring = new THREE.Mesh(this.torus(0.8, 0.3, 4, 6), ringMat);
    ring.rotation.x = -Math.PI / 2; ring.position.y = 0.3; ring.castShadow = true;
    group.add(ring);
    const ventMat = this.mat(
      { color: 0xff6600, emissive: 0xff4400, emissiveIntensity: 1.0 },
      { pulse: { speed: 2.8, depth: 0.5 } },
    );
    const vent = new THREE.Mesh(this.circle(0.6, 6), ventMat);
    vent.rotation.x = -Math.PI / 2; vent.position.y = 0.15;
    group.add(vent);
    group.position.set(x, 0, z);
    return { mesh: group, x, z, type: 'rock', collidable: true, radius: 1.5, height: 1.0 };
  }


  private createFrozenPine(x: number, z: number): TerrainObject {
    const group = new THREE.Group();
    const height = 6 + Math.random() * 4;
    const trunkMat = this.mat({ color: 0x4f3a2b, vertexColors: true, roughness: 0.9, metalness: 0.04 });
    const trunk = new THREE.Mesh(this.trunkGeo(0.26, 0.5, Math.floor(Math.random() * 3), 'frozen'), trunkMat);
    trunk.scale.set(1, height, 1);
    trunk.castShadow = true; trunk.receiveShadow = true;
    group.add(trunk);
    const needles = [0x1f4a40, 0x2a5e4e, 0x39705c];
    // Stiff, cold-shortened shiver — frozen boughs barely move, but they DO
    // move. Needles and their snow load share one config + XZ phase so the
    // snow rides its bough instead of sliding against it.
    const pineWind: DynamicFx = { wind: { amp: 0.07, y0: -0.5, y1: 0.5, speed: 0.75 } };
    const snowMat = this.mat(
      { color: 0xeef4fb, vertexColors: true, emissive: 0xb9d4ea, emissiveIntensity: 0.22, roughness: 0.35, metalness: 0.15 },
      pineWind,
    );
    for (let i = 0; i < 3; i++) {
      const size = 3 - i * 0.6;
      const color = needles[i];
      const needleMat = this.mat(
        { color, vertexColors: true, emissive: color, emissiveIntensity: 0.20, roughness: 0.55, metalness: 0.06 },
        { ...pineWind, foliage: { y0: -0.5, y1: 0.5, translucency: 0.16 } },
      );
      const h = 4 - i * 1.0;
      const y = height / 2 + i * 2.5;
      const spin = Math.random() * Math.PI * 2;
      const bough = new THREE.Mesh(this.coniferGeo(i, size * 0.72, `frozen${i}`), needleMat);
      bough.scale.set(1, h, 1);
      bough.position.y = y;
      bough.rotation.y = spin;
      bough.castShadow = true;
      group.add(bough);
      // Snow load: a flatter skirt resting on the bough's upper half, its rim
      // spilling just past the needles — white shoulders, green beneath.
      const snow = new THREE.Mesh(this.coniferGeo(i + 3, size * 0.62, `frozenSnow${i}`), snowMat);
      snow.scale.set(1, h * 0.5, 1);
      snow.position.y = y + h * 0.25 + 0.05;
      snow.rotation.y = spin + 0.26;
      snow.castShadow = true;
      group.add(snow);
    }
    group.position.set(x, height / 2, z);
    return { mesh: group, x, z, type: 'tree', collidable: true, radius: 2.0, height: 99 };
  }

  private createIceChunk(x: number, z: number): TerrainObject {
    const size = 1 + Math.random() * 1.5;
    const group = new THREE.Group();
    const iceMat = this.mat({ color: 0x9fcfe6, flatShading: true, roughness: 0.06, metalness: 0.3, transparent: true, opacity: 0.72, emissive: 0x3d7fa6, emissiveIntensity: 0.2 });
    const ice = new THREE.Mesh(this.unitIco(0), iceMat);
    ice.scale.setScalar(size);
    ice.castShadow = true; ice.receiveShadow = true;
    ice.rotation.set(Math.random() * Math.PI, Math.random() * Math.PI, Math.random() * Math.PI);
    group.add(ice);
    const coreMat = this.mat(
      { color: 0xdff1fb, emissive: 0x8fc8e6, emissiveIntensity: 0.5, flatShading: true },
      { pulse: { speed: 0.8, depth: 0.3 } },
    );
    const core = new THREE.Mesh(this.unitOcta(0), coreMat);
    core.scale.setScalar(size * 0.45);
    core.rotation.set(Math.random(), Math.random(), Math.random());
    group.add(core);
    group.position.set(x, size * 0.5, z);
    return { mesh: group, x, z, type: 'rock', collidable: true, radius: size + 0.3, height: size * 1.5 };
  }


  private createSnowMound(x: number, z: number): TerrainObject {
    const size = 0.8 + Math.random() * 1.0;
    const moundMat = this.mat({ color: 0xeaf1f8, vertexColors: true, roughness: 0.6, metalness: 0.05, emissive: 0xc0d8e8, emissiveIntensity: 0.1 });
    const drift = new THREE.Mesh(this.moundGeo(Math.floor(Math.random() * 3)), moundMat);
    drift.scale.set(size * 1.15, size * 0.5, size);
    drift.position.set(x, -0.03, z);
    drift.rotation.y = Math.random() * Math.PI * 2;
    drift.castShadow = true; drift.receiveShadow = true;
    return { mesh: drift, x, z, type: 'bush', collidable: false, radius: size };
  }


  private createIceWall(x: number, z: number): TerrainObject {
    const group = new THREE.Group();
    const width = 4 + Math.random() * 3;
    const height = 3 + Math.random() * 2;
    // A glacial block: the chiselled rock shape in clear ice (crisp fracture
    // facets catch the sky) instead of a transparent box.
    const wallMat = this.mat({ color: 0x8ab8d8, vertexColors: true, roughness: 0.05, metalness: 0.5, transparent: true, opacity: 0.72, emissive: 0x4488aa, emissiveIntensity: 0.2 });
    const wall = new THREE.Mesh(this.rockGeo(Math.floor(Math.random() * BiomeSystem.ROCK_VARIANTS), 'boulder'), wallMat);
    const sy = height / 1.1;
    wall.scale.set(width / 2, sy, 1.0);
    wall.position.y = sy * 0.34;
    wall.castShadow = true; wall.receiveShadow = true;
    group.add(wall);
    const spikeMat = this.mat({ color: 0xa0d0e8, flatShading: true, roughness: 0.05, metalness: 0.5, transparent: true, opacity: 0.75 });
    for (let i = 0; i < 3; i++) {
      const spike = new THREE.Mesh(this.unitCone(0.3, 4, 'iceSpike'), spikeMat);
      spike.scale.set(1, 1.2 + Math.random() * 0.6, 1);
      spike.position.set((i - 1) * width * 0.22, height * 0.82, (Math.random() - 0.5) * 0.4);
      spike.rotation.set((Math.random() - 0.5) * 0.3, Math.random() * Math.PI, (Math.random() - 0.5) * 0.3);
      spike.castShadow = true;
      group.add(spike);
    }
    group.position.set(x, 0, z); group.rotation.y = Math.random() * Math.PI;
    return { mesh: group, x, z, type: 'boulder', collidable: true, radius: width / 2 + 1, height: height + 1 };
  }

  private createFrozenPond(x: number, z: number): TerrainObject {
    const radius = 2.5 + Math.random() * 2;
    // Faint light shimmer travelling across the ice sheet.
    const pondMat = this.mat(
      { color: 0x88bbcc, roughness: 0.02, metalness: 0.8, emissive: 0x4488aa, emissiveIntensity: 0.15, transparent: true, opacity: 0.85 },
      { pulse: { speed: 0.6, depth: 0.2 } },
    );
    const pond = new THREE.Mesh(this.circle(1, 12), pondMat);
    pond.scale.setScalar(radius);
    pond.rotation.x = -Math.PI / 2; pond.position.set(x, 0.08, z); pond.receiveShadow = true;
    // Ice doesn't hurt — it makes you slide, which is its own kind of danger.
    return { mesh: pond, x, z, type: 'water', collidable: false, radius, hazard: 'ice' };
  }

  private createIcicleCluster(x: number, z: number): TerrainObject {
    const group = new THREE.Group();
    const icicleMat = this.mat({ color: 0xa0d0e8, flatShading: true, roughness: 0.05, metalness: 0.6, transparent: true, opacity: 0.7 });
    for (let i = 0; i < 4 + Math.floor(Math.random() * 3); i++) {
      const h = 1.5 + Math.random() * 2;
      const baseR = 0.15 + Math.random() * 0.1;
      const icicle = new THREE.Mesh(this.unitCone(baseR, 4, `icicle${baseR.toFixed(2)}`), icicleMat);
      icicle.scale.set(1, h, 1);
      icicle.position.set((Math.random() - 0.5) * 2, h / 2, (Math.random() - 0.5) * 2);
      icicle.castShadow = true;
      group.add(icicle);
    }
    group.position.set(x, 0, z);
    return { mesh: group, x, z, type: 'rock', collidable: true, radius: 1.5, height: 3 };
  }


  private createMesaPillar(x: number, z: number): TerrainObject {
    const group = new THREE.Group();
    const height = 8 + Math.random() * 6;
    const topR = 1.5 + Math.random();
    const botR = 1.0 + Math.random() * 0.5;
    const strata = [0x9c6332, 0xb87a3c, 0xc89150, 0xa86d38, 0xbe8246];
    const bands = 5;
    const bandH = height / bands;
    const spin = Math.random() * Math.PI * 2;
    for (let i = 0; i < bands; i++) {
      // Hoodoo profile: pinched waist, flaring toward the cap rock.
      const t = (i + 0.5) / bands;
      const r = botR + (topR - botR) * t - Math.sin(t * Math.PI) * 0.25;
      const segMat = this.mat({ color: strata[i], vertexColors: true, roughness: 0.9, metalness: 0.02, emissive: 0x3a2410, emissiveIntensity: 0.14 });
      const seg = new THREE.Mesh(this.rockGeo(i, 'block'), segMat);
      // Overlapping blocks (1.45x band height) so no seam ever opens.
      const sy = bandH * 1.45;
      seg.scale.set(r * 1.12, sy, r * 1.12);
      seg.position.y = -height / 2 + bandH * i + sy * 0.4;
      seg.rotation.y = spin + i * 1.3;
      seg.castShadow = true; seg.receiveShadow = true;
      group.add(seg);
    }
    // Cap rock: a wide, flat, darker slab — the harder layer that made the hoodoo.
    const capMat = this.mat({ color: 0x8f5e2e, vertexColors: true, roughness: 0.95 });
    const cap = new THREE.Mesh(this.rockGeo(Math.floor(Math.random() * BiomeSystem.ROCK_VARIANTS), 'block'), capMat);
    cap.scale.set(topR + 0.55, 1.5, topR + 0.55);
    cap.position.y = height / 2 + 0.25;
    cap.rotation.y = spin;
    cap.castShadow = true; cap.receiveShadow = true;
    group.add(cap);
    // Wind-blown sand skirt (Medium+): a low drift banked against the pillar
    // base — desert pillars accumulate sand, they don't rise from bare ground.
    // Shares the sand-dune geo + material → pure instancer batch fill.
    if (this.richProps) {
      const duneMat = this.mat({ color: 0xd8aa78, vertexColors: true, roughness: 0.98, emissive: 0xa47544, emissiveIntensity: 0.05 });
      const skirt = new THREE.Mesh(this.moundGeo(Math.floor(Math.random() * 3)), duneMat);
      const sr = botR + 1.2 + Math.random() * 0.8;
      skirt.scale.set(sr, sr * 0.26, sr * (0.8 + Math.random() * 0.35));
      skirt.position.y = -height / 2 - 0.04;
      skirt.rotation.y = Math.random() * Math.PI;
      skirt.receiveShadow = true;
      group.add(skirt);
    }
    group.position.set(x, height / 2, z);
    return { mesh: group, x, z, type: 'tree', collidable: true, radius: topR + 1, height: 99 };
  }

  private createSandstoneRock(x: number, z: number): TerrainObject {
    const size = 1 + Math.random() * 1.5;
    const rockMat = this.mat({ color: 0xcf9c66, vertexColors: true, roughness: 0.95, emissive: 0x6a4420, emissiveIntensity: 0.05 });
    const rock = new THREE.Mesh(this.rockGeo(Math.floor(Math.random() * BiomeSystem.ROCK_VARIANTS)), rockMat);
    rock.scale.set(size, size * 0.7, size);
    rock.castShadow = true; rock.receiveShadow = true;
    rock.rotation.y = Math.random() * Math.PI * 2;
    rock.position.set(x, rock.scale.y * 0.34, z);
    return { mesh: rock, x, z, type: 'rock', collidable: true, radius: size + 0.3, height: size * 1.0 };
  }

  private createDeadShrub(x: number, z: number): TerrainObject {
    const group = new THREE.Group();
    // Dry twigs rattle fast in the canyon wind.
    const branchMat = this.mat(
      { color: 0x6a5030, flatShading: true, roughness: 0.95 },
      { wind: { amp: 0.05, y0: -0.5, y1: 0.5, speed: 1.7 } },
    );
    for (let i = 0; i < 4 + Math.floor(Math.random() * 3); i++) {
      const h = 0.5 + Math.random() * 1.0;
      const branch = new THREE.Mesh(this.unitCyl(0.03, 0.06, 3, 'deadShrubBranch'), branchMat);
      branch.scale.set(1, h, 1);
      branch.position.set((Math.random() - 0.5) * 0.8, h / 2, (Math.random() - 0.5) * 0.8);
      branch.rotation.set((Math.random() - 0.5) * 0.8, 0, (Math.random() - 0.5) * 0.8);
      branch.castShadow = true;
      group.add(branch);
    }
    group.position.set(x, 0, z);
    return { mesh: group, x, z, type: 'bush', collidable: false, radius: 0.8 };
  }


  private createSandstoneArch(x: number, z: number): TerrainObject {
    const group = new THREE.Group();
    const archMat = this.mat({ color: 0xbd7f42, vertexColors: true, roughness: 0.95 });
    const height = 5 + Math.random() * 3;
    const width = 5 + Math.random() * 2;
    // Two weathered legs of stacked strata blocks and a natural lintel slab —
    // a wind-carved arch, not three boxes.
    const blocks = 3;
    const bh = height / blocks;
    for (const side of [-1, 1]) {
      for (let i = 0; i < blocks; i++) {
        const leg = new THREE.Mesh(this.rockGeo(i + (side > 0 ? 1 : 0), 'block'), archMat);
        const sy = bh * 1.5;
        const r = 1.05 - i * 0.08 + Math.random() * 0.1;
        leg.scale.set(r, sy, r * 0.9);
        leg.position.set(side * width / 2, bh * i + sy * 0.4, 0);
        leg.rotation.y = Math.random() * Math.PI * 2;
        leg.castShadow = true; leg.receiveShadow = true;
        group.add(leg);
      }
    }
    const lintel = new THREE.Mesh(this.rockGeo(3), archMat);
    lintel.scale.set(width / 2 + 1.3, 1.6, 1.15);
    lintel.position.y = height + 0.15;
    lintel.rotation.set(0, (Math.random() - 0.5) * 0.2, (Math.random() - 0.5) * 0.08);
    lintel.castShadow = true; lintel.receiveShadow = true;
    group.add(lintel);
    group.position.set(x, 0, z); group.rotation.y = Math.random() * Math.PI;
    return { mesh: group, x, z, type: 'boulder', collidable: true, radius: width / 2 + 2, height: height + 1 };
  }

  private createCactus(x: number, z: number): TerrainObject {
    const group = new THREE.Group();
    const height = 3 + Math.random() * 2;
    const cactusMat = this.mat({ color: 0x4a7a3a, flatShading: true, roughness: 0.9, metalness: 0.05 });
    const body = new THREE.Mesh(this.unitCyl(0.3, 0.35, 6, 'cactusBody'), cactusMat);
    body.scale.set(1, height, 1);
    body.position.y = height / 2; body.castShadow = true; body.receiveShadow = true;
    group.add(body);
    if (Math.random() < 0.7) {
      const armH = 1.2 + Math.random();
      const arm = new THREE.Mesh(this.unitCyl(0.2, 0.25, 5, 'cactusArm'), cactusMat);
      arm.scale.set(1, armH, 1);
      arm.position.set(0.6, height * 0.4, 0); arm.rotation.z = -Math.PI / 3; arm.castShadow = true;
      group.add(arm);
      const armUp = new THREE.Mesh(this.unitCyl(0.18, 0.2, 5, 'cactusArmUp'), cactusMat);
      armUp.scale.set(1, armH * 0.7, 1);
      armUp.position.set(1.0, height * 0.5 + armH * 0.3, 0); armUp.castShadow = true;
      group.add(armUp);
    }
    group.position.set(x, 0, z);
    return { mesh: group, x, z, type: 'cactus', collidable: true, radius: 1.2, height: height };
  }


  private createSandDune(x: number, z: number): TerrainObject {
    const size = 3 + Math.random() * 3;
    const duneMat = this.mat({ color: 0xd8aa78, vertexColors: true, roughness: 0.98, emissive: 0xa47544, emissiveIntensity: 0.05 });
    const dune = new THREE.Mesh(this.moundGeo(Math.floor(Math.random() * 3)), duneMat);
    dune.scale.set(size * 1.5, size * 0.3, size);
    dune.position.set(x, -0.05, z);
    dune.receiveShadow = true; dune.rotation.y = Math.random() * Math.PI * 2;
    return { mesh: dune, x, z, type: 'bush', collidable: false, radius: size };
  }

  private createGnarledTree(x: number, z: number): TerrainObject {
    const group = new THREE.Group();
    const height = 6 + Math.random() * 4;
    const trunkMat = this.mat({ color: 0x3f3024, vertexColors: true, roughness: 0.95, metalness: 0.04 });
    const trunk = new THREE.Mesh(this.trunkGeo(0.25, 0.6, Math.floor(Math.random() * 3), 'gnarled'), trunkMat);
    trunk.scale.set(1, height, 1);
    trunk.rotation.z = (Math.random() - 0.5) * 0.3; trunk.castShadow = true; trunk.receiveShadow = true;
    group.add(trunk);
    const trunk2 = new THREE.Mesh(this.trunkGeo(0.15, 0.4, Math.floor(Math.random() * 3), 'gnarled2'), trunkMat);
    trunk2.scale.set(1, height * 0.7, 1);
    trunk2.position.set(0.4, -height * 0.15, 0.3); trunk2.rotation.z = (Math.random() - 0.5) * 0.5; trunk2.castShadow = true;
    group.add(trunk2);
    const fColors = [0x2a4a23, 0x20401b, 0x37592d];
    for (let i = 0; i < 5; i++) {
      const color = fColors[i % fColors.length];
      const foliageMat = this.mat(
        { color, vertexColors: true, emissive: color, emissiveIntensity: 0.12 },
        { wind: { amp: 0.1, y0: -1.0, y1: 1.0, speed: 0.7 }, foliage: { y0: -1.0, y1: 1.0, translucency: 0.18 } },
      );
      const size = i < 3 ? 2.1 - i * 0.4 : 1.2 + Math.random() * 0.4;
      // Lobed clump paired with its colour (3 batches, as before).
      const foliage = new THREE.Mesh(this.clumpGeo(i % 3), foliageMat);
      foliage.scale.set(size, size * 0.68, size);
      foliage.rotation.y = Math.random() * Math.PI * 2;
      foliage.position.set(
        (Math.random() - 0.5) * (i < 3 ? 2 : 3.4),
        height / 2 + (i < 3 ? i * 1.1 : 0.4 + Math.random() * 1.2),
        (Math.random() - 0.5) * (i < 3 ? 2 : 3.4),
      );
      foliage.castShadow = true;
      group.add(foliage);
    }
    const fungusMat = this.mat(
      { color: 0x000000, emissive: 0x6affc0, emissiveIntensity: 1.8, flatShading: true },
      { pulse: { speed: 1.1, depth: 0.5 } },
    );
    for (let i = 0; i < 3; i++) {
      const a = Math.random() * Math.PI * 2;
      const fungus = new THREE.Mesh(this.unitCyl(0.32, 0.1, 6, 'fungus'), fungusMat);
      fungus.scale.set(1, 0.16, 1);
      fungus.position.set(Math.cos(a) * 0.4, -height * 0.2 + i * height * 0.22, Math.sin(a) * 0.4);
      fungus.rotation.z = Math.PI / 2 - 0.3; fungus.rotation.y = -a;
      group.add(fungus);
    }
    const mossMat = this.mat({ color: 0x4a6a3a, flatShading: true, emissive: 0x2a4a2a, emissiveIntensity: 0.15 });
    for (let i = 0; i < 3; i++) {
      const moss = new THREE.Mesh(this.unitCyl(0.02, 0.05, 3, 'gnarledMoss'), mossMat);
      moss.scale.set(1, 1.5 + Math.random(), 1);
      moss.position.set((Math.random() - 0.5) * 2.5, height * 0.3, (Math.random() - 0.5) * 2.5);
      group.add(moss);
    }
    // Root knees (Medium+): swamp trees push woody knees up through the muck
    // around their base — the signature bald-cypress silhouette. Pooled geo +
    // the trunk material → instancer batch fill, no new draws.
    if (this.richProps) {
      const kneeGeo = this.vcGeo('swampKnee', () => new THREE.ConeGeometry(0.4, 1, 5));
      const kneeCount = 2 + Math.floor(Math.random() * 3);
      for (let i = 0; i < kneeCount; i++) {
        const a = Math.random() * Math.PI * 2;
        const r = 0.9 + Math.random() * 1.3;
        const kneeH = 0.5 + Math.random() * 0.7;
        const knee = new THREE.Mesh(kneeGeo, trunkMat);
        knee.scale.set(0.5 + Math.random() * 0.3, kneeH, 0.5);
        knee.position.set(Math.cos(a) * r, -height / 2 + kneeH / 2, Math.sin(a) * r);
        knee.rotation.z = (Math.random() - 0.5) * 0.3;
        knee.castShadow = true; knee.receiveShadow = true;
        group.add(knee);
      }
    }
    group.position.set(x, height / 2, z);
    const canopy = { y0: height - 0.6, y1: height + 2.6, r: 2.2 };
    return { mesh: group, x, z, type: 'tree', collidable: true, radius: 2.5, height: 99, canopy };
  }


  private createSwampStone(x: number, z: number): TerrainObject {
    const size = 0.8 + Math.random() * 1.2;
    const stoneMat = this.mat({ color: 0x415241, vertexColors: true, roughness: 0.85, metalness: 0.06, emissive: 0x1a2a1a, emissiveIntensity: 0.08 });
    const stone = new THREE.Mesh(this.rockGeo(Math.floor(Math.random() * BiomeSystem.ROCK_VARIANTS)), stoneMat);
    stone.scale.set(size, size * 0.6, size);
    stone.castShadow = true; stone.receiveShadow = true;
    stone.rotation.y = Math.random() * Math.PI * 2;
    stone.position.set(x, stone.scale.y * 0.3, z);
    return { mesh: stone, x, z, type: 'rock', collidable: true, radius: size + 0.3, height: size * 0.8 };
  }

  private createPoisonMushrooms(x: number, z: number): TerrainObject {
    const group = new THREE.Group();
    const stemMat = this.mat({ color: 0x8a8a7a, flatShading: true });
    const capGlow: DynamicFx = { pulse: { speed: 1.0, depth: 0.45 } };
    const capPurple = this.mat({ color: 0x8a44aa, emissive: 0x8a44aa, emissiveIntensity: 0.4, flatShading: true }, capGlow);
    const capGreen = this.mat({ color: 0x44aa66, emissive: 0x44aa66, emissiveIntensity: 0.4, flatShading: true }, capGlow);
    for (let i = 0; i < 3 + Math.floor(Math.random() * 4); i++) {
      const h = 0.3 + Math.random() * 0.6;
      const stem = new THREE.Mesh(this.unitCyl(0.06, 0.08, 4, 'poisonStem'), stemMat);
      stem.scale.set(1, h, 1);
      const cap = new THREE.Mesh(this.unitSphere(5, 3, 'poisonCap'), Math.random() > 0.5 ? capPurple : capGreen);
      const capR = 0.2 + Math.random() * 0.15;
      cap.scale.set(capR, capR * 0.5, capR);
      cap.position.y = h / 2 + 0.08; stem.position.y = h / 2;
      const m = new THREE.Group(); m.add(stem); m.add(cap);
      m.position.set((Math.random() - 0.5) * 1.8, 0, (Math.random() - 0.5) * 1.8);
      group.add(m);
    }
    group.position.set(x, 0, z);
    return { mesh: group, x, z, type: 'bush', collidable: false, radius: 1.2 };
  }


  private createMudMound(x: number, z: number): TerrainObject {
    const size = 2 + Math.random() * 2;
    const moundMat = this.mat({ color: 0x40372c, vertexColors: true, roughness: 0.95, metalness: 0.04, emissive: 0x1a1a10, emissiveIntensity: 0.05 });
    const heap = new THREE.Mesh(this.moundGeo(Math.floor(Math.random() * 3)), moundMat);
    heap.scale.set(size, size * 0.45, size);
    heap.position.set(x, -0.06, z);
    heap.rotation.y = Math.random() * Math.PI * 2;
    heap.castShadow = true; heap.receiveShadow = true;
    return { mesh: heap, x, z, type: 'boulder', collidable: true, radius: size + 0.5, height: size * 0.6 };
  }

  private createToxicPool(x: number, z: number): TerrainObject {
    // TOXIN BLOOM — since the swamp floor is now one global sheet of standing
    // water (TerrainSystem uTSwampWater), the old bright emissive disc
    // (opacity 0.85, emissive 0.6, 10 segments) floated on it as a flat NEON
    // OCTAGON under bloom — the "green texture" the user flagged. Redesigned
    // as a barely-raised, mostly-transparent film of concentrated toxins with
    // a faint glow, plus a few small luminous gas bubbles breaking the
    // surface — reads as a poisoned upwelling IN the water, not a decal on it.
    const radius = 2 + Math.random() * 2;
    const group = new THREE.Group();
    const filmMat = this.mat({
      color: 0x123f22, emissive: 0x2fae52, emissiveIntensity: 0.18,
      roughness: 0.3, metalness: 0.1, transparent: true, opacity: 0.38,
    }, { pulse: { speed: 0.7, depth: 0.4 } });
    const film = new THREE.Mesh(this.circle(1, 24), filmMat);
    film.scale.setScalar(radius);
    film.rotation.x = -Math.PI / 2; film.position.y = 0.04; film.receiveShadow = true;
    group.add(film);
    // A denser luminous core where the toxins well up — still far below the
    // bloom threshold; it reads as depth, not a light source.
    const coreMat = this.mat({
      color: 0x0e3019, emissive: 0x3fd167, emissiveIntensity: 0.32,
      roughness: 0.25, metalness: 0.1, transparent: true, opacity: 0.42,
    }, { pulse: { speed: 0.9, depth: 0.5 } });
    const core = new THREE.Mesh(this.circle(1, 24), coreMat);
    core.scale.setScalar(radius * 0.45);
    core.rotation.x = -Math.PI / 2; core.position.y = 0.05;
    group.add(core);
    // Gas bubbles working up through the bloom — small, dim, sparse.
    const bubbleMat = this.mat({
      color: 0x0a2413, emissive: 0x54d67c, emissiveIntensity: 0.7,
      transparent: true, opacity: 0.7, flatShading: true,
    }, { pulse: { speed: 1.5, depth: 0.55 } });
    const bubbleGeo = this.unitSphere(5, 4, 'toxinBubble');
    const bubbleCount = 3 + Math.floor(Math.random() * 3);
    for (let i = 0; i < bubbleCount; i++) {
      const a = Math.random() * Math.PI * 2;
      const r = Math.random() * radius * 0.7;
      const s = 0.06 + Math.random() * 0.09;
      const bubble = new THREE.Mesh(bubbleGeo, bubbleMat);
      bubble.scale.set(s, s * 0.6, s);
      bubble.position.set(Math.cos(a) * r, 0.05, Math.sin(a) * r);
      group.add(bubble);
    }
    group.position.set(x, 0, z);
    // Slow, survivable corrosion — a zone to avoid, not an instant death.
    return { mesh: group, x, z, type: 'water', collidable: false, radius, hazard: 'toxic' };
  }

  private createHollowLog(x: number, z: number): TerrainObject {
    const group = new THREE.Group();
    const length = 3 + Math.random() * 3;
    const logMat = this.mat({ color: 0x2a2018, flatShading: true, roughness: 0.95 });
    const log = new THREE.Mesh(this.unitCyl(0.7, 0.8, 6, 'hollowLog'), logMat);
    log.scale.set(1, length, 1);
    log.rotation.z = Math.PI / 2; log.position.y = 0.7;
    log.castShadow = true; log.receiveShadow = true;
    group.add(log);
    const holeMat = this.mat({ color: 0x0a0808 });
    const hole = new THREE.Mesh(this.circle(0.5, 6), holeMat);
    hole.position.set(length / 2, 0.7, 0); hole.rotation.y = Math.PI / 2;
    group.add(hole);
    group.position.set(x, 0, z); group.rotation.y = Math.random() * Math.PI;
    return { mesh: group, x, z, type: 'tree', collidable: true, radius: 2, height: 2 };
  }

  private createConcreteWall(x: number, z: number): TerrainObject {
    const group = new THREE.Group();
    const height = 3 + Math.random() * 2;
    const width = 3 + Math.random() * 4;
    const wallMat = this.mat({ color: 0x6a6a62, flatShading: true, roughness: 0.9, metalness: 0.15, emissive: 0x2a2a24, emissiveIntensity: 0.05 });
    const box = this.unitBox('concrete');
    const wall = new THREE.Mesh(box, wallMat);
    wall.scale.set(width, height, 0.8);
    wall.position.y = height / 2; wall.castShadow = true; wall.receiveShadow = true;
    group.add(wall);
    const lipMat = this.mat({ color: 0x55554e, flatShading: true, roughness: 0.9, metalness: 0.25 });
    const lip = new THREE.Mesh(box, lipMat);
    lip.scale.set(width + 0.3, 0.32, 1.05);
    lip.position.y = height + 0.16; lip.castShadow = true;
    group.add(lip);
    const postMat = this.mat({ color: 0x4d4d46, flatShading: true, roughness: 0.88, metalness: 0.3 });
    for (const sx of [-1, 1]) {
      const post = new THREE.Mesh(box, postMat);
      post.scale.set(0.32, height + 0.1, 1.0);
      post.position.set(sx * (width / 2 - 0.1), height / 2, 0);
      post.castShadow = true;
      group.add(post);
    }
    const stripeMat = this.mat({ color: 0xc8a526, flatShading: true, roughness: 0.7, emissive: 0x3a2e08, emissiveIntensity: 0.2 });
    const stripe = new THREE.Mesh(box, stripeMat);
    stripe.scale.set(width * 0.55, 0.5, 0.06);
    stripe.position.set(0, height * 0.62, 0.43);
    group.add(stripe);
    group.position.set(x, 0, z); group.rotation.y = Math.random() * Math.PI;
    return { mesh: group, x, z, type: 'tree', collidable: true, radius: width / 2 + 0.5, height: 99 };
  }

  private createSandbagPile(x: number, z: number): TerrainObject {
    const group = new THREE.Group();
    const bagMat = this.mat({ color: 0x8a7a5a, flatShading: true, roughness: 0.95 });
    const box = this.unitBox('sandbag');
    for (let row = 0; row < 2; row++) {
      for (let col = 0; col < 3 - row; col++) {
        const bag = new THREE.Mesh(box, bagMat);
        bag.scale.set(1.2, 0.5 * 0.8, 0.6);
        bag.position.set(col * 1.3 - (3 - row) * 0.65 + 0.65, row * 0.5 + 0.25, 0);
        bag.castShadow = true; bag.receiveShadow = true;
        group.add(bag);
      }
    }
    group.position.set(x, 0, z); group.rotation.y = Math.random() * Math.PI;
    return { mesh: group, x, z, type: 'rock', collidable: true, radius: 2.0, height: 1.5 };
  }

  private createSupplyCrate(x: number, z: number): TerrainObject {
    const size = 0.8 + Math.random() * 0.6;
    const group = new THREE.Group();
    const crateMat = this.mat({ color: 0x4a5a3a, flatShading: true, roughness: 0.9, metalness: 0.1 });
    const box = this.unitBox('crate');
    const crate = new THREE.Mesh(box, crateMat);
    crate.scale.setScalar(size);
    crate.position.y = size / 2; crate.castShadow = true; crate.receiveShadow = true;
    group.add(crate);
    const bandMat = this.mat({ color: 0x3a3a32, flatShading: true, roughness: 0.6, metalness: 0.5 });
    for (let i = 0; i < 2; i++) {
      const band = new THREE.Mesh(box, bandMat);
      band.scale.set(size + 0.05, 0.08, size + 0.05);
      band.position.y = size * 0.25 + i * size * 0.5;
      group.add(band);
    }
    group.position.set(x, 0, z); group.rotation.y = Math.random() * Math.PI * 0.5;
    return { mesh: group, x, z, type: 'bush', collidable: false, radius: size };
  }

  private createBunker(x: number, z: number): TerrainObject {
    const group = new THREE.Group();
    const width = 5 + Math.random() * 3;
    const depth = 4 + Math.random() * 2;
    const height = 2.5;
    const bunkerMat = this.mat({ color: 0x5a5a52, flatShading: true, roughness: 0.9, metalness: 0.2, emissive: 0x2a2a24, emissiveIntensity: 0.05 });
    const box = this.unitBox('bunker');
    const body = new THREE.Mesh(box, bunkerMat);
    body.scale.set(width, height, depth);
    body.position.y = height / 2; body.castShadow = true; body.receiveShadow = true;
    group.add(body);
    const roofMat = this.mat({ color: 0x4a4a42, flatShading: true, roughness: 0.9, metalness: 0.3 });
    const roof = new THREE.Mesh(box, roofMat);
    roof.scale.set(width + 0.5, 0.5, depth + 0.5);
    roof.position.y = height + 0.25; roof.castShadow = true;
    group.add(roof);
    const slitMat = this.mat({ color: 0x0a0a0a });
    const slit = new THREE.Mesh(box, slitMat);
    slit.scale.set(width * 0.6, 0.4, 0.2);
    slit.position.set(0, height * 0.7, depth / 2 + 0.1);
    group.add(slit);
    group.position.set(x, 0, z); group.rotation.y = Math.random() * Math.PI;
    return { mesh: group, x, z, type: 'boulder', collidable: true, radius: Math.max(width, depth) / 2 + 1, height: 3 };
  }

  private createWatchtowerFrame(x: number, z: number): TerrainObject {
    const group = new THREE.Group();
    const height = 8;
    const legMat = this.mat({ color: 0x5a5a52, flatShading: true, roughness: 0.85, metalness: 0.3 });
    const legGeo = this.unitCyl(0.15, 0.2, 4, 'towerLeg');
    const legs = [[-1.5, -1.5], [1.5, -1.5], [-1.5, 1.5], [1.5, 1.5]];
    for (const [lx, lz] of legs) {
      const leg = new THREE.Mesh(legGeo, legMat);
      leg.scale.set(1, height, 1);
      leg.position.set(lx, height / 2, lz); leg.castShadow = true;
      group.add(leg);
    }
    const platMat = this.mat({ color: 0x4a4a3a, flatShading: true, roughness: 0.9 });
    const box = this.unitBox('towerPlat');
    const platform = new THREE.Mesh(box, platMat);
    platform.scale.set(4, 0.3, 4);
    platform.position.y = height - 0.5; platform.castShadow = true; platform.receiveShadow = true;
    group.add(platform);
    const railMat = this.mat({ color: 0x6a6a5a, flatShading: true, roughness: 0.8, metalness: 0.4 });
    const railGeo = this.unitCyl(0.05, 0.05, 3, 'towerRail');
    for (const [lx, lz] of legs) {
      const rail = new THREE.Mesh(railGeo, railMat);
      rail.scale.set(1, 1.5, 1);
      rail.position.set(lx, height + 0.25, lz);
      group.add(rail);
    }
    const brace = new THREE.Mesh(box, legMat);
    brace.scale.set(0.1, 5, 0.1);
    brace.position.set(-1.5, height / 2 - 1, 0); brace.rotation.z = 0.4;
    group.add(brace);
    group.position.set(x, 0, z);
    return { mesh: group, x, z, type: 'tree', collidable: true, radius: 3, height: 99 };
  }

  private createBarrelCluster(x: number, z: number): TerrainObject {
    const group = new THREE.Group();
    const count = 2 + Math.floor(Math.random() * 3);
    const greenMat = this.mat({ color: 0x4a6a3a, flatShading: true, roughness: 0.7, metalness: 0.3 });
    const rustMat = this.mat({ color: 0x6a3a2a, flatShading: true, roughness: 0.7, metalness: 0.3 });
    const barrelGeo = this.unitCyl(0.4, 0.4, 8, 'barrel');
    for (let i = 0; i < count; i++) {
      const mat = Math.random() > 0.3 ? greenMat : rustMat;
      const barrel = new THREE.Mesh(barrelGeo, mat);
      barrel.scale.set(1, 1.2, 1);
      barrel.position.set((Math.random() - 0.5) * 2, 0.6, (Math.random() - 0.5) * 2);
      if (Math.random() > 0.7) { barrel.rotation.x = Math.PI / 2; barrel.position.y = 0.4; }
      barrel.castShadow = true; barrel.receiveShadow = true;
      group.add(barrel);
    }
    group.position.set(x, 0, z);
    return { mesh: group, x, z, type: 'rock', collidable: true, radius: 2, height: 1.5 };
  }

  private createStoneColumn(x: number, z: number): TerrainObject {
    const group = new THREE.Group();
    const height = 6 + Math.random() * 5;
    const isBroken = Math.random() > 0.5;
    const actualH = isBroken ? height * (0.4 + Math.random() * 0.4) : height;
    const stoneMat = this.mat({ color: 0x837f6f, flatShading: true, roughness: 0.92, metalness: 0.06, emissive: 0x35332b, emissiveIntensity: 0.05 });
    const darkStone = this.mat({ color: 0x5f5c4f, flatShading: true, roughness: 0.95 });
    const shaft = new THREE.Mesh(this.unitCyl(0.58, 0.68, 12, 'columnShaft'), stoneMat);
    shaft.scale.set(1, actualH, 1);
    shaft.position.y = actualH / 2; shaft.castShadow = true; shaft.receiveShadow = true;
    group.add(shaft);
    const fluteBox = this.unitBox('flute');
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2;
      const flute = new THREE.Mesh(fluteBox, darkStone);
      flute.scale.set(0.1, actualH * 0.96, 0.1);
      flute.position.set(Math.cos(a) * 0.6, actualH / 2, Math.sin(a) * 0.6);
      group.add(flute);
    }
    const base1 = new THREE.Mesh(this.unitCyl(0.95, 1.08, 8, 'base1'), darkStone);
    base1.scale.set(1, 0.32, 1);
    base1.position.y = 0.16; base1.castShadow = true;
    group.add(base1);
    const base2 = new THREE.Mesh(this.unitCyl(0.82, 0.95, 8, 'base2'), stoneMat);
    base2.scale.set(1, 0.3, 1);
    base2.position.y = 0.46;
    group.add(base2);
    if (!isBroken) {
      const capital = new THREE.Mesh(this.unitCyl(1.05, 0.62, 8, 'capital'), stoneMat);
      capital.scale.set(1, 0.5, 1);
      capital.position.y = actualH + 0.25; capital.castShadow = true;
      group.add(capital);
      const abacus = new THREE.Mesh(this.unitBox('abacus'), darkStone);
      abacus.scale.set(1.7, 0.32, 1.7);
      abacus.position.y = actualH + 0.66; abacus.castShadow = true;
      group.add(abacus);
    } else {
      const dodec = this.unitDodec(0);
      for (let i = 0; i < 3; i++) {
        const s = 0.3 + Math.random() * 0.25;
        const chunk = new THREE.Mesh(dodec, stoneMat);
        chunk.scale.setScalar(s);
        chunk.position.set((Math.random() - 0.5) * 0.7, actualH + Math.random() * 0.3, (Math.random() - 0.5) * 0.7);
        chunk.rotation.set(Math.random(), Math.random(), Math.random());
        group.add(chunk);
      }
    }
    if (Math.random() > 0.5) {
      const vineMat = this.mat({ color: 0x3a6a2a, flatShading: true, emissive: 0x2a4a1a, emissiveIntensity: 0.15 });
      const vine = new THREE.Mesh(this.unitCyl(0.03, 0.05, 3, 'columnVine'), vineMat);
      vine.scale.set(1, actualH * 0.6, 1);
      vine.position.set(0.6, actualH * 0.4, 0); vine.rotation.z = 0.1;
      group.add(vine);
    }
    group.position.set(x, 0, z);
    return { mesh: group, x, z, type: 'tree', collidable: true, radius: 1.5, height: 99 };
  }

  private createStoneDebris(x: number, z: number): TerrainObject {
    const group = new THREE.Group();
    const stoneMat = this.mat({ color: 0x6a6a5a, flatShading: true, roughness: 0.9, metalness: 0.1 });
    const box = this.unitBox('debrisBox');
    for (let i = 0; i < 3 + Math.floor(Math.random() * 3); i++) {
      const size = 0.3 + Math.random() * 0.5;
      const block = new THREE.Mesh(box, stoneMat);
      block.scale.set(size, size * 0.6, size);
      block.position.set((Math.random() - 0.5) * 2, size * 0.3, (Math.random() - 0.5) * 2);
      block.rotation.set(Math.random() * 0.5, Math.random() * Math.PI, Math.random() * 0.3);
      block.castShadow = true; block.receiveShadow = true;
      group.add(block);
    }
    group.position.set(x, 0, z);
    return { mesh: group, x, z, type: 'rock', collidable: true, radius: 1.5, height: 1.5 };
  }


  private createVineRubble(x: number, z: number): TerrainObject {
    const group = new THREE.Group();
    const rubbleMat = this.mat({ color: 0x74736a, vertexColors: true, roughness: 0.9 });
    const rubble = new THREE.Mesh(this.rockGeo(Math.floor(Math.random() * BiomeSystem.ROCK_VARIANTS), 'block'), rubbleMat);
    rubble.scale.set(0.7, 0.42, 0.7);
    rubble.position.y = 0.42 * 0.34; rubble.rotation.y = Math.random() * Math.PI * 2;
    rubble.castShadow = true;
    group.add(rubble);
    const vineMat = this.mat({ color: 0x3f7f2e, vertexColors: true, emissive: 0x2a5a1a, emissiveIntensity: 0.15 });
    for (let i = 0; i < 3; i++) {
      const s = 0.4 + Math.random() * 0.3;
      const vine = new THREE.Mesh(this.clumpGeo(i), vineMat);
      vine.scale.set(s, s * 0.55, s);
      vine.position.set((Math.random() - 0.5) * 1, 0.3 + Math.random() * 0.25, (Math.random() - 0.5) * 1);
      vine.rotation.y = Math.random() * Math.PI * 2;
      group.add(vine);
    }
    group.position.set(x, 0, z);
    return { mesh: group, x, z, type: 'bush', collidable: false, radius: 1 };
  }

  /**
   * Broadleaf tree for the overgrown ruins: a bent bark column that forks into
   * 2-3 limbs, each ending in a lobed leaf clump, plus a crown clump on top.
   * Reuses the swamp crown's wind / foliage config (one shader program) and
   * pairs clump shape with colour (3 batches).
   */
  private createBroadleafTree(x: number, z: number): TerrainObject {
    const group = new THREE.Group();
    const height = 5.5 + Math.random() * 3;
    const trunkMat = this.mat({ color: 0x5a4a3b, vertexColors: true, roughness: 0.95, emissive: 0x120d08, emissiveIntensity: 0.1 });
    const trunk = new THREE.Mesh(this.trunkGeo(0.24, 0.6, Math.floor(Math.random() * 3), 'broad'), trunkMat);
    trunk.scale.set(1, height, 1);
    trunk.position.y = height / 2;
    trunk.castShadow = true; trunk.receiveShadow = true;
    group.add(trunk);
    const leafColors = [0x3a5c24, 0x46692b, 0x33521f];
    const leafMat = (k: number) => this.mat(
      { color: leafColors[k], vertexColors: true, emissive: leafColors[k], emissiveIntensity: 0.12 },
      { wind: { amp: 0.1, y0: -1.0, y1: 1.0, speed: 0.7 }, foliage: { y0: -1.0, y1: 1.0, translucency: 0.18 } },
    );
    const addClump = (px: number, py: number, pz: number, s: number) => {
      const k = Math.floor(Math.random() * 3);
      const c = new THREE.Mesh(this.clumpGeo(k), leafMat(k));
      c.scale.set(s, s * 0.82, s);
      c.position.set(px, py, pz);
      c.rotation.y = Math.random() * Math.PI * 2;
      c.castShadow = true; c.receiveShadow = true;
      group.add(c);
    };
    const limbs = 2 + Math.floor(Math.random() * 2);
    const dir = BiomeSystem._dir;
    for (let i = 0; i < limbs; i++) {
      const a = (i / limbs) * Math.PI * 2 + Math.random() * 0.9;
      const tilt = 0.55 + Math.random() * 0.35;
      const len = 2.4 + Math.random() * 1.4;
      const baseY = height * (0.62 + Math.random() * 0.18);
      dir.set(Math.cos(a) * Math.sin(tilt), Math.cos(tilt), Math.sin(a) * Math.sin(tilt));
      const limb = new THREE.Mesh(this.trunkGeo(0.08, 0.2, i % 3, 'broadLimb'), trunkMat);
      limb.scale.set(1, len, 1);
      limb.quaternion.setFromUnitVectors(BiomeSystem.UP, dir);
      limb.position.set(dir.x * len * 0.5, baseY + dir.y * len * 0.5, dir.z * len * 0.5);
      limb.castShadow = true; limb.receiveShadow = true;
      group.add(limb);
      addClump(dir.x * len, baseY + dir.y * len + 0.5, dir.z * len, 1.9 + Math.random() * 0.7);
    }
    addClump(0, height + 1.1, 0, 2.5 + Math.random() * 0.6);
    // Fill clumps between the limb ends so the crown reads as one mass.
    for (let i = 0; i < 2; i++) {
      const a = Math.random() * Math.PI * 2;
      addClump(Math.cos(a) * 1.4, height + 0.2 + Math.random() * 0.6, Math.sin(a) * 1.4, 1.6 + Math.random() * 0.5);
    }
    group.position.set(x, 0, z);
    const canopy = { y0: height * 0.7, y1: height + 2.6, r: 3.0 };
    return { mesh: group, x, z, type: 'tree', collidable: true, radius: 1.6, height: 99, canopy };
  }

  private createBrokenWall(x: number, z: number): TerrainObject {
    const group = new THREE.Group();
    const width = 5 + Math.random() * 4;
    const height = 3 + Math.random() * 2;
    const stoneMat = this.mat({ color: 0x7a7a6a, flatShading: true, roughness: 0.9, metalness: 0.1, emissive: 0x3a3a30, emissiveIntensity: 0.05 });
    const box = this.unitBox('brokenWall');
    const wall = new THREE.Mesh(box, stoneMat);
    wall.scale.set(width, height, 1.0);
    wall.position.y = height / 2; wall.castShadow = true; wall.receiveShadow = true;
    group.add(wall);
    for (let i = 0; i < 4; i++) {
      const blockH = Math.random() * 1.5;
      const block = new THREE.Mesh(box, stoneMat);
      block.scale.set(width / 5, blockH, 1.0);
      block.position.set((i - 1.5) * width / 4, height + blockH / 2, 0); block.castShadow = true;
      group.add(block);
    }
    for (let i = 0; i < 3; i++) {
      const debris = new THREE.Mesh(box, stoneMat);
      debris.scale.set(0.5 + Math.random() * 0.5, 0.3 + Math.random() * 0.3, 0.5);
      debris.position.set((Math.random() - 0.5) * width, 0.2, 1 + Math.random());
      debris.rotation.set(Math.random() * 0.3, Math.random(), Math.random() * 0.3);
      debris.castShadow = true;
      group.add(debris);
    }
    if (Math.random() > 0.4) {
      const vineMat = this.mat({ color: 0x3a7a2a, flatShading: true, emissive: 0x2a5a1a, emissiveIntensity: 0.15 });
      const vine = new THREE.Mesh(this.unitSphere(3, 2, 'brokenWallVine'), vineMat);
      vine.scale.set(1.5, 0.4, 0.5); vine.position.set((Math.random() - 0.5) * width * 0.5, height * 0.5, 0.6);
      group.add(vine);
    }
    group.position.set(x, 0, z); group.rotation.y = Math.random() * Math.PI;
    return { mesh: group, x, z, type: 'boulder', collidable: true, radius: width / 2 + 1, height: height + 1 };
  }

  private createArchedDoorway(x: number, z: number): TerrainObject {
    const group = new THREE.Group();
    const height = 5; const width = 4;
    const stoneMat = this.mat({ color: 0x7a7a6a, flatShading: true, roughness: 0.9, metalness: 0.1 });
    const box = this.unitBox('archedBox');
    const lp = new THREE.Mesh(box, stoneMat);
    lp.scale.set(1.2, height, 1.2);
    lp.position.set(-width / 2, height / 2, 0); lp.castShadow = true; lp.receiveShadow = true;
    group.add(lp);
    const rp = new THREE.Mesh(box, stoneMat);
    rp.scale.set(1.2, height, 1.2);
    rp.position.set(width / 2, height / 2, 0); rp.castShadow = true; rp.receiveShadow = true;
    group.add(rp);
    const lintel = new THREE.Mesh(box, stoneMat);
    lintel.scale.set(width + 1.5, 1.2, 1.5);
    lintel.position.y = height + 0.5; lintel.castShadow = true;
    group.add(lintel);
    const crown = new THREE.Mesh(this.unitCone(1, 4, 'archCrown'), stoneMat);
    crown.scale.set(1, 1.5, 1);
    crown.position.y = height + 1.8; crown.castShadow = true;
    group.add(crown);
    group.position.set(x, 0, z); group.rotation.y = Math.random() * Math.PI;
    return { mesh: group, x, z, type: 'tree', collidable: true, radius: width / 2 + 1, height: 99 };
  }

  private createStatue(x: number, z: number): TerrainObject {
    const group = new THREE.Group();
    const stoneMat = this.mat({ color: 0x7a7a6a, flatShading: true, roughness: 0.85, metalness: 0.15, emissive: 0x3a3a30, emissiveIntensity: 0.05 });
    const box = this.unitBox('statueBox');
    const pedestal = new THREE.Mesh(box, stoneMat);
    pedestal.scale.set(1.5, 1.0, 1.5);
    pedestal.position.y = 0.5; pedestal.castShadow = true; pedestal.receiveShadow = true;
    group.add(pedestal);
    const body = new THREE.Mesh(box, stoneMat);
    body.scale.set(0.8, 2, 0.5);
    body.position.y = 2; body.castShadow = true;
    group.add(body);
    const head = new THREE.Mesh(this.unitSphere(5, 4, 'statueHead'), stoneMat);
    head.scale.setScalar(0.35);
    head.position.y = 3.3; head.castShadow = true;
    group.add(head);
    const arm = new THREE.Mesh(box, stoneMat);
    arm.scale.set(0.25, 1.2, 0.25);
    arm.position.set(0.55, 2.2, 0); arm.rotation.z = -0.3; arm.castShadow = true;
    group.add(arm);
    if (Math.random() > 0.4) {
      const arm2 = new THREE.Mesh(box, stoneMat);
      arm2.scale.set(0.25, 0.8, 0.25);
      arm2.position.set(-0.55, 2.4, 0); arm2.rotation.z = 0.5; arm2.castShadow = true;
      group.add(arm2);
    }
    group.position.set(x, 0, z); group.rotation.y = Math.random() * Math.PI;
    return { mesh: group, x, z, type: 'rock', collidable: true, radius: 1.5, height: 4 };
  }

  // ══════════════════════════════════════
  //  TWILIGHT VALE — gnarled dead-leaning trees with bioluminescent
  //  glowing wisps and dark monoliths. Designed to be VISUALLY distinct
  //  from the lush green deep_forest pines — twisted silhouettes
  //  against dusk sky, glowing magenta/cyan accents.
  // ══════════════════════════════════════

  private createTwilightTree(x: number, z: number): TerrainObject {
    const group = new THREE.Group();
    const height = 9 + Math.random() * 5;
    const palette = [0x1a0e22, 0x281530, 0x10081a, 0x32183f];
    const trunkColor = palette[Math.floor(Math.random() * palette.length)];
    // Twisted bare trunk — dark and weathered, slight emissive tint so
    // the silhouette catches the rim of the dusk sun without blending
    // into the dark fog.
    // Bare gnarled branches claw at the dusk sky in a slow, haunted sway
    // (shared with the trunk material — the base stays planted via the mask,
    // the crown and fingers drift). The whole silhouette breathes together.
    const trunkMat = this.mat({
      color: trunkColor, flatShading: true, roughness: 0.94, metalness: 0.05,
      emissive: 0x3a1858, emissiveIntensity: 0.18,
    }, { wind: { amp: 0.12, y0: -0.35, y1: 0.5, speed: 0.6 } });
    // REBUILT (user-reported broken trees): the old tree had TWO stacked
    // placement bugs — the centred trunk mesh sat on a ground-level group, so
    // HALF the trunk was buried (visible tree = a short pole), while the
    // branches were placed at heights computed for a ground-rooted trunk
    // (0.55–0.9 × height) — i.e. hovering in the air ABOVE the pole as a
    // detached burst of spikes. The trunk's own lean also moved it away from
    // the axis the branches were arranged around.
    //
    // Now: the trunk is raised so it spans ground → height, the haunted lean
    // lives on the GROUP (base stays planted, whole tree tilts coherently),
    // and every branch is built as a growth VECTOR — quaternion-aligned to
    // its direction with its BASE planted inside the trunk's radius, twigs
    // forking from the true branch tip. Every piece is connected wood.
    const trunk = new THREE.Mesh(this.unitCyl(0.18, 0.55, 7, 'twilightTrunk'), trunkMat);
    trunk.scale.set(1, height, 1);
    trunk.position.y = height / 2;
    trunk.castShadow = true; trunk.receiveShadow = true;
    group.add(trunk);

    // Bare branches reaching outward like fingers — NO canopy/foliage.
    // This is THE signature visual that separates twilight trees from
    // forest pines (which have full conical canopies).
    const branchMat = trunkMat;
    const up = new THREE.Vector3(0, 1, 0);
    const dir = new THREE.Vector3();
    const twigDir = new THREE.Vector3();
    const branchCount = 5 + Math.floor(Math.random() * 4);
    for (let i = 0; i < branchCount; i++) {
      const a = (i / branchCount) * Math.PI * 2 + Math.random() * 0.6;
      const branchLen = 1.6 + Math.random() * 2.2;
      const tilt = 0.55 + Math.random() * 0.65;       // radians from vertical
      const startY = height * (0.5 + Math.random() * 0.42);
      dir.set(Math.sin(tilt) * Math.cos(a), Math.cos(tilt), Math.sin(tilt) * Math.sin(a));

      const branch = new THREE.Mesh(this.unitCyl(0.05, 0.15, 5, 'twilightBranch'), branchMat);
      branch.scale.set(1, branchLen, 1);
      branch.quaternion.setFromUnitVectors(up, dir);
      // Base planted INSIDE the trunk (radius ≈ 0.22–0.35 up here), shaft
      // extending outward along the growth direction.
      branch.position.set(Math.cos(a) * 0.12, startY, Math.sin(a) * 0.12)
        .addScaledVector(dir, branchLen * 0.5);
      branch.castShadow = true;
      group.add(branch);

      // Sub-twigs forking from the branch TIP for the organic finger
      // silhouette — anchored at the real tip, angled off the parent's
      // direction, never free-floating.
      if (Math.random() > 0.35) {
        const twigCount = 1 + Math.floor(Math.random() * 2);
        for (let t = 0; t < twigCount; t++) {
          const twigLen = 0.7 + Math.random() * 1.1;
          twigDir.copy(dir);
          twigDir.x += (Math.random() - 0.5) * 0.9;
          twigDir.y += Math.random() * 0.55;
          twigDir.z += (Math.random() - 0.5) * 0.9;
          twigDir.normalize();
          const twig = new THREE.Mesh(this.unitCyl(0.02, 0.05, 4, 'twilightTwig'), branchMat);
          twig.scale.set(1, twigLen, 1);
          twig.quaternion.setFromUnitVectors(up, twigDir);
          twig.position.set(Math.cos(a) * 0.12, startY, Math.sin(a) * 0.12)
            .addScaledVector(dir, branchLen * 0.96)
            .addScaledVector(twigDir, twigLen * 0.5);
          group.add(twig);
        }
      }
    }

    // A single small glowing wisp light attached at the top — signature
    // "magical lantern in the dusk" element. Uses emissive only (no
    // PointLight) to avoid the PointLight scene-recompile cost on
    // chunk streaming.
    const wispColor = [0x9466ff, 0x4ec3ff, 0xd066ff][Math.floor(Math.random() * 3)];
    // The lantern-wisp floats and breathes — gentle vertical bob + a soft
    // brightness pulse sell it as a living will-o'-the-wisp.
    const wispMat = this.mat({
      color: 0x000000, emissive: wispColor, emissiveIntensity: 2.2, flatShading: true,
      transparent: true, opacity: 0.92,
    }, { wind: { amp: 0.05, y0: -1.0, y1: 1.0, speed: 1.0, bob: 0.22 }, pulse: { speed: 1.3, depth: 0.5 } });
    const wisp = new THREE.Mesh(this.unitSphere(6, 4, 'twilightWisp'), wispMat);
    wisp.scale.setScalar(0.18 + Math.random() * 0.08);
    wisp.position.y = height * (0.7 + Math.random() * 0.2);
    wisp.position.x = (Math.random() - 0.5) * 0.6;
    wisp.position.z = (Math.random() - 0.5) * 0.6;
    group.add(wisp);

    group.position.set(x, 0, z);
    group.rotation.y = Math.random() * Math.PI * 2;
    // Haunted lean — applied to the GROUP so the rooted base stays planted
    // and trunk + branches + wisp all tilt together (the old per-trunk lean
    // detached the trunk from its own branch cluster).
    group.rotation.z = (Math.random() - 0.5) * 0.1;
    return { mesh: group, x, z, type: 'tree', collidable: true, radius: 1.8, height: 99 };
  }

  private createTwilightStone(x: number, z: number): TerrainObject {
    // Polished obsidian-like stone with subtle purple emissive — reads
    // as ancient ritual stones rather than forest rocks.
    const size = 0.9 + Math.random() * 1.4;
    const stoneMat = this.mat({
      color: 0x16121f, vertexColors: true, roughness: 0.22, metalness: 0.55,
      emissive: 0x2a1850, emissiveIntensity: 0.12,
    });
    const stone = new THREE.Mesh(this.rockGeo(Math.floor(Math.random() * BiomeSystem.ROCK_VARIANTS)), stoneMat);
    stone.scale.set(size, size * (0.75 + Math.random() * 0.55), size);
    stone.castShadow = true; stone.receiveShadow = true;
    stone.rotation.set((Math.random() - 0.5) * 0.25, Math.random() * Math.PI * 2, (Math.random() - 0.5) * 0.25);
    stone.position.set(x, stone.scale.y * 0.34, z);
    return { mesh: stone, x, z, type: 'rock', collidable: true, radius: size + 0.3, height: size * 0.9 };
  }

  private createTwilightWisp(x: number, z: number): TerrainObject {
    // Cluster of bioluminescent wisps — floating glowing spheres around
    // a thin stem. Reads as magical / haunted swamp-fire.
    const group = new THREE.Group();
    const stemMat = this.mat({
      color: 0x281530, flatShading: true, emissive: 0x1a0e22, emissiveIntensity: 0.2,
    });
    const stem = new THREE.Mesh(this.unitCyl(0.04, 0.08, 5, 'twilightWispStem'), stemMat);
    const stemH = 0.4 + Math.random() * 0.5;
    stem.scale.set(1, stemH, 1);
    stem.position.y = stemH / 2;
    group.add(stem);

    const wispCount = 3 + Math.floor(Math.random() * 3);
    const wispColors = [0x9466ff, 0x4ec3ff, 0xd066ff, 0x66ffcf];
    for (let i = 0; i < wispCount; i++) {
      const c = wispColors[Math.floor(Math.random() * wispColors.length)];
      const wispMat = this.mat({
        color: 0x000000, emissive: c, emissiveIntensity: 1.8, flatShading: true,
        transparent: true, opacity: 0.88,
      }, { wind: { amp: 0.04, y0: -1.0, y1: 1.0, speed: 1.2, bob: 0.14 }, pulse: { speed: 1.6, depth: 0.5 } });
      const wispSize = 0.12 + Math.random() * 0.1;
      const wisp = new THREE.Mesh(this.unitSphere(6, 4, 'twilightBushWisp'), wispMat);
      wisp.scale.setScalar(wispSize);
      const a = (i / wispCount) * Math.PI * 2 + Math.random() * 0.5;
      const r = 0.18 + Math.random() * 0.25;
      wisp.position.set(
        Math.cos(a) * r,
        stemH + 0.05 + Math.random() * 0.3,
        Math.sin(a) * r,
      );
      group.add(wisp);
    }
    group.position.set(x, 0, z);
    return { mesh: group, x, z, type: 'bush', collidable: false, radius: 0.8 };
  }

  private createTwilightMonolith(x: number, z: number): TerrainObject {
    // Tall obsidian monolith — a vertical stone slab with glowing runes.
    // Distinctive against the bare-branch trees.
    const group = new THREE.Group();
    const height = 4.5 + Math.random() * 2.5;
    const width = 1.4 + Math.random() * 0.8;
    const depth = 0.8 + Math.random() * 0.4;
    const stoneMat = this.mat({
      color: 0x0c0916, flatShading: true, roughness: 0.18, metalness: 0.65,
      emissive: 0x180a30, emissiveIntensity: 0.10,
    });
    const slab = new THREE.Mesh(this.unitBox('twilightMono'), stoneMat);
    slab.scale.set(width, height, depth);
    slab.position.y = height / 2;
    slab.rotation.y = Math.random() * 0.3;
    slab.rotation.z = (Math.random() - 0.5) * 0.04;
    slab.castShadow = true; slab.receiveShadow = true;
    group.add(slab);

    // Glowing rune line down the face — emissive thin box.
    const runeColor = [0x9466ff, 0x4ec3ff, 0xd066ff][Math.floor(Math.random() * 3)];
    const runeMat = this.mat({
      color: 0x000000, emissive: runeColor, emissiveIntensity: 2.4, flatShading: true,
    }, { pulse: { speed: 0.9, depth: 0.55 } });
    const rune = new THREE.Mesh(this.unitBox('twilightRune'), runeMat);
    rune.scale.set(0.06, height * 0.55, 0.04);
    rune.position.set(0, height * 0.5, depth * 0.5 + 0.01);
    rune.rotation.copy(slab.rotation);
    group.add(rune);

    const capMat = this.mat({ color: 0x0a0612, flatShading: true, roughness: 0.4, metalness: 0.5 });
    const cap = new THREE.Mesh(this.unitBox('twilightMonoCap'), capMat);
    cap.scale.set(width + 0.2, 0.18, depth + 0.2);
    cap.position.y = height + 0.09;
    cap.rotation.y = slab.rotation.y;
    group.add(cap);

    group.position.set(x, 0, z);
    group.rotation.y = Math.random() * Math.PI;
    return { mesh: group, x, z, type: 'boulder', collidable: true, radius: width / 2 + 0.5, height: height + 0.5 };
  }

  private createTwilightShrine(x: number, z: number): TerrainObject {
    // Small ritual altar — base + brazier-like glowing orb.
    const group = new THREE.Group();
    const baseMat = this.mat({
      color: 0x0e0a18, flatShading: true, roughness: 0.4, metalness: 0.4,
    });
    const base = new THREE.Mesh(this.unitCyl(0.65, 0.78, 8, 'twilightShrineBase'), baseMat);
    base.scale.set(1, 0.5, 1);
    base.position.y = 0.25;
    base.castShadow = true; base.receiveShadow = true;
    group.add(base);

    const orbColor = 0x9466ff;
    const orbMat = this.mat({
      color: 0x000000, emissive: orbColor, emissiveIntensity: 2.8, flatShading: true,
      transparent: true, opacity: 0.92,
    }, { wind: { amp: 0.0, y0: -1.0, y1: 1.0, speed: 0.9, bob: 0.09 }, pulse: { speed: 1.1, depth: 0.5 } });
    const orb = new THREE.Mesh(this.unitSphere(10, 8, 'twilightShrineOrb'), orbMat);
    orb.scale.setScalar(0.35);
    orb.position.y = 0.78;
    group.add(orb);

    group.position.set(x, 0, z);
    group.rotation.y = Math.random() * Math.PI;
    return { mesh: group, x, z, type: 'bush', collidable: true, radius: 0.85, height: 1.2 };
  }

  private createTwilightFallenLog(x: number, z: number): TerrainObject {
    // Twisted dead log on the ground, covered in glowing fungus.
    const group = new THREE.Group();
    const length = 3.5 + Math.random() * 2.5;
    const trunkMat = this.mat({
      color: 0x1a0e22, flatShading: true, roughness: 0.92, metalness: 0.08,
    });
    const log = new THREE.Mesh(this.unitCyl(0.32, 0.4, 6, 'twilightLog'), trunkMat);
    log.scale.set(1, length, 1);
    log.rotation.z = Math.PI / 2;
    log.position.y = 0.35;
    log.castShadow = true; log.receiveShadow = true;
    group.add(log);

    const fungusColor = [0x9466ff, 0x4ec3ff, 0x66ffcf][Math.floor(Math.random() * 3)];
    const fungusMat = this.mat({
      color: 0x000000, emissive: fungusColor, emissiveIntensity: 1.9, flatShading: true,
    }, { pulse: { speed: 1.2, depth: 0.5 } });
    const patchCount = 3 + Math.floor(Math.random() * 3);
    for (let i = 0; i < patchCount; i++) {
      const t = i / patchCount;
      const patch = new THREE.Mesh(this.unitSphere(5, 3, 'twilightFungus'), fungusMat);
      const s = 0.1 + Math.random() * 0.1;
      patch.scale.set(s, s * 0.5, s);
      patch.position.set(
        (t - 0.5) * length * 0.9,
        0.65,
        (Math.random() - 0.5) * 0.2,
      );
      group.add(patch);
    }
    group.position.set(x, 0, z);
    group.rotation.y = Math.random() * Math.PI;
    return { mesh: group, x, z, type: 'tree', collidable: true, radius: 1.5, height: 0.9 };
  }
}
