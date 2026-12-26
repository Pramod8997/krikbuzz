import { describe, it } from "vitest";
import assert from "node:assert/strict";
import {
  DEFAULT_DEMO_CONFIG,
  formatOverDisplay,
  formatOvers,
  getBucket,
  reduceMatchState,
  scorePrediction,
} from "./reducer.ts";
import type { BallEvent } from "../schemas.ts";

function makeBall(overrides: Partial<BallEvent> & { seq: number }): BallEvent {
  const extraType = overrides.extraType ?? "none";
  const runsOffBat = overrides.runsOffBat ?? 0;
  const extraRuns = overrides.extraRuns ?? 0;
  const isLegal = overrides.isLegal ?? (extraType !== "wide" && extraType !== "no_ball");
  return {
    matchId: "demo",
    matchEpoch: 1,
    innings: 1,
    over: 1,
    ballInOver: 1,
    overDisplay: "0.1",
    isLegal,
    striker: "R. Sharma",
    nonStriker: "Y. Jaiswal",
    bowler: "M. Starc",
    runsOffBat,
    extraRuns,
    extraType,
    totalRuns: runsOffBat + extraRuns,
    isWicket: false,
    wicketType: null,
    dismissedBatter: null,
    commentary: "",
    commentarySource: "fallback",
    score: { runs: 0, wickets: 0, overs: "0.0", legalBalls: 0, runRate: 0, target: null, reqRunRate: null },
    createdAt: "2026-12-26T00:00:00.000Z",
    ...overrides,
  };
}

describe("Cricket reducer & scoring laws", () => {
  it("formats overs without floating point math and matches Over 1 truth table", () => {
    assert.equal(formatOvers(0), "0.0");
    assert.equal(formatOvers(5), "0.5");
    assert.equal(formatOvers(6), "1.0");
    assert.equal(formatOvers(100), "16.4");
    assert.equal(formatOverDisplay(1, 0), "0.0");
    assert.equal(formatOverDisplay(1, 1), "0.1");
    assert.equal(formatOverDisplay(1, 5), "0.5");
    assert.equal(formatOverDisplay(1, 6), "1.0");
  });

  it("passes golden scoring test: wide, no-ball+4, dot, single, 2 byes, bowled wicket, six, dot = 15/1 in 1.0", () => {
    const balls: BallEvent[] = [
      makeBall({ seq: 1, extraType: "wide", extraRuns: 1, isLegal: false }),
      makeBall({ seq: 2, extraType: "no_ball", extraRuns: 1, runsOffBat: 4, isLegal: false }),
      makeBall({ seq: 3, runsOffBat: 0 }), // free hit dot
      makeBall({ seq: 4, runsOffBat: 1 }), // single -> swap strike
      makeBall({ seq: 5, striker: "Y. Jaiswal", nonStriker: "R. Sharma", extraType: "bye", extraRuns: 2 }),
      makeBall({ seq: 6, striker: "Y. Jaiswal", nonStriker: "R. Sharma", isWicket: true, wicketType: "bowled", dismissedBatter: "Y. Jaiswal" }),
      makeBall({ seq: 7, striker: "V. Kohli", nonStriker: "R. Sharma", runsOffBat: 6 }),
      makeBall({ seq: 8, striker: "V. Kohli", nonStriker: "R. Sharma", runsOffBat: 0 }),
    ];

    const sc = reduceMatchState(DEFAULT_DEMO_CONFIG, balls);
    assert.equal(sc.innings1.runs, 15);
    assert.equal(sc.innings1.wickets, 1);
    assert.equal(sc.innings1.overs, "1.0");
    assert.equal(sc.innings1.legalBalls, 6);
    assert.equal(sc.innings1.extras.total, 4);
    assert.equal(sc.innings1.bowlers[0].runsConceded, 13);
    assert.equal(sc.innings1.bowlers[0].wickets, 1);
    assert.equal(sc.oversSummary[0].runs, 15);
    assert.equal(sc.oversSummary[0].isComplete, true);
    assert.equal(getBucket(sc.oversSummary[0].runs), "11+");
    assert.equal(sc.innings1.isFreeHit, false);
  });

  it("carries free hit across consecutive illegal deliveries until next legal ball", () => {
    const balls: BallEvent[] = [
      makeBall({ seq: 1, extraType: "no_ball", extraRuns: 1, isLegal: false }),
      makeBall({ seq: 2, extraType: "wide", extraRuns: 1, isLegal: false }),
    ];
    let sc = reduceMatchState(DEFAULT_DEMO_CONFIG, balls);
    assert.equal(sc.innings1.isFreeHit, true);

    sc = reduceMatchState(DEFAULT_DEMO_CONFIG, [...balls, makeBall({ seq: 3, runsOffBat: 0 })]);
    assert.equal(sc.innings1.isFreeHit, false);
  });

  it("does not credit bowler on run-out and ends innings on chase target", () => {
    const inn1Balls: BallEvent[] = [];
    for (let i = 1; i <= 30; i++) {
      inn1Balls.push(makeBall({ seq: i, innings: 1, runsOffBat: i === 1 ? 6 : 0 }));
    }
    const inn2Balls: BallEvent[] = [
      makeBall({
        seq: 31,
        innings: 2,
        striker: "T. Head",
        nonStriker: "M. Marsh",
        bowler: "J. Bumrah",
        isWicket: true,
        wicketType: "run_out",
        dismissedBatter: "T. Head",
      }),
      makeBall({
        seq: 32,
        innings: 2,
        striker: "S. Smith",
        nonStriker: "M. Marsh",
        bowler: "J. Bumrah",
        runsOffBat: 6,
      }),
      makeBall({
        seq: 33,
        innings: 2,
        striker: "S. Smith",
        nonStriker: "M. Marsh",
        bowler: "J. Bumrah",
        extraType: "wide",
        extraRuns: 1,
        isLegal: false,
      }),
    ];

    const sc = reduceMatchState(DEFAULT_DEMO_CONFIG, [...inn1Balls, ...inn2Balls]);
    assert.equal(sc.target, 7);
    assert.equal(sc.innings2.runs, 7);
    assert.equal(sc.innings2.wickets, 1);
    assert.equal(sc.innings2.bowlers[0].wickets, 0); // run-out not credited to bowler
    assert.equal(sc.status, "completed");
    assert.equal(sc.resultText, "Australia won by 9 wickets");
  });

  it("scores all 9 prediction bucket combinations accurately", () => {
    assert.equal(scorePrediction("0-5", 0).points, 10);
    assert.equal(scorePrediction("0-5", 5).points, 10);
    assert.equal(scorePrediction("0-5", 6).points, 3);
    assert.equal(scorePrediction("0-5", 11).points, 0);
    assert.equal(scorePrediction("6-10", 5).points, 3);
    assert.equal(scorePrediction("6-10", 10).points, 10);
    assert.equal(scorePrediction("6-10", 11).points, 3);
    assert.equal(scorePrediction("11+", 0).points, 0);
    assert.equal(scorePrediction("11+", 10).points, 3);
    assert.equal(scorePrediction("11+", 15).points, 10);
  });
});
