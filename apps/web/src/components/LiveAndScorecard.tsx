import { memo, useEffect, useRef, useState } from "react";
import type { BallEvent, OverSummary, PredictionBucket } from "@krikbuzz/shared";
import { Check, Lock, Radio, Sparkles } from "lucide-react";
import { matchActions, useMatchSelector } from "../store/matchStore.ts";
import { StumpsWicketIcon } from "./icons/CricketIcons.tsx";

function ballPillClasses(ball: { isWicket: boolean; totalRuns: number; extraType: string }): string {
  if (ball.isWicket) return "bg-accent-live text-white border-accent-live";
  if (ball.extraType === "wide" || ball.extraType === "no_ball") {
    return "bg-accent-warn/20 text-accent-warn border-accent-warn/40";
  }
  if (ball.totalRuns === 6) return "bg-accent-six text-[#041d0e] border-accent-six";
  if (ball.totalRuns === 4) return "bg-accent-four text-[#041824] border-accent-four";
  if (ball.totalRuns === 0) return "bg-bg-elevated text-text-muted border-border-hairline";
  return "bg-bg-elevated text-text-primary border-border-hairline";
}

function barFillColor(ov: OverSummary, isSelected: boolean): string {
  if (isSelected) return "var(--kb-accent-four)";
  if (ov.wickets > 0) return "var(--kb-accent-live)";
  if (ov.runs >= 11) return "var(--kb-accent-six)";
  if (ov.runs >= 6) return "var(--kb-accent-four)";
  return "var(--kb-text-muted)";
}

export function TimelineStrip() {
  const oversSummary = useMatchSelector((s) => s.scorecard.oversSummary);
  const highlightedSeq = useMatchSelector((s) => s.highlightedSeq);
  const selectedOver = useMatchSelector((s) => s.selectedOver);
  const syncLatencyMs = useMatchSelector((s) => s.syncLatencyMs);
  const lastBall = useMatchSelector((s) => (s.balls.length > 0 ? s.balls[s.balls.length - 1] : null));

  const maxOverRuns = Math.max(12, ...oversSummary.map((o) => o.runs));
  const recentOvers = oversSummary.slice(-4);

  if (oversSummary.length === 0) {
    return (
      <section
        aria-label="Tactical match telemetry"
        className="rounded-2xl border border-border-hairline bg-bg-surface px-3.5 py-2.5"
      >
        <div className="flex items-center justify-between font-mono text-[11px] uppercase tracking-[0.08em] text-text-muted">
          <span>F1 Tactical Telemetry</span>
          <span>Waiting for first delivery...</span>
        </div>
      </section>
    );
  }

  const speedText = lastBall?.deliverySpeedKph ? `${lastBall.deliverySpeedKph.toFixed(1)} KPH` : "LIVE PACE";
  const zoneText = (lastBall?.shotZone ?? "PITCH TELEMETRY").toUpperCase();
  const seqText = `SEQ #${String(lastBall?.seq ?? 0).padStart(3, "0")}`;
  const syncText = `SYNC ${syncLatencyMs !== null ? `${syncLatencyMs}MS` : "--MS"}`;

  return (
    <section
      aria-label="F1 tactical telemetry and Manhattan timeline"
      className="rounded-2xl border border-border-hairline bg-bg-surface px-3 py-2.5"
    >
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <span className="text-[11px] font-bold uppercase tracking-[0.08em] text-text-muted">
            Manhattan Telemetry
          </span>
          {(selectedOver || highlightedSeq !== null) && (
            <button
              type="button"
              onClick={() => matchActions.clearHighlight()}
              className="inline-flex items-center gap-1 rounded-full bg-accent-four px-2 py-0.5 text-[10px] font-bold text-[#041824] transition hover:opacity-90"
            >
              <Radio size={11} strokeWidth={2} aria-hidden="true" />
              Jump to Live
            </button>
          )}
        </div>
        <span className="font-mono text-[11px] text-text-muted tabular-nums">
          {oversSummary.length} {oversSummary.length === 1 ? "OVER" : "OVERS"}
        </span>
      </div>

      {/* Compact 44px SVG Manhattan Over-by-Over Mini-Bar Chart */}
      <div className="mt-2 flex h-[44px] items-end gap-1.5 overflow-x-auto pb-0.5">
        {oversSummary.map((ov) => {
          const isSelected =
            selectedOver?.innings === ov.innings && selectedOver?.overNumber === ov.overNumber;
          const barHeight = Math.max(6, Math.round((ov.runs / maxOverRuns) * 30));
          const barY = 42 - barHeight;
          return (
            <button
              key={`bar-${ov.innings}-${ov.overNumber}`}
              type="button"
              onClick={() => matchActions.jumpToOver(ov.innings, ov.overNumber)}
              aria-label={`Jump to Innings ${ov.innings} Over ${ov.overNumber}, ${ov.runs} runs${
                ov.wickets > 0 ? `, ${ov.wickets} wicket` : ""
              }`}
              className={`group relative flex h-[44px] min-w-7 shrink-0 flex-col items-center justify-end rounded-lg px-0.5 transition focus-visible:outline-2 focus-visible:outline-accent-four ${
                isSelected ? "bg-accent-four/15 ring-1 ring-accent-four" : "hover:bg-bg-elevated"
              }`}
            >
              {ov.wickets > 0 && (
                <span className="pointer-events-none absolute top-0 text-accent-live">
                  <StumpsWicketIcon size={11} />
                </span>
              )}
              <svg width="20" height="44" viewBox="0 0 20 44" aria-hidden="true">
                <rect
                  x="3"
                  y={barY}
                  width="14"
                  height={barHeight}
                  rx="3"
                  fill={barFillColor(ov, isSelected)}
                  opacity={isSelected ? 1 : 0.88}
                />
              </svg>
              <span className="pointer-events-none -mt-3.5 font-mono text-[9px] font-bold text-text-secondary tabular-nums">
                {ov.overNumber}
              </span>
            </button>
          );
        })}

        {/* Recent ball chips */}
        <div className="ml-auto flex shrink-0 items-center gap-1.5 pl-2">
          {recentOvers.slice(-2).map((ov) => (
            <div key={`pills-${ov.innings}-${ov.overNumber}`} className="flex items-center gap-1">
              <span className="font-mono text-[10px] font-semibold text-text-muted tabular-nums">
                I{ov.innings}·{ov.overNumber}
              </span>
              {ov.balls.map((b) => (
                <button
                  key={b.seq}
                  type="button"
                  onClick={() => matchActions.jumpToSeq(b.seq)}
                  title={`Jump to ball #${b.seq}`}
                  className={`min-h-7 min-w-7 rounded-full border px-1 font-mono text-[11px] font-bold tabular-nums transition ${ballPillClasses(
                    b
                  )} ${highlightedSeq === b.seq ? "ring-2 ring-text-primary" : ""}`}
                >
                  {b.label}
                </button>
              ))}
            </div>
          ))}
        </div>
      </div>

      {/* F1 Monospace Telemetry Strip */}
      <div className="mt-2 flex flex-wrap items-center justify-between gap-2 border-t border-border-hairline pt-1.5 font-mono text-[11px] uppercase tracking-[0.06em] text-text-secondary tabular-nums">
        <span className="truncate">
          {speedText} · {zoneText}
        </span>
        <span className="text-text-muted">
          {seqText} · {syncText}
        </span>
      </div>
    </section>
  );
}

const QUICK_BUCKETS: Array<{ value: PredictionBucket; label: string }> = [
  { value: "0-5", label: "0-5" },
  { value: "6-10", label: "6-10" },
  { value: "11+", label: "11+" },
];

export function QuickPredictStrip({ onRequireAuth }: { onRequireAuth: () => void }) {
  const scorecard = useMatchSelector((s) => s.scorecard);
  const myPredictions = useMatchSelector((s) => s.myPredictions);
  const user = useMatchSelector((s) => s.user);
  const isOnline = useMatchSelector((s) => s.isOnline);
  const overResultToast = useMatchSelector((s) => s.overResultToast);

  const [submitting, setSubmitting] = useState<PredictionBucket | null>(null);
  const [error, setError] = useState<string | null>(null);

  const target = scorecard.activePredictionWindow;
  const inn = scorecard.currentInnings === 1 ? scorecard.innings1 : scorecard.innings2;
  const ballsInCurrentOver = inn.legalBalls % 6;
  const ballsLeftInOver = ballsInCurrentOver === 0 ? 6 : 6 - ballsInCurrentOver;
  const progressPct = Math.round(((6 - ballsLeftInOver) / 6) * 100);

  const existingPick = target
    ? myPredictions.find((p) => p.innings === target.innings && p.over === target.over)
    : null;

  async function handleQuickPick(bucket: PredictionBucket) {
    if (!target) return;
    navigator.vibrate?.(15);
    if (!user) {
      onRequireAuth();
      return;
    }
    setError(null);
    setSubmitting(bucket);
    try {
      await matchActions.submitPrediction(target.innings, target.over, bucket);
    } catch (err: unknown) {
      setError((err as Error).message);
    } finally {
      setSubmitting(null);
    }
  }

  if (!target && !overResultToast) return null;

  return (
    <section
      aria-label="Zero-tab pre-over prediction strip"
      className="rounded-2xl border border-border-hairline bg-bg-surface px-3.5 py-2.5"
    >
      {target && (
        <>
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <span className="text-[11px] font-bold uppercase tracking-[0.08em] text-accent-four tabular-nums">
                Predict I{target.innings} · Over {target.over}
              </span>
              {existingPick && (
                <span className="inline-flex items-center gap-1 rounded-full bg-accent-six/15 px-2 py-0.5 text-[10px] font-bold uppercase tracking-[0.06em] text-accent-six">
                  <Lock size={10} strokeWidth={2} aria-hidden="true" />
                  Locked ({existingPick.bucket})
                </span>
              )}
            </div>
            <span className="font-mono text-[11px] text-text-muted tabular-nums">
              {ballsLeftInOver} {ballsLeftInOver === 1 ? "ball" : "balls"} left
            </span>
          </div>

          <div className="mt-1.5 h-1 w-full overflow-hidden rounded-full bg-bg-elevated">
            <div
              className="h-full rounded-full bg-accent-four transition-[width] duration-200"
              style={{ width: `${progressPct}%` }}
            />
          </div>

          <div className="mt-2 grid grid-cols-3 gap-2">
            {QUICK_BUCKETS.map((b) => {
              const selected = existingPick?.bucket === b.value;
              return (
                <button
                  key={b.value}
                  type="button"
                  disabled={!!existingPick || submitting !== null || !isOnline}
                  onClick={() => void handleQuickPick(b.value)}
                  className={`inline-flex min-h-10 items-center justify-center gap-1.5 rounded-xl border px-2 font-mono text-xs font-bold tabular-nums transition active:scale-[0.98] focus-visible:outline-2 focus-visible:outline-accent-four ${
                    selected
                      ? "border-accent-six bg-accent-six/20 text-accent-six"
                      : "border-border-hairline bg-bg-elevated text-text-primary hover:border-accent-four/60 disabled:opacity-55"
                  }`}
                >
                  {selected && <Check size={13} strokeWidth={2.25} aria-hidden="true" />}
                  {b.label} runs
                </button>
              );
            })}
          </div>
        </>
      )}

      {overResultToast && (
        <div
          role="status"
          className="mt-2 flex items-center justify-between rounded-xl bg-accent-six/15 px-3 py-1.5 text-xs font-semibold text-accent-six tabular-nums"
        >
          <span>
            Over {overResultToast.over} settled ({overResultToast.actualBucket})
          </span>
          <span className="font-mono font-bold">+{overResultToast.points} PTS</span>
        </div>
      )}

      {error && (
        <p role="alert" className="mt-1.5 text-xs text-accent-live">
          {error}
        </p>
      )}
    </section>
  );
}

const BallRow = memo(
  function BallRow({
    ball,
    isHighlighted,
    registerRef,
    onClearHighlight,
  }: {
    ball: BallEvent;
    isHighlighted: boolean;
    registerRef: (seq: number, el: HTMLDivElement | null) => void;
    onClearHighlight: () => void;
  }) {
    return (
      <div
        ref={(node) => registerRef(ball.seq, node)}
        onClick={() => isHighlighted && onClearHighlight()}
        className={`kb-list-item rounded-2xl border p-3 transition ${
          isHighlighted
            ? "border-accent-four bg-accent-four/10 ring-1 ring-accent-four"
            : ball.isWicket
              ? "border-accent-live/40 bg-accent-live/8"
              : "border-border-hairline bg-bg-surface"
        }`}
      >
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-start gap-2.5">
            <span
              className={`inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full border font-mono text-xs font-bold tabular-nums ${ballPillClasses(
                ball
              )}`}
            >
              {ball.isWicket ? <StumpsWicketIcon size={15} /> : ball.totalRuns}
            </span>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2 text-xs text-text-secondary tabular-nums">
                <span className="font-mono font-semibold text-text-primary">{ball.overDisplay}</span>
                <span>
                  {ball.bowler} to {ball.striker}
                </span>
                {ball.commentarySource === "ai" ? (
                  <span className="inline-flex items-center gap-1 rounded bg-accent-four/15 px-1.5 py-0.5 text-[10px] font-semibold uppercase text-accent-four">
                    <Sparkles size={10} strokeWidth={2} aria-hidden="true" />
                    AI
                  </span>
                ) : ball.commentarySource === "pending" ? (
                  <span className="inline-flex items-center rounded bg-bg-elevated px-1.5 py-0.5 text-[10px] uppercase text-text-muted animate-pulse">
                    Sync
                  </span>
                ) : (
                  <span className="rounded bg-bg-elevated px-1.5 py-0.5 text-[10px] uppercase text-text-muted">
                    Live
                  </span>
                )}
              </div>

              {ball.commentarySource === "pending" && !ball.commentary ? (
                <div className="mt-1.5 h-4 w-56 animate-pulse rounded bg-bg-elevated" />
              ) : (
                <p className="mt-1 text-sm leading-relaxed text-text-primary">{ball.commentary}</p>
              )}
            </div>
          </div>
          <span className="shrink-0 font-mono text-xs font-medium text-text-muted tabular-nums">
            #{ball.seq}
          </span>
        </div>
      </div>
    );
  },
  (prev, next) =>
    prev.isHighlighted === next.isHighlighted &&
    prev.ball.seq === next.ball.seq &&
    prev.ball.commentary === next.ball.commentary &&
    prev.ball.commentarySource === next.ball.commentarySource
);

export function LiveFeedTab({ onScrollStateChange }: { onScrollStateChange?: (scrolled: boolean) => void }) {
  const balls = useMatchSelector((s) => s.balls);
  const inningsSummaries = useMatchSelector((s) => s.inningsSummaries);
  const highlightedSeq = useMatchSelector((s) => s.highlightedSeq);
  const selectedOver = useMatchSelector((s) => s.selectedOver);

  const itemRefs = useRef<Map<number, HTMLDivElement>>(new Map());
  const [localScrolled, setLocalScrolled] = useState(false);
  const [showAll, setShowAll] = useState(false);

  const registerRef = useRef((seq: number, el: HTMLDivElement | null) => {
    if (el) itemRefs.current.set(seq, el);
    else itemRefs.current.delete(seq);
  }).current;

  const clearHighlight = useRef(() => matchActions.clearHighlight()).current;

  const filtered = selectedOver
    ? balls.filter((b) => b.innings === selectedOver.innings && b.over === selectedOver.overNumber)
    : balls;
  const orderedBalls = [...filtered].reverse();
  const forceShowAll =
    showAll ||
    selectedOver !== null ||
    (highlightedSeq !== null && orderedBalls.slice(20).some((b) => b.seq === highlightedSeq));
  const visibleBalls = forceShowAll ? orderedBalls : orderedBalls.slice(0, 20);

  useEffect(() => {
    if (highlightedSeq == null) return;
    const el = itemRefs.current.get(highlightedSeq);
    if (el) {
      el.scrollIntoView({ behavior: "smooth", block: "center" });
    }
  }, [highlightedSeq, forceShowAll]);

  return (
    <div
      onScroll={(e) => {
        const sc = e.currentTarget.scrollTop > 120;
        setLocalScrolled(sc);
        onScrollStateChange?.(sc);
      }}
      className="relative space-y-2.5"
    >
      {(selectedOver || localScrolled) && (
        <div className="flex items-center justify-between rounded-xl border border-accent-four/35 bg-accent-four/10 px-3 py-2 text-xs">
          <span className="font-medium text-accent-four tabular-nums">
            {selectedOver
              ? `Viewing Innings ${selectedOver.innings} · Over ${selectedOver.overNumber}`
              : "Scrolled through commentary history"}
          </span>
          <button
            type="button"
            onClick={() => {
              matchActions.clearHighlight();
              setLocalScrolled(false);
              onScrollStateChange?.(false);
            }}
            className="inline-flex items-center gap-1 rounded-full bg-accent-four px-2.5 py-1 text-[11px] font-bold text-[#041824]"
          >
            <Radio size={12} strokeWidth={2} aria-hidden="true" />
            Jump to Live
          </button>
        </div>
      )}

      {inningsSummaries.map((sum) => (
        <article
          key={`summary-${sum.innings}`}
          className="rounded-2xl border border-accent-four/30 bg-bg-surface p-3.5"
        >
          <div className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-[0.08em] text-accent-four">
            <Sparkles size={13} strokeWidth={1.75} aria-hidden="true" />
            <span>Innings {sum.innings} AI Highlights</span>
          </div>
          <h3 className="mt-1 text-sm font-semibold text-text-primary">{sum.headline}</h3>
          <ul className="mt-2 space-y-1 text-xs text-text-secondary">
            {sum.highlights.map((h, i) => (
              <li key={i} className="flex gap-2">
                <span className="text-accent-four">·</span>
                <span>{h}</span>
              </li>
            ))}
          </ul>
        </article>
      ))}

      {visibleBalls.length === 0 ? (
        <div className="rounded-2xl border border-border-hairline bg-bg-surface p-6 text-center text-sm text-text-muted">
          Waiting for first delivery...
        </div>
      ) : (
        <>
          {visibleBalls.map((ball) => (
            <BallRow
              key={`${ball.matchEpoch}-${ball.seq}`}
              ball={ball}
              isHighlighted={highlightedSeq === ball.seq}
              registerRef={registerRef}
              onClearHighlight={clearHighlight}
            />
          ))}
          {!forceShowAll && orderedBalls.length > 20 && (
            <button
              type="button"
              onClick={() => setShowAll(true)}
              className="w-full rounded-xl border border-border-hairline bg-bg-surface py-2.5 text-xs font-semibold text-accent-four transition hover:bg-bg-elevated"
            >
              Show older deliveries ({orderedBalls.length - 20} more)
            </button>
          )}
        </>
      )}
    </div>
  );
}
