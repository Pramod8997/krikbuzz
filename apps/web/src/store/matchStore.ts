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
import {
  clearPrivateState,
  loadOfflineSnapshot,
  loadPrivateState,
  saveOfflineSnapshot,
  savePrivateState,
} from "../lib/offlineDb.ts";

export type ThemeMode = "dark" | "light";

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

export interface EventBanner {
  kind: "six" | "four" | "wicket" | "free_hit";
  label: string;
  seq: number;
}

export interface OverResultToast {
  over: number;
  points: number;
  actualBucket: PredictionBucket;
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
  silentReconnect: boolean;
  syncLatencyMs: number | null;
  isOnline: boolean;
  offlineSavedAt: string | null;
  awayRecap: AwayRecap | null;
  lastEventBanner: EventBanner | null;
  overResultToast: OverResultToast | null;
  highlightedSeq: number | null;
  selectedOver: { innings: 1 | 2; overNumber: number } | null;
  activeTab: "live" | "scorecard" | "predict" | "chat" | "ask";
  theme: ThemeMode;
  user: AuthUser | null;
  token: string | null;
  announcement: string;
  wicketAnnouncement: string;
  hasInitiallyLoaded: boolean;
}

const API_BASE = ((import.meta.env.VITE_API_BASE_URL as string | undefined) ?? "").replace(/\/$/, "");
const WS_BASE = ((import.meta.env.VITE_WS_BASE_URL as string | undefined) ?? "").replace(/\/ws\/?$/, "").replace(/\/$/, "");

export function apiUrl(path: string): string {
  return `${API_BASE}${path}`;
}

function wsUrl(query: string): string {
  if (WS_BASE) return `${WS_BASE}/ws?${query}`;
  const proto = location.protocol === "https:" ? "wss:" : "ws:";
  return `${proto}//${location.host}/ws?${query}`;
}

const THEME_KEY = "krikbuzz_theme";
const AUTH_SESSION_KEY = "krikbuzz_auth";
const AUTH_FAN_KEY = "krikbuzz_fan_auth";

function readInitialTheme(): ThemeMode {
  try {
    return localStorage.getItem(THEME_KEY) === "light" ? "light" : "dark";
  } catch {
    return "dark";
  }
}

function applyTheme(theme: ThemeMode) {
  if (typeof document !== "undefined") {
    document.documentElement.setAttribute("data-theme", theme);
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute("content", theme === "light" ? "#f6f5f0" : "#07090d");
  }
  try {
    localStorage.setItem(THEME_KEY, theme);
  } catch {
    // ignore storage errors
  }
}

function loadSessionAuth(): { user: AuthUser | null; token: string | null } {
  try {
    const sessRaw = sessionStorage.getItem(AUTH_SESSION_KEY);
    if (sessRaw) return JSON.parse(sessRaw) as { user: AuthUser; token: string };
    // Keep fan session across refreshes/tabs; admins stay strictly in sessionStorage
    const fanRaw = localStorage.getItem(AUTH_FAN_KEY);
    if (fanRaw) return JSON.parse(fanRaw) as { user: AuthUser; token: string };
    return { user: null, token: null };
  } catch {
    return { user: null, token: null };
  }
}

const initialTheme = readInitialTheme();
applyTheme(initialTheme);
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
  silentReconnect: false,
  syncLatencyMs: null,
  isOnline: navigator.onLine,
  offlineSavedAt: null,
  awayRecap: null,
  lastEventBanner: null,
  overResultToast: null,
  highlightedSeq: null,
  selectedOver: null,
  activeTab: "live",
  theme: initialTheme,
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
let openStableTimer: number | null = null;
let pongTimer: number | null = null;
let heartbeatTimer: number | null = null;
let bannerTimer: number | null = null;
let toastTimer: number | null = null;
let reconnectAttempts = 0;
let hadDisconnectedWithBalls = false;
let preReplaySeq = 0;
let preReplayPoints = 0;
let replayedBuffer: BallEvent[] = [];
let inReplay = false;

function clearSocketTimers() {
  if (openStableTimer !== null) {
    clearTimeout(openStableTimer);
    openStableTimer = null;
  }
  if (pongTimer !== null) {
    clearTimeout(pongTimer);
    pongTimer = null;
  }
  if (heartbeatTimer !== null) {
    clearInterval(heartbeatTimer);
    heartbeatTimer = null;
  }
}

function sendPing(forceCheck = false) {
  if (!ws || ws.readyState !== WebSocket.OPEN) {
    if (forceCheck && navigator.onLine) connectWs();
    return;
  }
  try {
    ws.send(JSON.stringify({ type: "ping", ts: Date.now() }));
  } catch {
    forceReconnect();
    return;
  }
  if (pongTimer === null) {
    pongTimer = window.setTimeout(() => {
      pongTimer = null;
      forceReconnect();
    }, 2500);
  }
}

function forceReconnect() {
  clearSocketTimers();
  const stale = ws;
  ws = null;
  try {
    stale?.close();
  } catch {
    // ignore close failures
  }
  if (navigator.onLine) connectWs();
}

function triggerEventBanner(ball: BallEvent) {
  let banner: EventBanner | null = null;
  if (ball.isWicket) {
    banner = { kind: "wicket", label: "WICKET", seq: ball.seq };
  } else if (ball.runsOffBat === 6) {
    banner = { kind: "six", label: "SIX • MAXIMUM", seq: ball.seq };
  } else if (ball.runsOffBat === 4) {
    banner = { kind: "four", label: "FOUR", seq: ball.seq };
  } else if (ball.isFreeHit || ball.extraType === "no_ball") {
    banner = { kind: "free_hit", label: "FREE HIT", seq: ball.seq };
  }
  if (!banner) return;
  if (bannerTimer !== null) clearTimeout(bannerTimer);
  emit({ lastEventBanner: banner });
  bannerTimer = window.setTimeout(() => {
    bannerTimer = null;
    emit({ lastEventBanner: null });
  }, 1800);
}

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
    const balls = [ball];
    emit({
      matchEpoch: ball.matchEpoch,
      lastSeq: ball.seq,
      balls,
      scorecard: reduceMatchState(DEFAULT_DEMO_CONFIG, balls),
      inningsSummaries: [],
      myPredictions: [],
      selectedOver: null,
      highlightedSeq: null,
      hasInitiallyLoaded: true,
    });
    return;
  }
  if (state.balls.some((b) => b.seq === ball.seq)) return;
  const balls = [...state.balls, ball].sort((a, b) => a.seq - b.seq);
  const scorecard = reduceMatchState(DEFAULT_DEMO_CONFIG, balls);
  const announcement = `${ball.overDisplay} overs: ${ball.commentary}`;
  const wicketAnnouncement = ball.isWicket
    ? `Wicket! ${ball.dismissedBatter ?? ball.striker} is out.`
    : state.wicketAnnouncement;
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
    emit({ connectionStatus: "offline", isOnline: false, silentReconnect: false });
    return;
  }
  if (ws && (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING)) return;

  const url = wsUrl(`matchId=demo&since=${state.lastSeq}&epoch=${state.matchEpoch}`);
  const socket = new WebSocket(url);
  ws = socket;
  emit({
    connectionStatus: reconnectAttempts > 0 && !state.silentReconnect ? "reconnecting" : "connecting",
    isOnline: true,
  });

  socket.onopen = () => {
    if (ws !== socket) return;
    // Reset backoff only after socket remains open >= 5s
    openStableTimer = window.setTimeout(() => {
      reconnectAttempts = 0;
    }, 5000);
    sendPing();
    heartbeatTimer = window.setInterval(() => sendPing(), 15_000);
  };

  socket.onmessage = (ev) => {
    if (ws !== socket) return;
    let msg: WsServerEvent;
    try {
      msg = JSON.parse(String(ev.data)) as WsServerEvent;
    } catch {
      return;
    }

    if (msg.type === "pong") {
      if (pongTimer !== null) {
        clearTimeout(pongTimer);
        pongTimer = null;
      }
      if (typeof msg.ts === "number") {
        emit({ syncLatencyMs: Math.max(1, Date.now() - msg.ts) });
      }
      return;
    }

    if (msg.type === "replay_start") {
      inReplay = true;
      replayedBuffer = [];
      preReplaySeq = state.lastSeq;
      preReplayPoints = state.myPredictions.reduce((sum, p) => sum + (p.pointsAwarded ?? 0), 0);
      const epoch = msg.matchEpoch ?? (msg as { epoch?: number }).epoch ?? state.matchEpoch;
      if (epoch !== state.matchEpoch) {
        emit({
          matchEpoch: epoch,
          lastSeq: 0,
          balls: [],
          scorecard: reduceMatchState(DEFAULT_DEMO_CONFIG, []),
          inningsSummaries: [],
          myPredictions: [],
        });
      } else {
        emit({ matchEpoch: epoch });
      }
      return;
    }

    if (msg.type === "ball") {
      if (inReplay) {
        replayedBuffer.push(msg);
      } else {
        triggerEventBanner(msg);
      }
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
      if (msg.overScored > 0) {
        const picked = state.myPredictions.find(
          (p) => p.over === msg.overScored && p.innings === state.scorecard.currentInnings
        );
        if (picked) {
          const pts =
            picked.bucket === msg.actualBucket
              ? 10
              : Math.abs(
                  ["0-5", "6-10", "11+"].indexOf(picked.bucket) -
                    ["0-5", "6-10", "11+"].indexOf(msg.actualBucket)
                ) === 1
                ? 3
                : 0;
          if (toastTimer !== null) clearTimeout(toastTimer);
          emit({ overResultToast: { over: msg.overScored, points: pts, actualBucket: msg.actualBucket } });
          toastTimer = window.setTimeout(() => {
            toastTimer = null;
            emit({ overResultToast: null });
          }, 3500);
        }
      }
      if (state.token && state.myPredictions.some((p) => !p.scoredAt)) {
        void refreshMyPredictions();
      }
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
      if (!state.inningsSummaries.some((s) => s.innings === msg.innings)) {
        emit({
          inningsSummaries: [
            ...state.inningsSummaries,
            { innings: msg.innings, headline: msg.headline, highlights: msg.highlights },
          ],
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
        selectedOver: null,
        highlightedSeq: null,
        lastEventBanner: null,
      });
      void clearPrivateState();
      persistOffline();
      return;
    }

    if (msg.type === "replay_complete") {
      inReplay = false;
      const missedCount = msg.replayedCount ?? replayedBuffer.length;
      emit({
        connectionStatus: "live",
        silentReconnect: false,
        hasInitiallyLoaded: true,
        matchEpoch: msg.matchEpoch ?? state.matchEpoch,
      });

      if (hadDisconnectedWithBalls && missedCount >= 2 && preReplaySeq > 0) {
        const missedBalls =
          replayedBuffer.length > 0 ? replayedBuffer : state.balls.filter((b) => b.seq > preReplaySeq);
        const runs = missedBalls.reduce((s, b) => s + b.totalRuns, 0);
        const wickets = missedBalls
          .filter((b) => b.isWicket)
          .map((b) => `${b.dismissedBatter ?? b.striker} (${b.wicketType ?? "out"}, ${b.bowler})`);
        const fours = missedBalls.filter((b) => b.runsOffBat === 4).length;
        const sixes = missedBalls.filter((b) => b.runsOffBat === 6).length;
        const postPoints = state.myPredictions.reduce((sum, p) => sum + (p.pointsAwarded ?? 0), 0);
        emit({
          awayRecap: {
            missedCount,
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

  socket.onclose = (ev) => {
    if (ws !== socket) return;
    ws = null;
    clearSocketTimers();
    if (state.balls.length > 0) hadDisconnectedWithBalls = true;

    if (!navigator.onLine) {
      emit({ connectionStatus: "offline", isOnline: false, silentReconnect: false });
      return;
    }

    // 1001 (edge restart / graceful server deploy): reconnect cleanly with zero error flash
    const isGraceful = ev.code === 1001;
    emit({
      connectionStatus: isGraceful ? "connecting" : "reconnecting",
      silentReconnect: isGraceful,
    });

    const delay = Math.max(250, Math.floor(Math.random() * Math.min(15_000, 500 * 2 ** reconnectAttempts)));
    if (!isGraceful) reconnectAttempts += 1;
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

  if (state.user) {
    const priv = await loadPrivateState(state.user.id, state.matchEpoch);
    if (priv) emit({ myPredictions: priv.predictions });
  }

  if (state.token && navigator.onLine) {
    const bootToken = state.token;
    void fetch(apiUrl("/api/auth/me"), {
      headers: { authorization: `Bearer ${bootToken}` },
    })
      .then((res) => {
        if (res.status === 401 && state.token === bootToken) {
          matchActions.clearAuthLocal();
        }
      })
      .catch(() => undefined);
  }

  window.addEventListener("online", () => {
    emit({
      isOnline: true,
      connectionStatus: ws?.readyState === WebSocket.OPEN ? "live" : "reconnecting",
    });
    if (ws?.readyState === WebSocket.OPEN) {
      sendPing(true);
    } else {
      if (reconnectTimer !== null) {
        clearTimeout(reconnectTimer);
        reconnectTimer = null;
      }
      connectWs();
    }
    void refreshSideData();
  });

  window.addEventListener("offline", () => {
    if (state.balls.length > 0) hadDisconnectedWithBalls = true;
    emit({ isOnline: false, connectionStatus: "offline", silentReconnect: false });
    ws?.close();
  });

  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible" && navigator.onLine) {
      if (ws?.readyState === WebSocket.OPEN) {
        sendPing(true);
      } else {
        if (reconnectTimer !== null) {
          clearTimeout(reconnectTimer);
          reconnectTimer = null;
        }
        connectWs();
      }
    }
  });

  connectWs();
  if (navigator.onLine) {
    void refreshSideData();
  }
}

async function refreshSideData() {
  try {
    const [chatRes, lbRes] = await Promise.all([
      fetch(apiUrl("/api/matches/demo/chat?limit=50")),
      fetch(apiUrl("/api/matches/demo/leaderboard"), {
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
    const res = await fetch(apiUrl("/api/matches/demo/predictions/me"), {
      headers: { authorization: `Bearer ${state.token}` },
    });
    if (res.status === 401) {
      matchActions.clearAuthLocal();
      return;
    }
    if (res.ok) {
      const data = (await res.json()) as { predictions: UserPrediction[] };
      const postPoints = data.predictions.reduce((sum, p) => sum + (p.pointsAwarded ?? 0), 0);
      const nextRecap =
        state.awayRecap !== null
          ? { ...state.awayRecap, pointsGained: Math.max(state.awayRecap.pointsGained, postPoints - preReplayPoints) }
          : state.awayRecap;
      emit({ myPredictions: data.predictions, awayRecap: nextRecap });
      if (state.user) {
        void savePrivateState({
          userId: state.user.id,
          matchEpoch: state.matchEpoch,
          predictions: data.predictions,
        });
      }
    }
  } catch {
    // ignore
  }
}

export const matchActions = {
  toggleTheme() {
    const next: ThemeMode = state.theme === "dark" ? "light" : "dark";
    applyTheme(next);
    emit({ theme: next });
  },
  setTab(activeTab: MatchState["activeTab"]) {
    emit({ activeTab });
  },
  jumpToSeq(seq: number) {
    emit({ activeTab: "live", highlightedSeq: seq, selectedOver: null });
  },
  jumpToOver(innings: 1 | 2, overNumber: number) {
    const targetBall = state.balls.find((b) => b.innings === innings && b.over === overNumber);
    emit({
      activeTab: "live",
      selectedOver: { innings, overNumber },
      highlightedSeq: targetBall?.seq ?? null,
    });
  },
  clearHighlight() {
    emit({ highlightedSeq: null, selectedOver: null });
  },
  dismissAwayRecap() {
    emit({ awayRecap: null });
  },
  setAuth(user: AuthUser, token: string) {
    try {
      const serialized = JSON.stringify({ user, token });
      sessionStorage.setItem(AUTH_SESSION_KEY, serialized);
      if (user.role === "fan") {
        localStorage.setItem(AUTH_FAN_KEY, serialized);
      } else {
        localStorage.removeItem(AUTH_FAN_KEY);
      }
    } catch {
      // ignore
    }
    emit({ user, token });
    void refreshMyPredictions();
  },
  clearAuthLocal() {
    try {
      sessionStorage.removeItem(AUTH_SESSION_KEY);
      localStorage.removeItem(AUTH_FAN_KEY);
    } catch {
      // ignore
    }
    void clearPrivateState();
    emit({ user: null, token: null, myPredictions: [], overResultToast: null });
  },
  logout() {
    const token = state.token;
    if (token && navigator.onLine) {
      void fetch(apiUrl("/api/auth/logout"), {
        method: "POST",
        headers: { authorization: `Bearer ${token}` },
        keepalive: true,
      }).catch(() => undefined);
    }
    matchActions.clearAuthLocal();
  },
  async submitPrediction(innings: number, over: number, bucket: PredictionBucket) {
    const optimisticId = `pending-${innings}-${over}`;
    const prev = state.myPredictions;
    if (!prev.some((p) => p.innings === innings && p.over === over)) {
      emit({
        myPredictions: [
          ...prev,
          {
            id: optimisticId,
            innings,
            over,
            bucket,
            actualRuns: null,
            actualBucket: null,
            pointsAwarded: null,
            scoredAt: null,
          },
        ],
      });
    }
    try {
      const res = await fetch(apiUrl("/api/matches/demo/predictions"), {
        method: "POST",
        headers: {
          "content-type": "application/json",
          ...(state.token ? { authorization: `Bearer ${state.token}` } : {}),
        },
        body: JSON.stringify({ innings, over, bucket }),
      });
      const body = (await res.json()) as { prediction?: UserPrediction; error?: string; message?: string };
      if (!res.ok) {
        throw new Error(body.message || body.error || "Prediction failed");
      }
      await refreshMyPredictions();
      return body.prediction!;
    } catch (err) {
      emit({ myPredictions: prev });
      throw err;
    }
  },
  async sendChat(text: string): Promise<ChatMessagePayload> {
    const res = await fetch(apiUrl("/api/matches/demo/chat"), {
      method: "POST",
      headers: {
        "content-type": "application/json",
        ...(state.token ? { authorization: `Bearer ${state.token}` } : {}),
      },
      body: JSON.stringify({ text }),
    });
    const body = (await res.json()) as {
      message?: ChatMessagePayload;
      error?: string;
      reason?: string;
      retryAfterSec?: number;
    };
    if (!res.ok) {
      const err = new Error(
        res.status === 429
          ? `Rate limit reached. Try again in ${body.retryAfterSec ?? 5}s.`
          : body.reason || body.error || "Message blocked"
      ) as Error & { status?: number; retryAfterSec?: number };
      err.status = res.status;
      err.retryAfterSec = body.retryAfterSec;
      throw err;
    }
    return body.message!;
  },
  async askMatch(question: string): Promise<AskResponse> {
    const res = await fetch(apiUrl("/api/matches/demo/ask"), {
      method: "POST",
      headers: {
        "content-type": "application/json",
        ...(state.token ? { authorization: `Bearer ${state.token}` } : {}),
      },
      body: JSON.stringify({ question }),
    });
    if (!res.ok) {
      const errBody = (await res.json().catch(() => ({}))) as { message?: string };
      throw new Error(errBody.message || "Unable to answer right now");
    }
    return (await res.json()) as AskResponse;
  },
  async adminSimulateStep(forceEvent?: "four" | "six" | "wicket" | "wide" | "no_ball") {
    const res = await fetch(apiUrl("/api/matches/demo/simulate"), {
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

function subscribe(cb: () => void) {
  listeners.add(cb);
  return () => listeners.delete(cb);
}

export function useMatchStore(): MatchState {
  return useSyncExternalStore(subscribe, () => state, () => state);
}

export function useMatchSelector<T>(selector: (s: MatchState) => T): T {
  return useSyncExternalStore(subscribe, () => selector(state), () => selector(state));
}
