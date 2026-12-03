import { useId, type CSSProperties, type ReactNode } from 'react';
import type { ThrowableKind } from '../utils/Throwables';

/**
 * Realistic side-profile weapon + gear SILHOUETTES (GTA-style HUD art).
 * ====================================================================
 *
 * One drawing per gun and per throwable, used everywhere a weapon is named on
 * screen: the combat wheel, the HUD weapon/tactical cards and the touch
 * weapon button. Every gun faces RIGHT (muzzle to the right), drawn from its
 * in-game model (GunModel.ts): a compact polymer sidearm, an M4-pattern
 * carbine, a wood-furnished pump gun, a folding-stock SMG with a vertical
 * foregrip, a scoped bolt-action, a six-barrel rotary with spade grips, an
 * RPG-pattern launcher with the warhead seated, and the Subverter deck.
 *
 * Shading is the GTA IV icon recipe: a near-white body lit from above (a
 * vertical gradient), darker gunmetal for barrels and recesses, warm grey for
 * wood, a black keyline under every part and a 1px specular rim along the top
 * edges. Plain SVG — no images to load, crisp at any size, and the `tone`
 * prop dims it for locked / empty slots.
 */

export type GunIconId = 'pistol' | 'rifle' | 'shotgun' | 'smg' | 'sniper' | 'minigun' | 'launcher' | 'subverter';

export type IconTone = 'light' | 'dim' | 'dark';

interface Palette {
  hi: string; mid: string; lo: string;      // body
  mHi: string; mLo: string;                 // gunmetal
  wHi: string; wLo: string;                 // wood
  dHi: string; dLo: string;                 // recess / dark parts
  line: string; key: string; rim: string; rimO: number;
}

const PALETTES: Record<IconTone, Palette> = {
  light: {
    hi: '#ffffff', mid: '#e3e7ea', lo: '#a4abb1',
    mHi: '#e6eaed', mLo: '#7b8389',
    wHi: '#efe2cf', wLo: '#a58d70',
    dHi: '#6e767c', dLo: '#2f3438',
    line: '#262b2f', key: '#07090a', rim: '#ffffff', rimO: 0.95,
  },
  dim: {
    hi: '#8b9296', mid: '#767d82', lo: '#5a6166',
    mHi: '#7d8489', mLo: '#4f565b',
    wHi: '#8a8378', wLo: '#655d52',
    dHi: '#474d52', dLo: '#2a2f33',
    line: '#1d2124', key: '#050607', rim: '#b5bcc1', rimO: 0.35,
  },
  dark: {
    hi: '#4b5257', mid: '#3d4348', lo: '#2b3034',
    mHi: '#454b50', mLo: '#25292c',
    wHi: '#4d463c', wLo: '#332d26',
    dHi: '#2a2f33', dLo: '#15181a',
    line: '#0c0e0f', key: '#020303', rim: '#7d858a', rimO: 0.3,
  },
};

/** Gradient ids for one icon instance (unique per mount via useId). */
interface Ids { body: string; metal: string; wood: string; dark: string; stip: string; glow: string }

const Defs = ({ ids, p }: { ids: Ids; p: Palette }) => (
  <defs>
    <linearGradient id={ids.body} x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stopColor={p.hi} />
      <stop offset="0.48" stopColor={p.mid} />
      <stop offset="1" stopColor={p.lo} />
    </linearGradient>
    <linearGradient id={ids.metal} x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stopColor={p.mHi} />
      <stop offset="1" stopColor={p.mLo} />
    </linearGradient>
    <linearGradient id={ids.wood} x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stopColor={p.wHi} />
      <stop offset="1" stopColor={p.wLo} />
    </linearGradient>
    <linearGradient id={ids.dark} x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stopColor={p.dHi} />
      <stop offset="1" stopColor={p.dLo} />
    </linearGradient>
    <linearGradient id={ids.glow} x1="0" y1="0" x2="1" y2="1">
      <stop offset="0" stopColor="#123a44" />
      <stop offset="1" stopColor="#061317" />
    </linearGradient>
    <pattern id={ids.stip} width="3.2" height="3.2" patternUnits="userSpaceOnUse">
      <circle cx="1.6" cy="1.6" r="0.62" fill={p.line} fillOpacity="0.42" />
    </pattern>
  </defs>
);

/** Shared stroke presets. */
const keyline = (p: Palette, w = 2.1) => ({ stroke: p.key, strokeWidth: w, strokeLinejoin: 'round' as const, paintOrder: 'stroke' as const });
const detail = (p: Palette, w = 1.1, o = 0.55) => ({ stroke: p.line, strokeWidth: w, strokeOpacity: o, fill: 'none', strokeLinecap: 'round' as const });
const rim = (p: Palette, w = 1) => ({ stroke: p.rim, strokeOpacity: p.rimO, strokeWidth: w, fill: 'none', strokeLinecap: 'round' as const });

type Draw = (ids: Ids, p: Palette) => ReactNode;

const f = (id: string) => `url(#${id})`;

// ── GUNS (muzzle → right) ────────────────────────────────────────────────────

const PISTOL: Draw = (i, p) => (
  <>
    {/* Frame, grip and trigger guard (polymer — a shade below the slide). */}
    <path
      d="M12 39 L137 39 L137 51 L104 51 L100 56 L97 67 Q95 74 87 74 L72 74 Q65 74 63 67 L61 61 L51 91 Q50 95 45.5 95 L22 95 Q17.5 95 18.4 90.5 L25 55 Q26 49 20 46 L13 43 Q11 42 12 39 Z
         M69 55.5 L96 55.5 L93.2 65 Q91.5 69 86.5 69 L73.5 69 Q69.5 69 68.5 65 Z"
      fill={f(i.metal)} fillRule="evenodd" {...keyline(p)}
    />
    <path d="M28 54 L58.5 54 L49.5 87 L23.5 87 Z" fill={f(i.stip)} />
    <path d="M80 55.5 Q85 60 83.5 67.5 L81 67.5 Q81.8 61.5 77.5 55.5 Z" fill={f(i.dark)} />
    <path d="M22 89 L50.5 89" {...detail(p, 1.2, 0.7)} />
    <path d="M110 44 L110 51 M118 44 L118 51 M126 44 L126 51" {...detail(p)} />
    <path d="M90 43.5 L100 43.5" {...detail(p, 1.4)} />
    {/* Slide with sights. */}
    <path d="M12 11 L20 11 L20 15 L12 15 Z M130.5 12 L135.5 12 L135.5 15 L130.5 15 Z" fill={f(i.body)} {...keyline(p, 1.6)} />
    <path d="M8 15 L134 15 Q141 15 141 21 L141 39 L8 39 Z" fill={f(i.body)} {...keyline(p)} />
    <path d="M68 17 L98 17 L98 24 L68 24 Z" fill={f(i.dark)} />
    <path d="M15 18 L15 36 M19 18 L19 36 M23 18 L23 36 M27 18 L27 36 M31 18 L31 36" {...detail(p, 1.1, 0.5)} />
    <path d="M104 33 L138 33" {...detail(p, 1, 0.35)} />
    <path d="M10 16.4 L133 16.4" {...rim(p)} />
  </>
);

const RIFLE: Draw = (i, p) => (
  <>
    {/* Collapsible stock + buffer tube. */}
    <path d="M56 30 L80 30 L80 39 L56 39 Z" fill={f(i.metal)} {...keyline(p)} />
    <path d="M4 26 L40 26 L58 31 L58 45 L40 51 L10 60 Q4 61 4 56 Z" fill={f(i.body)} {...keyline(p)} />
    <path d="M9 27 L9 58 M16 36 L50 36 M16 44 L44 44" {...detail(p, 1.1, 0.45)} />
    {/* Pistol grip. */}
    <path d="M96 48 L110 48 L101 80 Q100 83 96 83 L89 83 Q85 83 86 79 Z" fill={f(i.body)} {...keyline(p)} />
    <path d="M95 56 L105 56 M93 63 L103 63 M91 70 L101 70" {...detail(p, 1, 0.4)} />
    {/* Magazine (curved). */}
    <path d="M128 46 L146 46 L150 62 Q154 74 160 84 L145 88 Q139 77 136 66 Z" fill={f(i.metal)} {...keyline(p)} />
    <path d="M139 52 L143 64 Q146 73 151 81" {...detail(p, 1, 0.45)} />
    {/* Trigger guard + trigger. */}
    <path d="M107 47 L129 47 L126 59 L107 59 Z M110 50 L124 50 L122.2 56 L110 56 Z" fill={f(i.metal)} fillRule="evenodd" {...keyline(p, 1.7)} />
    <path d="M115 50 Q118.5 53 117.5 56 L115.6 56 Q116 53 113.6 50 Z" fill={f(i.dark)} />
    {/* Receiver. */}
    <path d="M78 22 L152 22 L152 47 L132 47 L128 51 L98 51 L92 47 L78 47 Z" fill={f(i.body)} {...keyline(p)} />
    <path d="M118 26 L140 26 L140 32 L118 32 Z" fill={f(i.dark)} />
    <circle cx="146" cy="29.5" r="2.8" fill={f(i.metal)} {...keyline(p, 1.2)} />
    <circle cx="106" cy="41" r="1.9" fill={f(i.dark)} />
    <path d="M78 36.5 L152 36.5 M84 22 L84 27" {...detail(p)} />
    {/* Handguard with M-LOK slots. */}
    <path d="M152 21 L212 21 L212 45 L152 45 Z" fill={f(i.body)} {...keyline(p)} />
    <path d="M159 35 h9 v4 h-9 Z M172 35 h9 v4 h-9 Z M185 35 h9 v4 h-9 Z M198 35 h9 v4 h-9 Z" fill={f(i.dark)} />
    <path d="M152 30 L212 30" {...detail(p, 1, 0.35)} />
    {/* Top rail + sights. */}
    <path d="M80 16.5 L210 16.5 L210 21.5 L80 21.5 Z" fill={f(i.metal)} {...keyline(p, 1.6)} />
    <path d={Array.from({ length: 25 }, (_, k) => `M${84 + k * 5} 16.5 L${84 + k * 5} 19`).join(' ')} {...detail(p, 1, 0.5)} />
    <path d="M84 16.5 L86 9 L96 9 L98 16.5 Z M205 16.5 L206.4 7.5 L210.6 7.5 L212 16.5 Z" fill={f(i.metal)} {...keyline(p, 1.5)} />
    {/* Barrel + flash hider. */}
    <path d="M212 30 L242 30 L242 36 L212 36 Z" fill={f(i.metal)} {...keyline(p)} />
    <path d="M240 28 L254 28 Q255.5 28 255.5 29.5 L255.5 36.5 Q255.5 38 254 38 L240 38 Z" fill={f(i.metal)} {...keyline(p)} />
    <path d="M244 30 L251 30 M244 36 L251 36" {...detail(p, 1.1, 0.6)} />
    <path d="M6 27.3 L39 27.3 M80 23.3 L151 23.3 M153 22.3 L211 22.3" {...rim(p)} />
  </>
);

const SHOTGUN: Draw = (i, p) => (
  <>
    {/* Wood stock with recoil pad. */}
    <path d="M4 21 Q4 16 9 16 L14 16 Q40 22 74 24 L74 41 Q62 41 56 48 Q50 52 40 54 L9 60 Q4 61 4 56 Z" fill={f(i.wood)} {...keyline(p)} />
    <path d="M4 21 Q4 16 9 16 L10 16 L10 60 L9 60 Q4 61 4 56 Z" fill={f(i.dark)} />
    <path d="M18 24 Q40 28 64 30 M22 40 Q40 40 56 36 M28 49 Q38 47 48 44" {...detail(p, 0.9, 0.4)} />
    {/* Receiver. */}
    <path d="M72 23 Q72 21 75 21 L114 21 L114 42 L72 42 Z" fill={f(i.metal)} {...keyline(p)} />
    <path d="M88 25 L106 25 L106 31 L88 31 Z" fill={f(i.dark)} />
    {/* Trigger guard. */}
    <path d="M82 41 L104 41 L102 52 Q100 55 96 55 L86 55 Q82 55 82 51 Z M85.5 44 L100.5 44 L99.2 50 Q98.4 52 95.4 52 L88 52 Q85.5 52 85.5 50 Z" fill={f(i.metal)} fillRule="evenodd" {...keyline(p, 1.7)} />
    <path d="M92 44 Q95.5 47 94.6 51 L92.8 51 Q93 47.5 90.4 44 Z" fill={f(i.dark)} />
    {/* Magazine tube + barrel. */}
    <path d="M112 29 L238 29 Q240 29 240 31 L240 35 Q240 37 238 37 L112 37 Z" fill={f(i.metal)} {...keyline(p)} />
    <path d="M112 21.5 L254 21.5 Q256.5 21.5 256.5 24 L256.5 28.5 L112 28.5 Z" fill={f(i.body)} {...keyline(p)} />
    <circle cx="252.5" cy="20" r="1.7" fill={f(i.metal)} {...keyline(p, 1)} />
    {/* Pump. */}
    <path d="M140 27 L196 27 Q200 27 200 31 L200 38 Q200 42 196 42 L140 42 Q136 42 136 38 L136 31 Q136 27 140 27 Z" fill={f(i.wood)} {...keyline(p)} />
    <path d={Array.from({ length: 8 }, (_, k) => `M${145 + k * 6.4} 30 L${145 + k * 6.4} 39`).join(' ')} {...detail(p, 1.1, 0.5)} />
    <path d="M10 17.4 L14 17.4 Q40 23 72 25 M74 22.4 L113 22.4 M113 22.9 L254 22.9 M140 28.4 L196 28.4" {...rim(p)} />
  </>
);

const SMG: Draw = (i, p) => (
  <>
    {/* Folding stock: pad + two struts. */}
    <path d="M12 24 L58 26 L58 30 L12 28 Z M12 48 L58 40 L58 44 L12 52 Z" fill={f(i.metal)} {...keyline(p, 1.7)} />
    <path d="M4 22 L12 22 L12 54 L4 54 Q2 54 2 50 L2 26 Q2 22 4 22 Z" fill={f(i.body)} {...keyline(p)} />
    {/* Grip, guard, magazine, foregrip. */}
    <path d="M86 45 L100 45 L92 80 Q91 83 87 83 L80 83 Q76 83 77 79 Z" fill={f(i.body)} {...keyline(p)} />
    <path d="M86 54 L96 54 M84 61 L94 61 M82 68 L92 68 M81 75 L90 75" {...detail(p, 1, 0.4)} />
    <path d="M118 43 L132 43 L134 92 Q134 95 131 95 L123 95 Q120 95 120 92 Z" fill={f(i.metal)} {...keyline(p)} />
    <path d="M120.5 89 L133.5 89 M126 48 L127 86" {...detail(p, 1.1, 0.5)} />
    <path d="M98 44 L118 44 L116 56 L98 56 Z M101 47 L114.4 47 L113.2 53 L101 53 Z" fill={f(i.metal)} fillRule="evenodd" {...keyline(p, 1.7)} />
    <path d="M106 47 Q109.4 49.6 108.6 53 L106.8 53 Q107 50 104.6 47 Z" fill={f(i.dark)} />
    <path d="M136 43 L148 43 L147 72 Q147 75 144 75 L140 75 Q137 75 137 72 Z" fill={f(i.body)} {...keyline(p)} />
    <path d="M138 52 L146.5 52 M138 59 L146.5 59 M138 66 L146.5 66" {...detail(p, 1, 0.45)} />
    {/* Receiver. */}
    <path d="M56 18 L150 18 L156 24 L156 44 L120 44 L116 47 L92 47 L88 44 L56 44 Z" fill={f(i.body)} {...keyline(p)} />
    <path d="M104 23 L124 23 L124 29 L104 29 Z" fill={f(i.dark)} />
    <path d="M56 33 L156 33 M66 18 L66 26" {...detail(p)} />
    <circle cx="80" cy="38" r="1.8" fill={f(i.dark)} />
    {/* Rail + sights. */}
    <path d="M60 13 L152 13 L152 18 L60 18 Z" fill={f(i.metal)} {...keyline(p, 1.5)} />
    <path d={Array.from({ length: 18 }, (_, k) => `M${64 + k * 5} 13 L${64 + k * 5} 15.5`).join(' ')} {...detail(p, 1, 0.5)} />
    <path d="M62 13 L64 7 L72 7 L74 13 Z M144 13 L145.5 6 L149.5 6 L151 13 Z" fill={f(i.metal)} {...keyline(p, 1.4)} />
    {/* Barrel + compensator. */}
    <path d="M156 27 L178 27 L178 34 L156 34 Z" fill={f(i.metal)} {...keyline(p)} />
    <path d="M176 25 L188 25 Q190 25 190 27 L190 34 Q190 36 188 36 L176 36 Z" fill={f(i.metal)} {...keyline(p)} />
    <path d="M180 27.5 L186 27.5 M180 33.5 L186 33.5" {...detail(p, 1, 0.6)} />
    <path d="M58 19.4 L149 19.4 M61 14.3 L151 14.3" {...rim(p)} />
  </>
);

const SNIPER: Draw = (i, p) => (
  <>
    {/* Stock with cheek riser + grip. */}
    <path d="M4 28 L10 26 L48 31 L60 31 L62 24 L94 24 L100 33 L100 49 L92 49 L84 70 Q82 74 77 73 L70 71 Q67 70 68 66 L72 54 L46 58 L10 64 L4 62 Z" fill={f(i.body)} {...keyline(p)} />
    <path d="M4 28 L10 26 L10 64 L4 62 Z" fill={f(i.dark)} />
    <path d="M20 40 L56 38 M64 28 L92 28 M76 56 L84 56 M74 62 L82 62" {...detail(p, 1, 0.4)} />
    {/* Receiver, bolt, guard, magazine. */}
    <path d="M98 33 L168 33 L168 47 L100 47 Z" fill={f(i.metal)} {...keyline(p)} />
    <path d="M136 44 L129 54" stroke={p.key} strokeWidth="5.4" strokeLinecap="round" />
    <path d="M136 44 L129 54" stroke={f(i.metal)} strokeWidth="3" strokeLinecap="round" />
    <circle cx="127" cy="57" r="4.4" fill={f(i.metal)} {...keyline(p, 1.6)} />
    <path d="M104 47 L126 47 L124 57 Q122 59 118 59 L108 59 Q104 59 104 55 Z M107 49.5 L122.5 49.5 L121.3 55 Q120.6 56.6 117.6 56.6 L109 56.6 Q107 56.6 107 54.6 Z" fill={f(i.metal)} fillRule="evenodd" {...keyline(p, 1.6)} />
    <path d="M114 49.5 Q117 52 116.2 55.5 L114.5 55.5 Q114.7 52.4 112.6 49.5 Z" fill={f(i.dark)} />
    <path d="M140 47 L156 47 L155 60 L141 60 Z" fill={f(i.metal)} {...keyline(p, 1.7)} />
    <path d="M98 40 L168 40" {...detail(p, 1, 0.4)} />
    {/* Barrel (tapered, fluted) + brake. */}
    <path d="M166 34.5 L280 37 L280 43 L166 45.5 Z" fill={f(i.metal)} {...keyline(p)} />
    <path d="M176 38.4 L232 39.4 M176 41.6 L232 40.8" {...detail(p, 1, 0.45)} />
    <path d="M278 34 L295 34 Q297 34 297 36 L297 44 Q297 46 295 46 L278 46 Z" fill={f(i.metal)} {...keyline(p)} />
    <path d="M282 37 L282 43 M287 37 L287 43 M292 37 L292 43" {...detail(p, 1.4, 0.65)} />
    {/* Folded bipod. */}
    <path d="M172 44 L180 44 L180 49.5 L172 49.5 Z M180 46 L226 46 Q228 46 228 47.6 Q228 49.2 226 49.2 L180 49.2 Z" fill={f(i.metal)} {...keyline(p, 1.5)} />
    {/* Scope: rings, tube, bells, turrets. */}
    <path d="M120 28 L128 28 L128 34 L120 34 Z M158 28 L166 28 L166 34 L158 34 Z" fill={f(i.metal)} {...keyline(p, 1.5)} />
    <path d="M112 16 L180 16 L180 28 L112 28 Z" fill={f(i.body)} {...keyline(p)} />
    <path d="M98 14 L114 15.5 L114 28.5 L98 30 Q96 30 96 28 L96 16 Q96 14 98 14 Z" fill={f(i.body)} {...keyline(p)} />
    <path d="M178 15 L196 10.5 L201 10.5 Q203 10.5 203 12.5 L203 31.5 Q203 33.5 201 33.5 L196 33.5 L178 29 Z" fill={f(i.body)} {...keyline(p)} />
    <path d="M140 8 L152 8 L152 16 L140 16 Z" fill={f(i.metal)} {...keyline(p, 1.6)} />
    <circle cx="146" cy="22" r="4.2" fill={f(i.metal)} {...keyline(p, 1.3)} />
    <path d="M100 18 L100 26 M198 14 L198 30 M143 8 L143 16 M149 8 L149 16" {...detail(p, 1, 0.45)} />
    <path d="M6 27.6 L10 26.6 L48 32 M63 25.4 L93 25.4 M113 17.4 L179 17.4 M179 16.3 L196 11.9 M99 15.4 L113 16.8" {...rim(p)} />
  </>
);

const MINIGUN: Draw = (i, p) => (
  <>
    {/* Spade grips + frame. */}
    <path d="M25 29 L56 29 L56 35 L25 35 Z M25 50 L56 50 L56 56 L25 56 Z" fill={f(i.metal)} {...keyline(p, 1.7)} />
    <path d="M18 14 L25 14 L25 72 L18 72 Z" fill={f(i.metal)} {...keyline(p)} />
    <path d="M6 18.5 Q6 14 10.5 14 L31 14 Q35.5 14 35.5 18.5 Q35.5 23 31 23 L10.5 23 Q6 23 6 18.5 Z M6 66.5 Q6 62 10.5 62 L31 62 Q35.5 62 35.5 66.5 Q35.5 71 31 71 L10.5 71 Q6 71 6 66.5 Z" fill={f(i.body)} {...keyline(p)} />
    <circle cx="21.5" cy="30" r="3" fill={f(i.dark)} {...keyline(p, 1)} />
    {/* Feed chute down to the belt. */}
    <path d="M70 61 L94 61 L90 78 Q86 92 70 96 L63 92 Q74 86 76 76 Z" fill={f(i.metal)} {...keyline(p)} />
    <path d="M79 66 L91 66 M78 72 L89.5 72 M76 78 L87 78 M73 84 L83 84 M69 89 L77 89" {...detail(p, 1.2, 0.55)} />
    {/* Housing + carry handle. */}
    <path d="M64 22 L64 12 Q64 8 68 8 L100 8 Q104 8 104 12 L104 22 L98 22 L98 14 L70 14 L70 22 Z" fill={f(i.metal)} {...keyline(p, 1.8)} />
    <path d="M52 22 L112 22 Q124 22 124 34 L124 50 Q124 62 112 62 L52 62 Z" fill={f(i.body)} {...keyline(p)} />
    <path d="M60 30 L60 54 M66 30 L66 54 M72 30 L72 54 M52 42 L124 42" {...detail(p, 1.1, 0.45)} />
    {/* Barrel cluster. */}
    <path d="M132 25.5 L256 25.5 L256 31.5 L132 31.5 Z M132 50.5 L256 50.5 L256 56.5 L132 56.5 Z" fill={f(i.metal)} {...keyline(p, 1.8)} />
    <path d="M132 38 L256 38 L256 44 L132 44 Z" fill={f(i.dark)} {...keyline(p, 1.8)} />
    <path d="M122 23 L132 23 Q134 23 134 25 L134 58 Q134 60 132 60 L122 60 Z M188 23 L196 23 L196 60 L188 60 Z M246 23 L256 23 Q258 23 258 25 L258 58 Q258 60 256 60 L246 60 Z" fill={f(i.body)} {...keyline(p)} />
    <path d="M54 23.4 L112 23.4 M133 26.9 L187 26.9 M197 26.9 L245 26.9 M66 9.4 L102 9.4" {...rim(p)} />
  </>
);

const LAUNCHER: Draw = (i, p) => (
  <>
    {/* Grips + shoulder pad below the tube. */}
    <path d="M148 49 L162 49 L156 80 Q155 83 151 83 L145 83 Q141 83 142 79 Z M176 49 L188 49 L187 72 Q187 75 184 75 L180 75 Q177 75 177 72 Z" fill={f(i.body)} {...keyline(p)} />
    <path d="M147 58 L157 58 M146 65 L155.4 65 M145 72 L154 72" {...detail(p, 1, 0.4)} />
    <path d="M160 52 L172 52 L170 60 L160 60 Z M163 54.4 L169.4 54.4 L168.4 58 L163 58 Z" fill={f(i.metal)} fillRule="evenodd" {...keyline(p, 1.4)} />
    <path d="M48 50 L76 50 L74 58 Q73 60 70 60 L52 60 Q49 60 48 58 Z" fill={f(i.dark)} {...keyline(p, 1.6)} />
    {/* Venturi + tube. */}
    <path d="M4 26 L30 36 L30 52 L4 62 Q2 62 2 59 L2 29 Q2 26 4 26 Z" fill={f(i.metal)} {...keyline(p)} />
    <path d="M28 37 L214 37 L214 51 L28 51 Z" fill={f(i.metal)} {...keyline(p)} />
    {/* Wood heat shield. */}
    <path d="M90 33 L146 33 Q150 33 150 37 L150 51 Q150 55 146 55 L90 55 Q86 55 86 51 L86 37 Q86 33 90 33 Z" fill={f(i.wood)} {...keyline(p)} />
    <path d="M94 38 Q118 36 142 39 M94 44 Q118 45 142 43 M96 50 Q116 49 140 50" {...detail(p, 0.9, 0.4)} />
    {/* Optic + front post. */}
    <path d="M140 24 L162 24 Q164 24 164 26 L164 32 Q164 34 162 34 L140 34 Z M133 25.5 L140 24.5 L140 33.5 L133 32.5 Z" fill={f(i.body)} {...keyline(p, 1.7)} />
    <path d="M150 34 L154 34 L154 37 L150 37 Z" fill={f(i.metal)} {...keyline(p, 1.2)} />
    <path d="M200 37 L201 29 L204 29 L205 37 Z" fill={f(i.metal)} {...keyline(p, 1.3)} />
    {/* Warhead: booster, bulb, nose. */}
    <path d="M212 39.5 L227 39.5 L227 48.5 L212 48.5 Z" fill={f(i.metal)} {...keyline(p)} />
    <path d="M226 35 L250 30.5 Q262 30.5 268 40 L270 44 L268 48 Q262 57.5 250 57.5 L226 53 Z" fill={f(i.body)} {...keyline(p)} />
    <path d="M268 40 L286 44 L268 48 Z" fill={f(i.metal)} {...keyline(p, 1.7)} />
    <path d="M238 33 L238 55 M250 31 L250 57" {...detail(p, 1, 0.4)} />
    <path d="M30 38.4 L213 38.4 M88 34.4 L148 34.4 M228 36 L250 32 Q260 32 265 38" {...rim(p)} />
  </>
);

const SUBVERTER: Draw = (i, p) => (
  <>
    {/* Side grip. */}
    <path d="M8 46 L22 44 L25 70 L11 72 Q7 72 7 68 Z" fill={f(i.body)} {...keyline(p)} />
    <path d="M10 52 L22 50.4 M11 58 L23 56.4 M12 64 L24 62.6" {...detail(p, 1, 0.45)} />
    {/* Case thickness (bottom face), then the slab. */}
    <path d="M31 88 L152 80 L152 86 Q152 88 150 88.2 L33 96 Q30 96 30 93 Z" fill={f(i.dark)} {...keyline(p)} />
    <path d="M24 30 L148 22 Q153 22 153 27 L156 76 Q156 80 152 80.3 L31 88 Q26 88 26 84 L19 35 Q19 30 24 30 Z" fill={f(i.body)} {...keyline(p)} />
    {/* Screen with scrolling code. */}
    <path d="M35 38 L140 31.5 L143 70 L39 77.5 Z" fill={f(i.glow)} {...keyline(p, 1.4)} />
    <path d="M42 45 L96 41.6 M42 51 L118 46 M43 57 L84 54.4 M44 63 L126 57.6 M45 69 L104 65.6" stroke="#7fe9ff" strokeOpacity="0.85" strokeWidth="1.6" strokeLinecap="round" fill="none" />
    <path d="M104 41 L128 39.4" stroke="#ff9a52" strokeOpacity="0.9" strokeWidth="1.6" strokeLinecap="round" />
    {/* Intrusion chips seated in the top edge. */}
    <path d="M58 21 L68 20.3 L68.6 28.6 L58.6 29.3 Z M80 19.6 L90 18.9 L90.6 27.3 L80.6 28 Z M102 18.2 L112 17.5 L112.6 25.8 L102.6 26.5 Z" fill={f(i.metal)} {...keyline(p, 1.4)} />
    {/* Emitter housing + twin prongs. */}
    <path d="M153 42 L174 38.5 L175 55 L155 59 Z" fill={f(i.metal)} {...keyline(p)} />
    <path d="M174 40 L200 34 Q203 33.4 203.5 36.4 Q204 39 201 39.8 L175 46 Z M175 49 L201 49.8 Q204 50 204 53 Q204 56 201 56 L175 55 Z" fill={f(i.metal)} {...keyline(p, 1.6)} />
    <circle cx="164" cy="49" r="3" fill="#7fe9ff" fillOpacity="0.9" />
    <path d="M26 31.6 L147 23.6" {...rim(p)} />
  </>
);

const GUNS: Record<GunIconId, { vb: string; draw: Draw }> = {
  pistol: { vb: '0 0 150 100', draw: PISTOL },
  rifle: { vb: '0 0 260 92', draw: RIFLE },
  shotgun: { vb: '0 0 262 64', draw: SHOTGUN },
  smg: { vb: '0 0 194 100', draw: SMG },
  sniper: { vb: '0 0 300 80', draw: SNIPER },
  minigun: { vb: '0 0 262 100', draw: MINIGUN },
  launcher: { vb: '0 0 290 88', draw: LAUNCHER },
  subverter: { vb: '0 0 208 100', draw: SUBVERTER },
};

// ── THROWABLES ───────────────────────────────────────────────────────────────

const FRAG: Draw = (i, p) => (
  <>
    <circle cx="28" cy="25" r="8" fill="none" stroke={p.key} strokeWidth="5" />
    <circle cx="28" cy="25" r="8" fill="none" stroke={f(i.metal)} strokeWidth="2.6" />
    <path d="M35 29 L42 31" stroke={p.key} strokeWidth="3.4" strokeLinecap="round" />
    <path d="M35 29 L42 31" stroke={f(i.metal)} strokeWidth="1.6" strokeLinecap="round" />
    <circle cx="46" cy="63" r="29" fill={f(i.body)} {...keyline(p)} />
    <path d="M18 62 Q46 70 74 62" {...detail(p, 1.2, 0.45)} />
    <path d="M30 42 Q38 36 48 35" {...rim(p, 1.4)} />
    <path d="M38 30 L56 30 L56 37 L38 37 Z M40 24 L54 24 L56 30 L38 30 Z" fill={f(i.metal)} {...keyline(p, 1.7)} />
    <path d="M55 25.5 Q66 25.5 70 33.5 Q76 46 73 60 L69 59 Q71 46 66 36.5 Q63 31 55 31 Z" fill={f(i.metal)} {...keyline(p, 1.7)} />
  </>
);

const STICKY: Draw = (i, p) => (
  <>
    <path d="M10 42 L22 31 L96 31 L88 42 Z" fill={f(i.body)} {...keyline(p)} />
    <path d="M88 42 L96 31 L96 70 L88 81 Z" fill={f(i.metal)} {...keyline(p)} />
    <path d="M10 42 L88 42 L88 81 L10 81 Z" fill={f(i.body)} {...keyline(p)} />
    <path d="M26 42 L34 42 L34 81 L26 81 Z M64 42 L72 42 L72 81 L64 81 Z M30 31.5 L38 31.5 L34 42 L26 42 Z M68 31.5 L76 31.5 L72 42 L64 42 Z" fill={f(i.dark)} fillOpacity="0.85" />
    <path d="M42 50 L58 50 M42 56 L60 56 M42 62 L54 62" {...detail(p, 1.1, 0.45)} />
    <path d="M60 22 L71 6" stroke={p.key} strokeWidth="3.6" strokeLinecap="round" />
    <path d="M60 22 L71 6" stroke={f(i.metal)} strokeWidth="1.8" strokeLinecap="round" />
    <path d="M40 22 L62 22 L64 33 L38 33 Z" fill={f(i.metal)} {...keyline(p, 1.7)} />
    <circle cx="56" cy="27.4" r="2.3" fill="#ff4d4d" />
    <path d="M44 33 Q40 38 36 42" stroke={p.key} strokeWidth="1.8" fill="none" />
    <path d="M12 43.4 L87 43.4 M23 32.4 L95 32.4" {...rim(p)} />
  </>
);

const THERMITE: Draw = (i, p) => (
  <>
    <circle cx="28" cy="17" r="6.5" fill="none" stroke={p.key} strokeWidth="4.6" />
    <circle cx="28" cy="17" r="6.5" fill="none" stroke={f(i.metal)} strokeWidth="2.2" />
    <path d="M32 28 L68 28 L68 87 Q68 92 63 92 L37 92 Q32 92 32 87 Z" fill={f(i.body)} {...keyline(p)} />
    <path d="M32 50 L68 50 L68 66 L32 66 Z" fill={f(i.dark)} fillOpacity="0.8" />
    <path d="M38 55 L58 55 M38 60.5 L52 60.5" stroke="#ffb265" strokeOpacity="0.9" strokeWidth="1.6" strokeLinecap="round" />
    <path d="M36 18 L64 18 Q66 18 66 20 L66 28 L34 28 L34 20 Q34 18 36 18 Z" fill={f(i.metal)} {...keyline(p, 1.7)} />
    <path d="M64 19.5 Q72 21.5 72 31 L72 62 L68 62 L68 31 Q68 26 64 25 Z" fill={f(i.metal)} {...keyline(p, 1.6)} />
    <path d="M36 32 L36 86" {...rim(p, 1.4)} />
  </>
);

const KNIFE: Draw = (i, p) => (
  <g transform="rotate(40 50 50)">
    <path d="M50 3 Q56.5 22 57.5 44 L42.5 44 Q43.5 22 50 3 Z" fill={f(i.body)} {...keyline(p)} />
    <path d="M50 7 L50 43" {...detail(p, 1, 0.5)} />
    <path d="M42.5 44 L57.5 44 L55.5 50 L44.5 50 Z" fill={f(i.metal)} {...keyline(p, 1.7)} />
    <path d="M44.5 50 L55.5 50 L56.5 92 Q56.5 97 50 97 Q43.5 97 43.5 92 Z M50 59.4 a2.8 2.8 0 1 0 0.01 0 Z M50 71.4 a2.8 2.8 0 1 0 0.01 0 Z M50 83.4 a2.8 2.8 0 1 0 0.01 0 Z" fill={f(i.dark)} fillRule="evenodd" {...keyline(p, 1.8)} />
    <path d="M47.6 10 Q45 26 44.2 42" {...rim(p, 1.2)} />
  </g>
);

const HIJACK: Draw = (i, p) => (
  <g transform="rotate(32 50 52)">
    <path d="M44 38 L56 38 L52.4 90 L50 98 L47.6 90 Z" fill={f(i.metal)} {...keyline(p)} />
    <path d="M50 44 L50 84 M47.4 52 L52.6 52 M47.8 64 L52.2 64" {...detail(p, 1, 0.55)} />
    <path d="M44.5 40 L33 54 L45 50 Z M55.5 40 L67 54 L55 50 Z" fill={f(i.body)} {...keyline(p, 1.6)} />
    <path d="M50 11 L62.1 18 L62.1 32 L50 39 L37.9 32 L37.9 18 Z" fill={f(i.body)} {...keyline(p)} />
    <circle cx="50" cy="25" r="5.4" fill="#7fe9ff" fillOpacity="0.92" {...keyline(p, 1.2)} />
    <path d="M40 19 L50 13.4 L60 19" {...rim(p, 1.2)} />
  </g>
);

const EMP: Draw = (i, p) => (
  <>
    <path d="M14 46 L14 62 A36 14 0 0 0 86 62 L86 46 Z" fill={f(i.metal)} {...keyline(p)} />
    <path d="M14 52 A36 14 0 0 0 86 52 M14 57 A36 14 0 0 0 86 57" {...detail(p, 1.2, 0.5)} />
    <ellipse cx="50" cy="46" rx="36" ry="14" fill={f(i.body)} {...keyline(p)} />
    <ellipse cx="50" cy="44" rx="13" ry="5.4" fill="#7fe9ff" fillOpacity="0.85" {...keyline(p, 1.3)} />
    <path d="M24 40 L28 42 M76 40 L72 42 M50 33 L50 36.6 M30 53 L33 51 M70 53 L67 51" {...detail(p, 1.6, 0.6)} />
    <path d="M20 41 Q34 33 50 32.6" {...rim(p, 1.3)} />
  </>
);

const DECOY: Draw = (i, p) => (
  <>
    <path d="M64 40 L74 9" stroke={p.key} strokeWidth="3.8" strokeLinecap="round" />
    <path d="M64 40 L74 9" stroke={f(i.metal)} strokeWidth="1.9" strokeLinecap="round" />
    <circle cx="74.6" cy="8" r="3.4" fill={f(i.body)} {...keyline(p, 1.4)} />
    <path d="M36 40 Q36 26 50 26 Q58 26 60 34" fill="none" stroke={p.key} strokeWidth="5" strokeLinecap="round" />
    <path d="M36 40 Q36 26 50 26 Q58 26 60 34" fill="none" stroke={f(i.metal)} strokeWidth="2.6" strokeLinecap="round" />
    <path d="M30 38 L70 38 Q76 38 76 44 L76 86 Q76 92 70 92 L30 92 Q24 92 24 86 L24 44 Q24 38 30 38 Z" fill={f(i.body)} {...keyline(p)} />
    <path d="M32 50 L68 50 L68 76 L32 76 Z" fill={f(i.dark)} />
    <path d="M36 54 L64 54 M36 59 L64 59 M36 64 L64 64 M36 69 L64 69 M36 73.4 L64 73.4" stroke={p.mid} strokeOpacity="0.55" strokeWidth="1.4" strokeLinecap="round" />
    <circle cx="66" cy="84" r="2.3" fill="#ffb265" />
    <path d="M30 39.6 L70 39.6" {...rim(p)} />
  </>
);

const GEAR: Record<ThrowableKind, Draw> = {
  frag: FRAG, sticky: STICKY, thermite: THERMITE, knife: KNIFE, hijack: HIJACK, emp: EMP, decoy: DECOY,
};

// ── Components ───────────────────────────────────────────────────────────────

function useIds(): Ids {
  const raw = useId().replace(/[^a-zA-Z0-9_-]/g, '');
  return {
    body: `${raw}b`, metal: `${raw}m`, wood: `${raw}w`, dark: `${raw}d`, stip: `${raw}s`, glow: `${raw}g`,
  };
}

interface IconProps {
  className?: string;
  style?: CSSProperties;
  tone?: IconTone;
  /** Soft drop shadow under the art (off inside dense lists). */
  shadow?: boolean;
  title?: string;
}

const SHADOW = 'drop-shadow(0 2px 2px rgba(0,0,0,0.55))';

/** A gun's side-profile silhouette. Sized by the caller (keeps its aspect). */
export const GunIcon = ({ id, className, style, tone = 'light', shadow = true, title }: IconProps & { id: string }) => {
  const ids = useIds();
  const g = GUNS[id as GunIconId] ?? GUNS.pistol;
  const p = PALETTES[tone];
  return (
    <svg
      viewBox={g.vb}
      className={className}
      style={{ overflow: 'visible', filter: shadow ? SHADOW : undefined, ...style }}
      preserveAspectRatio="xMidYMid meet"
      role={title ? 'img' : undefined}
      aria-label={title}
      aria-hidden={title ? undefined : true}
    >
      <Defs ids={ids} p={p} />
      {g.draw(ids, p)}
    </svg>
  );
};

/** A throwable's silhouette (square art box). */
export const GearIcon = ({ kind, className, style, tone = 'light', shadow = true, title }: IconProps & { kind: ThrowableKind }) => {
  const ids = useIds();
  const draw = GEAR[kind] ?? FRAG;
  const p = PALETTES[tone];
  return (
    <svg
      viewBox="0 0 100 100"
      className={className}
      style={{ overflow: 'visible', filter: shadow ? SHADOW : undefined, ...style }}
      preserveAspectRatio="xMidYMid meet"
      role={title ? 'img' : undefined}
      aria-label={title}
      aria-hidden={title ? undefined : true}
    >
      <Defs ids={ids} p={p} />
      {draw(ids, p)}
    </svg>
  );
};
