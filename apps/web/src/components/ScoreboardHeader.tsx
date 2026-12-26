import { useState } from "react";
import { matchActions, useMatchStore } from "../store/matchStore.ts";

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
  showJumpLive,
  onJumpLive,
}: {
  onOpenAuth: () => void;
  showJumpLive: boolean;
  onJumpLive: () => void;
}) {
  const state = useMatchStore();
  const [pushEnabled, setPushEnabled] = useState(false);
  const [pushMsg, setPushMsg] = useState<string | null>(null);

  const sc = state.scorecard;
  const inn = sc.currentInnings === 1 ? sc.innings1 : sc.innings2;
  const strikerStat = inn.batters.find((b) => b.name === inn.striker);
  const nonStrikerStat = inn.batters.find((b) => b.name === inn.nonStriker);
  const bowlerStat = inn.bowlers.find((b) => b.name === inn.currentBowler);
  const lastBall = state.balls[state.balls.length - 1];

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
      const keyRes = await fetch("/api/push/vapid-public-key");
      const { publicKey } = (await keyRes.json()) as { publicKey: string };
      const sub = await reg.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: urlBase64ToUint8Array(publicKey),
      });
      await fetch("/api/push/subscribe", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          ...(state.token ? { authorization: `Bearer ${state.token}` } : {}),
        },
        body: JSON.stringify({ matchId: "demo", subscription: sub.toJSON() }),
      });
      setPushEnabled(true);
      setPushMsg("Wicket alerts active!");
    } catch {
      setPushMsg("Could not enable push alerts.");
    }
  }

  return (
    <header className="sticky top-0 z-30 border-b border-white/10 bg-[#0A0D12]/95 backdrop-blur-md">
      {/* Offline or Reconnecting Banner */}
      {state.connectionStatus === "offline" && (
        <div role="status" className="bg-[#F59E0B]/20 px-3 py-1.5 text-center text-xs font-medium text-[#FCD34D]">
          Offline — Showing cached scorecard up to Over {inn.overs} (Seq #{state.lastSeq})
          {state.offlineSavedAt ? ` · Saved ${new Date(state.offlineSavedAt).toLocaleTimeString()}` : ""}
        </div>
      )}
      {state.connectionStatus === "reconnecting" && (
        <div role="status" className="bg-[#F59E0B]/15 px-3 py-1 text-center text-xs text-[#FCD34D]">
          Reconnecting to live match stream...
        </div>
      )}

      <div className="mx-auto max-w-7xl px-3 py-2.5 sm:px-5">
        {/* Top bar */}
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <span className="text-sm font-bold tracking-tight text-white">Krikbuzz Live</span>
            <span
              className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-semibold ${
                state.connectionStatus === "live"
                  ? "bg-[#EF4444]/15 text-[#FCA5A5]"
                  : state.connectionStatus === "offline"
                    ? "bg-[#F59E0B]/20 text-[#FCD34D]"
                    : "bg-white/10 text-slate-300"
              }`}
            >
              <span
                className={`h-1.5 w-1.5 rounded-full ${
                  state.connectionStatus === "live"
                    ? "bg-[#EF4444] animate-pulse"
                    : state.connectionStatus === "offline"
                      ? "bg-[#F59E0B]"
                      : "bg-slate-400"
                }`}
              />
              {state.connectionStatus === "live" ? "LIVE" : state.connectionStatus.toUpperCase()}
            </span>
            <span className="hidden truncate text-xs text-slate-400 sm:inline">
              {sc.title} · Epoch #{state.matchEpoch}
            </span>
          </div>

          <div className="flex items-center gap-1.5">
            {showJumpLive && (
              <button
                type="button"
                onClick={onJumpLive}
                className="min-h-9 rounded-full bg-[#38BDF8] px-3 text-xs font-semibold text-[#082F49] hover:bg-[#7DD3FC]"
              >
                Back to live
              </button>
            )}
            <button
              type="button"
              onClick={() => void toggleWicketAlerts()}
              title="Follow wicket alerts"
              aria-label={pushEnabled ? "Wicket alerts enabled" : "Follow wickets"}
              className={`min-h-9 rounded-full border px-2.5 text-xs font-medium transition ${
                pushEnabled
                  ? "border-[#22C55E]/40 bg-[#22C55E]/15 text-[#86EFAC]"
                  : "border-white/10 bg-white/5 text-slate-300 hover:bg-white/10"
              }`}
            >
              {pushEnabled ? "🔔 Alerts On" : "🔕 Follow"}
            </button>
            {state.user?.role === "admin" && (
              <button
                type="button"
                onClick={() => void matchActions.adminSimulateStep()}
                className="min-h-9 rounded-full border border-[#38BDF8]/40 bg-[#38BDF8]/15 px-2.5 text-xs font-semibold text-[#7DD3FC] hover:bg-[#38BDF8]/25"
              >
                +Ball
              </button>
            )}
            {state.user ? (
              <button
                type="button"
                onClick={() => matchActions.logout()}
                className="min-h-9 rounded-full border border-white/10 bg-white/5 px-2.5 text-xs text-slate-200 hover:bg-white/10"
                title="Sign out"
              >
                {state.user.name.split(" ")[0]} · Out
              </button>
            ) : (
              <button
                type="button"
                onClick={onOpenAuth}
                className="min-h-9 rounded-full bg-white/10 px-3 text-xs font-semibold text-white hover:bg-white/15"
              >
                Sign in
              </button>
            )}
          </div>
        </div>

        {pushMsg && <p className="mt-1 text-[11px] text-[#38BDF8]">{pushMsg}</p>}

        {/* Main Score Strip with faint stadium glow */}
        <div
          className="mt-2 rounded-2xl border border-white/10 px-3.5 py-3"
          style={{
            background:
              "radial-gradient(120% 100% at 15% 0%, rgba(56,189,248,0.14) 0%, rgba(19,24,34,0.96) 55%, rgba(19,24,34,1) 100%)",
          }}
        >
          {!state.hasInitiallyLoaded && state.balls.length === 0 ? (
            <div className="animate-pulse space-y-2 py-2">
              <div className="h-8 w-44 rounded bg-white/10" />
              <div className="h-4 w-64 rounded bg-white/10" />
            </div>
          ) : (
            <>
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <div className="flex items-baseline gap-2.5">
                  <span className="text-sm font-semibold text-slate-300">{inn.battingTeamShort}</span>
                  <span className="tabular-nums text-4xl font-bold tracking-tight text-white sm:text-5xl">
                    {inn.runs}/{inn.wickets}
                  </span>
                  <span className="tabular-nums text-base font-medium text-slate-300">
                    {inn.overs} <span className="text-xs text-slate-400">/ {sc.formatOvers}</span>
                  </span>
                  {inn.isFreeHit && (
                    <span className="rounded-md bg-[#F59E0B]/20 px-1.5 py-0.5 text-[11px] font-bold text-[#FCD34D]">
                      FREE HIT
                    </span>
                  )}
                </div>

                <div className="text-right text-xs tabular-nums text-slate-300">
                  <div>
                    CRR <span className="font-semibold text-white">{inn.runRate.toFixed(2)}</span>
                    {inn.reqRunRate !== null && (
                      <>
                        {" · "}RRR <span className="font-semibold text-[#38BDF8]">{inn.reqRunRate.toFixed(2)}</span>
                      </>
                    )}
                  </div>
                  {sc.resultText ? (
                    <div className="mt-0.5 font-semibold text-[#22C55E]">{sc.resultText}</div>
                  ) : sc.currentInnings === 2 && inn.target !== null ? (
                    <div className="mt-0.5 text-[#38BDF8]">
                      Need <span className="font-semibold">{inn.runsNeeded}</span> from{" "}
                      <span className="font-semibold">{inn.ballsRemaining}</span> (Target {inn.target})
                    </div>
                  ) : (
                    <div className="mt-0.5 text-slate-400">Innings {sc.currentInnings} · {inn.bowlingTeamShort} bowling</div>
                  )}
                </div>
              </div>

              {/* Batters & Bowler Row */}
              <div className="mt-2.5 flex flex-wrap items-center justify-between gap-x-4 gap-y-1 border-t border-white/10 pt-2 text-xs text-slate-300">
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1 tabular-nums">
                  <span>
                    <strong className="text-white">{inn.striker}*</strong>{" "}
                    {strikerStat ? `${strikerStat.runs} (${strikerStat.ballsFaced})` : "0 (0)"}
                  </span>
                  <span className="text-slate-400">
                    {inn.nonStriker}{" "}
                    {nonStrikerStat ? `${nonStrikerStat.runs} (${nonStrikerStat.ballsFaced})` : "0 (0)"}
                  </span>
                </div>
                <div className="tabular-nums text-slate-300">
                  {inn.currentBowler}{" "}
                  {bowlerStat
                    ? `${bowlerStat.wickets}-${bowlerStat.runsConceded} (${bowlerStat.oversDisplay})`
                    : "0-0 (0.0)"}
                </div>
              </div>

              {lastBall && (
                <p className="mt-1.5 truncate text-xs text-slate-300">
                  <span className="mr-1.5 font-semibold text-[#38BDF8] tabular-nums">{lastBall.overDisplay}</span>
                  {lastBall.commentary}
                </p>
              )}
            </>
          )}
        </div>

        {/* While You Were Away Recap */}
        {state.awayRecap && (
          <div
            role="region"
            aria-label="While you were away recap"
            className="mt-2 flex items-center justify-between gap-3 rounded-xl border border-[#38BDF8]/30 bg-[#38BDF8]/10 px-3 py-2 text-xs"
          >
            <div>
              <div className="font-semibold text-[#7DD3FC]">
                While you were away ({state.awayRecap.missedCount} balls missed)
              </div>
              <div className="mt-0.5 text-slate-200 tabular-nums">
                +{state.awayRecap.runs} runs · {state.awayRecap.fours}×4, {state.awayRecap.sixes}×6
                {state.awayRecap.wickets.length > 0 ? ` · Wickets: ${state.awayRecap.wickets.join(", ")}` : " · 0 wickets"}
                {state.awayRecap.pointsGained > 0 ? ` · +${state.awayRecap.pointsGained} prediction pts!` : ""}
              </div>
            </div>
            <button
              type="button"
              onClick={() => matchActions.dismissAwayRecap()}
              className="min-h-9 shrink-0 rounded-lg bg-[#38BDF8]/20 px-2.5 font-semibold text-[#7DD3FC] hover:bg-[#38BDF8]/30"
            >
              Got it
            </button>
          </div>
        )}
      </div>
    </header>
  );
}
