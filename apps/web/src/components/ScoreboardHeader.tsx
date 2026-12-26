import { useEffect, useState } from "react";
import {
  Bell,
  BellRing,
  LogIn,
  LogOut,
  Moon,
  Play,
  Radio,
  Sun,
  WifiOff,
  X,
  Zap,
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

const TEAM_WASH: Record<string, string> = {
  IND: "rgba(29, 78, 216, 0.20)",
  AUS: "rgba(202, 138, 4, 0.20)",
};

const EVENT_ACCENT_WASH: Record<string, string> = {
  six: "rgba(34, 197, 94, 0.26)",
  four: "rgba(56, 189, 248, 0.24)",
  wicket: "rgba(255, 42, 75, 0.28)",
  free_hit: "rgba(245, 158, 11, 0.24)",
};

export function ScoreboardHeader({
  onOpenAuth,
  showJumpLive,
  onJumpLive,
}: {
  onOpenAuth: () => void;
  showJumpLive: boolean;
  onJumpLive: () => void;
}) {
  const scorecard = useMatchSelector((s) => s.scorecard);
  const connectionStatus = useMatchSelector((s) => s.connectionStatus);
  const silentReconnect = useMatchSelector((s) => s.silentReconnect);
  const syncLatencyMs = useMatchSelector((s) => s.syncLatencyMs);
  const lastSeq = useMatchSelector((s) => s.lastSeq);
  const offlineSavedAt = useMatchSelector((s) => s.offlineSavedAt);
  const matchEpoch = useMatchSelector((s) => s.matchEpoch);
  const user = useMatchSelector((s) => s.user);
  const token = useMatchSelector((s) => s.token);
  const theme = useMatchSelector((s) => s.theme);
  const lastEventBanner = useMatchSelector((s) => s.lastEventBanner);
  const awayRecap = useMatchSelector((s) => s.awayRecap);
  const hasInitiallyLoaded = useMatchSelector((s) => s.hasInitiallyLoaded);
  const ballsCount = useMatchSelector((s) => s.balls.length);

  const [collapsed, setCollapsed] = useState(false);
  const [pushEnabled, setPushEnabled] = useState(false);
  const [pushMsg, setPushMsg] = useState<string | null>(null);

  useEffect(() => {
    const onScroll = () => {
      if (window.innerWidth >= 1024) {
        setCollapsed(false);
        return;
      }
      const next = window.scrollY > 120;
      setCollapsed((prev) => (prev === next ? prev : next));
    };
    window.addEventListener("scroll", onScroll, { passive: true });
    window.addEventListener("resize", onScroll, { passive: true });
    return () => {
      window.removeEventListener("scroll", onScroll);
      window.removeEventListener("resize", onScroll);
    };
  }, []);

  useEffect(() => {
    if (!awayRecap) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") matchActions.dismissAwayRecap();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [awayRecap]);

  const inn = scorecard.currentInnings === 1 ? scorecard.innings1 : scorecard.innings2;
  const strikerStat = inn.batters.find((b) => b.name === inn.striker);
  const nonStrikerStat = inn.batters.find((b) => b.name === inn.nonStriker);
  const bowlerStat = inn.bowlers.find((b) => b.name === inn.currentBowler);

  const washColor = lastEventBanner
    ? EVENT_ACCENT_WASH[lastEventBanner.kind]
    : TEAM_WASH[inn.battingTeamShort] ?? "rgba(56, 189, 248, 0.14)";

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
        body: JSON.stringify({ matchId: "demo", subscription: sub.toJSON() }),
      });
      setPushEnabled(true);
      setPushMsg("Wicket alerts active.");
    } catch {
      setPushMsg("Could not enable push alerts.");
    }
  }

  return (
    <>
      <header className="sticky top-0 z-40 border-b border-border-hairline bg-bg-canvas/98 backdrop-blur-md transition-[background-color] duration-200">
        {connectionStatus === "offline" && (
          <div
            role="status"
            className="flex items-center justify-center gap-1.5 bg-accent-warn/18 px-3 py-1.5 text-center text-xs font-medium text-accent-warn"
          >
            <WifiOff size={14} strokeWidth={1.75} aria-hidden="true" />
            <span className="tabular-nums">
              Offline - Showing cached scorecard up to Over {inn.overs} (Seq #{lastSeq})
              {offlineSavedAt ? ` · Saved ${new Date(offlineSavedAt).toLocaleTimeString()}` : ""}
            </span>
          </div>
        )}

        {connectionStatus === "reconnecting" && !silentReconnect && (
          <div role="status" className="bg-accent-warn/12 px-3 py-1 text-center text-xs text-accent-warn">
            Reconnecting to live match stream...
          </div>
        )}

        {/* Collapsed 52px Apple Sports Sticky Live Pill (scroll > 120px) */}
        {collapsed ? (
          <div className="mx-auto flex h-[52px] max-w-7xl items-center justify-between gap-2 px-3 sm:px-5">
            <div className="flex min-w-0 items-center gap-2.5">
              <TeamCrestBadge code={inn.battingTeamShort} size={24} />
              <span className="truncate font-bold tracking-tight text-text-primary tabular-nums">
                {inn.battingTeamShort} {inn.runs}/{inn.wickets}{" "}
                <span className="font-mono text-xs font-semibold text-text-secondary">({inn.overs})</span>
              </span>
              <span className="hidden items-center gap-1 rounded-full border border-border-hairline bg-bg-elevated px-2 py-0.5 font-mono text-[11px] font-semibold text-text-secondary tabular-nums sm:inline-flex">
                <LivePulseIcon
                  size={12}
                  active={connectionStatus === "live"}
                  className={connectionStatus === "live" ? "text-accent-live" : "text-text-muted"}
                />
                {connectionStatus === "live" ? `LIVE • ${latencyLabel}` : connectionStatus.toUpperCase()}
              </span>
            </div>

            <div className="flex items-center gap-1.5">
              {showJumpLive && (
                <button
                  type="button"
                  onClick={onJumpLive}
                  className="inline-flex min-h-9 items-center gap-1.5 rounded-full bg-accent-four px-3 text-xs font-semibold text-[#061826] transition hover:opacity-90 focus-visible:outline-2 focus-visible:outline-accent-four"
                >
                  <Radio size={14} strokeWidth={1.75} aria-hidden="true" />
                  Jump to Live
                </button>
              )}
              <button
                type="button"
                onClick={() => matchActions.toggleTheme()}
                aria-label={theme === "dark" ? "Switch to Daylight theme" : "Switch to Stadium Dark theme"}
                className="inline-flex h-9 w-9 items-center justify-center rounded-full border border-border-hairline bg-bg-surface text-text-secondary transition hover:text-text-primary focus-visible:outline-2 focus-visible:outline-accent-four"
              >
                {theme === "dark" ? (
                  <Sun size={18} strokeWidth={1.75} aria-hidden="true" />
                ) : (
                  <Moon size={18} strokeWidth={1.75} aria-hidden="true" />
                )}
              </button>
              {user ? (
                <button
                  type="button"
                  onClick={() => matchActions.logout()}
                  aria-label="Sign out"
                  className="inline-flex min-h-9 items-center gap-1 rounded-full border border-border-hairline bg-bg-surface px-2.5 text-xs font-medium text-text-primary"
                >
                  <LogOut size={14} strokeWidth={1.75} aria-hidden="true" />
                  <span className="hidden sm:inline">{user.name.split(" ")[0]}</span>
                </button>
              ) : (
                <button
                  type="button"
                  onClick={onOpenAuth}
                  className="inline-flex min-h-9 items-center gap-1 rounded-full bg-bg-elevated px-3 text-xs font-semibold text-text-primary"
                >
                  <LogIn size={14} strokeWidth={1.75} aria-hidden="true" />
                  Sign in
                </button>
              )}
            </div>
          </div>
        ) : (
          /* Expanded Morphing Apple Sports Score Stage */
          <div className="mx-auto max-w-7xl px-3 py-2.5 sm:px-5">
            <div className="flex items-center justify-between gap-2">
              <div className="flex min-w-0 items-center gap-2">
                <CricketBallIcon size={18} className="shrink-0 text-accent-live" />
                <span className="text-sm font-bold tracking-tight text-text-primary">Krikbuzz Live</span>
                <span
                  className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 font-mono text-[11px] font-semibold tabular-nums ${
                    connectionStatus === "live"
                      ? "border-accent-live/30 bg-accent-live/12 text-accent-live"
                      : connectionStatus === "offline"
                        ? "border-accent-warn/35 bg-accent-warn/15 text-accent-warn"
                        : "border-border-hairline bg-bg-elevated text-text-secondary"
                  }`}
                >
                  <LivePulseIcon size={12} active={connectionStatus === "live"} />
                  {connectionStatus === "live"
                    ? `LIVE • ${latencyLabel} • ${syncSeqLabel}`
                    : `${connectionStatus.toUpperCase()} • ${syncSeqLabel}`}
                </span>
                <span className="hidden truncate text-xs text-text-muted md:inline">
                  {scorecard.title} · Epoch #{matchEpoch}
                </span>
              </div>

              <div className="flex items-center gap-1.5">
                {showJumpLive && (
                  <button
                    type="button"
                    onClick={onJumpLive}
                    className="inline-flex min-h-9 items-center gap-1.5 rounded-full bg-accent-four px-3 text-xs font-semibold text-[#061826] transition hover:opacity-90 focus-visible:outline-2 focus-visible:outline-accent-four"
                  >
                    <Radio size={14} strokeWidth={1.75} aria-hidden="true" />
                    Jump to Live
                  </button>
                )}

                <button
                  type="button"
                  onClick={() => matchActions.toggleTheme()}
                  aria-label={theme === "dark" ? "Switch to Daylight theme" : "Switch to Stadium Dark theme"}
                  title={theme === "dark" ? "Daylight Pitch theme" : "Stadium Dark theme"}
                  className="inline-flex h-9 w-9 items-center justify-center rounded-full border border-border-hairline bg-bg-surface text-text-secondary transition hover:text-text-primary focus-visible:outline-2 focus-visible:outline-accent-four"
                >
                  {theme === "dark" ? (
                    <Sun size={18} strokeWidth={1.75} aria-hidden="true" />
                  ) : (
                    <Moon size={18} strokeWidth={1.75} aria-hidden="true" />
                  )}
                </button>

                <button
                  type="button"
                  onClick={() => void toggleWicketAlerts()}
                  title="Follow wicket alerts"
                  aria-label={pushEnabled ? "Wicket alerts enabled" : "Follow wicket alerts"}
                  className={`inline-flex min-h-9 items-center gap-1.5 rounded-full border px-2.5 text-xs font-medium transition focus-visible:outline-2 focus-visible:outline-accent-four ${
                    pushEnabled
                      ? "border-accent-six/40 bg-accent-six/15 text-accent-six"
                      : "border-border-hairline bg-bg-surface text-text-secondary hover:text-text-primary"
                  }`}
                >
                  {pushEnabled ? (
                    <BellRing size={16} strokeWidth={1.75} aria-hidden="true" />
                  ) : (
                    <Bell size={16} strokeWidth={1.75} aria-hidden="true" />
                  )}
                  <span className="hidden sm:inline">{pushEnabled ? "Alerts On" : "Alerts"}</span>
                </button>

                {user?.role === "admin" && (
                  <button
                    type="button"
                    onClick={() => void matchActions.adminSimulateStep()}
                    className="inline-flex min-h-9 items-center gap-1 rounded-full border border-accent-four/40 bg-accent-four/15 px-2.5 text-xs font-semibold text-accent-four hover:bg-accent-four/25"
                  >
                    <Zap size={14} strokeWidth={1.75} aria-hidden="true" />
                    Ball
                  </button>
                )}

                {user ? (
                  <button
                    type="button"
                    onClick={() => matchActions.logout()}
                    aria-label="Sign out"
                    className="inline-flex min-h-9 items-center gap-1.5 rounded-full border border-border-hairline bg-bg-surface px-2.5 text-xs font-medium text-text-primary hover:bg-bg-elevated focus-visible:outline-2 focus-visible:outline-accent-four"
                  >
                    <LogOut size={14} strokeWidth={1.75} aria-hidden="true" />
                    <span>{user.name.split(" ")[0]}</span>
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={onOpenAuth}
                    className="inline-flex min-h-9 items-center gap-1.5 rounded-full border border-border-hairline bg-bg-elevated px-3 text-xs font-semibold text-text-primary hover:border-accent-four/50 focus-visible:outline-2 focus-visible:outline-accent-four"
                  >
                    <LogIn size={14} strokeWidth={1.75} aria-hidden="true" />
                    Sign in
                  </button>
                )}
              </div>
            </div>

            {pushMsg && <p className="mt-1 text-[11px] text-accent-four">{pushMsg}</p>}

            {/* Atmospheric Score Stage */}
            <div
              className="relative mt-2 overflow-hidden rounded-2xl border border-border-hairline bg-bg-surface px-3.5 py-3 transition-[border-color] duration-200"
              style={{
                backgroundImage: `radial-gradient(120% 140px at 12% 0%, ${washColor} 0%, transparent 70%)`,
              }}
            >
              {/* Reserved non-blocking event ribbon slot (CLS = 0) */}
              <div className="mb-1 flex h-5 items-center justify-between">
                <span className="text-[11px] font-semibold uppercase tracking-[0.08em] text-text-muted">
                  {inn.battingTeam} vs {inn.bowlingTeam}
                </span>
                {lastEventBanner ? (
                  <span
                    key={lastEventBanner.seq}
                    className={`kb-ribbon-in inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[10px] font-extrabold uppercase tracking-[0.08em] ${
                      lastEventBanner.kind === "wicket"
                        ? "bg-accent-live text-white"
                        : lastEventBanner.kind === "six"
                          ? "bg-accent-six text-[#041d0e]"
                          : lastEventBanner.kind === "four"
                            ? "bg-accent-four text-[#041824]"
                            : "bg-accent-warn text-[#1d1202]"
                    }`}
                  >
                    {lastEventBanner.kind === "wicket" && <StumpsWicketIcon size={12} />}
                    {lastEventBanner.label}
                  </span>
                ) : (
                  <span className="font-mono text-[11px] text-text-muted tabular-nums">
                    INNINGS {scorecard.currentInnings}
                  </span>
                )}
              </div>

              {!hasInitiallyLoaded && ballsCount === 0 ? (
                <div className="animate-pulse space-y-2 py-2">
                  <div className="h-9 w-48 rounded bg-bg-elevated" />
                  <div className="h-4 w-64 rounded bg-bg-elevated" />
                </div>
              ) : (
                <>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-3">
                      <TeamCrestBadge code={inn.battingTeamShort} size={32} className="shrink-0" />
                      <div className="flex items-baseline gap-2.5">
                        <span
                          className="tabular-nums font-extrabold tracking-[-0.04em] leading-none text-text-primary"
                          style={{ fontSize: "clamp(2.15rem, 6vw, 3.1rem)" }}
                        >
                          {inn.runs}/{inn.wickets}
                        </span>
                        <span className="font-mono text-sm font-semibold text-text-secondary tabular-nums">
                          {inn.overs} <span className="text-xs text-text-muted">/ {scorecard.formatOvers}</span>
                        </span>
                        {inn.isFreeHit && (
                          <span className="rounded-md bg-accent-warn/20 px-1.5 py-0.5 font-mono text-[10px] font-bold uppercase tracking-[0.06em] text-accent-warn">
                            FREE HIT
                          </span>
                        )}
                      </div>
                    </div>

                    <div className="text-right tabular-nums">
                      <div className="flex items-center justify-end gap-3 text-xs">
                        <span>
                          <span className="mr-1 text-[11px] uppercase tracking-[0.08em] text-text-muted">CRR</span>
                          <span className="font-mono text-[13px] font-semibold text-text-primary">
                            {inn.runRate.toFixed(2)}
                          </span>
                        </span>
                        {inn.reqRunRate !== null && (
                          <span>
                            <span className="mr-1 text-[11px] uppercase tracking-[0.08em] text-text-muted">RRR</span>
                            <span className="font-mono text-[13px] font-semibold text-accent-four">
                              {inn.reqRunRate.toFixed(2)}
                            </span>
                          </span>
                        )}
                      </div>
                      {scorecard.resultText ? (
                        <div className="mt-0.5 text-xs font-semibold text-accent-six">{scorecard.resultText}</div>
                      ) : scorecard.currentInnings === 2 && inn.target !== null ? (
                        <div className="mt-0.5 text-xs text-accent-four">
                          Need <strong>{inn.runsNeeded}</strong> from <strong>{inn.ballsRemaining}</strong> (Target{" "}
                          {inn.target})
                        </div>
                      ) : (
                        <div className="mt-0.5 text-xs text-text-muted">
                          {inn.bowlingTeamShort} bowling
                        </div>
                      )}
                    </div>
                  </div>

                  {/* Batters & Bowler Hairline Row */}
                  <div className="mt-2.5 flex flex-wrap items-center justify-between gap-x-4 gap-y-1 border-t border-border-hairline pt-2 text-xs text-text-secondary">
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 tabular-nums">
                      <span>
                        <strong className="text-text-primary">{inn.striker}*</strong>{" "}
                        {strikerStat ? `${strikerStat.runs} (${strikerStat.ballsFaced})` : "0 (0)"}
                      </span>
                      <span className="text-text-muted">
                        {inn.nonStriker}{" "}
                        {nonStrikerStat ? `${nonStrikerStat.runs} (${nonStrikerStat.ballsFaced})` : "0 (0)"}
                      </span>
                    </div>
                    <div className="font-mono text-xs text-text-secondary tabular-nums">
                      {inn.currentBowler}{" "}
                      {bowlerStat
                        ? `${bowlerStat.wickets}-${bowlerStat.runsConceded} (${bowlerStat.oversDisplay})`
                        : "0-0 (0.0)"}
                    </div>
                  </div>
                </>
              )}
            </div>
          </div>
        )}
      </header>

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
                <h2 id="away-recap-title" className="mt-1 text-lg font-extrabold tracking-tight text-text-primary tabular-nums">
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
