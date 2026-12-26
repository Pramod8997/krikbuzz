import { useEffect, useRef } from "react";
import type { BallEvent } from "@krikbuzz/shared";
import { matchActions, useMatchStore } from "../store/matchStore.ts";

function ballPillColor(ball: { isWicket: boolean; totalRuns: number; extraType: string }): string {
  if (ball.isWicket) return "bg-[#F43F5E] text-white border-[#F43F5E]";
  if (ball.extraType === "wide" || ball.extraType === "no_ball") return "bg-[#F59E0B]/20 text-[#FCD34D] border-[#F59E0B]/40";
  if (ball.totalRuns === 6) return "bg-[#22C55E] text-[#052E16] border-[#22C55E]";
  if (ball.totalRuns === 4) return "bg-[#38BDF8] text-[#082F49] border-[#38BDF8]";
  if (ball.totalRuns === 0) return "bg-white/5 text-slate-400 border-white/10";
  return "bg-white/10 text-white border-white/20";
}

export function TimelineStrip() {
  const { scorecard, highlightedSeq } = useMatchStore();
  const recentOvers = scorecard.oversSummary.slice(-4);

  if (recentOvers.length === 0) {
    return (
      <div className="rounded-xl border border-white/10 bg-[#131822] px-3 py-2 text-xs text-slate-400">
        Waiting for the opening delivery...
      </div>
    );
  }

  return (
    <div className="flex items-center gap-3 overflow-x-auto rounded-xl border border-white/10 bg-[#131822] px-3 py-2">
      {recentOvers.map((ov) => (
        <div key={`${ov.innings}-${ov.overNumber}`} className="flex shrink-0 items-center gap-1.5">
          <span className="text-[11px] font-semibold text-slate-400 tabular-nums">
            I{ov.innings}·Ov{ov.overNumber}
          </span>
          {ov.balls.map((b) => (
            <button
              key={b.seq}
              type="button"
              onClick={() => matchActions.jumpToSeq(b.seq)}
              title={`Jump to ball #${b.seq}`}
              className={`min-h-8 min-w-8 rounded-full border px-1.5 text-xs font-bold tabular-nums transition ${ballPillColor(
                b
              )} ${highlightedSeq === b.seq ? "ring-2 ring-white" : ""}`}
            >
              {b.label}
            </button>
          ))}
          <span className="ml-0.5 text-[11px] text-slate-400 tabular-nums">({ov.runs})</span>
        </div>
      ))}
    </div>
  );
}

export function LiveFeedTab({ onScrollStateChange }: { onScrollStateChange?: (scrolled: boolean) => void }) {
  const { balls, inningsSummaries, highlightedSeq } = useMatchStore();
  const containerRef = useRef<HTMLDivElement>(null);
  const itemRefs = useRef<Map<number, HTMLDivElement>>(new Map());

  useEffect(() => {
    if (highlightedSeq == null) return;
    const el = itemRefs.current.get(highlightedSeq);
    if (el) {
      el.scrollIntoView({ behavior: "smooth", block: "center" });
    }
  }, [highlightedSeq]);

  const orderedBalls = [...balls].reverse();

  return (
    <div
      ref={containerRef}
      onScroll={(e) => onScrollStateChange?.(e.currentTarget.scrollTop > 120)}
      className="space-y-2.5"
    >
      {inningsSummaries.map((sum) => (
        <article
          key={`summary-${sum.innings}`}
          className="rounded-2xl border border-[#38BDF8]/30 bg-gradient-to-br from-[#131822] to-[#0F172A] p-3.5"
        >
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-bold uppercase tracking-wider text-[#38BDF8]">
              Innings {sum.innings} AI Highlights
            </span>
          </div>
          <h3 className="mt-1 text-sm font-semibold text-white">{sum.headline}</h3>
          <ul className="mt-2 space-y-1 text-xs text-slate-300">
            {sum.highlights.map((h, i) => (
              <li key={i} className="flex gap-2">
                <span className="text-[#38BDF8]">•</span>
                <span>{h}</span>
              </li>
            ))}
          </ul>
        </article>
      ))}

      {orderedBalls.length === 0 ? (
        <div className="rounded-2xl border border-white/10 bg-[#131822] p-6 text-center text-sm text-slate-400">
          First ball coming up shortly...
        </div>
      ) : (
        orderedBalls.map((ball: BallEvent) => {
          const isHighlighted = highlightedSeq === ball.seq;
          return (
            <div
              key={`${ball.matchEpoch}-${ball.seq}`}
              ref={(node) => {
                if (node) itemRefs.current.set(ball.seq, node);
                else itemRefs.current.delete(ball.seq);
              }}
              onClick={() => isHighlighted && matchActions.clearHighlight()}
              className={`rounded-2xl border p-3 transition ${
                isHighlighted
                  ? "border-[#38BDF8] bg-[#38BDF8]/10 ring-1 ring-[#38BDF8]"
                  : ball.isWicket
                    ? "border-[#F43F5E]/40 bg-[#F43F5E]/10"
                    : "border-white/10 bg-[#131822]"
              }`}
            >
              <div className="flex items-start justify-between gap-3">
                <div className="flex items-center gap-2.5">
                  <span
                    className={`inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full border text-xs font-bold tabular-nums ${ballPillColor(
                      ball
                    )}`}
                  >
                    {ball.isWicket ? "W" : ball.totalRuns}
                  </span>
                  <div>
                    <div className="flex items-center gap-2 text-xs text-slate-400 tabular-nums">
                      <span className="font-semibold text-white">{ball.overDisplay}</span>
                      <span>
                        {ball.bowler} to {ball.striker}
                      </span>
                      <span className="rounded bg-white/5 px-1.5 py-0.5 text-[10px] uppercase text-slate-400">
                        {ball.commentarySource === "ai" ? "AI" : "Live"}
                      </span>
                    </div>
                    <p className="mt-1 text-sm text-slate-100">{ball.commentary}</p>
                  </div>
                </div>
                <span className="shrink-0 text-xs font-medium text-slate-400 tabular-nums">#{ball.seq}</span>
              </div>
            </div>
          );
        })
      )}
    </div>
  );
}

export function ScorecardTab() {
  const { scorecard } = useMatchStore();
  const inningsList = [scorecard.innings1, scorecard.innings2].filter(
    (inn) => inn.innings === 1 || inn.legalBalls > 0 || inn.runs > 0 || scorecard.currentInnings === 2
  );

  return (
    <div className="space-y-4">
      {inningsList.map((inn) => (
        <section key={inn.innings} className="rounded-2xl border border-white/10 bg-[#131822] p-3.5">
          <div className="flex items-center justify-between border-b border-white/10 pb-2">
            <h3 className="text-sm font-bold text-white">
              {inn.battingTeam} — Innings {inn.innings}
            </h3>
            <span className="tabular-nums text-sm font-bold text-white">
              {inn.runs}/{inn.wickets} ({inn.overs})
            </span>
          </div>

          <div className="mt-2 overflow-x-auto">
            <table className="w-full text-left text-xs tabular-nums">
              <thead>
                <tr className="border-b border-white/10 text-slate-400">
                  <th className="py-1.5 font-medium">Batter</th>
                  <th className="py-1.5 text-right font-medium">R</th>
                  <th className="py-1.5 text-right font-medium">B</th>
                  <th className="py-1.5 text-right font-medium">4s</th>
                  <th className="py-1.5 text-right font-medium">6s</th>
                  <th className="py-1.5 text-right font-medium">SR</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/5">
                {inn.batters.map((b) => (
                  <tr key={b.name}>
                    <td className="py-2 pr-2">
                      <div className="font-medium text-white">
                        {b.name}
                        {!b.isOut && b.name === inn.striker ? "*" : ""}
                      </div>
                      <div className="text-[11px] text-slate-400">{b.isOut ? b.dismissalText : "not out"}</div>
                    </td>
                    <td className="py-2 text-right font-semibold text-white">{b.runs}</td>
                    <td className="py-2 text-right text-slate-300">{b.ballsFaced}</td>
                    <td className="py-2 text-right text-slate-300">{b.fours}</td>
                    <td className="py-2 text-right text-slate-300">{b.sixes}</td>
                    <td className="py-2 text-right text-slate-300">{b.strikeRate.toFixed(1)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="mt-2 flex flex-wrap justify-between gap-2 border-t border-white/10 pt-2 text-xs text-slate-300 tabular-nums">
            <span>
              Extras: <strong>{inn.extras.total}</strong> (w {inn.extras.wides}, nb {inn.extras.noBalls}, b {inn.extras.byes}, lb {inn.extras.legByes})
            </span>
          </div>

          {inn.bowlers.length > 0 && (
            <div className="mt-3 overflow-x-auto border-t border-white/10 pt-2">
              <table className="w-full text-left text-xs tabular-nums">
                <thead>
                  <tr className="border-b border-white/10 text-slate-400">
                    <th className="py-1.5 font-medium">Bowler</th>
                    <th className="py-1.5 text-right font-medium">O</th>
                    <th className="py-1.5 text-right font-medium">M</th>
                    <th className="py-1.5 text-right font-medium">R</th>
                    <th className="py-1.5 text-right font-medium">W</th>
                    <th className="py-1.5 text-right font-medium">Econ</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/5">
                  {inn.bowlers.map((bw) => (
                    <tr key={bw.name}>
                      <td className="py-1.5 font-medium text-white">{bw.name}</td>
                      <td className="py-1.5 text-right text-slate-300">{bw.oversDisplay}</td>
                      <td className="py-1.5 text-right text-slate-300">{bw.maidens}</td>
                      <td className="py-1.5 text-right text-slate-300">{bw.runsConceded}</td>
                      <td className="py-1.5 text-right font-semibold text-white">{bw.wickets}</td>
                      <td className="py-1.5 text-right text-slate-300">{bw.economy.toFixed(2)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {inn.fallOfWickets.length > 0 && (
            <div className="mt-2.5 border-t border-white/10 pt-2 text-xs text-slate-400">
              <span className="font-semibold text-slate-300">Fall of wickets: </span>
              {inn.fallOfWickets.map((f) => `${f.wicketNumber}-${f.runs} (${f.batter}, ${f.overs})`).join(" · ")}
            </div>
          )}
        </section>
      ))}
    </div>
  );
}
