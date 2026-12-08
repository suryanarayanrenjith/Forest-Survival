/**
 * CHAPTER COMPLETE / EPILOGUE — between-chapter screen over the frozen scene.
 *
 * Shows what the chapter cost and changed (squad states, commendations), then
 * briefs the next chapter. After the final chapter it becomes the epilogue:
 * the ending, every Warden's fate, and the Survival unlock.
 */
import { m } from 'motion/react';
import { ArrowRight, Award, FileText, Home, Radio, Skull, Star, Timer, Users } from 'lucide-react';
import type { ClassId } from '../../utils/CharacterModels';
import { CLASS_IDS } from '../../utils/CharacterModels';
import { CAST } from '../../story/storyCast';
import type { SquadState } from '../../story/storyTypes';
import { CLASS_ICON } from './storyIcons';

export interface ChapterEndInfo {
  number: number;
  title: string;
  place: string;
  kills: number;
  timeS: number;
  falls: number;
  lead: ClassId;
  squad: Record<ClassId, SquadState>;
  /** Plain-language consequences of this chapter's choices. */
  changes: string[];
  /** Dossier entries this chapter uncovered (the mystery, explained). */
  intel?: { id: string; title: string; text: string }[];
  commendations: { name: string; description: string; rarity: string }[];
  next: { number: number; title: string; place: string; briefing: string } | null;
  ending: { title: string; text: string } | null;
  replay: boolean;
  freePlayUnlocked: boolean;
  /** Guest progress note (lost when the tab closes). */
  guest: boolean;
  /** Epilogue: what each Warden did, when the story gave them something specific. */
  fates?: Partial<Record<ClassId, string>>;
  /**
   * ARK's field report: its verdict on each objective of this attempt and
   * the bonus challenges met or missed. `tone` colours the verdict.
   */
  report?: { label: string; verdict: { text: string; tone: 'good' | 'mid' | 'bad' } | null; bonus: { label: string; done: boolean } | null }[];
  /** The escalation phase ARK ended the chapter on (1 … 5) and the difficulty it scaled from. */
  tier?: number;
  difficulty?: string;
}

const TONE: Record<'good' | 'mid' | 'bad', string> = { good: '#5cff9c', mid: '#e7efe9', bad: '#ff8a8a' };

const SHAPE = '14px 3.5px';
const RARITY: Record<string, string> = { common: '#9ca3af', rare: '#38bdf8', epic: '#c084fc', legendary: '#fbbf24' };

const STATE_LABEL: Record<SquadState, { text: string; color: string }> = {
  active: { text: 'With you', color: '#2ee8b4' },
  missing: { text: 'Missing', color: '#9ca3af' },
  away: { text: 'Elsewhere', color: '#5cc8ff' },
  injured: { text: 'Injured', color: '#ffb265' },
  lost: { text: 'Lost', color: '#ff5a5f' },
};
const FATE: Record<SquadState, string> = {
  active: 'Walked out of the Vale.',
  missing: 'Never found — still out there, somewhere.',
  away: 'Went their own way.',
  injured: 'Healing, and complaining about it.',
  lost: 'Remembered at every campfire.',
};

function fmtTime(s: number): string {
  const m = Math.floor(s / 60);
  return `${m}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
}

export default function StoryChapterEnd({ info, onContinue, onMenu }: { info: ChapterEndInfo; onContinue: () => void; onMenu: () => void }) {
  const finale = info.ending !== null;
  const accent = finale ? '#fbbf24' : '#2ee8b4';
  // The squad: one compact row per Warden between chapters (right column);
  // the epilogue's fates need room, so there it spans the full width.
  const squadBlock = (
    <div>
      <p className="hud-label mb-2" style={{ fontSize: 9 }}>{finale ? 'The Wardens' : 'The squad'}</p>
      <div className={`grid grid-cols-2 gap-2 ${finale ? 'lg:grid-cols-4' : ''}`}>
        {CLASS_IDS.map((id) => {
          const per = CAST[id];
          const st = info.squad[id];
          const Icon = CLASS_ICON[id];
          const lbl = STATE_LABEL[st];
          const card = { borderRadius: '10px 2.5px', background: 'rgba(255,255,255,0.035)', border: `1px solid ${id === info.lead ? `${per.color}88` : 'rgba(255,255,255,0.07)'}`, opacity: st === 'lost' ? 0.6 : 1 };
          const state = <span className="hud-label" style={{ fontSize: 8, color: id === info.lead ? per.color : lbl.color }}>{id === info.lead ? 'You' : lbl.text}</span>;
          // Between chapters one line per Warden (name · state); the
          // epilogue stacks each fate under the name.
          return finale ? (
            <div key={id} className="flex items-start gap-2 px-2.5 py-2" style={card}>
              <Icon className="mt-0.5 h-4 w-4 flex-shrink-0" style={{ color: per.color }} strokeWidth={2} />
              <span className="min-w-0">
                <span className="font-display block truncate text-[13px] font-semibold uppercase tracking-wide text-white">{per.callsign}</span>
                <span className="block">{state}</span>
                <span className="mt-0.5 block text-[11px] leading-snug text-white/60">{info.fates?.[id] ?? FATE[st]}</span>
              </span>
            </div>
          ) : (
            <div key={id} className="flex items-center gap-2 px-2.5 py-2" style={card}>
              <Icon className="h-4 w-4 flex-shrink-0" style={{ color: per.color }} strokeWidth={2} />
              <span className="font-display min-w-0 flex-1 truncate text-[13px] font-semibold uppercase leading-none tracking-wide text-white">{per.callsign}</span>
              <span className="flex-shrink-0 leading-none">{state}</span>
            </div>
          );
        })}
      </div>
    </div>
  );

  return (
    <div
      className="pointer-events-auto absolute inset-0 overflow-y-auto"
      // Above TopBanner (60) so a fading "Objective complete" can't sit on the
      // title; below choices (90) and pause/game-over (100).
      style={{ zIndex: 85, background: 'linear-gradient(180deg, rgba(2,6,5,0.92), rgba(2,6,5,0.97))' }}
    >
      <div className="mx-auto flex min-h-full w-full max-w-3xl flex-col justify-center px-5 py-8 lg:max-w-5xl">
        <m.p className="hud-label text-center" style={{ fontSize: 10, letterSpacing: '0.45em', color: accent }}
          initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.6 }}>
          {finale ? 'Epilogue' : `Chapter ${info.number} complete`}
        </m.p>
        {/* Wraps instead of overflowing, and the letter-spacing animates on an
            inner span so the settling title never pushes past the column. */}
        <h1 className="font-display mt-2 break-words text-center text-4xl font-bold uppercase leading-[1.05] text-white sm:text-6xl">
          <m.span className="inline-block max-w-full"
            initial={{ opacity: 0, letterSpacing: '0.24em' }} animate={{ opacity: 1, letterSpacing: '0.05em' }}
            transition={{ duration: 1.1, ease: [0.16, 1, 0.3, 1] }}>
            {finale ? info.ending!.title : info.title}
          </m.span>
        </h1>
        <p className="font-hud mt-2 text-center text-xs uppercase tracking-[0.3em] text-white/55">{info.place}</p>
        {finale && (
          <m.p className="mx-auto mt-5 max-w-xl text-center leading-relaxed text-white/80"
            initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ delay: 0.5, duration: 0.9 }}>
            {info.ending!.text}
          </m.p>
        )}

        {/* Two columns on wide screens (the whole debrief fits a 720p screen
            without sliding under the pinned buttons); one column below that. */}
        <div className="mt-6 grid items-start gap-4 lg:grid-cols-2 lg:gap-5">
          <div className="min-w-0 space-y-4">
            {/* Stats */}
            <div className="grid grid-cols-3 gap-2">
              {[
                { icon: Skull, label: 'Robots destroyed', value: info.kills.toLocaleString(), color: '#ff5a5f' },
                { icon: Timer, label: 'Time', value: fmtTime(info.timeS), color: '#5cc8ff' },
                { icon: Users, label: 'Times down', value: String(info.falls), color: '#ffb265' },
              ].map((s) => (
                <div key={s.label} className="flex flex-col items-center gap-1 px-2 py-2.5 text-center" style={{ borderRadius: SHAPE, background: 'rgba(255,255,255,0.04)', border: '1px solid rgba(255,255,255,0.08)' }}>
                  <s.icon className="h-4 w-4" style={{ color: s.color }} strokeWidth={2.2} />
                  <span className="hud-num text-xl leading-none text-white">{s.value}</span>
                  <span className="hud-label" style={{ fontSize: 8 }}>{s.label}</span>
                </div>
              ))}
            </div>

            {/* ARK's field report — its verdict on each fight + the bonus challenges */}
            {info.report && info.report.length > 0 && (() => {
              const bonuses = info.report.filter((r) => r.bonus);
              const met = bonuses.filter((r) => r.bonus!.done).length;
              return (
                <div className="p-4" style={{ borderRadius: SHAPE, background: 'rgba(255,77,94,0.05)', border: '1px solid rgba(255,77,94,0.22)' }}>
                  <p className="hud-label flex items-center justify-between gap-2" style={{ fontSize: 9, color: '#ff4d5e' }}>
                    <span className="flex items-center gap-1.5"><Radio className="h-3 w-3" strokeWidth={2.4} /> ARK:// Field report</span>
                    {info.tier ? <span style={{ color: 'rgba(255,255,255,0.45)' }}>Phase {info.tier}{info.difficulty ? ` · ${info.difficulty}` : ''}</span> : null}
                  </p>
                  <ul className="mt-2 space-y-1">
                    {info.report.map((r, k) => (
                      <li key={k} className="flex items-start justify-between gap-3 text-[12.5px] leading-snug">
                        <span className="min-w-0 text-white/80">
                          {r.label}
                          {r.bonus && (
                            <span className="mt-0.5 flex items-center gap-1 text-[11px]" style={{ color: r.bonus.done ? '#fbbf24' : 'rgba(255,255,255,0.35)' }}>
                              <Star className="h-2.5 w-2.5 flex-shrink-0" strokeWidth={2.6} fill={r.bonus.done ? '#fbbf24' : 'none'} />
                              {r.bonus.label}
                            </span>
                          )}
                        </span>
                        {r.verdict && (
                          <span className="hud-label flex-shrink-0 pt-0.5" style={{ fontSize: 8.5, color: TONE[r.verdict.tone] }}>{r.verdict.text}</span>
                        )}
                      </li>
                    ))}
                  </ul>
                  {bonuses.length > 0 && (
                    <p className="hud-label mt-2 border-t border-white/10 pt-2" style={{ fontSize: 8.5, color: '#fbbf24' }}>
                      Bonus challenges · {met} / {bonuses.length}
                    </p>
                  )}
                </div>
              );
            })()}

            {/* What changed */}
            {info.changes.length > 0 && (
              <div className="p-4" style={{ borderRadius: SHAPE, background: 'rgba(255,178,101,0.07)', border: '1px solid rgba(255,178,101,0.25)' }}>
                <p className="hud-label" style={{ fontSize: 9, color: '#ffb265' }}>Your choices</p>
                <ul className="mt-2 space-y-1">
                  {info.changes.map((c) => <li key={c} className="text-sm leading-snug text-white/85">{c}</li>)}
                </ul>
              </div>
            )}

            {/* New intel — what the chapter revealed about ARK and the masts */}
            {info.intel && info.intel.length > 0 && (
              <m.div className="p-4" style={{ borderRadius: SHAPE, background: 'rgba(92,200,255,0.06)', border: '1px solid rgba(92,200,255,0.25)' }}
                initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.35, duration: 0.6 }}>
                <p className="hud-label flex items-center gap-1.5" style={{ fontSize: 9, color: '#5cc8ff' }}>
                  <FileText className="h-3 w-3" strokeWidth={2.4} /> {finale ? 'Final intel' : 'New intel · added to your dossier'}
                </p>
                <div className="mt-2 space-y-2.5">
                  {info.intel.map((it) => (
                    <div key={it.id}>
                      <p className="font-display text-[14px] font-semibold uppercase tracking-wide text-white">{it.title}</p>
                      <p className="text-[13px] leading-relaxed text-white/75">{it.text}</p>
                    </div>
                  ))}
                </div>
              </m.div>
            )}
          </div>

          <div className="min-w-0 space-y-4">
            {!finale && squadBlock}

            {/* Commendations */}
            {info.commendations.length > 0 && (
              <div>
                <p className="hud-label mb-2" style={{ fontSize: 9, color: '#fbbf24' }}>Commendations</p>
                <div className="grid gap-2 sm:grid-cols-2">
                  {info.commendations.map((c) => (
                    <span key={c.name} className="flex min-w-0 items-center gap-2 px-3 py-2" style={{ borderRadius: '10px 2.5px', background: `${RARITY[c.rarity] ?? '#9ca3af'}1f`, border: `1px solid ${RARITY[c.rarity] ?? '#9ca3af'}66` }}>
                      <Award className="h-4 w-4 flex-shrink-0" style={{ color: RARITY[c.rarity] }} strokeWidth={2.2} />
                      <span className="min-w-0">
                        <span className="font-display block text-[13px] font-semibold uppercase tracking-wide text-white">{c.name}</span>
                        <span className="block text-[11px] leading-snug text-white/60">{c.description}</span>
                      </span>
                    </span>
                  ))}
                </div>
              </div>
            )}

            {/* Next chapter */}
            {info.next && !info.replay && (
              <div className="p-4" style={{ borderRadius: SHAPE, background: 'rgba(46,232,180,0.06)', border: '1px solid rgba(46,232,180,0.25)' }}>
                <p className="hud-label" style={{ fontSize: 9, color: '#2ee8b4' }}>Next · Chapter {info.next.number}</p>
                <p className="font-display mt-1 text-2xl font-semibold uppercase leading-tight tracking-wide text-white">{info.next.title}</p>
                <p className="font-hud text-[11px] uppercase tracking-[0.2em] text-white/50">{info.next.place}</p>
                <p className="mt-2 text-sm leading-relaxed text-white/75">{info.next.briefing}</p>
              </div>
            )}
          </div>
        </div>
        {finale && <div className="mt-4">{squadBlock}</div>}

        {finale && info.freePlayUnlocked && (
          <p className="mt-5 text-center text-sm text-emerald-200">Survival unlocked — Solo now opens classic endless-wave survival on any map, just like before. The story stays one tap away for replays.</p>
        )}
        {info.guest && (
          <p className="mt-3 text-center text-xs text-white/45">Guest progress lasts until you close this tab. Sign in to keep your story.</p>
        )}

        {/* Actions stay pinned to the bottom edge so they never sit below the fold. */}
        <div
          className="sticky bottom-0 -mx-5 mt-5 flex flex-wrap justify-center gap-3 px-5 pb-5 pt-6"
          style={{ background: 'linear-gradient(to top, rgba(2,6,5,0.98) 55%, rgba(2,6,5,0))' }}
        >
          {info.next && !info.replay && (
            <button type="button" onClick={onContinue}
              className="flex items-center gap-2 px-6 py-3 text-sm font-bold uppercase tracking-[0.18em] text-[#062016]"
              style={{ borderRadius: SHAPE, background: '#2ee8b4' }}>
              Continue <ArrowRight className="h-4 w-4" strokeWidth={2.6} />
            </button>
          )}
          <button type="button" onClick={onMenu}
            className="flex items-center gap-2 px-6 py-3 text-sm font-bold uppercase tracking-[0.18em] text-white/85"
            style={{ borderRadius: SHAPE, background: 'rgba(255,255,255,0.06)', border: '1px solid rgba(255,255,255,0.15)' }}>
            <Home className="h-4 w-4" strokeWidth={2.4} /> {info.next && !info.replay ? 'Save & quit' : 'Main menu'}
          </button>
        </div>
      </div>
    </div>
  );
}
