import { useMatchSelector } from "../store/matchStore.ts";

export function ScorecardTab() {
  const scorecard = useMatchSelector((s) => s.scorecard);
  const inningsList = [scorecard.innings1, scorecard.innings2].filter(
    (inn) => inn.innings === 1 || inn.legalBalls > 0 || inn.runs > 0 || scorecard.currentInnings === 2
  );

  return (
    <div className="space-y-4">
      {inningsList.map((inn) => (
        <section key={inn.innings} className="rounded-2xl border border-border-hairline bg-bg-surface p-3.5">
          <div className="flex items-center justify-between border-b border-border-hairline pb-2">
            <h3 className="text-sm font-bold text-text-primary">
              {inn.battingTeam} - Innings {inn.innings}
            </h3>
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
                      <div className="text-[11px] text-text-muted">{b.isOut ? b.dismissalText : "not out"}</div>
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
                      <td className="py-1.5 font-medium text-text-primary">{bw.name}</td>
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
            <div className="mt-2.5 border-t border-border-hairline pt-2 text-xs text-text-muted">
              <span className="font-semibold text-text-secondary">Fall of wickets: </span>
              {inn.fallOfWickets.map((f) => `${f.wicketNumber}-${f.runs} (${f.batter}, ${f.overs})`).join(" · ")}
            </div>
          )}
        </section>
      ))}
    </div>
  );
}

export default ScorecardTab;
