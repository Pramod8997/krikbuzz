import { z } from "zod";

export const RoleSchema = z.enum(["fan", "admin"]);
export type Role = z.infer<typeof RoleSchema>;

export const ExtraTypeSchema = z.enum(["none", "wide", "no_ball", "bye", "leg_bye"]);
export type ExtraType = z.infer<typeof ExtraTypeSchema>;

export const WicketTypeSchema = z.enum([
  "bowled",
  "caught",
  "lbw",
  "run_out",
  "stumped",
  "hit_wicket",
]);
export type WicketType = z.infer<typeof WicketTypeSchema>;

export const BucketSchema = z.enum(["0-5", "6-10", "11+"]);
export type PredictionBucket = z.infer<typeof BucketSchema>;

export const SignupSchema = z.object({
  email: z.string().trim().toLowerCase().email(),
  password: z.string().min(6).max(72),
  name: z.string().trim().min(1).max(80),
});

export const LoginSchema = z.object({
  email: z.string().trim().min(1).max(120),
  password: z.string().min(1).max(72),
});

export const GoogleAuthSchema = z.object({
  idToken: z.string().min(10).max(4096),
});

export const CreateMatchSchema = z.object({
  id: z
    .string()
    .trim()
    .toLowerCase()
    .regex(/^[a-z0-9_-]{2,32}$/)
    .optional(),
  title: z.string().trim().min(3).max(120),
  teamA: z.string().trim().min(2).max(40),
  teamB: z.string().trim().min(2).max(40),
  teamAShort: z.string().trim().min(2).max(5).transform((s) => s.toUpperCase()),
  teamBShort: z.string().trim().min(2).max(5).transform((s) => s.toUpperCase()),
  formatOvers: z.number().int().min(1).max(20).default(5),
  status: z.enum(["scheduled", "live"]).default("live"),
  autoSim: z.boolean().default(true),
  teamAPlayers: z.array(z.string().trim().min(1).max(40)).min(2).max(11).optional(),
  teamBPlayers: z.array(z.string().trim().min(1).max(40)).min(2).max(11).optional(),
  teamABowlers: z.array(z.string().trim().min(1).max(40)).min(1).max(11).optional(),
  teamBBowlers: z.array(z.string().trim().min(1).max(40)).min(1).max(11).optional(),
});

export const UpdateMatchSchema = z.object({
  title: z.string().trim().min(3).max(120).optional(),
  teamA: z.string().trim().min(2).max(40).optional(),
  teamB: z.string().trim().min(2).max(40).optional(),
  teamAShort: z.string().trim().min(2).max(5).transform((s) => s.toUpperCase()).optional(),
  teamBShort: z.string().trim().min(2).max(5).transform((s) => s.toUpperCase()).optional(),
  formatOvers: z.number().int().min(1).max(20).optional(),
  status: z.enum(["scheduled", "live", "innings_break", "completed"]).optional(),
  autoSim: z.boolean().optional(),
});

export const PredictionInputSchema = z.object({
  innings: z.number().int().min(1).max(2),
  over: z.number().int().min(1).max(20),
  bucket: BucketSchema,
});

export const ChatInputSchema = z.object({
  text: z.string().trim().min(1).max(300),
});

export const AskInputSchema = z.object({
  question: z.string().trim().min(1).max(250),
});

export const SimulateInputSchema = z
  .object({
    action: z.enum(["step", "pause", "resume", "reset", "set_speed", "undo_ball"]).optional(),
    intervalMs: z.number().int().min(300).max(60000).optional(),
    forceEvent: z.enum(["zero", "one", "two", "three", "four", "six", "wicket", "wide", "no_ball"]).nullable().optional(),
    autoSim: z.boolean().optional(),
  })
  .optional()
  .default({});

export const PushSubscribeSchema = z.object({
  matchId: z.string().min(1).default("demo"),
  subscription: z.object({
    endpoint: z.string().url(),
    keys: z.object({
      p256dh: z.string().min(1),
      auth: z.string().min(1),
    }),
  }),
});

export interface ScoreSnapshot {
  runs: number;
  wickets: number;
  overs: string;
  legalBalls: number;
  runRate: number;
  target: number | null;
  reqRunRate: number | null;
}

export interface BallEvent {
  seq: number;
  matchId: string;
  matchEpoch: number;
  innings: 1 | 2;
  over: number; // 1-based over number
  ballInOver: number; // 1..6
  overDisplay: string;
  isLegal: boolean;
  striker: string;
  nonStriker: string;
  bowler: string;
  runsOffBat: number;
  extraRuns: number;
  extraType: ExtraType;
  totalRuns: number;
  isWicket: boolean;
  wicketType: WicketType | null;
  dismissedBatter: string | null;
  fielderName?: string | null;
  shotZone?: string | null;
  deliverySpeedKph?: number | null;
  isFreeHit?: boolean;
  commentary: string;
  commentarySource: "pending" | "fallback" | "ai";
  score: ScoreSnapshot;
  createdAt: string;
}

export interface BatterStat {
  name: string;
  runs: number;
  ballsFaced: number;
  fours: number;
  sixes: number;
  strikeRate: number;
  isOut: boolean;
  dismissalText: string | null;
}

export interface BowlerStat {
  name: string;
  legalBalls: number;
  oversDisplay: string;
  maidens: number;
  runsConceded: number;
  wickets: number;
  economy: number;
}

export interface FallOfWicket {
  wicketNumber: number;
  runs: number;
  overs: string;
  batter: string;
  seq: number;
}

export interface OverSummary {
  innings: 1 | 2;
  overNumber: number; // 1-based
  bowler: string;
  runs: number;
  wickets: number;
  isComplete: boolean;
  balls: Array<{
    seq: number;
    label: string;
    totalRuns: number;
    isWicket: boolean;
    isLegal: boolean;
    extraType: ExtraType;
  }>;
}

export interface InningsScorecard {
  innings: 1 | 2;
  battingTeam: string;
  battingTeamShort: string;
  bowlingTeam: string;
  bowlingTeamShort: string;
  runs: number;
  wickets: number;
  legalBalls: number;
  overs: string;
  runRate: number;
  target: number | null;
  runsNeeded: number | null;
  ballsRemaining: number | null;
  reqRunRate: number | null;
  isComplete: boolean;
  extras: {
    wides: number;
    noBalls: number;
    byes: number;
    legByes: number;
    total: number;
  };
  batters: BatterStat[];
  bowlers: BowlerStat[];
  fallOfWickets: FallOfWicket[];
  striker: string;
  nonStriker: string;
  currentBowler: string;
  isFreeHit: boolean;
  currentPartnership: { runs: number; balls: number };
}

export interface MatchConfig {
  id: string;
  title: string;
  teamA: string;
  teamB: string;
  teamAShort: string;
  teamBShort: string;
  formatOvers: number;
  teamAPlayers: string[];
  teamBPlayers: string[];
  teamABowlers: string[];
  teamBBowlers: string[];
}

export interface MatchScorecard {
  matchId: string;
  title: string;
  status: "scheduled" | "live" | "innings_break" | "completed";
  currentInnings: 1 | 2;
  formatOvers: number;
  target: number | null;
  resultText: string | null;
  lastSeq: number;
  activePredictionWindow: { innings: 1 | 2; over: number } | null;
  innings1: InningsScorecard;
  innings2: InningsScorecard;
  oversSummary: OverSummary[];
}

export interface LeaderboardEntry {
  rank: number;
  userId: string;
  name: string;
  points: number;
  predictionsCount: number;
  exactHits: number;
  streak: number;
}

export interface ChatMessagePayload {
  id: string;
  matchId: string;
  userId: string;
  userName: string;
  text: string;
  createdAt: string;
}

export interface AskEvidence {
  type: string;
  label: string;
  seq: number;
}

export interface AskResponse {
  answer: string;
  grounded: boolean;
  refused: boolean;
  evidence: AskEvidence[];
}

export interface MatchSummaryItem {
  id: string;
  title: string;
  teamA: string;
  teamB: string;
  teamAShort: string;
  teamBShort: string;
  formatOvers: number;
  status: MatchScorecard["status"];
  matchEpoch: number;
  lastSeq: number;
  currentInnings: number;
  autoSim: boolean;
  config: MatchConfig;
  scorecard: MatchScorecard;
}

export interface InningsSummaryPayload {
  innings: 1 | 2;
  headline: string;
  highlights: string[];
}

