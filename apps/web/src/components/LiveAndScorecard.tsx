import { memo, useEffect, useRef, useState } from "react";
import type { BallEvent, OverSummary } from "@krikbuzz/shared";
import { BarChart3, Radio, Sparkles, TrendingUp } from "lucide-react";
import { matchActions, useMatchSelector } from "../store/matchStore.ts";
import { StumpsWicketIcon, TeamCrestBadge } from "./icons/CricketIcons.tsx";

const TEAM_WASH: Record<string, string> = {
  IND: "rgba(29, 78, 216, 0.22)",
  AUS: "rgba(202, 138, 4, 0.22)",
  ENG: "rgba(37, 99, 235, 0.20)",
  NZ: "rgba(100, 116, 139, 0.22)",
  SA: "rgba(22, 163, 74, 0.20)",
  PAK: "rgba(21, 128, 61, 0.22)",
};

const EVENT_ACCENT_WASH: Record<string, string> = {
  six: "rgba(34, 197, 94, 0.28)",
  four: "rgba(56, 189, 248, 0.26)",
  wicket: "rgba(255, 42, 75, 0.30)",
  free_hit: "rgba(245, 158, 11, 0.25)",
};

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

export function SlimScorePill() {
  const scorecard = useMatchSelector((s) => s.scorecard);
  const inn = scorecard.currentInnings === 1 ? scorecard.innings1 : scorecard.innings2;
  const bowlerStat = inn.bowlers.find((b) => b.name === inn.currentBowler);

  const summaryRight = scorecard.resultText
    ? scorecard.resultText
    : scorecard.currentInnings === 2 && inn.target !== null
      ? `Need ${inn.runsNeeded} off ${inn.ballsRemaining}`
      : `${inn.currentBowler} ${bowlerStat ? `${bowlerStat.wickets}-${bowlerStat.runsConceded}` : "0-0"}`;

  return (
    <div className="flex shrink-0 items-center justify-between gap-2 rounded-xl border border-border-hairline bg-bg-surface px-3 py-1.5 text-xs tabular-nums">
      <div className="flex min-w-0 items-center gap-2">
        <TeamCrestBadge code={inn.battingTeamShort} size={18} className="shrink-0" />
        <span className="truncate font-mono font-bold text-text-primary">
          {inn.battingTeamShort} {inn.runs}/{inn.wickets} ({inn.overs})
        </span>
        <span className="shrink-0 text-[11px] text-text-muted">CRR {inn.runRate.toFixed(2)}</span>
      </div>
      <span className="truncate text-[11px] font-medium text-accent-four">{summaryRight}</span>
    </div>
  );
}

export function HeroScoreStage({ compact = false }: { compact?: boolean }) {
  const scorecard = useMatchSelector((s) => s.scorecard);
  const lastEventBanner = useMatchSelector((s) => s.lastEventBanner);
  const hasInitiallyLoaded = useMatchSelector((s) => s.hasInitiallyLoaded);
  const highlightedSeq = useMatchSelector((s) => s.highlightedSeq);
  const selectedOver = useMatchSelector((s) => s.selectedOver);
  const lastBall = useMatchSelector((s) => (s.balls.length > 0 ? s.balls[s.balls.length - 1] : null));
  const ballsCount = useMatchSelector((s) => s.balls.length);

  const inn = scorecard.currentInnings === 1 ? scorecard.innings1 : scorecard.innings2;
  const strikerStat = inn.batters.find((b) => b.name === inn.striker);
  const nonStrikerStat = inn.batters.find((b) => b.name === inn.nonStriker);
  const bowlerStat = inn.bowlers.find((b) => b.name === inn.currentBowler);

  const washColor = lastEventBanner
    ? EVENT_ACCENT_WASH[lastEventBanner.kind]
    : TEAM_WASH[inn.battingTeamShort] ?? "rgba(56, 189, 248, 0.16)";

  const currentInningsOvers = scorecard.oversSummary.filter((o) => o.innings === scorecard.currentInnings);
  const latestOver = currentInningsOvers[currentInningsOvers.length - 1] ?? null;
  const legalCountInLatest = latestOver ? latestOver.balls.filter((b) => b.isLegal).length : 0;
  const emptySlots = latestOver ? Math.max(0, 6 - legalCountInLatest) : 6;
  const overLabelNumber = latestOver ? latestOver.overNumber : Math.floor(inn.legalBalls / 6) + 1;

  return (
    <section
      aria-label="Live match broadcast scoreboard"
      className={`relative shrink-0 overflow-hidden rounded-2xl border border-border-hairline bg-bg-surface ${
        compact ? "px-3 py-2.5" : "px-4 py-3"
      }`}
      style={{
        backgroundImage: `radial-gradient(120% 150px at 12% 0%, ${washColor} 0%, transparent 72%)`,
      }}
    >
      {/* Top Broadcast Meta + Reserved Event Ribbon Slot (CLS = 0) */}
      <div className="mb-1 flex h-5 items-center justify-between gap-2">
        <span className="truncate text-[11px] font-semibold uppercase tracking-[0.07em] text-text-muted">
          {scorecard.title || `${inn.battingTeam} vs ${inn.bowlingTeam}`}
        </span>

        {lastEventBanner ? (
          <span
            key={lastEventBanner.seq}
            className={`kb-ribbon-in inline-flex shrink-0 items-center gap-1 rounded-full px-2.5 py-0.5 text-[10px] font-extrabold uppercase tracking-[0.08em] ${
              lastEventBanner.kind === "wicket"
                ? "bg-accent-live text-white"
                : lastEventBanner.kind === "six"
                  ? "bg-accent-six text-[#041d0e]"
                  : lastEventBanner.kind === "four"
                    ? "bg-accent-four text-[#041824]"
                    : "bg-accent-warn text-[#1d1202]"
            }`}
          >
            {lastEventBanner.kind === "wicket" && <StumpsWicketIcon size={12} />}
            {lastEventBanner.label}
          </span>
        ) : (
          <span className="shrink-0 font-mono text-[10px] font-semibold uppercase tracking-[0.06em] text-text-muted tabular-nums">
            {scorecard.status === "completed"
              ? "FINAL"
              : scorecard.status === "innings_break"
                ? "INNINGS BREAK"
                : `INNINGS ${scorecard.currentInnings}`}
          </span>
        )}
      </div>

      {!hasInitiallyLoaded && ballsCount === 0 ? (
        <div className="animate-pulse space-y-2 py-2">
          <div className="h-8 w-44 rounded bg-bg-elevated" />
          <div className="h-4 w-64 rounded bg-bg-elevated" />
        </div>
      ) : (
        <>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2.5">
              <TeamCrestBadge code={inn.battingTeamShort} size={compact ? 28 : 34} className="shrink-0" />
              <div className="flex items-baseline gap-2">
                <span
                  className="tabular-nums font-extrabold tracking-[-0.04em] leading-none text-text-primary"
                  style={{ fontSize: compact ? "clamp(1.75rem, 6vw, 2.25rem)" : "clamp(2rem, 3.6vw, 2.75rem)" }}
                >
                  {inn.runs}/{inn.wickets}
                </span>
                <span className="font-mono text-xs font-semibold text-text-secondary tabular-nums sm:text-sm">
                  {inn.overs} <span className="text-[11px] text-text-muted">/ {scorecard.formatOvers}</span>
                </span>
                {inn.isFreeHit && (
                  <span className="rounded-md bg-accent-warn/20 px-1.5 py-0.5 font-mono text-[10px] font-bold uppercase text-accent-warn">
                    FREE HIT
                  </span>
                )}
              </div>
            </div>

            <div className="text-right tabular-nums">
              <div className="flex items-center justify-end gap-2.5 text-xs">
                <span>
                  <span className="mr-1 text-[10px] uppercase tracking-[0.08em] text-text-muted">CRR</span>
                  <span className="font-mono text-xs font-bold text-text-primary sm:text-[13px]">
                    {inn.runRate.toFixed(2)}
                  </span>
                </span>
                {inn.reqRunRate !== null && (
                  <span>
                    <span className="mr-1 text-[10px] uppercase tracking-[0.08em] text-text-muted">RRR</span>
                    <span className="font-mono text-xs font-bold text-accent-four sm:text-[13px]">
                      {inn.reqRunRate.toFixed(2)}
                    </span>
                  </span>
                )}
              </div>
              {scorecard.resultText ? (
                <div className="mt-0.5 text-[11px] font-semibold text-accent-six">{scorecard.resultText}</div>
              ) : scorecard.currentInnings === 2 && inn.target !== null ? (
                <div className="mt-0.5 text-[11px] text-accent-four">
                  Need <strong>{inn.runsNeeded}</strong> from <strong>{inn.ballsRemaining}</strong> (T {inn.target})
                </div>
              ) : (
                <div className="mt-0.5 text-[11px] text-text-muted">{inn.bowlingTeamShort} bowling</div>
              )}
            </div>
          </div>

          {/* Batters & Bowler Row */}
          <div className="mt-2 flex flex-wrap items-center justify-between gap-x-3 gap-y-1 border-t border-border-hairline pt-1.5 text-xs text-text-secondary tabular-nums">
            <div className="flex flex-wrap items-center gap-x-2.5 gap-y-0.5">
              <span>
                <strong className="text-text-primary">{inn.striker}*</strong>{" "}
                {strikerStat ? `${strikerStat.runs} (${strikerStat.ballsFaced})` : "0 (0)"}
              </span>
              <span className="text-text-muted">
                {inn.nonStriker}{" "}
                {nonStrikerStat ? `${nonStrikerStat.runs} (${nonStrikerStat.ballsFaced})` : "0 (0)"}
              </span>
              <span className="hidden text-[11px] text-text-muted sm:inline">
                P&apos;ship {inn.currentPartnership.runs}({inn.currentPartnership.balls})
              </span>
            </div>
            <div className="font-mono text-[11px] text-text-secondary">
              {inn.currentBowler}{" "}
              {bowlerStat
                ? `${bowlerStat.wickets}-${bowlerStat.runsConceded} (${bowlerStat.oversDisplay})`
                : "0-0 (0.0)"}
            </div>
          </div>

          {/* Interactive 6-Ball Current Over Ribbon */}
          <div className="mt-2 flex items-center justify-between gap-2 border-t border-border-hairline pt-2">
            <div className="flex min-w-0 items-center gap-1.5 overflow-x-auto">
              <span className="shrink-0 font-mono text-[10px] font-bold uppercase tracking-[0.06em] text-text-muted tabular-nums">
                OV {overLabelNumber}
              </span>
              {latestOver?.balls.map((b) => (
                <button
                  key={b.seq}
                  type="button"
                  onClick={() => matchActions.jumpToSeq(b.seq)}
                  aria-label={`Jump to delivery #${b.seq}: ${b.label}`}
                  className={`inline-flex h-6 min-w-6 shrink-0 items-center justify-center rounded-full border px-1 font-mono text-[10px] font-bold tabular-nums transition hover:scale-105 focus-visible:outline-2 focus-visible:outline-accent-four sm:h-7 sm:min-w-7 sm:text-[11px] ${ballPillClasses(
                    b
                  )} ${highlightedSeq === b.seq ? "ring-2 ring-text-primary" : ""}`}
                >
                  {b.label}
                </button>
              ))}
              {Array.from({ length: emptySlots }).map((_, idx) => (
                <span
                  key={`empty-${idx}`}
                  aria-hidden="true"
                  className="inline-flex h-6 w-6 shrink-0 rounded-full border border-dashed border-border-hairline/80 bg-bg-canvas/40 sm:h-7 sm:w-7"
                />
              ))}
            </div>

            {(highlightedSeq !== null || selectedOver !== null) && (
              <button
                type="button"
                onClick={() => matchActions.clearHighlight()}
                className="inline-flex shrink-0 items-center gap-1 rounded-full bg-accent-four px-2.5 py-1 text-[10px] font-bold text-[#041824] transition hover:opacity-90"
              >
                <Radio size={11} strokeWidth={2} aria-hidden="true" />
                Jump to Live
              </button>
            )}
          </div>

          {/* Last Ball Hero Callout */}
          <div className="mt-2 flex items-center gap-2 rounded-xl border border-border-hairline bg-bg-canvas/60 px-2.5 py-1.5 text-xs">
            {lastBall ? (
              <>
                <span
                  className={`inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full border font-mono text-[10px] font-bold tabular-nums ${ballPillClasses(
                    lastBall
                  )}`}
                >
                  {lastBall.isWicket ? "W" : lastBall.totalRuns}
                </span>
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-1.5 text-[10px] font-mono text-text-muted tabular-nums">
                    <span className="font-bold text-text-primary">{lastBall.overDisplay}</span>
                    {lastBall.deliverySpeedKph && <span>{lastBall.deliverySpeedKph.toFixed(1)} kph</span>}
                    {lastBall.shotZone && <span className="uppercase">{lastBall.shotZone}</span>}
                  </div>
                  <p className="truncate text-xs text-text-secondary">{lastBall.commentary}</p>
                </div>
              </>
            ) : (
              <span className="text-[11px] text-text-muted">
                Match ready — waiting for first delivery.
              </span>
            )}
          </div>
        </>
      )}
    </section>
  );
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
          <span>Manhattan Telemetry</span>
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

      <div className="mt-1.5 flex h-[44px] items-end gap-1.5 overflow-x-auto pb-0.5">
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
                  className={`min-h-6 min-w-6 rounded-full border px-1 font-mono text-[10px] font-bold tabular-nums transition ${ballPillClasses(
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

      <div className="mt-1.5 flex flex-wrap items-center justify-between gap-2 border-t border-border-hairline pt-1.5 font-mono text-[10px] uppercase tracking-[0.06em] text-text-secondary tabular-nums">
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

const LATEST_BALLS_LIMIT = 10;

export function LiveFeedTab({ onScrollStateChange }: { onScrollStateChange?: (scrolled: boolean) => void }) {
  const balls = useMatchSelector((s) => s.balls);
  const inningsSummaries = useMatchSelector((s) => s.inningsSummaries);
  const highlightedSeq = useMatchSelector((s) => s.highlightedSeq);
  const selectedOver = useMatchSelector((s) => s.selectedOver);

  const scrollBoxRef = useRef<HTMLDivElement | null>(null);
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
  const targetsOlderBall =
    highlightedSeq !== null &&
    orderedBalls.slice(LATEST_BALLS_LIMIT).some((b) => b.seq === highlightedSeq);
  const forceShowAll = showAll || selectedOver !== null || targetsOlderBall;
  const visibleBalls = forceShowAll ? orderedBalls : orderedBalls.slice(0, LATEST_BALLS_LIMIT);

  useEffect(() => {
    if (highlightedSeq == null) return;
    const el = itemRefs.current.get(highlightedSeq);
    if (el) {
      el.scrollIntoView({ behavior: "smooth", block: "nearest" });
    }
  }, [highlightedSeq, forceShowAll]);

  function handleJumpToLive() {
    matchActions.clearHighlight();
    setLocalScrolled(false);
    onScrollStateChange?.(false);
    if (scrollBoxRef.current) {
      scrollBoxRef.current.scrollTo({ top: 0, behavior: "smooth" });
    }
  }

  return (
    <div className="flex h-full min-h-0 flex-col gap-2">
      {(selectedOver !== null || highlightedSeq !== null || localScrolled) && (
        <div className="flex shrink-0 items-center justify-between rounded-xl border border-accent-four/35 bg-accent-four/10 px-3 py-1.5 text-xs">
          <span className="truncate font-medium text-accent-four tabular-nums">
            {selectedOver
              ? `Viewing Innings ${selectedOver.innings} · Over ${selectedOver.overNumber}`
              : highlightedSeq !== null
                ? `Focused on delivery #${highlightedSeq}`
                : "Scrolled through commentary history"}
          </span>
          <button
            type="button"
            onClick={handleJumpToLive}
            className="inline-flex shrink-0 items-center gap-1 rounded-full bg-accent-four px-2.5 py-1 text-[11px] font-bold text-[#041824] transition hover:opacity-90"
          >
            <Radio size={12} strokeWidth={2} aria-hidden="true" />
            Jump to Live
          </button>
        </div>
      )}

      <div
        ref={scrollBoxRef}
        onScroll={(e) => {
          const sc = e.currentTarget.scrollTop > 120;
          setLocalScrolled((prev) => (prev === sc ? prev : sc));
          onScrollStateChange?.(sc);
        }}
        className="kb-scroll min-h-0 flex-1 space-y-2 overflow-y-auto pr-1"
      >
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
            {!forceShowAll && orderedBalls.length > LATEST_BALLS_LIMIT && (
              <button
                type="button"
                onClick={() => setShowAll(true)}
                className="w-full rounded-xl border border-border-hairline bg-bg-surface py-2.5 text-xs font-semibold text-accent-four transition hover:bg-bg-elevated"
              >
                Show older deliveries ({orderedBalls.length - LATEST_BALLS_LIMIT} more)
              </button>
            )}
            {showAll && selectedOver === null && orderedBalls.length > LATEST_BALLS_LIMIT && (
              <button
                type="button"
                onClick={() => setShowAll(false)}
                className="w-full rounded-xl border border-border-hairline bg-bg-surface py-2 text-[11px] font-medium text-text-muted transition hover:text-text-primary"
              >
                Collapse to latest {LATEST_BALLS_LIMIT} deliveries
              </button>
            )}
          </>
        )}
      </div>
    </div>
  );
}

export function ScorecardTab() {
  const scorecard = useMatchSelector((s) => s.scorecard);
  const inningsList = [scorecard.innings1, scorecard.innings2].filter(
    (inn) => inn.innings === 1 || inn.legalBalls > 0 || inn.runs > 0 || scorecard.currentInnings === 2
  );

  return (
    <div className="space-y-3.5">
      {inningsList.map((inn) => (
        <section key={inn.innings} className="rounded-2xl border border-border-hairline bg-bg-surface p-3.5">
          <div className="flex items-center justify-between border-b border-border-hairline pb-2">
            <div className="flex items-center gap-2">
              <TeamCrestBadge code={inn.battingTeamShort} size={22} />
              <h3 className="text-sm font-bold text-text-primary">
                {inn.battingTeam} - Innings {inn.innings}
              </h3>
            </div>
            <span className="font-mono text-sm font-bold text-text-primary tabular-nums">
              {inn.runs}/{inn.wickets} ({inn.overs})
            </span>
          </div>

          <div className="mt-2 overflow-x-auto">
            <table className="w-full text-left text-xs tabular-nums">
              <thead>
                <tr className="border-b border-border-hairline text-[11px] uppercase tracking-[0.06em] text-text-muted">
                  <th className="py-1.5 font-medium">Batter</th>
                  <th className="py-1.5 text-right font-medium">R</th>
                  <th className="py-1.5 text-right font-medium">B</th>
                  <th className="py-1.5 text-right font-medium">4s</th>
                  <th className="py-1.5 text-right font-medium">6s</th>
                  <th className="py-1.5 text-right font-medium">SR</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border-hairline">
                {inn.batters.map((b) => (
                  <tr key={b.name}>
                    <td className="py-2 pr-2">
                      <div className="font-medium text-text-primary">
                        {b.name}
                        {!b.isOut && b.name === inn.striker ? "*" : ""}
                      </div>
                      <div className="text-[11px] text-text-muted">
                        {b.isOut ? b.dismissalText : "not out"}
                      </div>
                    </td>
                    <td className="py-2 text-right font-semibold text-text-primary">{b.runs}</td>
                    <td className="py-2 text-right text-text-secondary">{b.ballsFaced}</td>
                    <td className="py-2 text-right text-text-secondary">{b.fours}</td>
                    <td className="py-2 text-right text-text-secondary">{b.sixes}</td>
                    <td className="py-2 text-right text-text-secondary">{b.strikeRate.toFixed(1)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="mt-2 flex flex-wrap justify-between gap-2 border-t border-border-hairline pt-2 text-xs text-text-secondary tabular-nums">
            <span>
              Extras: <strong className="text-text-primary">{inn.extras.total}</strong> (w {inn.extras.wides}, nb{" "}
              {inn.extras.noBalls}, b {inn.extras.byes}, lb {inn.extras.legByes})
            </span>
            <span>
              CRR <strong className="font-mono text-text-primary">{inn.runRate.toFixed(2)}</strong>
            </span>
          </div>

          {inn.bowlers.length > 0 && (
            <div className="mt-3 overflow-x-auto border-t border-border-hairline pt-2">
              <table className="w-full text-left text-xs tabular-nums">
                <thead>
                  <tr className="border-b border-border-hairline text-[11px] uppercase tracking-[0.06em] text-text-muted">
                    <th className="py-1.5 font-medium">Bowler</th>
                    <th className="py-1.5 text-right font-medium">O</th>
                    <th className="py-1.5 text-right font-medium">M</th>
                    <th className="py-1.5 text-right font-medium">R</th>
                    <th className="py-1.5 text-right font-medium">W</th>
                    <th className="py-1.5 text-right font-medium">Econ</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border-hairline">
                  {inn.bowlers.map((bw) => (
                    <tr key={bw.name}>
                      <td className="py-1.5 font-medium text-text-primary">
                        {bw.name}
                        {bw.name === inn.currentBowler ? "*" : ""}
                      </td>
                      <td className="py-1.5 text-right text-text-secondary">{bw.oversDisplay}</td>
                      <td className="py-1.5 text-right text-text-secondary">{bw.maidens}</td>
                      <td className="py-1.5 text-right text-text-secondary">{bw.runsConceded}</td>
                      <td className="py-1.5 text-right font-semibold text-text-primary">{bw.wickets}</td>
                      <td className="py-1.5 text-right text-text-secondary">{bw.economy.toFixed(2)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {inn.fallOfWickets.length > 0 && (
            <div className="mt-2.5 flex flex-wrap items-center gap-1.5 border-t border-border-hairline pt-2 text-xs text-text-muted">
              <span className="font-semibold text-text-secondary">Fall of wickets:</span>
              {inn.fallOfWickets.map((f) => (
                <button
                  key={`${f.wicketNumber}-${f.seq}`}
                  type="button"
                  onClick={() => matchActions.jumpToSeq(f.seq)}
                  className="rounded-full border border-border-hairline bg-bg-elevated px-2 py-0.5 font-mono text-[11px] text-text-secondary transition hover:border-accent-live/50 hover:text-text-primary"
                >
                  {f.wicketNumber}-{f.runs} ({f.batter}, {f.overs})
                </button>
              ))}
            </div>
          )}
        </section>
      ))}
    </div>
  );
}

export function MatchStatsTab() {
  const scorecard = useMatchSelector((s) => s.scorecard);
  const balls = useMatchSelector((s) => s.balls);

  const totalFours = balls.filter((b) => b.runsOffBat === 4).length;
  const totalSixes = balls.filter((b) => b.runsOffBat === 6).length;
  const totalDots = balls.filter((b) => b.isLegal && b.totalRuns === 0 && !b.isWicket).length;
  const legalCount = balls.filter((b) => b.isLegal).length;
  const dotPct = legalCount > 0 ? Math.round((totalDots / legalCount) * 100) : 0;

  let highestOver: OverSummary | null = null;
  for (const ov of scorecard.oversSummary) {
    if (!highestOver || ov.runs > highestOver.runs) highestOver = ov;
  }

  const allBatters = [
    ...scorecard.innings1.batters.map((b) => ({ ...b, team: scorecard.innings1.battingTeamShort })),
    ...scorecard.innings2.batters.map((b) => ({ ...b, team: scorecard.innings2.battingTeamShort })),
  ]
    .filter((b) => b.ballsFaced > 0 || b.isOut)
    .sort((a, b) => b.runs - a.runs || b.strikeRate - a.strikeRate)
    .slice(0, 4);

  const allBowlers = [
    ...scorecard.innings1.bowlers.map((b) => ({ ...b, team: scorecard.innings1.bowlingTeamShort })),
    ...scorecard.innings2.bowlers.map((b) => ({ ...b, team: scorecard.innings2.bowlingTeamShort })),
  ]
    .sort((a, b) => b.wickets - a.wickets || a.economy - b.economy)
    .slice(0, 4);

  const inningsList = [scorecard.innings1, scorecard.innings2].filter(
    (inn) => inn.innings === 1 || inn.legalBalls > 0 || inn.runs > 0 || scorecard.currentInnings === 2
  );

  return (
    <div className="space-y-3.5">
      <section className="grid grid-cols-2 gap-2.5 sm:grid-cols-4 tabular-nums">
        <div className="rounded-2xl border border-border-hairline bg-bg-surface p-3">
          <div className="text-[10px] font-bold uppercase tracking-[0.07em] text-text-muted">Boundaries</div>
          <div className="mt-1 font-mono text-lg font-extrabold text-text-primary">
            {totalFours} <span className="text-xs font-normal text-accent-four">4s</span> · {totalSixes}{" "}
            <span className="text-xs font-normal text-accent-six">6s</span>
          </div>
        </div>
        <div className="rounded-2xl border border-border-hairline bg-bg-surface p-3">
          <div className="text-[10px] font-bold uppercase tracking-[0.07em] text-text-muted">Dot Ball %</div>
          <div className="mt-1 font-mono text-lg font-extrabold text-text-primary">{dotPct}%</div>
        </div>
        <div className="rounded-2xl border border-border-hairline bg-bg-surface p-3">
          <div className="text-[10px] font-bold uppercase tracking-[0.07em] text-text-muted">Total Balls</div>
          <div className="mt-1 font-mono text-lg font-extrabold text-text-primary">{balls.length}</div>
        </div>
        <div className="rounded-2xl border border-border-hairline bg-bg-surface p-3">
          <div className="text-[10px] font-bold uppercase tracking-[0.07em] text-text-muted">Biggest Over</div>
          <div className="mt-1 font-mono text-sm font-extrabold text-accent-four">
            {highestOver ? `I${highestOver.innings} Ov ${highestOver.overNumber} (${highestOver.runs}r)` : "--"}
          </div>
        </div>
      </section>

      <section className="rounded-2xl border border-border-hairline bg-bg-surface p-3.5">
        <div className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-[0.08em] text-text-muted">
          <BarChart3 size={13} strokeWidth={1.75} aria-hidden="true" />
          <span>Innings Breakdown</span>
        </div>
        <div className="mt-2.5 grid gap-2.5 sm:grid-cols-2 tabular-nums">
          {inningsList.map((inn) => (
            <div key={inn.innings} className="rounded-xl border border-border-hairline bg-bg-elevated p-3 text-xs">
              <div className="flex items-center justify-between font-semibold text-text-primary">
                <span>
                  {inn.battingTeamShort} · Innings {inn.innings}
                </span>
                <span className="font-mono">
                  {inn.runs}/{inn.wickets} ({inn.overs})
                </span>
              </div>
              <div className="mt-2 grid grid-cols-3 gap-2 text-[11px] text-text-secondary">
                <div>
                  <span className="block text-text-muted">Run Rate</span>
                  <strong className="font-mono text-text-primary">{inn.runRate.toFixed(2)}</strong>
                </div>
                <div>
                  <span className="block text-text-muted">Extras</span>
                  <strong className="font-mono text-text-primary">{inn.extras.total}</strong>
                </div>
                <div>
                  <span className="block text-text-muted">P&apos;ship</span>
                  <strong className="font-mono text-text-primary">
                    {inn.currentPartnership.runs}({inn.currentPartnership.balls})
                  </strong>
                </div>
              </div>
            </div>
          ))}
        </div>
      </section>

      <div className="grid gap-3 sm:grid-cols-2">
        <section className="rounded-2xl border border-border-hairline bg-bg-surface p-3.5">
          <div className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-[0.08em] text-text-muted">
            <TrendingUp size={13} strokeWidth={1.75} aria-hidden="true" />
            <span>Top Batters</span>
          </div>
          {allBatters.length === 0 ? (
            <p className="mt-2 text-xs text-text-muted">No batting stats recorded yet.</p>
          ) : (
            <div className="mt-2 space-y-1.5 text-xs tabular-nums">
              {allBatters.map((b) => (
                <div
                  key={`${b.team}-${b.name}`}
                  className="flex items-center justify-between rounded-xl border border-border-hairline bg-bg-elevated px-2.5 py-2"
                >
                  <div>
                    <span className="font-semibold text-text-primary">{b.name}</span>
                    <span className="ml-1.5 text-[10px] font-mono text-text-muted">{b.team}</span>
                  </div>
                  <div className="font-mono text-text-secondary">
                    <strong className="text-text-primary">{b.runs}</strong>({b.ballsFaced}) · SR{" "}
                    {b.strikeRate.toFixed(0)}
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>

        <section className="rounded-2xl border border-border-hairline bg-bg-surface p-3.5">
          <div className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-[0.08em] text-text-muted">
            <TrendingUp size={13} strokeWidth={1.75} aria-hidden="true" />
            <span>Top Bowlers</span>
          </div>
          {allBowlers.length === 0 ? (
            <p className="mt-2 text-xs text-text-muted">No bowling stats recorded yet.</p>
          ) : (
            <div className="mt-2 space-y-1.5 text-xs tabular-nums">
              {allBowlers.map((bw) => (
                <div
                  key={`${bw.team}-${bw.name}`}
                  className="flex items-center justify-between rounded-xl border border-border-hairline bg-bg-elevated px-2.5 py-2"
                >
                  <div>
                    <span className="font-semibold text-text-primary">{bw.name}</span>
                    <span className="ml-1.5 text-[10px] font-mono text-text-muted">{bw.team}</span>
                  </div>
                  <div className="font-mono text-text-secondary">
                    <strong className="text-text-primary">
                      {bw.wickets}/{bw.runsConceded}
                    </strong>{" "}
                    ({bw.oversDisplay}) · Econ {bw.economy.toFixed(1)}
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
