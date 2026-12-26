import { useSyncExternalStore } from "react";
import {
  DEFAULT_DEMO_CONFIG,
  reduceMatchState,
  type AskResponse,
  type BallEvent,
  type ChatMessagePayload,
  type InningsSummaryPayload,
  type LeaderboardEntry,
  type MatchScorecard,
  type PredictionBucket,
  type Role,
  type WsServerEvent,
} from "@krikbuzz/shared";
import { loadOfflineSnapshot, saveOfflineSnapshot } from "../lib/offlineDb.ts";

export interface AuthUser {
  id: string;
  email: string;
  name: string;
  role: Role;
}

export interface UserPrediction {
  id: string;
  innings: number;
  over: number;
  bucket: PredictionBucket;
  actualRuns: number | null;
  actualBucket: PredictionBucket | null;
  pointsAwarded: number | null;
  scoredAt: string | null;
}

export interface AwayRecap {
  missedCount: number;
  runs: number;
  wickets: string[];
  fours: number;
  sixes: number;
  pointsGained: number;
}

export interface MatchState {
  matchId: string;
  matchEpoch: number;
  lastSeq: number;
  balls: BallEvent[];
  scorecard: MatchScorecard;
  leaderboard: LeaderboardEntry[];
  inningsSummaries: InningsSummaryPayload[];
  chatMessages: ChatMessagePayload[];
  myPredictions: UserPrediction[];
  connectionStatus: "connecting" | "live" | "reconnecting" | "offline";
  isOnline: boolean;
  offlineSavedAt: string | null;
  awayRecap: AwayRecap | null;
  highlightedSeq: number | null;
  activeTab: "live" | "scorecard" | "predict" | "chat" | "ask";
  user: AuthUser | null;
  token: string | null;
  announcement: string;
  wicketAnnouncement: string;
  hasInitiallyLoaded: boolean;
}

function loadSessionAuth(): { user: AuthUser | null; token: string | null } {
  try {
    const raw = sessionStorage.getItem("krikbuzz_auth");
    if (!raw) return { user: null, token: null };
    return JSON.parse(raw) as { user: AuthUser; token: string };
  } catch {
    return { user: null, token: null };
  }
}

const initialAuth = loadSessionAuth();
let state: MatchState = {
  matchId: "demo",
  matchEpoch: 1,
  lastSeq: 0,
  balls: [],
  scorecard: reduceMatchState(DEFAULT_DEMO_CONFIG, []),
  leaderboard: [],
  inningsSummaries: [],
  chatMessages: [],
  myPredictions: [],
  connectionStatus: navigator.onLine ? "connecting" : "offline",
  isOnline: navigator.onLine,
  offlineSavedAt: null,
  awayRecap: null,
  highlightedSeq: null,
  activeTab: "live",
  user: initialAuth.user,
  token: initialAuth.token,
  announcement: "",
  wicketAnnouncement: "",
  hasInitiallyLoaded: false,
};

const listeners = new Set<() => void>();
function emit(partial: Partial<MatchState>) {
  state = { ...state, ...partial };
  for (const fn of listeners) fn();
}

let ws: WebSocket | null = null;
let reconnectTimer: number | null = null;
let reconnectAttempts = 0;
let hadDisconnectedWithBalls = false;
let preReplaySeq = 0;
let preReplayPoints = 0;
let replayedBuffer: BallEvent[] = [];
let inReplay = false;

function persistOffline() {
  const savedAt = new Date().toISOString();
  state = { ...state, offlineSavedAt: savedAt };
  void saveOfflineSnapshot({
    matchId: state.matchId,
    matchEpoch: state.matchEpoch,
    lastSeq: state.lastSeq,
    balls: state.balls,
    leaderboard: state.leaderboard,
    inningsSummaries: state.inningsSummaries,
    savedAt,
  });
}

function mergeBall(ball: BallEvent) {
  if (ball.matchEpoch !== state.matchEpoch) {
    // New epoch started
    const balls = [ball];
    emit({
      matchEpoch: ball.matchEpoch,
      lastSeq: ball.seq,
      balls,
      scorecard: reduceMatchState(DEFAULT_DEMO_CONFIG, balls),
      inningsSummaries: [],
      myPredictions: [],
      hasInitiallyLoaded: true,
    });
    return;
  }
  const idx = state.balls.findIndex((b) => b.seq === ball.seq);
  if (idx !== -1) return; // deduplicate
  const balls = [...state.balls, ball].sort((a, b) => a.seq - b.seq);
  const scorecard = reduceMatchState(DEFAULT_DEMO_CONFIG, balls);
  const announcement = `${ball.overDisplay} overs: ${ball.commentary}`;
  const wicketAnnouncement = ball.isWicket ? `Wicket! ${ball.dismissedBatter ?? ball.striker} is out.` : state.wicketAnnouncement;
  emit({
    lastSeq: Math.max(state.lastSeq, ball.seq),
    balls,
    scorecard,
    announcement,
    wicketAnnouncement,
    hasInitiallyLoaded: true,
  });
}

function connectWs() {
  if (!navigator.onLine) {
    if (state.balls.length > 0) hadDisconnectedWithBalls = true;
    emit({ connectionStatus: "offline", isOnline: false });
    return;
  }
  if (ws && (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING)) return;

  const proto = location.protocol === "https:" ? "wss:" : "ws:";
  const url = `${proto}//${location.host}/ws?matchId=demo&since=${state.lastSeq}&epoch=${state.matchEpoch}`;
  const socket = new WebSocket(url);
  ws = socket;
  emit({ connectionStatus: reconnectAttempts > 0 ? "reconnecting" : "connecting", isOnline: true });

  socket.onopen = () => {
    reconnectAttempts = 0;
  };

  socket.onmessage = (ev) => {
    if (ws !== socket) return; // ignore stale socket callbacks
    let msg: WsServerEvent;
    try {
      msg = JSON.parse(String(ev.data)) as WsServerEvent;
    } catch {
      return;
    }

    if (msg.type === "replay_start") {
      inReplay = true;
      replayedBuffer = [];
      preReplaySeq = state.lastSeq;
      preReplayPoints = state.myPredictions.reduce((sum, p) => sum + (p.pointsAwarded ?? 0), 0);
      emit({ matchEpoch: msg.epoch });
      return;
    }

    if (msg.type === "ball") {
      if (inReplay) replayedBuffer.push(msg);
      mergeBall(msg);
      if (!inReplay) persistOffline();
      return;
    }

    if (msg.type === "commentary_update") {
      const balls = state.balls.map((b) =>
        b.seq === msg.seq ? { ...b, commentary: msg.commentary, commentarySource: msg.commentarySource } : b
      );
      emit({ balls });
      persistOffline();
      return;
    }

    if (msg.type === "scorecard_sync") {
      emit({
        matchEpoch: msg.matchEpoch,
        scorecard: msg.scorecard,
        inningsSummaries: msg.inningsSummaries,
        hasInitiallyLoaded: true,
      });
      return;
    }

    if (msg.type === "leaderboard_update") {
      emit({ leaderboard: msg.leaderboard });
      if (state.token) void refreshMyPredictions();
      persistOffline();
      return;
    }

    if (msg.type === "chat") {
      if (!state.chatMessages.some((m) => m.id === msg.message.id)) {
        emit({ chatMessages: [...state.chatMessages.slice(-99), msg.message] });
      }
      return;
    }

    if (msg.type === "innings_summary") {
      const exists = state.inningsSummaries.some((s) => s.innings === msg.innings);
      if (!exists) {
        emit({
          inningsSummaries: [...state.inningsSummaries, { innings: msg.innings, headline: msg.headline, highlights: msg.highlights }],
        });
        persistOffline();
      }
      return;
    }

    if (msg.type === "match_reset") {
      emit({
        matchEpoch: msg.newEpoch,
        lastSeq: 0,
        balls: [],
        scorecard: reduceMatchState(DEFAULT_DEMO_CONFIG, []),
        inningsSummaries: [],
        myPredictions: [],
        awayRecap: null,
      });
      persistOffline();
      return;
    }

    if (msg.type === "replay_complete") {
      inReplay = false;
      emit({ connectionStatus: "live", hasInitiallyLoaded: true });
      if (hadDisconnectedWithBalls && replayedBuffer.length >= 2 && preReplaySeq > 0) {
        const runs = replayedBuffer.reduce((s, b) => s + b.totalRuns, 0);
        const wickets = replayedBuffer
          .filter((b) => b.isWicket)
          .map((b) => `${b.dismissedBatter ?? b.striker} (${b.wicketType ?? "out"})`);
        const fours = replayedBuffer.filter((b) => b.runsOffBat === 4).length;
        const sixes = replayedBuffer.filter((b) => b.runsOffBat === 6).length;
        const postPoints = state.myPredictions.reduce((sum, p) => sum + (p.pointsAwarded ?? 0), 0);
        emit({
          awayRecap: {
            missedCount: replayedBuffer.length,
            runs,
            wickets,
            fours,
            sixes,
            pointsGained: Math.max(0, postPoints - preReplayPoints),
          },
        });
      }
      hadDisconnectedWithBalls = false;
      replayedBuffer = [];
      persistOffline();
    }
  };

  socket.onclose = () => {
    if (ws !== socket) return;
    ws = null;
    if (state.balls.length > 0) hadDisconnectedWithBalls = true;
    if (!navigator.onLine) {
      emit({ connectionStatus: "offline", isOnline: false });
      return;
    }
    emit({ connectionStatus: "reconnecting" });
    const delay = Math.min(15_000, 500 * Math.pow(2, reconnectAttempts) + Math.random() * 500);
    reconnectAttempts += 1;
    reconnectTimer = window.setTimeout(connectWs, delay);
  };
}

let initialized = false;
export async function initMatchStore(): Promise<void> {
  if (initialized) return;
  initialized = true;

  const cached = await loadOfflineSnapshot();
  if (cached && cached.balls.length > 0) {
    emit({
      matchEpoch: cached.matchEpoch,
      lastSeq: cached.lastSeq,
      balls: cached.balls,
      scorecard: reduceMatchState(DEFAULT_DEMO_CONFIG, cached.balls),
      leaderboard: cached.leaderboard,
      inningsSummaries: cached.inningsSummaries,
      offlineSavedAt: cached.savedAt,
      hasInitiallyLoaded: true,
    });
  }

  window.addEventListener("online", () => {
    emit({ isOnline: true, connectionStatus: "reconnecting" });
    if (reconnectTimer) clearTimeout(reconnectTimer);
    connectWs();
    void refreshSideData();
  });

  window.addEventListener("offline", () => {
    if (state.balls.length > 0) hadDisconnectedWithBalls = true;
    emit({ isOnline: false, connectionStatus: "offline" });
    ws?.close();
  });

  connectWs();
  if (navigator.onLine) {
    void refreshSideData();
  }
}

async function refreshSideData() {
  try {
    const [chatRes, lbRes] = await Promise.all([
      fetch("/api/matches/demo/chat?limit=50"),
      fetch("/api/matches/demo/leaderboard", {
        headers: state.token ? { authorization: `Bearer ${state.token}` } : {},
      }),
    ]);
    if (chatRes.ok) {
      const data = (await chatRes.json()) as { messages: ChatMessagePayload[] };
      emit({ chatMessages: data.messages });
    }
    if (lbRes.ok) {
      const data = (await lbRes.json()) as { leaderboard: LeaderboardEntry[] };
      emit({ leaderboard: data.leaderboard });
    }
    if (state.token) await refreshMyPredictions();
  } catch {
    // Offline or transient failure handled gracefully
  }
}

export async function refreshMyPredictions() {
  if (!state.token) return;
  try {
    const res = await fetch("/api/matches/demo/predictions/me", {
      headers: { authorization: `Bearer ${state.token}` },
    });
    if (res.ok) {
      const data = (await res.json()) as { predictions: UserPrediction[] };
      emit({ myPredictions: data.predictions });
    }
  } catch {
    // ignore
  }
}

export const matchActions = {
  setTab(activeTab: MatchState["activeTab"]) {
    emit({ activeTab });
  },
  jumpToSeq(seq: number) {
    emit({ activeTab: "live", highlightedSeq: seq });
  },
  clearHighlight() {
    emit({ highlightedSeq: null });
  },
  dismissAwayRecap() {
    emit({ awayRecap: null });
  },
  setAuth(user: AuthUser, token: string) {
    try {
      sessionStorage.setItem("krikbuzz_auth", JSON.stringify({ user, token }));
    } catch {
      // ignore
    }
    emit({ user, token });
    void refreshMyPredictions();
  },
  logout() {
    try {
      sessionStorage.removeItem("krikbuzz_auth");
    } catch {
      // ignore
    }
    emit({ user: null, token: null, myPredictions: [] });
  },
  async submitPrediction(innings: number, over: number, bucket: PredictionBucket) {
    const res = await fetch("/api/matches/demo/predictions", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        ...(state.token ? { authorization: `Bearer ${state.token}` } : {}),
      },
      body: JSON.stringify({ innings, over, bucket }),
    });
    const body = (await res.json()) as { prediction?: UserPrediction; error?: string; message?: string };
    if (!res.ok) throw new Error(body.message || body.error || "Prediction failed");
    await refreshMyPredictions();
    return body.prediction!;
  },
  async sendChat(text: string) {
    const res = await fetch("/api/matches/demo/chat", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        ...(state.token ? { authorization: `Bearer ${state.token}` } : {}),
      },
      body: JSON.stringify({ text }),
    });
    const body = (await res.json()) as { message?: ChatMessagePayload; error?: string; reason?: string; retryAfterSec?: number };
    if (!res.ok) {
      if (res.status === 429) {
        throw new Error(`Slow down! Try again in ${body.retryAfterSec ?? 5}s.`);
      }
      throw new Error(body.reason || body.error || "Message blocked");
    }
    return body.message!;
  },
  async askMatch(question: string): Promise<AskResponse> {
    const res = await fetch("/api/matches/demo/ask", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        ...(state.token ? { authorization: `Bearer ${state.token}` } : {}),
      },
      body: JSON.stringify({ question }),
    });
    if (!res.ok) throw new Error("Unable to answer right now");
    return (await res.json()) as AskResponse;
  },
  async adminSimulateStep(forceEvent?: "four" | "six" | "wicket" | "wide" | "no_ball") {
    const res = await fetch("/api/matches/demo/simulate", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        ...(state.token ? { authorization: `Bearer ${state.token}` } : {}),
      },
      body: JSON.stringify(forceEvent ? { forceEvent } : {}),
    });
    if (!res.ok) throw new Error("Admin simulate failed");
  },
};

export function useMatchStore(): MatchState {
  return useSyncExternalStore(
    (cb) => {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
    () => state,
    () => state
  );
}
