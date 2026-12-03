/**
 * SURFACE WEAR — the "used hardware" layer on robots, avatars and guns.
 * ====================================================================
 *
 * Real field hardware is never uniformly painted: the coat chips through to
 * bright steel along every raised bevel, rivet and panel lip; grime packs into
 * the crevices and dulls their sheen; and surfaces facing the dirt collect it.
 * This reads those cues straight from each material's OWN normal map (its
 * alpha is the source height field, its slope the bevel):
 *
 *   • EDGE WEAR — convex bevels (steep slope on a high height) break up into
 *     chips with a value-noise mask. On a painted / polymer part the coat wears
 *     through to steel (metalness up, smoother); on a bare-metal part the edge
 *     is polished brighter by handling instead.
 *   • CREVICE GRIME + SPECULAR OCCLUSION — low height darkens a touch and
 *     loses its specular sheen (roughness up), so recesses stop glinting.
 *   • UNDERSIDE GRIME (world space only) — faces turned to the ground collect
 *     a warm mud tint.
 *
 * ZERO NEW PROGRAMS: injected into each material's EXISTING onBeforeCompile
 * (robot armour, gun finish) — callers just version their cache key. Runs on
 * every preset (it is a handful of ALU + one texture read the cavity pass
 * already made hot).
 */

export interface WearOptions {
  /** 'world' for robots / avatars, 'view' for the camera-held gun. */
  space: 'world' | 'view';
  /**
   * 0..1 — how far convex edges wear through / how much grime collects.
   * Numbers are baked into the GLSL; uniform objects keep ONE program across
   * materials that need different amounts (the armour kinds: a concrete
   * relay wall must not chip to steel, a hazard plate should).
   */
  edge: number | { value: number };
  grime: number | { value: number };
  /** Chip pattern frequency in normal-map UV units. */
  chipScale?: number;
  /**
   * What a worn NON-metal edge reveals: 'steel' (painted armour chips down to
   * the metal under it) or 'scuff' (polymer / wood furniture just lightens and
   * smooths with handling). Bare metal always polishes brighter.
   */
  dielectric?: 'steel' | 'scuff';
}

type ShaderLike = { vertexShader: string; fragmentShader: string; uniforms: Record<string, { value: unknown }> };

const HEAD = `
float swHash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float swNoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(swHash(i), swHash(i + vec2(1.0, 0.0)), f.x),
             mix(swHash(i + vec2(0.0, 1.0)), swHash(i + vec2(1.0, 1.0)), f.x), f.y);
}
`;

/** Inject the wear layer (call from onBeforeCompile, AFTER any weather coat). */
export function injectSurfaceWear(shader: ShaderLike, opts: WearOptions): void {
  const world = opts.space === 'world';
  let edge: string, grime: string;
  let head = HEAD;
  if (typeof opts.edge === 'number') edge = opts.edge.toFixed(3);
  else { edge = 'uWearEdge'; shader.uniforms.uWearEdge = opts.edge; head += 'uniform float uWearEdge;\n'; }
  if (typeof opts.grime === 'number') grime = opts.grime.toFixed(3);
  else { grime = 'uWearGrime'; shader.uniforms.uWearGrime = opts.grime; head += 'uniform float uWearGrime;\n'; }
  const chip = (opts.chipScale ?? 46).toFixed(1);
  const dielectric = (opts.dielectric ?? 'steel') === 'steel'
    ? 'vec3 swBare = vec3(0.56, 0.57, 0.59); float swBareMetal = 1.0;'
    : 'vec3 swBare = min(diffuseColor.rgb * 1.35 + 0.035, vec3(0.85)); float swBareMetal = metalnessFactor;';
  if (world) {
    shader.vertexShader = 'varying vec3 vSwNrm;\n' + shader.vertexShader.replace(
      '#include <worldpos_vertex>',
      `#include <worldpos_vertex>
#ifdef USE_INSTANCING
  vSwNrm = normalize(mat3(modelMatrix) * mat3(instanceMatrix) * objectNormal);
#else
  vSwNrm = normalize(mat3(modelMatrix) * objectNormal);
#endif`,
    );
  }
  const underside = world
    ? `// Faces turned to the dirt collect a warm mud tint.
    float swUnder = smoothstep(0.1, -0.75, normalize(vSwNrm).y) * 0.55;`
    : 'float swUnder = 0.0;';
  const body = `
#ifdef USE_NORMALMAP
  {
    vec4 swS = texture2D(normalMap, vNormalMapUv);
    vec3 swN = swS.xyz * 2.0 - 1.0;
    float swSlope = clamp(1.0 - swN.z, 0.0, 1.0);
    float swH = swS.a;
    // Convex bevels + raised details, broken into chips.
    float swEdge = smoothstep(0.03, 0.15, swSlope) * smoothstep(0.5, 0.74, swH);
    float swChip = smoothstep(0.38, 0.66, swNoise(vNormalMapUv * ${chip}))
                 * (0.65 + 0.35 * swNoise(vNormalMapUv * ${chip} * 3.7));
    float swWear = clamp(swEdge * swChip * ${edge}, 0.0, 1.0);
    ${underside}
    float swCrev = (1.0 - smoothstep(0.12, 0.48, swH));
    float swGrime = clamp((swCrev * 0.6 + swUnder) * ${grime}, 0.0, 1.0);
    swWear *= 1.0 - swGrime;  // packed dirt hides the chips
    float swMetal = step(0.5, metalnessFactor);
    // Bare metal polishes brighter; a painted coat chips down to steel, a
    // polymer / wood part scuffs lighter.
    vec3 swPolish = min(diffuseColor.rgb * 1.55 + 0.06, vec3(0.92));
    ${dielectric}
    diffuseColor.rgb = mix(diffuseColor.rgb, mix(swBare, swPolish, swMetal), swWear);
    metalnessFactor = mix(metalnessFactor, swBareMetal, swWear * (1.0 - swMetal));
    roughnessFactor = mix(roughnessFactor, max(0.16, roughnessFactor * 0.55), swWear);
    // Grime: a darker, warmer, duller film (and specular occlusion).
    diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * vec3(0.58, 0.53, 0.45), swGrime);
    roughnessFactor = mix(roughnessFactor, 0.96, swGrime * 0.75 + swCrev * 0.15);
  }
#endif
`;
  shader.fragmentShader = head + shader.fragmentShader.replace(
    '#include <metalnessmap_fragment>',
    `#include <metalnessmap_fragment>\n${body}`,
  );
  if (world) shader.fragmentShader = 'varying vec3 vSwNrm;\n' + shader.fragmentShader;
}
