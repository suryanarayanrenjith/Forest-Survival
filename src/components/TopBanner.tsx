import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { m } from 'motion/react';
import { useLaneSlot, LANE_TRANSITION } from './hudLane';

/**
 * TOP BANNER — the big, screen-wide announcement for moments that matter
 * (a weapon unlocked, a supply drop, a contract …).
 *
 * A dark band opens from the centre out across the top of the screen,
 * hairlines frame it, the art slides in under a light sweep, the title lands
 * — then the whole band folds back to the centre. App queues these, so two
 * unlocks on one kill play one after another rather than stacking.
 *
 * Transform / clip-path / opacity only (no layout animation, no blur).
 */
export interface TopBannerItem {
  /** Unique per banner (drives the remount + the queue). */
  id: string;
  eyebrow: string;
  title: string;
  subtitle?: string;
  /** Large art on the left of the title (a gun silhouette, an icon …). */
  art?: ReactNode;
  accent?: string;
  /** On-screen time in ms. */
  ms?: number;
  /** Art box width (px, desktop) — an icon wants a square, a gun a long strip. Default 236. */
  artWidth?: number;
  /** Title size (px, desktop) for long titles (an objective line). Default 46. */
  titleSize?: number;
}

const EASE_OUT = [0.16, 1, 0.3, 1] as const;

const TopBanner = ({ item, onDone, compact = false, slot = 'banner' }: {
  item: TopBannerItem; onDone: () => void; compact?: boolean;
  /** Which top-lane slot it occupies: the big announcement or the power line. */
  slot?: 'banner' | 'power';
}) => {
  const accent = item.accent ?? '#2ee8b4';
  const ms = item.ms ?? 3800;
  // An icon (not a gun strip) frees the band up: tighter padding, more room
  // for a long title in the narrow desktop lane (520 px at 1280 wide).
  const dense = (item.artWidth ?? 236) < 160;
  const bandRef = useRef<HTMLDivElement>(null);
  const titleRef = useRef<HTMLDivElement>(null);
  // A narrow lane (desktop 1280–1400 wide, where it is ~520–640 px) can't
  // hold a 236 px gun strip, wide padding AND a 46 px title: the title column
  // shrank to ~120 px and a word like LAUNCHER was sliced off by the band's
  // clip. There the art shrinks and the padding tightens …
  const [narrow, setNarrow] = useState(false);
  const baseSize = item.titleSize ? (compact ? Math.round(item.titleSize * 0.55) : item.titleSize) : compact ? 24 : 46;
  // … and the title steps its size down until its longest word fits the
  // column (never below 18 px). Both run before the first paint; the fit
  // waits for the narrow re-layout so it never measures the old column.
  const [fitSize, setFitSize] = useState<number | null>(null);
  useLayoutEffect(() => {
    const band = bandRef.current, el = titleRef.current;
    if (!band || !el) return;
    const wantNarrow = band.offsetWidth > 0 && band.offsetWidth < 660;
    if (wantNarrow !== narrow) { setNarrow(wantNarrow); return; }
    const cur = fitSize ?? baseSize;
    if (el.scrollWidth > el.clientWidth + 1 && cur > 18) {
      setFitSize(Math.max(18, Math.min(cur - 2, Math.floor((cur * el.clientWidth) / el.scrollWidth))));
    }
  }, [narrow, fitSize, baseSize]);
  const artW = compact ? Math.round((item.artWidth ?? 236) * 0.54) : narrow ? Math.min(item.artWidth ?? 236, 150) : item.artWidth ?? 236;
  // Stacks in the top-centre lane (hudLane) — never over the boss bar,
  // combo / streak stack or the wave band, whatever else is showing.
  const rootRef = useRef<HTMLDivElement>(null);
  const top = useLaneSlot('top', slot, rootRef);
  useEffect(() => {
    const t = window.setTimeout(onDone, ms);
    return () => window.clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [item.id]);
  return (
    <div ref={rootRef} className="pointer-events-none fixed flex justify-center" style={{ top, left: 'var(--lane-left, 0px)', right: 'var(--lane-right, 0px)', zIndex: 60, transition: LANE_TRANSITION }}>
      <m.div
        ref={bandRef}
        data-hud={`lane-${slot}`}
        className="relative"
        style={{ width: compact ? 'min(var(--lane-max-w, 94vw), 520px)' : 'min(var(--lane-max-w, 92vw), 880px)' }}
        initial={{ clipPath: 'inset(0 50% 0 50%)', opacity: 0 }}
        animate={{ clipPath: 'inset(0 0% 0 0%)', opacity: 1, transition: { duration: 0.5, ease: EASE_OUT } }}
        exit={{ clipPath: 'inset(0 50% 0 50%)', opacity: 0, transition: { duration: 0.34, ease: [0.5, 0, 0.9, 0.4] } }}
      >
        {/* The band: dark centre fading out at both ends, framed by hairlines. */}
        <div
          className="absolute inset-0"
          style={{ background: 'linear-gradient(90deg, rgba(3,6,5,0) 0%, rgba(3,6,5,0.88) 18%, rgba(3,6,5,0.92) 50%, rgba(3,6,5,0.88) 82%, rgba(3,6,5,0) 100%)' }}
        />
        <div className="absolute inset-x-0 top-0 h-px" style={{ background: `linear-gradient(90deg, transparent, ${accent}cc 30%, ${accent}cc 70%, transparent)` }} />
        <div className="absolute inset-x-0 bottom-0 h-px" style={{ background: 'linear-gradient(90deg, transparent, rgba(214,228,220,0.25) 30%, rgba(214,228,220,0.25) 70%, transparent)' }} />
        {/* One light sweep as it lands. */}
        <m.div
          className="pointer-events-none absolute inset-y-0 w-1/3"
          style={{ background: `linear-gradient(100deg, transparent, ${accent}30, transparent)` }}
          initial={{ x: '-60%' }}
          animate={{ x: '320%' }}
          transition={{ duration: 1.1, delay: 0.3, ease: [0.3, 0, 0.2, 1] }}
        />
        <div className={`relative flex items-center justify-center ${compact ? 'gap-4 px-6 py-3' : dense ? 'gap-5 px-9 py-4' : narrow ? 'gap-5 px-9 py-4' : 'gap-8 px-16 py-5'}`}>
          {item.art && (
            <m.div
              className="banner-art flex-shrink-0"
              style={{ width: artW, height: compact ? 48 : narrow && !dense ? 64 : 86 }}
              initial={{ x: 60, opacity: 0 }}
              animate={{ x: 0, opacity: 1, transition: { type: 'spring', stiffness: 260, damping: 26, delay: 0.16 } }}
            >
              {item.art}
            </m.div>
          )}
          <div className="min-w-0">
            <m.div
              className="hud-label"
              style={{ color: accent, fontSize: compact ? 9 : 11, letterSpacing: '0.34em' }}
              initial={{ opacity: 0, y: 6 }}
              animate={{ opacity: 1, y: 0, transition: { delay: 0.22, duration: 0.3, ease: EASE_OUT } }}
            >
              {item.eyebrow}
            </m.div>
            <m.div
              ref={titleRef}
              className="font-display mt-1 uppercase text-white"
              style={{ letterSpacing: '0.06em', fontSize: fitSize ?? baseSize, lineHeight: item.titleSize ? 1.08 : 1 }}
              initial={{ opacity: 0, y: 14, scale: 1.08 }}
              animate={{ opacity: 1, y: 0, scale: 1, transition: { type: 'spring', stiffness: 300, damping: 22, delay: 0.28 } }}
            >
              {item.title}
            </m.div>
            {item.subtitle && (
              <m.div
                className={`font-hud mt-2 text-white/65 ${compact ? 'text-[11px]' : 'text-[13px]'}`}
                initial={{ opacity: 0 }}
                animate={{ opacity: 1, transition: { delay: 0.45, duration: 0.4 } }}
              >
                {item.subtitle}
              </m.div>
            )}
          </div>
        </div>
      </m.div>
    </div>
  );
};

export default TopBanner;
