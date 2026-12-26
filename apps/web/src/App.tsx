import { useState } from "react";
import { AuthModal } from "./components/AuthModal.tsx";
import { AskTab, ChatTab, PredictTab } from "./components/InteractivePanels.tsx";
import { LiveFeedTab, ScorecardTab, TimelineStrip } from "./components/LiveAndScorecard.tsx";
import { ScoreboardHeader } from "./components/ScoreboardHeader.tsx";
import { matchActions, useMatchStore } from "./store/matchStore.ts";

const TABS = [
  { id: "live", label: "Live" },
  { id: "scorecard", label: "Scorecard" },
  { id: "predict", label: "Predict" },
  { id: "chat", label: "Chat" },
  { id: "ask", label: "Ask AI" },
] as const;

export function App() {
  const { activeTab, announcement, wicketAnnouncement, highlightedSeq } = useMatchStore();
  const [authOpen, setAuthOpen] = useState(false);
  const [scrolledBack, setScrolledBack] = useState(false);
  const [desktopSide, setDesktopSide] = useState<"predict" | "chat" | "ask">("predict");

  return (
    <div className="min-h-screen bg-[#0A0D12] pb-20 text-[#F3F6FA] lg:pb-6">
      {/* Screen-reader live regions */}
      <div className="sr-only" aria-live="polite">
        {announcement}
      </div>
      <div className="sr-only" aria-live="assertive">
        {wicketAnnouncement}
      </div>

      <ScoreboardHeader
        onOpenAuth={() => setAuthOpen(true)}
        showJumpLive={scrolledBack || highlightedSeq !== null}
        onJumpLive={() => {
          matchActions.clearHighlight();
          setScrolledBack(false);
          window.scrollTo({ top: 0, behavior: "smooth" });
        }}
      />

      <main className="mx-auto max-w-7xl px-3 pt-3 sm:px-5">
        <TimelineStrip />

        {/* Desktop 3-column Command Centre (lg+) */}
        <div className="mt-3 hidden gap-4 lg:grid lg:grid-cols-12">
          <section className="col-span-4 space-y-3" aria-label="Scorecard">
            <ScorecardTab />
          </section>
          <section className="col-span-4 space-y-3" aria-label="Live ball by ball">
            <LiveFeedTab onScrollStateChange={setScrolledBack} />
          </section>
          <section className="col-span-4 space-y-3" aria-label="Interactive fan hub">
            <div className="grid grid-cols-3 gap-1 rounded-xl border border-white/10 bg-[#131822] p-1">
              {(["predict", "chat", "ask"] as const).map((tab) => (
                <button
                  key={tab}
                  type="button"
                  onClick={() => setDesktopSide(tab)}
                  className={`min-h-10 rounded-lg text-xs font-semibold capitalize transition ${
                    desktopSide === tab ? "bg-[#38BDF8] text-[#082F49]" : "text-slate-300 hover:text-white"
                  }`}
                >
                  {tab === "ask" ? "Ask AI" : tab}
                </button>
              ))}
            </div>
            {desktopSide === "predict" && <PredictTab onRequireAuth={() => setAuthOpen(true)} />}
            {desktopSide === "chat" && <ChatTab onRequireAuth={() => setAuthOpen(true)} />}
            {desktopSide === "ask" && <AskTab />}
          </section>
        </div>

        {/* Mobile / Tablet single active tab view (< lg) */}
        <div className="mt-3 lg:hidden">
          {activeTab === "live" && <LiveFeedTab onScrollStateChange={setScrolledBack} />}
          {activeTab === "scorecard" && <ScorecardTab />}
          {activeTab === "predict" && <PredictTab onRequireAuth={() => setAuthOpen(true)} />}
          {activeTab === "chat" && <ChatTab onRequireAuth={() => setAuthOpen(true)} />}
          {activeTab === "ask" && <AskTab />}
        </div>
      </main>

      {/* Mobile Bottom Navigation */}
      <nav
        aria-label="Primary match sections"
        className="fixed inset-x-0 bottom-0 z-30 grid grid-cols-5 border-t border-white/10 bg-[#0A0D12]/95 px-1 py-1 backdrop-blur-md lg:hidden"
      >
        {TABS.map((t) => {
          const active = activeTab === t.id;
          return (
            <button
              key={t.id}
              type="button"
              onClick={() => matchActions.setTab(t.id)}
              aria-current={active ? "page" : undefined}
              className={`min-h-11 rounded-lg px-1 text-xs font-semibold transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#38BDF8] ${
                active ? "bg-[#38BDF8]/15 text-[#38BDF8]" : "text-slate-400 hover:text-white"
              }`}
            >
              {t.label}
            </button>
          );
        })}
      </nav>

      {authOpen && <AuthModal onClose={() => setAuthOpen(false)} />}
    </div>
  );
}
