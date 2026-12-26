import { lazy, Suspense, useEffect, useState } from "react";
import { ClipboardList, MessageSquare, Radio, Sparkles, Target } from "lucide-react";
import { LiveFeedTab, QuickPredictStrip, TimelineStrip } from "./components/LiveAndScorecard.tsx";
import { ScoreboardHeader } from "./components/ScoreboardHeader.tsx";
import { matchActions, useMatchSelector } from "./store/matchStore.ts";

const ScorecardTab = lazy(() => import("./components/ScorecardTab.tsx"));
const PredictTab = lazy(() =>
  import("./components/InteractivePanels.tsx").then((m) => ({ default: m.PredictTab }))
);
const ChatTab = lazy(() =>
  import("./components/InteractivePanels.tsx").then((m) => ({ default: m.ChatTab }))
);
const AskTab = lazy(() =>
  import("./components/InteractivePanels.tsx").then((m) => ({ default: m.AskTab }))
);
const AuthModal = lazy(() => import("./components/AuthModal.tsx"));

const TABS = [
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
  const announcement = useMatchSelector((s) => s.announcement);
  const wicketAnnouncement = useMatchSelector((s) => s.wicketAnnouncement);
  const highlightedSeq = useMatchSelector((s) => s.highlightedSeq);
  const selectedOver = useMatchSelector((s) => s.selectedOver);

  const [authOpen, setAuthOpen] = useState(false);
  const [scrolledBack, setScrolledBack] = useState(false);
  const [desktopCenter, setDesktopCenter] = useState<"live" | "scorecard">("live");
  const [desktopRight, setDesktopRight] = useState<"chat" | "ask">("chat");

  useEffect(() => {
    const onScroll = () => {
      const next = window.scrollY > 280;
      setScrolledBack((prev) => (prev === next ? prev : next));
    };
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);

  // Jump center column back to Live automatically when an evidence chip or over bar highlights a ball
  const effectiveCenter = highlightedSeq !== null || selectedOver !== null ? "live" : desktopCenter;

  return (
    <div className="min-h-screen bg-bg-canvas pb-24 text-text-primary lg:flex lg:h-dvh lg:flex-col lg:overflow-hidden lg:pb-0">
      <div className="sr-only" aria-live="polite">
        {announcement}
      </div>
      <div className="sr-only" aria-live="assertive">
        {wicketAnnouncement}
      </div>

      <ScoreboardHeader
        onOpenAuth={() => setAuthOpen(true)}
        showJumpLive={scrolledBack || highlightedSeq !== null || selectedOver !== null}
        onJumpLive={() => {
          matchActions.clearHighlight();
          setScrolledBack(false);
          setDesktopCenter("live");
          window.scrollTo({ top: 0, behavior: "smooth" });
        }}
      />

      <main className="mx-auto w-full max-w-7xl px-3 pt-3 sm:px-5 lg:min-h-0 lg:flex-1 lg:overflow-hidden lg:pb-4">
        {/* Mobile & Tablet (< 1024px) */}
        <div className="space-y-3 lg:hidden">
          <TimelineStrip />
          <QuickPredictStrip onRequireAuth={() => setAuthOpen(true)} />
          <Suspense fallback={<PanelFallback />}>
            {activeTab === "live" && <LiveFeedTab onScrollStateChange={setScrolledBack} />}
            {activeTab === "scorecard" && <ScorecardTab />}
            {activeTab === "predict" && <PredictTab onRequireAuth={() => setAuthOpen(true)} />}
            {activeTab === "chat" && <ChatTab onRequireAuth={() => setAuthOpen(true)} />}
            {activeTab === "ask" && <AskTab />}
          </Suspense>
        </div>

        {/* Desktop 3-Column Viewport-Locked Command Centre (>= 1024px) */}
        <div className="hidden lg:grid lg:h-full lg:grid-cols-[320px_minmax(0,1fr)_350px] lg:gap-4 xl:grid-cols-[340px_minmax(420px,1fr)_370px]">
          {/* Left Column: Telemetry + Zero-Tab Predict + Leaderboard */}
          <aside className="kb-scroll space-y-3 lg:h-full lg:overflow-y-auto lg:pr-1" aria-label="Telemetry and prediction arena">
            <TimelineStrip />
            <QuickPredictStrip onRequireAuth={() => setAuthOpen(true)} />
            <Suspense fallback={<PanelFallback />}>
              <PredictTab onRequireAuth={() => setAuthOpen(true)} />
            </Suspense>
          </aside>

          {/* Center Column: Segmented Live Commentary / Scorecard */}
          <section className="lg:flex lg:h-full lg:min-h-0 lg:flex-col lg:gap-3" aria-label="Match commentary and scorecard">
            <div className="grid shrink-0 grid-cols-2 gap-1 rounded-xl border border-border-hairline bg-bg-surface p-1">
              {(
                [
                  { id: "live", label: "Live Commentary" },
                  { id: "scorecard", label: "Full Scorecard" },
                ] as const
              ).map((item) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => {
                    if (item.id === "scorecard") matchActions.clearHighlight();
                    setDesktopCenter(item.id);
                  }}
                  className={`min-h-9 rounded-lg text-xs font-semibold transition focus-visible:outline-2 focus-visible:outline-accent-four ${
                    effectiveCenter === item.id
                      ? "bg-accent-four text-[#041824]"
                      : "text-text-secondary hover:text-text-primary"
                  }`}
                >
                  {item.label}
                </button>
              ))}
            </div>

            <div className="kb-scroll lg:min-h-0 lg:flex-1 lg:overflow-y-auto lg:pr-1">
              {effectiveCenter === "live" ? (
                <LiveFeedTab onScrollStateChange={setScrolledBack} />
              ) : (
                <Suspense fallback={<PanelFallback />}>
                  <ScorecardTab />
                </Suspense>
              )}
            </div>
          </section>

          {/* Right Column: Segmented Fan Chat / Ask the Match AI */}
          <aside className="lg:flex lg:h-full lg:min-h-0 lg:flex-col lg:gap-3" aria-label="Fan chat and Ask AI">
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

            <div className="lg:min-h-0 lg:flex-1">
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
      </main>

      {/* Mobile Floating Frosted Glass Bottom Dock */}
      <nav
        aria-label="Primary match sections"
        className="fixed inset-x-3 z-30 mx-auto grid max-w-md grid-cols-5 gap-1 rounded-2xl border kb-glass p-1.5 shadow-2xl lg:hidden"
        style={{ bottom: "max(12px, env(safe-area-inset-bottom))" }}
      >
        {TABS.map(({ id, label, Icon }) => {
          const active = activeTab === id;
          return (
            <button
              key={id}
              type="button"
              onClick={() => matchActions.setTab(id)}
              aria-current={active ? "page" : undefined}
              className={`flex min-h-11 flex-col items-center justify-center gap-0.5 rounded-xl px-1 text-[10px] font-semibold transition focus-visible:outline-2 focus-visible:outline-accent-four ${
                active
                  ? "bg-accent-four/18 text-accent-four"
                  : "text-text-secondary hover:text-text-primary"
              }`}
            >
              <Icon size={18} strokeWidth={1.75} aria-hidden="true" />
              <span>{label}</span>
            </button>
          );
        })}
      </nav>

      {authOpen && (
        <Suspense fallback={null}>
          <AuthModal onClose={() => setAuthOpen(false)} />
        </Suspense>
      )}
    </div>
  );
}
