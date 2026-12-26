import type {
  BallEvent,
  BatterStat,
  BowlerStat,
  ExtraType,
  FallOfWicket,
  InningsScorecard,
  MatchConfig,
  MatchScorecard,
  OverSummary,
  PredictionBucket,
  WicketType,
} from "../schemas.ts";

export const DEFAULT_DEMO_CONFIG: MatchConfig = {
  id: "demo",
  title: "India vs Australia — Krikbuzz T5 Live",
  teamA: "India",
  teamB: "Australia",
  teamAShort: "IND",
  teamBShort: "AUS",
  formatOvers: 5,
  teamAPlayers: [
    "R. Sharma",
    "Y. Jaiswal",
    "V. Kohli",
    "S. Yadav",
    "R. Pant",
    "H. Pandya",
    "R. Jadeja",
    "A. Patel",
    "K. Yadav",
    "J. Bumrah",
    "A. Singh",
  ],
  teamBPlayers: [
    "T. Head",
    "M. Marsh",
    "S. Smith",
    "G. Maxwell",
    "M. Stoinis",
    "T. David",
    "J. Inglis",
    "P. Cummins",
    "M. Starc",
    "A. Zampa",
    "J. Hazlewood",
  ],
  teamABowlers: ["J. Bumrah", "A. Singh", "H. Pandya", "K. Yadav", "A. Patel"],
  teamBBowlers: ["M. Starc", "J. Hazlewood", "P. Cummins", "A. Zampa", "G. Maxwell"],
};

export function formatOvers(legalBalls: number): string {
  return `${Math.floor(legalBalls / 6)}.${legalBalls % 6}`;
}

export function formatOverDisplay(overNumber: number, ballInOver: number): string {
  return ballInOver === 6 ? `${overNumber}.0` : `${overNumber - 1}.${ballInOver}`;
}

export function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

export function getBucket(runs: number): PredictionBucket {
  if (runs <= 5) return "0-5";
  if (runs <= 10) return "6-10";
  return "11+";
}

export function scorePrediction(predicted: PredictionBucket, actualRuns: number): {
  actualBucket: PredictionBucket;
  points: 10 | 3 | 0;
} {
  const idxMap: Record<PredictionBucket, number> = { "0-5": 0, "6-10": 1, "11+": 2 };
  const actualBucket = getBucket(actualRuns);
  const diff = Math.abs(idxMap[predicted] - idxMap[actualBucket]);
  const points = diff === 0 ? 10 : diff === 1 ? 3 : 0;
  return { actualBucket, points };
}

export function formatBallLabel(ball: Pick<BallEvent, "extraType" | "extraRuns" | "runsOffBat" | "isWicket">): string {
  if (ball.isWicket) return "W";
  if (ball.extraType === "wide") return ball.extraRuns > 1 ? `${ball.extraRuns}Wd` : "Wd";
  if (ball.extraType === "no_ball") return ball.runsOffBat > 0 ? `${ball.runsOffBat}Nb` : "Nb";
  if (ball.extraType === "bye") return `${ball.extraRuns}B`;
  if (ball.extraType === "leg_bye") return `${ball.extraRuns}Lb`;
  return String(ball.runsOffBat);
}

export function buildDeterministicCommentary(ball: {
  striker: string;
  bowler: string;
  runsOffBat: number;
  extraRuns: number;
  extraType: ExtraType;
  totalRuns: number;
  isWicket: boolean;
  wicketType: WicketType | null;
  dismissedBatter: string | null;
  shotZone?: string | null;
  score: { runs: number; wickets: number; overs: string };
  battingShort: string;
}): string {
  const scoreStr = `${ball.battingShort} ${ball.score.runs}/${ball.score.wickets} (${ball.score.overs})`;
  if (ball.isWicket) {
    const out = ball.dismissedBatter ?? ball.striker;
    return `WICKET! ${out} is out (${ball.wicketType ?? "out"}) off ${ball.bowler}. ${scoreStr}.`;
  }
  if (ball.extraType === "wide") {
    return `Wide ball from ${ball.bowler}, ${ball.extraRuns} extra run${ball.extraRuns > 1 ? "s" : ""}. ${scoreStr}.`;
  }
  if (ball.extraType === "no_ball") {
    return ball.runsOffBat > 0
      ? `No-ball! ${ball.striker} hits ${ball.bowler} for ${ball.runsOffBat} — free hit coming up! ${scoreStr}.`
      : `No-ball overstepped by ${ball.bowler} — free hit next! ${scoreStr}.`;
  }
  if (ball.extraType === "bye" || ball.extraType === "leg_bye") {
    const kind = ball.extraType === "bye" ? "byes" : "leg-byes";
    return `${ball.extraRuns} ${kind} off ${ball.bowler}. ${scoreStr}.`;
  }
  if (ball.runsOffBat === 6) {
    const zone = ball.shotZone ? ` over ${ball.shotZone}` : "";
    return `SIX! ${ball.striker} launches ${ball.bowler}${zone} into the stands! ${scoreStr}.`;
  }
  if (ball.runsOffBat === 4) {
    const zone = ball.shotZone ? ` through ${ball.shotZone}` : "";
    return `FOUR! ${ball.striker} strokes ${ball.bowler}${zone} to the boundary. ${scoreStr}.`;
  }
  if (ball.runsOffBat === 0) {
    return `Dot ball, tight line from ${ball.bowler} to ${ball.striker}. ${scoreStr}.`;
  }
  return `${ball.striker} works ${ball.bowler} for ${ball.runsOffBat} run${ball.runsOffBat > 1 ? "s" : ""}. ${scoreStr}.`;
}

function createInningsState(
  innings: 1 | 2,
  battingTeam: string,
  battingTeamShort: string,
  bowlingTeam: string,
  bowlingTeamShort: string,
  battingOrder: string[],
  bowlingOrder: string[],
  target: number | null,
  formatOversCount: number
) {
  const battersMap = new Map<string, BatterStat>();
  const ensureBatter = (name: string): BatterStat => {
    let b = battersMap.get(name);
    if (!b) {
      b = { name, runs: 0, ballsFaced: 0, fours: 0, sixes: 0, strikeRate: 0, isOut: false, dismissalText: null };
      battersMap.set(name, b);
    }
    return b;
  };
  ensureBatter(battingOrder[0]);
  ensureBatter(battingOrder[1]);

  const bowlersMap = new Map<string, BowlerStat>();
  const ensureBowler = (name: string): BowlerStat => {
    let bw = bowlersMap.get(name);
    if (!bw) {
      bw = { name, legalBalls: 0, oversDisplay: "0.0", maidens: 0, runsConceded: 0, wickets: 0, economy: 0 };
      bowlersMap.set(name, bw);
    }
    return bw;
  };

  return {
    innings,
    battingTeam,
    battingTeamShort,
    bowlingTeam,
    bowlingTeamShort,
    battingOrder,
    bowlingOrder,
    battersMap,
    ensureBatter,
    bowlersMap,
    ensureBowler,
    runs: 0,
    wickets: 0,
    legalBalls: 0,
    target,
    formatOversCount,
    isComplete: false,
    extras: { wides: 0, noBalls: 0, byes: 0, legByes: 0, total: 0 },
    fallOfWickets: [] as FallOfWicket[],
    striker: battingOrder[0],
    nonStriker: battingOrder[1],
    nextBatterIdx: 2,
    currentBowler: bowlingOrder[0],
    isFreeHit: false,
    currentPartnership: { runs: 0, balls: 0 },
    oversMap: new Map<number, OverSummary & { bowlerRunsInOver: number; legalInOver: number }>(),
  };
}

export function reduceMatchState(config: MatchConfig, balls: BallEvent[]): MatchScorecard {
  const inn1 = createInningsState(
    1,
    config.teamA,
    config.teamAShort,
    config.teamB,
    config.teamBShort,
    config.teamAPlayers,
    config.teamBBowlers,
    null,
    config.formatOvers
  );
  const inn2 = createInningsState(
    2,
    config.teamB,
    config.teamBShort,
    config.teamA,
    config.teamAShort,
    config.teamBPlayers,
    config.teamABowlers,
    null,
    config.formatOvers
  );

  const ordered = [...balls].sort((a, b) => a.seq - b.seq);
  let lastSeq = 0;

  for (const ball of ordered) {
    lastSeq = Math.max(lastSeq, ball.seq);
    const st = ball.innings === 1 ? inn1 : inn2;
    if (st.isComplete) continue;
    if (ball.innings === 2 && st.target === null) {
      st.target = inn1.runs + 1;
      inn1.isComplete = true;
    }

    st.striker = ball.striker;
    st.nonStriker = ball.nonStriker;
    st.currentBowler = ball.bowler;
    const strikerStat = st.ensureBatter(ball.striker);
    st.ensureBatter(ball.nonStriker);
    const bowlerStat = st.ensureBowler(ball.bowler);

    const overNo = Math.floor(st.legalBalls / 6) + 1;
    let overEntry = st.oversMap.get(overNo);
    if (!overEntry) {
      overEntry = {
        innings: st.innings,
        overNumber: overNo,
        bowler: ball.bowler,
        runs: 0,
        wickets: 0,
        isComplete: false,
        balls: [],
        bowlerRunsInOver: 0,
        legalInOver: 0,
      };
      st.oversMap.set(overNo, overEntry);
    }

    const totalRuns = ball.runsOffBat + ball.extraRuns;
    st.runs += totalRuns;
    overEntry.runs += totalRuns;
    st.currentPartnership.runs += totalRuns;

    let bowlerRuns = 0;
    let runningRuns = 0;

    if (ball.extraType === "wide") {
      st.extras.wides += ball.extraRuns;
      st.extras.total += ball.extraRuns;
      bowlerRuns = totalRuns;
      runningRuns = Math.max(0, ball.extraRuns - 1);
    } else if (ball.extraType === "no_ball") {
      st.extras.noBalls += ball.extraRuns;
      st.extras.total += ball.extraRuns;
      bowlerRuns = totalRuns;
      strikerStat.runs += ball.runsOffBat;
      strikerStat.ballsFaced += 1;
      if (ball.runsOffBat === 4) strikerStat.fours += 1;
      if (ball.runsOffBat === 6) strikerStat.sixes += 1;
      st.currentPartnership.balls += 1;
      runningRuns = ball.runsOffBat + Math.max(0, ball.extraRuns - 1);
      st.isFreeHit = true;
    } else {
      // Legal delivery: none, bye, or leg_bye
      st.legalBalls += 1;
      bowlerStat.legalBalls += 1;
      overEntry.legalInOver += 1;
      strikerStat.ballsFaced += 1;
      st.currentPartnership.balls += 1;
      st.isFreeHit = false;

      if (ball.extraType === "none") {
        strikerStat.runs += ball.runsOffBat;
        if (ball.runsOffBat === 4) strikerStat.fours += 1;
        if (ball.runsOffBat === 6) strikerStat.sixes += 1;
        bowlerRuns = ball.runsOffBat;
        runningRuns = ball.runsOffBat;
      } else if (ball.extraType === "bye") {
        st.extras.byes += ball.extraRuns;
        st.extras.total += ball.extraRuns;
        runningRuns = ball.extraRuns;
      } else if (ball.extraType === "leg_bye") {
        st.extras.legByes += ball.extraRuns;
        st.extras.total += ball.extraRuns;
        runningRuns = ball.extraRuns;
      }
    }

    bowlerStat.runsConceded += bowlerRuns;
    overEntry.bowlerRunsInOver += bowlerRuns;

    overEntry.balls.push({
      seq: ball.seq,
      label: formatBallLabel(ball),
      totalRuns,
      isWicket: ball.isWicket,
      isLegal: ball.isLegal,
      extraType: ball.extraType,
    });

    // Strike rotation on odd completed running runs (before wicket replacement)
    if (runningRuns % 2 === 1) {
      const tmp = st.striker;
      st.striker = st.nonStriker;
      st.nonStriker = tmp;
    }

    if (ball.isWicket) {
      st.wickets += 1;
      overEntry.wickets += 1;
      const outName = ball.dismissedBatter ?? ball.striker;
      const outBatter = st.ensureBatter(outName);
      outBatter.isOut = true;
      const wt = ball.wicketType ?? "bowled";
      if (wt !== "run_out") {
        bowlerStat.wickets += 1;
      }
      outBatter.dismissalText =
        wt === "bowled"
          ? `b ${ball.bowler}`
          : wt === "caught"
            ? `c ${ball.fielderName ?? "sub"} b ${ball.bowler}`
            : wt === "lbw"
              ? `lbw b ${ball.bowler}`
              : wt === "stumped"
                ? `st ${ball.fielderName ?? "wk"} b ${ball.bowler}`
                : wt === "hit_wicket"
                  ? `hit wkt b ${ball.bowler}`
                  : `run out (${ball.fielderName ?? "sub"})`;

      st.fallOfWickets.push({
        wicketNumber: st.wickets,
        runs: st.runs,
        overs: formatOvers(st.legalBalls),
        batter: outName,
        seq: ball.seq,
      });

      st.currentPartnership = { runs: 0, balls: 0 };

      if (st.wickets < 10 && st.nextBatterIdx < st.battingOrder.length) {
        let nextBatter = st.battingOrder[st.nextBatterIdx++];
        while ((nextBatter === st.striker || nextBatter === st.nonStriker) && st.nextBatterIdx < st.battingOrder.length) {
          nextBatter = st.battingOrder[st.nextBatterIdx++];
        }
        st.ensureBatter(nextBatter);
        if (outName === st.striker) {
          st.striker = nextBatter;
        } else if (outName === st.nonStriker) {
          st.nonStriker = nextBatter;
        }
      }
    }

    // Check innings completion
    const maxLegal = st.formatOversCount * 6;
    const chasedTarget = st.innings === 2 && st.target !== null && st.runs >= st.target;
    const inningsEnded = st.wickets >= 10 || st.legalBalls >= maxLegal || chasedTarget;

    if (ball.isLegal && st.legalBalls % 6 === 0) {
      overEntry.isComplete = true;
      if (overEntry.legalInOver === 6 && overEntry.bowlerRunsInOver === 0) {
        bowlerStat.maidens += 1;
      }
      if (!inningsEnded) {
        const tmp = st.striker;
        st.striker = st.nonStriker;
        st.nonStriker = tmp;
        const nextOverIdx = Math.floor(st.legalBalls / 6);
        st.currentBowler = st.bowlingOrder[nextOverIdx % st.bowlingOrder.length];
      }
    }

    if (inningsEnded) {
      st.isComplete = true;
      overEntry.isComplete = true;
      if (st.innings === 1) {
        inn2.target = st.runs + 1;
      }
    }
  }

  const finalizeInnings = (st: ReturnType<typeof createInningsState>): InningsScorecard => {
    const batters: BatterStat[] = [];
    for (const b of st.battersMap.values()) {
      batters.push({
        ...b,
        strikeRate: b.ballsFaced > 0 ? round2((b.runs * 100) / b.ballsFaced) : 0,
      });
    }
    const bowlers: BowlerStat[] = [];
    for (const bw of st.bowlersMap.values()) {
      bowlers.push({
        ...bw,
        oversDisplay: formatOvers(bw.legalBalls),
        economy: bw.legalBalls > 0 ? round2((bw.runsConceded * 6) / bw.legalBalls) : 0,
      });
    }
    const maxLegal = st.formatOversCount * 6;
    const runsNeeded = st.target !== null ? Math.max(0, st.target - st.runs) : null;
    const ballsRemaining = st.innings === 2 ? Math.max(0, maxLegal - st.legalBalls) : null;
    const reqRunRate =
      st.innings === 2 && runsNeeded !== null && ballsRemaining !== null && ballsRemaining > 0 && !st.isComplete
        ? round2((runsNeeded * 6) / ballsRemaining)
        : null;

    return {
      innings: st.innings,
      battingTeam: st.battingTeam,
      battingTeamShort: st.battingTeamShort,
      bowlingTeam: st.bowlingTeam,
      bowlingTeamShort: st.bowlingTeamShort,
      runs: st.runs,
      wickets: st.wickets,
      legalBalls: st.legalBalls,
      overs: formatOvers(st.legalBalls),
      runRate: st.legalBalls > 0 ? round2((st.runs * 6) / st.legalBalls) : 0,
      target: st.target,
      runsNeeded,
      ballsRemaining,
      reqRunRate,
      isComplete: st.isComplete,
      extras: st.extras,
      batters,
      bowlers,
      fallOfWickets: st.fallOfWickets,
      striker: st.striker,
      nonStriker: st.nonStriker,
      currentBowler: st.currentBowler,
      isFreeHit: st.isFreeHit,
      currentPartnership: st.currentPartnership,
    };
  };

  const s1 = finalizeInnings(inn1);
  const s2 = finalizeInnings(inn2);
  const oversSummary: OverSummary[] = [
    ...[...inn1.oversMap.values()].map(({ bowlerRunsInOver: _, legalInOver: __, ...rest }) => rest),
    ...[...inn2.oversMap.values()].map(({ bowlerRunsInOver: _, legalInOver: __, ...rest }) => rest),
  ];

  const currentInnings: 1 | 2 = s1.isComplete ? 2 : 1;
  let status: MatchScorecard["status"] = "live";
  let resultText: string | null = null;
  if (s2.isComplete) {
    status = "completed";
    const target = s2.target ?? s1.runs + 1;
    if (s2.runs >= target) {
      resultText = `${config.teamB} won by ${10 - s2.wickets} wicket${10 - s2.wickets === 1 ? "" : "s"}`;
    } else if (s2.runs === s1.runs) {
      resultText = "Match Tied";
    } else {
      const margin = s1.runs - s2.runs;
      resultText = `${config.teamA} won by ${margin} run${margin === 1 ? "" : "s"}`;
    }
  } else if (s1.isComplete && s2.legalBalls === 0 && inn2.oversMap.size === 0) {
    status = "innings_break";
  }

  // Active prediction window: next unstarted over (any ball in over N locks over N)
  let activePredictionWindow: MatchScorecard["activePredictionWindow"] = null;
  if (status !== "completed") {
    const activeInn = currentInnings === 1 ? inn1 : inn2;
    const candidateOver = Math.floor(activeInn.legalBalls / 6) + 1;
    const candidateHasBalls = activeInn.oversMap.has(candidateOver);
    if (!candidateHasBalls && candidateOver <= config.formatOvers) {
      activePredictionWindow = { innings: currentInnings, over: candidateOver };
    } else if (candidateOver + 1 <= config.formatOvers) {
      activePredictionWindow = { innings: currentInnings, over: candidateOver + 1 };
    } else if (currentInnings === 1) {
      activePredictionWindow = { innings: 2, over: 1 };
    }
  }

  return {
    matchId: config.id,
    title: config.title,
    status,
    currentInnings,
    formatOvers: config.formatOvers,
    target: s2.target,
    resultText,
    lastSeq,
    activePredictionWindow,
    innings1: s1,
    innings2: s2,
    oversSummary,
  };
}
