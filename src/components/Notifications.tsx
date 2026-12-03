import { useRef } from 'react';
import { AnimatePresence, m } from 'motion/react';
import { useLaneSlot, LANE_TRANSITION } from './hudLane';

interface NotificationsProps {
  showWaveComplete: boolean;
  powerUpMessage?: string;
  /** Total lifetime of the callout in ms — drives the self-collapsing keyframe. */
  powerUpMessageMs?: number;
  /** Bumped per message so React remounts the callout and replays the animation. */
  powerUpMessageKey?: number;
  /** 'warn' = something was refused (amber) — e.g. left hand busy. */
  powerUpMessageTone?: 'info' | 'warn';
  t: (key: string) => string;
  /** Touch: the callout sits higher (the thumbs own the bottom band). */
  isTouch?: boolean;
}

/** Leading emoji / pictographs on a message (the art direction drops them). */
const LEADING_SYMBOLS = /^(?:\p{Extended_Pictographic}|[←-⇿☀-➿]|️|‍|\s)+/u;
/** A message that opens with a warning / lock symbol reads as a refusal. */
const WARN_SYMBOLS = /^[\s]*(?:⚠|🔒|⛔|✖)/u;

/**
 * In-run callouts.
 *
 *  • WAVE CLEARED — a cinematic band across the upper third (hairline frame,
 *    centre-out reveal), the same language as the top banner.
 *  • The CALLOUT (every showPowerMessage) — one line of tracked caps on a
 *    soft band that fades out at both ends, with a short accent tick. No
 *    boxed pill, no emoji: the old decorations are stripped at render time.
 */
const Notifications = ({
  showWaveComplete,
  powerUpMessage,
  powerUpMessageMs = 2000,
  powerUpMessageKey = 0,
  powerUpMessageTone = 'info',
  t,
  isTouch = false,
}: NotificationsProps) => {
  const raw = powerUpMessage ?? '';
  const warn = powerUpMessageTone === 'warn' || WARN_SYMBOLS.test(raw);
  const text = raw.replace(LEADING_SYMBOLS, '');
  const accent = warn ? '#ffb265' : '#2ee8b4';
  // Both live in a lane (hudLane): the wave band stacks under the top banner
  // (a mystery-box gun lands exactly as a wave clears); the callout rides the
  // bottom lane above the ability bar + tutorial card on desktop, and the end
  // of the top lane on touch (the thumbs own the bottom).
  const waveRef = useRef<HTMLDivElement>(null);
  const calloutRef = useRef<HTMLDivElement>(null);
  const waveTop = useLaneSlot('top', 'wave', waveRef, showWaveComplete);
  const calloutOffset = useLaneSlot(isTouch ? 'top' : 'bottom', 'callout', calloutRef, !!text);
  return (
    <>
      <AnimatePresence>
        {showWaveComplete && (
          <div key="wave-complete" ref={waveRef} className="pointer-events-none fixed flex justify-center" style={{ top: waveTop, left: 'var(--lane-left, 0px)', right: 'var(--lane-right, 0px)', transition: LANE_TRANSITION }}>
            <m.div
              data-hud="lane-wave"
              className="relative"
              style={{ width: 'min(var(--lane-max-w, 90vw), 760px)' }}
              initial={{ clipPath: 'inset(0 50% 0 50%)', opacity: 0 }}
              animate={{ clipPath: 'inset(0 0% 0 0%)', opacity: 1, transition: { duration: 0.5, ease: [0.16, 1, 0.3, 1] } }}
              exit={{ clipPath: 'inset(0 50% 0 50%)', opacity: 0, transition: { duration: 0.32, ease: [0.5, 0, 0.9, 0.4] } }}
            >
              <div
                className="absolute inset-0"
                style={{ background: 'linear-gradient(90deg, rgba(3,6,5,0) 0%, rgba(3,6,5,0.86) 20%, rgba(3,6,5,0.9) 50%, rgba(3,6,5,0.86) 80%, rgba(3,6,5,0) 100%)' }}
              />
              <div className="absolute inset-x-0 top-0 h-px" style={{ background: 'linear-gradient(90deg, transparent, rgba(46,232,180,0.8) 30%, rgba(46,232,180,0.8) 70%, transparent)' }} />
              <div className="absolute inset-x-0 bottom-0 h-px" style={{ background: 'linear-gradient(90deg, transparent, rgba(214,228,220,0.22) 30%, rgba(214,228,220,0.22) 70%, transparent)' }} />
              <div className={`relative flex flex-col items-center text-center ${isTouch ? 'px-8 py-2.5' : 'px-10 py-5'}`}>
                <m.span
                  className="hud-label"
                  style={{ color: '#2ee8b4', fontSize: 10.5, letterSpacing: '0.36em' }}
                  initial={{ opacity: 0, y: 5 }}
                  animate={{ opacity: 1, y: 0, transition: { delay: 0.18, duration: 0.3 } }}
                >
                  Area secured
                </m.span>
                <m.h2
                  className={`font-display mt-1 ${isTouch ? 'text-[26px]' : 'text-[40px]'} uppercase leading-none text-white`}
                  style={{ letterSpacing: '0.08em' }}
                  initial={{ opacity: 0, y: 12, scale: 1.08 }}
                  animate={{ opacity: 1, y: 0, scale: 1, transition: { type: 'spring', stiffness: 300, damping: 22, delay: 0.22 } }}
                >
                  {t('waveComplete')}
                </m.h2>
                <m.p
                  className="font-hud mt-2 text-[13px] text-white/60"
                  initial={{ opacity: 0 }}
                  animate={{ opacity: 1, transition: { delay: 0.4, duration: 0.4 } }}
                >
                  {t('nextWave')}
                </m.p>
              </div>
            </m.div>
          </div>
        )}
      </AnimatePresence>

      {/* The callout — self-contained life cycle scaled to its on-screen time:
          it eases in, holds, then folds back to the centre. Keyed per message
          so the fold always replays. */}
      {text && (
        <div
          key={powerUpMessageKey}
          ref={calloutRef}
          data-hud="lane-callout"
          className="pointer-events-none fixed"
          style={{
            left: 'var(--lane-cx, 50%)',
            ...(isTouch ? { top: calloutOffset } : { bottom: calloutOffset }),
            transition: LANE_TRANSITION,
            animation: `calloutLife ${powerUpMessageMs}ms cubic-bezier(0.16, 1, 0.3, 1) forwards`,
            willChange: 'transform, opacity, clip-path',
          }}
        >
          <div
            className="flex items-center gap-2.5 px-9 py-2"
            style={{ background: 'linear-gradient(90deg, rgba(3,6,5,0) 0%, rgba(3,6,5,0.78) 22%, rgba(3,6,5,0.78) 78%, rgba(3,6,5,0) 100%)' }}
          >
            <span className="h-3 w-[2px] flex-shrink-0" style={{ background: accent, boxShadow: `0 0 8px ${accent}` }} />
            <span
              className="hud-label whitespace-nowrap"
              style={{ fontSize: 11.5, letterSpacing: '0.16em', color: warn ? '#ffe2c2' : 'var(--hud-ink)' }}
            >
              {text}
            </span>
          </div>
        </div>
      )}

      <style>{`
        @keyframes calloutLife {
          0%   { opacity: 0; transform: translate(-50%, 10px); clip-path: inset(0 30% 0 30%); }
          10%  { opacity: 1; transform: translate(-50%, 0);    clip-path: inset(0 0 0 0); }
          84%  { opacity: 1; transform: translate(-50%, 0);    clip-path: inset(0 0 0 0); }
          100% { opacity: 0; transform: translate(-50%, -6px); clip-path: inset(0 50% 0 50%); }
        }
      `}</style>
    </>
  );
};

export default Notifications;
