# 04 — Pure Cricket State Machine & Always-Live Demo Simulator

## 1. Pure Reducer (`packages/shared/src/cricket/reducer.ts`)
Write the entire scorecard engine as a pure, deterministic function:
`reduceMatchState(initialConfig, balls: BallEvent[]): MatchScorecard`

This guarantees 100% parity between:
- Backend live state computation
- Backend "Ask the match" ground-truth stats
- Frontend optimistic/offline scorecard rendering from IndexedDB

### Exact Rules Enforced in `reduceMatchState`
1. **Batting Stats per Batter:** `runs`, `ballsFaced` (incremented on legal balls AND no-balls, NOT on wides), `fours`, `sixes`, `strikeRate`, `isOut`, `dismissalText`.
2. **Bowling Stats per Bowler:** `legalBalls`, `oversDisplay`, `maidens` (complete over with 0 bowler runs conceded), `runsConceded` (bat runs + wides + no-balls; excludes byes/leg-byes), `wickets` (excludes `run_out`), `economy`.
3. **Extras Breakdown:** `{ wides, noBalls, byes, legByes, total }`.
4. **Strike Rotation:**
   - Odd runs (`runsOffBat + byes + legByes` is odd) swaps striker and non-striker.
   - End of over (when `legalBalls % 6 === 0`) swaps striker and non-striker.
   - On a wicket, dismissed batter is replaced by the next batter in the team's 11-player batting order.
5. **Free Hit Flag:** After a `no_ball`, the next delivery sets `isFreeHit = true` (only `run_out` wicket allowed).
6. **Target & Chase:**
   - When Innings 1 finishes, `target = innings1.runs + 1`.
   - In Innings 2, compute `runsNeeded = Math.max(0, target - innings2.runs)`, `ballsRemaining = formatOvers * 6 - innings2.legalBalls`, `reqRunRate`.
   - Match ends immediately if `innings2.runs >= target` (Team B wins by `10 - wickets` wickets) OR `innings2.wickets === 10` OR `innings2.legalBalls === formatOvers * 6` (Team A wins by `target - 1 - innings2.runs` runs, or Tie).
7. **Over-by-Over Ledger:** Maintain `oversSummary[]` with `{ innings, overNumber (1-based), bowler, runs, wickets, balls: BallMini[], isComplete }`. Used directly by Prediction scoring and the Interactive Match Timeline.

## 2. Always-Live `demo` Simulator (`apps/api/src/simulator/demoSimulator.ts`)
- **Cadence:** Emits 1 ball every `SIMULATOR_INTERVAL_MS` (default `2500ms` — safely satisfies "at least one ball every 3 seconds" while giving fans ~15 seconds per over to submit predictions).
- **Weighted Realistic Outcomes:**
  - Dot ball: 26% | 1 run: 30% | 2 runs: 11% | 4 runs: 15% | 6 runs: 7% | Wicket: 5% | Wide: 4% | No-ball: 2%.
  - Realistic Indian & Australian T20 XI rosters with realistic shot zones (`cover`, `mid-wicket`, `long-on`, `third man`) and delivery speeds (`134.2–147.8 kph` for pacers, `84.5–93.2 kph` for spinners).
- **Innings Break & Infinite Loop Handling:**
  - At the end of Innings 1: trigger G2 AI Innings Summary async, pause for 6 seconds (`status: "innings_break"`), then start Innings 2 (keeping `seq` strictly increasing: e.g., Innings 1 ends at `seq = 32`, Innings 2 starts at `seq = 33`).
  - At the end of Innings 2: trigger Innings 2 summary, mark `status = "completed"` for 10 seconds so fans see the final result & final leaderboard, then start a **fresh loop**:
    - Increment `matches.match_epoch = match_epoch + 1`, reset `matches.last_seq = 0`, `current_innings = 1`, `status = "live"`.
    - Broadcast `{ "type": "match_reset", "matchId": "demo", "newEpoch": nextEpoch }` to all connected clients.
    - Clients clear their local ball list cleanly and start receiving `seq = 1, 2, 3...` of the new match epoch without sequence collisions!

## 3. Canonical 1-Based Over & `ball_in_over` Truth Table (Unit-Test Fixture)
`overNumber = Math.floor(legalBallsBeforeDelivery / 6) + 1`. Illegal balls (`wide`, `no_ball`) never increment `ball_in_over` (`0..5`). `overDisplay = ball_in_over === 6 ? "${overNumber}.0" : "${overNumber - 1}.${ball_in_over}"`.

| Delivery | `isLegal` | `extraType` | `overNumber` | `ballInOver` | `overDisplay` | Prediction State |
|---|---|---|---|---|---|---|
| 1st (Wide) | `false` | `wide` | `1` | `0` | `"0.0"` | Over 1 LOCKED immediately |
| 2nd (1 run) | `true` | `none` | `1` | `1` | `"0.1"` | Locked |
| 3rd–6th (legal) | `true` | `none` | `1` | `2..5` | `"0.2"`..`"0.5"` | Locked |
| 7th (No-Ball + 4) | `false` | `no_ball` | `1` | `5` | `"0.5"` | Next ball `isFreeHit = true` |
| 8th (6 runs, legal) | `true` | `none` | `1` | `6` | `"1.0"` | Over 1 COMPLETE -> score predictions |
