import { lazy, Suspense, useEffect, useState } from "react";
import { ClipboardList, LayoutGrid, MessageSquare, Radio, Sparkles, Target } from "lucide-react";
import {
  HeroScoreStage,
  LiveFeedTab,
  MatchStatsTab,
  ScorecardTab,
  SlimScorePill,
  TimelineStrip,
} from "./components/LiveAndScorecard.tsx";
import { ScoreboardHeader } from "./components/ScoreboardHeader.tsx";
import { matchActions, useMatchSelector } from "./store/matchStore.ts";

const PredictTab = lazy(() =>
  import("./components/InteractivePanels.tsx").then((m) => ({ default: m.PredictTab }))
);
const ChatTab = lazy(() =>
  import("./components/InteractivePanels.tsx").then((m) => ({ default: m.ChatTab }))
);
const AskTab = lazy(() =>
  import("./components/InteractivePanels.tsx").then((m) => ({ default: m.AskTab }))
);
const MatchesHubView = lazy(() =>
  import("./components/MatchAndAdminModals.tsx").then((m) => ({ default: m.MatchesHubView }))
);
const AdminConsoleModal = lazy(() => import("./components/MatchAndAdminModals.tsx"));
const AuthModal = lazy(() => import("./components/AuthModal.tsx"));

const TABS = [
  { id: "matches", label: "Matches", Icon: LayoutGrid },
  { id: "live", label: "Live", Icon: Radio },
  { id: "scorecard", label: "Scorecard", Icon: ClipboardList },
  { id: "predict", label: "Predict", Icon: Target },
  { id: "chat", label: "Chat", Icon: MessageSquare },
  { id: "ask", label: "Ask AI", Icon: Sparkles },
] as const;

function PanelFallback() {
  return (
    <div className="animate-pulse space-y-2.5 rounded-2xl border border-border-hairline bg-bg-surface p-4">
      <div className="h-4 w-36 rounded bg-bg-elevated" />
      <div className="h-20 w-full rounded-xl bg-bg-elevated" />
    </div>
  );
}

export function App() {
  const activeTab = useMatchSelector((s) => s.activeTab);
  const user = useMatchSelector((s) => s.user);
  const announcement = useMatchSelector((s) => s.announcement);
  const wicketAnnouncement = useMatchSelector((s) => s.wicketAnnouncement);
  const highlightedSeq = useMatchSelector((s) => s.highlightedSeq);
  const selectedOver = useMatchSelector((s) => s.selectedOver);

  const [authOpen, setAuthOpen] = useState(false);
  const [adminOpen, setAdminOpen] = useState(false);
  const [adminInitialTab, setAdminInitialTab] = useState<"control" | "create" | "manage">("control");
  const [desktopCenter, setDesktopCenter] = useState<"live" | "scorecard" | "stats">("live");
  const [desktopRight, setDesktopRight] = useState<"chat" | "ask">("chat");

  const isAdmin = user?.role === "admin";

  useEffect(() => {
    if (!isAdmin && adminOpen) {
      setAdminOpen(false);
    }
  }, [isAdmin, adminOpen]);

  function openAdminConsole(initialTab: "control" | "create" | "manage" = "control") {
    if (!isAdmin) return;
    setAdminInitialTab(initialTab);
    setAdminOpen(true);
  }

  // Jump center column back to Live automatically when an evidence chip or over bar highlights a ball
  const effectiveCenter = highlightedSeq !== null || selectedOver !== null ? "live" : desktopCenter;

  return (
    <div className="flex h-dvh flex-col overflow-hidden bg-bg-canvas text-text-primary">
      <div className="sr-only" aria-live="polite">
        {announcement}
      </div>
      <div className="sr-only" aria-live="assertive">
        {wicketAnnouncement}
      </div>

      <ScoreboardHeader
        onOpenAuth={() => setAuthOpen(true)}
        onOpenAdmin={() => openAdminConsole("control")}
      />

      <main className="mx-auto min-h-0 w-full max-w-7xl flex-1 overflow-hidden px-3 py-2.5 sm:px-5 lg:py-3">
        {/* Mobile & Tablet (< 1024px): 6 Distinct Viewport-Locked Screens */}
        <div className="flex h-full min-h-0 flex-col lg:hidden">
          {activeTab === "matches" && (
            <div className="kb-scroll min-h-0 flex-1 overflow-y-auto pr-0.5">
              <Suspense fallback={<PanelFallback />}>
                <MatchesHubView
                  onOpenAdmin={isAdmin ? (tab) => openAdminConsole(tab ?? "create") : undefined}
                />
              </Suspense>
            </div>
          )}

          {activeTab === "live" && (
            <div className="flex min-h-0 flex-1 flex-col gap-2">
              <HeroScoreStage compact />
              <div className="shrink-0">
                <TimelineStrip />
              </div>
              <div className="min-h-0 flex-1">
                <LiveFeedTab />
              </div>
            </div>
          )}

          {activeTab === "scorecard" && (
            <div className="flex min-h-0 flex-1 flex-col gap-2">
              <SlimScorePill />
              <div className="kb-scroll min-h-0 flex-1 overflow-y-auto pr-0.5">
                <ScorecardTab />
              </div>
            </div>
          )}

          {activeTab === "predict" && (
            <div className="flex min-h-0 flex-1 flex-col gap-2">
              <SlimScorePill />
              <div className="kb-scroll min-h-0 flex-1 overflow-y-auto pr-0.5">
                <Suspense fallback={<PanelFallback />}>
                  <PredictTab onRequireAuth={() => setAuthOpen(true)} />
                </Suspense>
              </div>
            </div>
          )}

          {activeTab === "chat" && (
            <div className="flex min-h-0 flex-1 flex-col gap-2">
              <SlimScorePill />
              <div className="min-h-0 flex-1">
                <Suspense fallback={<PanelFallback />}>
                  <ChatTab onRequireAuth={() => setAuthOpen(true)} />
                </Suspense>
              </div>
            </div>
          )}

          {activeTab === "ask" && (
            <div className="flex min-h-0 flex-1 flex-col gap-2">
              <SlimScorePill />
              <div className="min-h-0 flex-1">
                <Suspense fallback={<PanelFallback />}>
                  <AskTab />
                </Suspense>
              </div>
            </div>
          )}
        </div>

        {/* Desktop (>= 1024px): Matches Hub OR 3-Column Viewport-Locked Command Theatre */}
        <div className="hidden h-full min-h-0 lg:block">
          {activeTab === "matches" ? (
            <div className="kb-scroll h-full min-h-0 overflow-y-auto pr-1">
              <Suspense fallback={<PanelFallback />}>
                <MatchesHubView
                  onOpenAdmin={isAdmin ? (tab) => openAdminConsole(tab ?? "create") : undefined}
                />
              </Suspense>
            </div>
          ) : (
            <div className="grid h-full min-h-0 grid-cols-[315px_minmax(0,1fr)_345px] gap-4 xl:grid-cols-[335px_minmax(420px,1fr)_365px]">
              {/* Left Column: Manhattan Telemetry + Consolidated Prediction Arena */}
              <aside
                className="kb-scroll h-full min-h-0 space-y-3 overflow-y-auto pr-1"
                aria-label="Telemetry and prediction arena"
              >
                <TimelineStrip />
                <Suspense fallback={<PanelFallback />}>
                  <PredictTab onRequireAuth={() => setAuthOpen(true)} />
                </Suspense>
              </aside>

              {/* Center Column: Hero Broadcast Score Stage + Segmented Commentary / Scorecard / Stats */}
              <section
                className="flex h-full min-h-0 flex-col gap-2.5"
                aria-label="Match commentary and scorecard"
              >
                <HeroScoreStage />

                <div className="grid shrink-0 grid-cols-3 gap-1 rounded-xl border border-border-hairline bg-bg-surface p-1">
                  {(
                    [
                      { id: "live", label: "Live Commentary" },
                      { id: "scorecard", label: "Full Scorecard" },
                      { id: "stats", label: "Match Stats" },
                    ] as const
                  ).map((item) => (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => {
                        if (item.id !== "live") matchActions.clearHighlight();
                        setDesktopCenter(item.id);
                      }}
                      className={`min-h-8 rounded-lg text-xs font-semibold transition focus-visible:outline-2 focus-visible:outline-accent-four ${
                        effectiveCenter === item.id
                          ? "bg-accent-four text-[#041824]"
                          : "text-text-secondary hover:text-text-primary"
                      }`}
                    >
                      {item.label}
                    </button>
                  ))}
                </div>

                <div className="flex min-h-0 flex-1 flex-col">
                  {effectiveCenter === "live" ? (
                    <LiveFeedTab />
                  ) : effectiveCenter === "scorecard" ? (
                    <div className="kb-scroll min-h-0 flex-1 overflow-y-auto pr-1">
                      <ScorecardTab />
                    </div>
                  ) : (
                    <div className="kb-scroll min-h-0 flex-1 overflow-y-auto pr-1">
                      <MatchStatsTab />
                    </div>
                  )}
                </div>
              </section>

              {/* Right Column: Segmented Fan Chat / Ask the Match AI */}
              <aside
                className="flex h-full min-h-0 flex-col gap-2.5"
                aria-label="Fan chat and Ask AI"
              >
                <div className="grid shrink-0 grid-cols-2 gap-1 rounded-xl border border-border-hairline bg-bg-surface p-1">
                  {(
                    [
                      { id: "chat", label: "Fan Chat" },
                      { id: "ask", label: "Ask the Match AI" },
                    ] as const
                  ).map((item) => (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => setDesktopRight(item.id)}
                      className={`min-h-9 rounded-lg text-xs font-semibold transition focus-visible:outline-2 focus-visible:outline-accent-four ${
                        desktopRight === item.id
                          ? "bg-accent-four text-[#041824]"
                          : "text-text-secondary hover:text-text-primary"
                      }`}
                    >
                      {item.label}
                    </button>
                  ))}
                </div>

                <div className="min-h-0 flex-1">
                  <Suspense fallback={<PanelFallback />}>
                    {desktopRight === "chat" ? (
                      <ChatTab onRequireAuth={() => setAuthOpen(true)} />
                    ) : (
                      <AskTab />
                    )}
                  </Suspense>
                </div>
              </aside>
            </div>
          )}
        </div>
      </main>

      {/* Mobile In-Flow Bottom Navigation Bar (Never position: fixed) */}
      <nav
        aria-label="Primary match sections"
        className="grid shrink-0 grid-cols-6 gap-1 border-t border-border-hairline kb-glass px-1.5 pt-1.5 pb-[max(6px,env(safe-area-inset-bottom))] lg:hidden"
      >
        {TABS.map(({ id, label, Icon }) => {
          const active = activeTab === id;
          return (
            <button
              key={id}
              type="button"
              onClick={() => matchActions.setTab(id)}
              aria-current={active ? "page" : undefined}
              className={`flex min-h-11 flex-col items-center justify-center gap-0.5 rounded-xl px-0.5 text-[10px] font-semibold tracking-tight whitespace-nowrap transition focus-visible:outline-2 focus-visible:outline-accent-four ${
                active
                  ? "bg-accent-four/18 text-accent-four"
                  : "text-text-secondary hover:text-text-primary"
              }`}
            >
              <Icon size={17} strokeWidth={1.75} aria-hidden="true" />
              <span>{label}</span>
            </button>
          );
        })}
      </nav>

      {isAdmin && adminOpen && (
        <Suspense fallback={null}>
          <AdminConsoleModal
            initialTab={adminInitialTab}
            onClose={() => setAdminOpen(false)}
          />
        </Suspense>
      )}

      {authOpen && (
        <Suspense fallback={null}>
          <AuthModal onClose={() => setAuthOpen(false)} />
        </Suspense>
      )}
    </div>
  );
}
