import type {
  BallEvent,
  ChatMessagePayload,
  InningsSummaryPayload,
  LeaderboardEntry,
  MatchScorecard,
  PredictionBucket,
} from "../schemas.ts";

export type WsServerEvent =
  | { type: "replay_start"; matchId: string; matchEpoch: number; fromSeq: number; count: number }
  | ({ type: "ball" } & BallEvent)
  | { type: "commentary_update"; seq: number; commentary: string; commentarySource: "ai" | "fallback" }
  | {
      type: "scorecard_sync";
      matchEpoch: number;
      scorecard: MatchScorecard;
      inningsSummaries: InningsSummaryPayload[];
      activePredictionWindow: { innings: 1 | 2; over: number } | null;
    }
  | { type: "replay_complete"; matchEpoch: number; lastSeq: number; replayedCount: number }
  | { type: "chat"; message: ChatMessagePayload }
  | { type: "chat_deleted"; matchId: string; messageId?: string }
  | { type: "match_updated"; matchId: string; status: string; autoSim: boolean }
  | { type: "match_deleted"; matchId: string }
  | {
      type: "leaderboard_update";
      overScored: number;
      actualRuns: number;
      actualBucket: PredictionBucket;
      leaderboard: LeaderboardEntry[];
    }
  | { type: "innings_summary"; innings: 1 | 2; headline: string; highlights: string[] }
  | { type: "match_reset"; matchId: string; newEpoch: number; reason: string }
  | { type: "pong"; ts: number };

export type WsClientEvent = { type: "ping"; ts?: number };
