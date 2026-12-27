import { useSyncExternalStore } from "react";
import {
  DEFAULT_DEMO_CONFIG,
  reduceMatchState,
  type AskResponse,
  type BallEvent,
  type ChatMessagePayload,
  type InningsSummaryPayload,
  type LeaderboardEntry,
  type MatchConfig,
  type MatchScorecard,
  type MatchSummaryItem,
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
  matchConfig: MatchConfig;
  matchesList: MatchSummaryItem[];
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
  activeTab: "matches" | "live" | "scorecard" | "predict" | "chat" | "ask";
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
const ACTIVE_MATCH_KEY = "krikbuzz_active_match";

function readInitialMatchId(): string {
  try {
    const param = new URLSearchParams(window.location.search).get("match");
    if (param && /^[a-z0-9_-]{1,32}$/.test(param)) return param;
    const saved = sessionStorage.getItem(ACTIVE_MATCH_KEY);
    if (saved && /^[a-z0-9_-]{1,32}$/.test(saved)) return saved;
  } catch {
    // ignore
  }
  return "demo";
}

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
    if (meta) meta.setAttribute("content", theme === "light" ? "#f6f5f0" : "#05070b");
  }
  try {
    localStorage.setItem(THEME_KEY, theme);
  } catch {
    // ignore
  }
}

function loadSessionAuth(): { user: AuthUser | null; token: string | null } {
  try {
    const sessRaw = sessionStorage.getItem(AUTH_SESSION_KEY);
    if (sessRaw) return JSON.parse(sessRaw) as { user: AuthUser; token: string };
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
const initialMatchId = readInitialMatchId();

let state: MatchState = {
  matchId: initialMatchId,
  matchConfig: DEFAULT_DEMO_CONFIG,
  matchesList: [],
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

function closeActiveSocket() {
  clearSocketTimers();
  if (reconnectTimer !== null) {
    clearTimeout(reconnectTimer);
    reconnectTimer = null;
  }
  const stale = ws;
  ws = null;
  try {
    stale?.close();
  } catch {
    // ignore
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
  closeActiveSocket();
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
  if (ball.matchId !== state.matchId) return;
  if (ball.matchEpoch !== state.matchEpoch) {
    const balls = [ball];
    emit({
      matchEpoch: ball.matchEpoch,
      lastSeq: ball.seq,
      balls,
      scorecard: reduceMatchState(state.matchConfig, balls),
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
  const scorecard = reduceMatchState(state.matchConfig, balls);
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

  const targetMatchId = state.matchId;
  const url = wsUrl(`matchId=${encodeURIComponent(targetMatchId)}&since=${state.lastSeq}&epoch=${state.matchEpoch}`);
  const socket = new WebSocket(url);
  ws = socket;
  emit({
    connectionStatus: reconnectAttempts > 0 && !state.silentReconnect ? "reconnecting" : "connecting",
    isOnline: true,
  });

  socket.onopen = () => {
    if (ws !== socket) return;
    const isReconnect = reconnectAttempts > 0;
    openStableTimer = window.setTimeout(() => {
      reconnectAttempts = 0;
    }, 5000);
    sendPing();
    heartbeatTimer = window.setInterval(() => sendPing(), 15_000);
    if ((isReconnect || state.matchesList.length <= 1) && navigator.onLine) {
      void matchActions.refreshMatchesList();
    }
    if (isReconnect && navigator.onLine) {
      void refreshSideData();
    }
  };

  socket.onmessage = (ev) => {
    if (ws !== socket || state.matchId !== targetMatchId) return;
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
          scorecard: reduceMatchState(state.matchConfig, []),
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
      const trimmedBalls =
        msg.scorecard.lastSeq < state.lastSeq
          ? state.balls.filter((b) => b.seq <= msg.scorecard.lastSeq)
          : state.balls;
      emit({
        matchEpoch: msg.matchEpoch,
        lastSeq: msg.scorecard.lastSeq,
        balls: trimmedBalls,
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
      if (msg.message.matchId === state.matchId && !state.chatMessages.some((m) => m.id === msg.message.id)) {
        emit({ chatMessages: [...state.chatMessages.slice(-99), msg.message] });
      }
      return;
    }

    if (msg.type === "chat_deleted") {
      if (msg.matchId !== state.matchId) return;
      emit({
        chatMessages: msg.messageId ? state.chatMessages.filter((m) => m.id !== msg.messageId) : [],
      });
      return;
    }

    if (msg.type === "match_updated") {
      void matchActions.refreshMatchesList();
      return;
    }

    if (msg.type === "match_deleted") {
      void matchActions.refreshMatchesList().then(() => {
        if (state.matchId === msg.matchId) {
          const fallback = state.matchesList.find((m) => m.id !== msg.matchId)?.id ?? "demo";
          void matchActions.selectMatch(fallback);
        }
      });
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
        scorecard: reduceMatchState(state.matchConfig, []),
        inningsSummaries: [],
        myPredictions: [],
        awayRecap: null,
        selectedOver: null,
        highlightedSeq: null,
        lastEventBanner: null,
      });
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

    // If match was deleted/not found (4004), switch cleanly to demo instead of spin-looping
    if (ev.code === 4004 && state.matchId !== "demo") {
      void matchActions.selectMatch("demo");
      return;
    }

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

  const cached = await loadOfflineSnapshot(state.matchId);
  if (cached && cached.balls.length > 0) {
    emit({
      matchEpoch: cached.matchEpoch,
      lastSeq: cached.lastSeq,
      balls: cached.balls,
      scorecard: reduceMatchState(state.matchConfig, cached.balls),
      leaderboard: cached.leaderboard,
      inningsSummaries: cached.inningsSummaries,
      offlineSavedAt: cached.savedAt,
      hasInitiallyLoaded: true,
    });
  }

  if (state.user) {
    const priv = await loadPrivateState(state.user.id, state.matchEpoch, state.matchId);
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
      forceReconnect();
    }
    void refreshSideData();
    void matchActions.refreshMatchesList();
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
        forceReconnect();
      }
    }
  });

  if (navigator.onLine) {
    await matchActions.refreshMatchesList();
  }
  connectWs();
  if (navigator.onLine) {
    void refreshSideData();
  }

  // Keep multi-match scoreboard cards & top channel bar synced every 3s when active in browser
  window.setInterval(() => {
    if (navigator.onLine && document.visibilityState === "visible") {
      void matchActions.refreshMatchesList();
    }
  }, 3000);
}

async function refreshSideData() {
  const targetMatchId = state.matchId;
  try {
    const [chatRes, lbRes] = await Promise.all([
      fetch(apiUrl(`/api/matches/${targetMatchId}/chat?limit=50`)),
      fetch(apiUrl(`/api/matches/${targetMatchId}/leaderboard`), {
        headers: state.token ? { authorization: `Bearer ${state.token}` } : {},
      }),
    ]);
    if (state.matchId !== targetMatchId) return;
    if (chatRes.ok) {
      const data = (await chatRes.json()) as { messages: ChatMessagePayload[] };
      const seen = new Set(data.messages.map((m) => m.id));
      const extras = state.chatMessages.filter((m) => m.matchId === targetMatchId && !seen.has(m.id));
      emit({ chatMessages: [...data.messages, ...extras].slice(-100) });
    }
    if (lbRes.ok) {
      const data = (await lbRes.json()) as { leaderboard: LeaderboardEntry[] };
      emit({ leaderboard: data.leaderboard });
    }
    if (state.token) await refreshMyPredictions();
  } catch {
    // Graceful offline handling
  }
}

export async function refreshMyPredictions() {
  if (!state.token) return;
  const targetMatchId = state.matchId;
  try {
    const res = await fetch(apiUrl(`/api/matches/${targetMatchId}/predictions/me`), {
      headers: { authorization: `Bearer ${state.token}` },
    });
    if (res.status === 401) {
      matchActions.clearAuthLocal();
      return;
    }
    if (res.ok && state.matchId === targetMatchId) {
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
          matchId: targetMatchId,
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
    if (activeTab === "matches" && navigator.onLine) {
      void matchActions.refreshMatchesList();
    }
  },
  async refreshMatchesList(): Promise<MatchSummaryItem[]> {
    try {
      const res = await fetch(apiUrl("/api/matches"));
      if (!res.ok) return state.matchesList;
      const body = (await res.json()) as { matches: MatchSummaryItem[] };
      const matchesList = body.matches ?? [];
      const cur = matchesList.find((m) => m.id === state.matchId);
      if (cur) {
        emit({ matchesList, matchConfig: cur.config ?? state.matchConfig });
      } else if (matchesList.length > 0 && !matchesList.some((m) => m.id === state.matchId)) {
        const first = matchesList[0];
        emit({ matchesList, matchConfig: first.config ?? DEFAULT_DEMO_CONFIG });
      } else {
        emit({ matchesList });
      }
      return matchesList;
    } catch {
      return state.matchesList;
    }
  },
  async selectMatch(nextMatchId: string) {
    if (!nextMatchId) return;
    if (nextMatchId === state.matchId && ws?.readyState === WebSocket.OPEN) {
      emit({ activeTab: "live" });
      return;
    }
    try {
      sessionStorage.setItem(ACTIVE_MATCH_KEY, nextMatchId);
    } catch {
      // ignore
    }

    closeActiveSocket();
    hadDisconnectedWithBalls = false;
    reconnectAttempts = 0;
    inReplay = false;
    replayedBuffer = [];

    const meta = state.matchesList.find((m) => m.id === nextMatchId);
    const config = meta?.config ?? DEFAULT_DEMO_CONFIG;
    const cached = await loadOfflineSnapshot(nextMatchId);

    const initEpoch = cached?.matchEpoch ?? meta?.matchEpoch ?? 1;
    const initBalls = cached?.balls ?? [];
    const initSeq = cached?.lastSeq ?? 0;
    const initScorecard =
      initBalls.length > 0
        ? reduceMatchState(config, initBalls)
        : meta?.scorecard ?? reduceMatchState(config, []);

    emit({
      matchId: nextMatchId,
      matchConfig: config,
      matchEpoch: initEpoch,
      lastSeq: initSeq,
      balls: initBalls,
      scorecard: initScorecard,
      leaderboard: cached?.leaderboard ?? [],
      inningsSummaries: cached?.inningsSummaries ?? [],
      chatMessages: [],
      myPredictions: [],
      highlightedSeq: null,
      selectedOver: null,
      awayRecap: null,
      lastEventBanner: null,
      overResultToast: null,
      activeTab: "live",
      hasInitiallyLoaded: initBalls.length > 0 || Boolean(meta),
    });

    if (state.user) {
      const priv = await loadPrivateState(state.user.id, initEpoch, nextMatchId);
      if (priv) emit({ myPredictions: priv.predictions });
    }

    connectWs();
    if (navigator.onLine) {
      void refreshSideData();
    }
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
      const res = await fetch(apiUrl(`/api/matches/${state.matchId}/predictions`), {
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
    const res = await fetch(apiUrl(`/api/matches/${state.matchId}/chat`), {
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
    const sent = body.message!;
    if (sent.matchId === state.matchId && !state.chatMessages.some((m) => m.id === sent.id)) {
      emit({ chatMessages: [...state.chatMessages.slice(-99), sent] });
    }
    return sent;
  },
  async askMatch(question: string): Promise<AskResponse> {
    const res = await fetch(apiUrl(`/api/matches/${state.matchId}/ask`), {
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
  async createMatch(input: {
    title: string;
    teamA: string;
    teamB: string;
    teamAShort: string;
    teamBShort: string;
    formatOvers: number;
    status: "scheduled" | "live";
    autoSim: boolean;
  }): Promise<MatchSummaryItem> {
    const res = await fetch(apiUrl("/api/matches"), {
      method: "POST",
      headers: {
        "content-type": "application/json",
        ...(state.token ? { authorization: `Bearer ${state.token}` } : {}),
      },
      body: JSON.stringify(input),
    });
    const body = (await res.json()) as { match?: MatchSummaryItem; message?: string };
    if (!res.ok || !body.match) {
      throw new Error(body.message || "Failed to create match");
    }
    await matchActions.refreshMatchesList();
    await matchActions.selectMatch(body.match.id);
    return body.match;
  },
  async updateMatch(
    targetId: string,
    patch: Partial<{
      title: string;
      status: "scheduled" | "live" | "innings_break" | "completed";
      autoSim: boolean;
      formatOvers: number;
    }>
  ) {
    const res = await fetch(apiUrl(`/api/matches/${targetId}`), {
      method: "PATCH",
      headers: {
        "content-type": "application/json",
        ...(state.token ? { authorization: `Bearer ${state.token}` } : {}),
      },
      body: JSON.stringify(patch),
    });
    if (!res.ok) {
      const body = (await res.json().catch(() => ({}))) as { message?: string };
      throw new Error(body.message || "Match update failed");
    }
    await matchActions.refreshMatchesList();
  },
  async deleteMatch(targetId: string) {
    const res = await fetch(apiUrl(`/api/matches/${targetId}`), {
      method: "DELETE",
      headers: {
        ...(state.token ? { authorization: `Bearer ${state.token}` } : {}),
      },
    });
    if (!res.ok) {
      const body = (await res.json().catch(() => ({}))) as { message?: string };
      throw new Error(body.message || "Match delete failed");
    }
    await matchActions.refreshMatchesList();
    if (state.matchId === targetId) {
      const nextId = state.matchesList.find((m) => m.id !== targetId)?.id ?? "demo";
      await matchActions.selectMatch(nextId);
    }
  },
  async adminSimulate(payload: {
    action?: "step" | "pause" | "resume" | "reset" | "set_speed" | "undo_ball";
    forceEvent?: "zero" | "one" | "two" | "three" | "four" | "six" | "wicket" | "wide" | "no_ball";
    autoSim?: boolean;
  }) {
    const res = await fetch(apiUrl(`/api/matches/${state.matchId}/simulate`), {
      method: "POST",
      headers: {
        "content-type": "application/json",
        ...(state.token ? { authorization: `Bearer ${state.token}` } : {}),
      },
      body: JSON.stringify(payload),
    });
    if (!res.ok) throw new Error("Admin simulation command failed");
    void matchActions.refreshMatchesList();
  },
  async adminDeleteChatMessage(messageId: string) {
    const res = await fetch(apiUrl(`/api/matches/${state.matchId}/chat/${messageId}`), {
      method: "DELETE",
      headers: {
        ...(state.token ? { authorization: `Bearer ${state.token}` } : {}),
      },
    });
    if (!res.ok) throw new Error("Could not delete message");
    emit({ chatMessages: state.chatMessages.filter((m) => m.id !== messageId) });
  },
  async adminClearChat() {
    const res = await fetch(apiUrl(`/api/matches/${state.matchId}/chat`), {
      method: "DELETE",
      headers: {
        ...(state.token ? { authorization: `Bearer ${state.token}` } : {}),
      },
    });
    if (!res.ok) throw new Error("Could not clear chat");
    emit({ chatMessages: [] });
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
