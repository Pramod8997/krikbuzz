import { useEffect, useState } from "react";
import {
  Bell,
  BellRing,
  ChevronDown,
  LogIn,
  LogOut,
  Moon,
  Play,
  SlidersHorizontal,
  Sun,
  WifiOff,
  X,
} from "lucide-react";
import { apiUrl, matchActions, useMatchSelector } from "../store/matchStore.ts";
import {
  CricketBallIcon,
  LivePulseIcon,
  StumpsWicketIcon,
  TeamCrestBadge,
  TrophyCrownIcon,
} from "./icons/CricketIcons.tsx";

function urlBase64ToUint8Array(base64String: string): Uint8Array<ArrayBuffer> {
  const padding = "=".repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, "+").replace(/_/g, "/");
  const raw = atob(base64);
  const out = new Uint8Array(new ArrayBuffer(raw.length));
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
  return out;
}

export function ScoreboardHeader({
  onOpenAuth,
  onOpenAdmin,
}: {
  onOpenAuth: () => void;
  onOpenAdmin: () => void;
}) {
  const matchId = useMatchSelector((s) => s.matchId);
  const scorecard = useMatchSelector((s) => s.scorecard);
  const matchesList = useMatchSelector((s) => s.matchesList);
  const activeTab = useMatchSelector((s) => s.activeTab);
  const connectionStatus = useMatchSelector((s) => s.connectionStatus);
  const silentReconnect = useMatchSelector((s) => s.silentReconnect);
  const syncLatencyMs = useMatchSelector((s) => s.syncLatencyMs);
  const lastSeq = useMatchSelector((s) => s.lastSeq);
  const offlineSavedAt = useMatchSelector((s) => s.offlineSavedAt);
  const user = useMatchSelector((s) => s.user);
  const token = useMatchSelector((s) => s.token);
  const theme = useMatchSelector((s) => s.theme);
  const awayRecap = useMatchSelector((s) => s.awayRecap);

  const [pushEnabled, setPushEnabled] = useState(false);
  const [pushMsg, setPushMsg] = useState<string | null>(null);

  useEffect(() => {
    if (!pushMsg) return;
    const id = window.setTimeout(() => setPushMsg(null), 3500);
    return () => clearTimeout(id);
  }, [pushMsg]);

  useEffect(() => {
    if (!awayRecap) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") matchActions.dismissAwayRecap();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [awayRecap]);

  const inn = scorecard.currentInnings === 1 ? scorecard.innings1 : scorecard.innings2;
  const isAdmin = user?.role === "admin";
  const syncSeqLabel = `#${String(lastSeq).padStart(3, "0")}`;
  const latencyLabel = syncLatencyMs !== null ? `${syncLatencyMs}ms` : "--ms";

  async function toggleWicketAlerts() {
    setPushMsg(null);
    if (!("Notification" in window) || !("serviceWorker" in navigator)) {
      setPushMsg("Push notifications not supported on this browser.");
      return;
    }
    const perm = await Notification.requestPermission();
    if (perm !== "granted") {
      setPushMsg("Notification permission denied.");
      return;
    }
    try {
      const reg = await navigator.serviceWorker.ready;
      const keyRes = await fetch(apiUrl("/api/push/vapid-public-key"));
      const { publicKey } = (await keyRes.json()) as { publicKey: string };
      const sub = await reg.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: urlBase64ToUint8Array(publicKey),
      });
      await fetch(apiUrl("/api/push/subscribe"), {
        method: "POST",
        headers: {
          "content-type": "application/json",
          ...(token ? { authorization: `Bearer ${token}` } : {}),
        },
        body: JSON.stringify({ matchId, subscription: sub.toJSON() }),
      });
      setPushEnabled(true);
      setPushMsg("Wicket alerts active.");
    } catch {
      setPushMsg("Could not enable push alerts.");
    }
  }

  return (
    <>
      <header className="z-40 shrink-0 border-b border-border-hairline kb-glass">
        {connectionStatus === "offline" && (
          <div
            role="status"
            className="flex items-center justify-center gap-1.5 border-b border-accent-warn/25 bg-accent-warn/16 px-3 py-1 text-center text-[11px] font-medium text-accent-warn"
          >
            <WifiOff size={13} strokeWidth={1.75} className="shrink-0" aria-hidden="true" />
            <span className="truncate tabular-nums">
              Offline - Showing cached scorecard up to Over {inn.overs} (Seq #{lastSeq})
              {offlineSavedAt ? ` · Saved ${new Date(offlineSavedAt).toLocaleTimeString()}` : ""}
            </span>
          </div>
        )}

        {connectionStatus === "reconnecting" && !silentReconnect && (
          <div
            role="status"
            className="border-b border-accent-warn/20 bg-accent-warn/12 px-3 py-1 text-center text-[11px] font-medium text-accent-warn"
          >
            Reconnecting to live match stream...
          </div>
        )}

        <div className="mx-auto flex h-[52px] max-w-7xl items-center justify-between gap-1.5 px-2.5 sm:gap-2 sm:px-5">
          {/* Left: Brand + Match Switcher + LIVE Badge */}
          <div className="flex min-w-0 items-center gap-1.5 sm:gap-2.5">
            <button
              type="button"
              onClick={() => matchActions.setTab("live")}
              aria-label="Krikbuzz Live home"
              className="inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full py-1 pr-0.5 text-left transition hover:opacity-85 focus-visible:outline-2 focus-visible:outline-accent-four"
            >
              <CricketBallIcon size={18} className="shrink-0 text-accent-live" />
              <span className="hidden text-sm font-bold tracking-tight text-text-primary md:inline">
                Krikbuzz Live
              </span>
            </button>

            <button
              type="button"
              onClick={() => matchActions.setTab(activeTab === "matches" ? "live" : "matches")}
              aria-label={`Switch match, currently ${inn.battingTeamShort} ${inn.runs}/${inn.wickets} (${inn.overs})`}
              className={`inline-flex h-8 min-w-0 items-center gap-1.5 whitespace-nowrap rounded-full border px-2 text-xs font-semibold transition focus-visible:outline-2 focus-visible:outline-accent-four sm:h-9 sm:px-2.5 ${
                activeTab === "matches"
                  ? "border-accent-four bg-accent-four/16 text-text-primary"
                  : "border-border-hairline bg-bg-surface text-text-primary hover:border-accent-four/45"
              }`}
            >
              <TeamCrestBadge code={inn.battingTeamShort} size={18} className="shrink-0" />
              <span className="truncate font-mono text-[11px] font-bold tracking-tight tabular-nums sm:text-xs">
                {inn.battingTeamShort} {inn.runs}/{inn.wickets} ({inn.overs})
              </span>
              {matchesList.length > 1 && (
                <span className="hidden rounded-full bg-bg-elevated px-1.5 py-0.5 font-mono text-[10px] text-text-muted lg:inline">
                  {matchesList.length}
                </span>
              )}
              <ChevronDown
                size={13}
                strokeWidth={2}
                className={`shrink-0 text-text-muted transition-transform ${
                  activeTab === "matches" ? "rotate-180 text-accent-four" : ""
                }`}
                aria-hidden="true"
              />
            </button>

            <span
              className={`inline-flex h-7 shrink-0 items-center gap-1 whitespace-nowrap rounded-full border px-2 font-mono text-[10px] font-bold tracking-[0.04em] tabular-nums sm:h-8 sm:px-2.5 sm:text-[11px] ${
                connectionStatus === "live"
                  ? "border-accent-live/35 bg-accent-live/12 text-accent-live"
                  : connectionStatus === "offline"
                    ? "border-accent-warn/35 bg-accent-warn/15 text-accent-warn"
                    : "border-border-hairline bg-bg-elevated text-text-secondary"
              }`}
            >
              <LivePulseIcon size={10} active={connectionStatus === "live"} />
              <span>
                {connectionStatus === "live"
                  ? "LIVE"
                  : connectionStatus === "offline"
                    ? "OFFLINE"
                    : connectionStatus === "reconnecting"
                      ? "SYNC"
                      : "CONNECT"}
              </span>
              {connectionStatus === "live" && (
                <span className="hidden text-text-secondary lg:inline">
                  · {latencyLabel} · {syncSeqLabel}
                </span>
              )}
            </span>
          </div>

          {/* Right: Theme, Alerts, Admin (admin-only), Auth */}
          <div className="flex shrink-0 items-center gap-1 sm:gap-1.5">
            <button
              type="button"
              onClick={() => matchActions.toggleTheme()}
              aria-label={theme === "dark" ? "Switch to Daylight theme" : "Switch to Stadium Dark theme"}
              title={theme === "dark" ? "Daylight Pitch theme" : "Stadium Dark theme"}
              className="inline-flex h-8 w-8 shrink-0 items-center justify-center whitespace-nowrap rounded-full border border-border-hairline bg-bg-surface text-text-secondary transition hover:text-text-primary focus-visible:outline-2 focus-visible:outline-accent-four sm:h-9 sm:w-9"
            >
              {theme === "dark" ? (
                <Sun size={16} strokeWidth={1.75} aria-hidden="true" />
              ) : (
                <Moon size={16} strokeWidth={1.75} aria-hidden="true" />
              )}
            </button>

            <button
              type="button"
              onClick={() => void toggleWicketAlerts()}
              title="Follow wicket alerts"
              aria-label={pushEnabled ? "Wicket alerts enabled" : "Follow wicket alerts"}
              className={`inline-flex h-8 w-8 shrink-0 items-center justify-center gap-1 whitespace-nowrap rounded-full border text-xs font-medium transition focus-visible:outline-2 focus-visible:outline-accent-four sm:h-9 sm:w-auto sm:px-2.5 ${
                pushEnabled
                  ? "border-accent-six/40 bg-accent-six/15 text-accent-six"
                  : "border-border-hairline bg-bg-surface text-text-secondary hover:text-text-primary"
              }`}
            >
              {pushEnabled ? (
                <BellRing size={15} strokeWidth={1.75} aria-hidden="true" />
              ) : (
                <Bell size={15} strokeWidth={1.75} aria-hidden="true" />
              )}
              <span className="hidden lg:inline">{pushEnabled ? "Alerts On" : "Alerts"}</span>
            </button>

            {isAdmin && (
              <button
                type="button"
                onClick={onOpenAdmin}
                aria-label="Admin Console"
                className="inline-flex h-8 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full border border-accent-four/45 bg-accent-four/15 px-2.5 text-xs font-semibold text-accent-four transition hover:bg-accent-four/25 focus-visible:outline-2 focus-visible:outline-accent-four sm:h-9"
              >
                <SlidersHorizontal size={14} strokeWidth={1.75} aria-hidden="true" />
                <span className="hidden sm:inline">Admin Console</span>
              </button>
            )}

            {user ? (
              <button
                type="button"
                onClick={() => matchActions.logout()}
                aria-label="Sign out"
                className="inline-flex h-8 shrink-0 items-center gap-1 whitespace-nowrap rounded-full border border-border-hairline bg-bg-surface px-2.5 text-xs font-medium text-text-primary transition hover:bg-bg-elevated focus-visible:outline-2 focus-visible:outline-accent-four sm:h-9"
              >
                <LogOut size={13} strokeWidth={1.75} aria-hidden="true" />
                <span className="max-w-[68px] truncate sm:max-w-[110px]">{user.name.split(" ")[0]}</span>
              </button>
            ) : (
              <button
                type="button"
                onClick={onOpenAuth}
                className="inline-flex h-8 shrink-0 items-center gap-1 whitespace-nowrap rounded-full border border-border-hairline bg-bg-elevated px-2.5 text-xs font-semibold text-text-primary transition hover:border-accent-four/50 focus-visible:outline-2 focus-visible:outline-accent-four sm:h-9 sm:px-3"
              >
                <LogIn size={13} strokeWidth={1.75} aria-hidden="true" />
                <span>Sign in</span>
              </button>
            )}
          </div>
        </div>

        {/* Multi-Match Live Channel Switcher Strip (Apple TV / JioTV style) */}
        {matchesList.length > 1 && (
          <nav
            aria-label="Live matches channel strip"
            className="border-t border-border-hairline/70 bg-bg-canvas/45"
          >
            <div className="kb-scroll mx-auto flex h-8 max-w-7xl items-center gap-1.5 overflow-x-auto px-2.5 sm:px-5">
              {matchesList.map((m) => {
                const isSelected = m.id === matchId;
                const sc = isSelected ? scorecard : m.scorecard;
                const mInn = sc.currentInnings === 1 ? sc.innings1 : sc.innings2;
                const isLive = m.status === "live";
                return (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => void matchActions.selectMatch(m.id)}
                    aria-label={`Watch ${m.teamA} vs ${m.teamB} live`}
                    aria-current={isSelected ? "true" : undefined}
                    className={`inline-flex h-6 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full border px-2 font-mono text-[10px] font-semibold tabular-nums transition focus-visible:outline-2 focus-visible:outline-accent-four sm:text-[11px] ${
                      isSelected
                        ? "border-accent-four/70 bg-accent-four/16 text-text-primary"
                        : "border-border-hairline bg-bg-surface/80 text-text-secondary hover:border-accent-four/40 hover:text-text-primary"
                    }`}
                  >
                    <LivePulseIcon size={7} active={isLive} />
                    <TeamCrestBadge code={mInn.battingTeamShort} size={13} className="shrink-0" />
                    <span>
                      {m.teamAShort} v {m.teamBShort}
                    </span>
                    <span className="text-text-primary">
                      {mInn.battingTeamShort} {mInn.runs}/{mInn.wickets} ({mInn.overs})
                    </span>
                  </button>
                );
              })}
              <button
                type="button"
                onClick={() => matchActions.setTab("matches")}
                className="inline-flex h-6 shrink-0 items-center whitespace-nowrap rounded-full border border-border-hairline bg-bg-elevated px-2 text-[10px] font-semibold text-accent-four transition hover:border-accent-four/50 focus-visible:outline-2 focus-visible:outline-accent-four"
              >
                Hub ({matchesList.length})
              </button>
            </div>
          </nav>
        )}
      </header>

      {pushMsg && (
        <div
          role="status"
          className="fixed right-3 top-14 z-50 rounded-full border border-accent-four/40 kb-glass px-3 py-1.5 text-xs font-medium text-accent-four shadow-lg"
        >
          {pushMsg}
        </div>
      )}

      {/* Netflix-Style "While You Were Away" Frosted Bottom-Sheet */}
      {awayRecap && (
        <div
          className="fixed inset-0 z-50 flex items-end justify-center bg-black/60 p-3 sm:items-center"
          role="dialog"
          aria-modal="true"
          aria-labelledby="away-recap-title"
          onClick={(e) => {
            if (e.target === e.currentTarget) matchActions.dismissAwayRecap();
          }}
        >
          <div className="w-full max-w-md rounded-3xl border kb-glass p-5 shadow-2xl">
            <div className="flex items-start justify-between gap-3">
              <div>
                <p className="text-[11px] font-bold uppercase tracking-[0.08em] text-accent-four">
                  While You Were Away
                </p>
                <h2
                  id="away-recap-title"
                  className="mt-1 text-lg font-extrabold tracking-tight text-text-primary tabular-nums"
                >
                  {awayRecap.missedCount} Balls Missed While Offline
                </h2>
              </div>
              <button
                type="button"
                onClick={() => matchActions.dismissAwayRecap()}
                aria-label="Close catch-up recap"
                className="inline-flex h-9 w-9 items-center justify-center rounded-full border border-border-hairline bg-bg-surface text-text-secondary hover:text-text-primary"
              >
                <X size={18} strokeWidth={1.75} aria-hidden="true" />
              </button>
            </div>

            <div className="mt-4 grid grid-cols-3 gap-2.5 tabular-nums">
              <div className="rounded-2xl border border-border-hairline bg-bg-surface p-3 text-center">
                <div className="mx-auto flex h-7 w-7 items-center justify-center rounded-full bg-accent-six/15 text-accent-six">
                  <CricketBallIcon size={16} />
                </div>
                <div className="mt-1.5 text-xl font-extrabold text-text-primary">+{awayRecap.runs}</div>
                <div className="text-[11px] uppercase tracking-[0.06em] text-text-muted">Runs Added</div>
              </div>

              <div className="rounded-2xl border border-border-hairline bg-bg-surface p-3 text-center">
                <div className="mx-auto flex h-7 w-7 items-center justify-center rounded-full bg-accent-live/15 text-accent-live">
                  <StumpsWicketIcon size={16} />
                </div>
                <div className="mt-1.5 text-xl font-extrabold text-text-primary">{awayRecap.wickets.length}</div>
                <div className="text-[11px] uppercase tracking-[0.06em] text-text-muted">Wickets</div>
              </div>

              <div className="rounded-2xl border border-border-hairline bg-bg-surface p-3 text-center">
                <div className="mx-auto flex h-7 w-7 items-center justify-center rounded-full bg-accent-gold/15 text-accent-gold">
                  <TrophyCrownIcon size={16} />
                </div>
                <div className="mt-1.5 text-xl font-extrabold text-text-primary">+{awayRecap.pointsGained}</div>
                <div className="text-[11px] uppercase tracking-[0.06em] text-text-muted">Prediction Pts</div>
              </div>
            </div>

            <div className="mt-3 space-y-1.5 rounded-2xl border border-border-hairline bg-bg-surface px-3.5 py-2.5 text-xs text-text-secondary tabular-nums">
              <div className="flex items-center justify-between">
                <span>Boundaries hit</span>
                <strong className="font-mono text-text-primary">
                  {awayRecap.fours} x 4s · {awayRecap.sixes} x 6s
                </strong>
              </div>
              {awayRecap.wickets.length > 0 && (
                <div className="border-t border-border-hairline pt-1.5 text-accent-live">
                  Wickets: {awayRecap.wickets.join("; ")}
                </div>
              )}
            </div>

            <button
              type="button"
              onClick={() => matchActions.dismissAwayRecap()}
              className="mt-4 inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-2xl bg-accent-six px-4 text-sm font-bold text-[#041d0e] transition hover:opacity-90 focus-visible:outline-2 focus-visible:outline-accent-four"
            >
              <Play size={16} strokeWidth={2} aria-hidden="true" />
              Resume Live
            </button>
          </div>
        </div>
      )}
    </>
  );
}
