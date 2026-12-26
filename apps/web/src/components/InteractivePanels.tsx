import { useState, type FormEvent } from "react";
import type { AskResponse, PredictionBucket } from "@krikbuzz/shared";
import { matchActions, useMatchStore } from "../store/matchStore.ts";

const BUCKETS: Array<{ value: PredictionBucket; label: string; hint: string }> = [
  { value: "0-5", label: "0–5", hint: "Tight over" },
  { value: "6-10", label: "6–10", hint: "Balanced" },
  { value: "11+", label: "11+", hint: "Big over" },
];

export function PredictTab({ onRequireAuth }: { onRequireAuth: () => void }) {
  const { scorecard, myPredictions, leaderboard, user, isOnline } = useMatchStore();
  const [submitting, setSubmitting] = useState<PredictionBucket | null>(null);
  const [error, setError] = useState<string | null>(null);

  const target = scorecard.activePredictionWindow;
  const existingPick = target
    ? myPredictions.find((p) => p.innings === target.innings && p.over === target.over)
    : null;

  async function pick(bucket: PredictionBucket) {
    if (!target) return;
    if (!user) {
      onRequireAuth();
      return;
    }
    setError(null);
    setSubmitting(bucket);
    try {
      await matchActions.submitPrediction(target.innings, target.over, bucket);
    } catch (err: unknown) {
      setError((err as Error).message);
    } finally {
      setSubmitting(null);
    }
  }

  return (
    <div className="space-y-4">
      <section className="rounded-2xl border border-white/10 bg-[#131822] p-4">
        <div className="flex items-center justify-between">
          <h3 className="text-sm font-bold text-white">
            {target ? `Predict Innings ${target.innings} · Over ${target.over}` : "Over Predictions Closed"}
          </h3>
          <span className="text-[11px] text-slate-400">10 exact · 3 adjacent</span>
        </div>

        {target ? (
          <>
            <p className="mt-1 text-xs text-slate-300">
              {existingPick
                ? `Locked in ${existingPick.bucket} for Over ${target.over}. Points settle when the over finishes.`
                : "How many total runs (including extras) will be scored in this over?"}
            </p>
            <div className="mt-3 grid grid-cols-3 gap-2">
              {BUCKETS.map((b) => {
                const selected = existingPick?.bucket === b.value;
                return (
                  <button
                    key={b.value}
                    type="button"
                    disabled={!!existingPick || submitting !== null || !isOnline}
                    onClick={() => void pick(b.value)}
                    className={`min-h-14 rounded-xl border px-2 py-2 text-center transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#38BDF8] ${
                      selected
                        ? "border-[#22C55E] bg-[#22C55E]/20 text-white"
                        : "border-white/10 bg-[#0A0D12] text-white hover:border-[#38BDF8]/50 disabled:opacity-50"
                    }`}
                  >
                    <div className="text-base font-bold tabular-nums">{b.label}</div>
                    <div className="text-[11px] text-slate-400">{selected ? "Picked ✓" : b.hint}</div>
                  </button>
                );
              })}
            </div>
          </>
        ) : (
          <p className="mt-1 text-xs text-slate-400">All overs in this match are complete or underway. Next match starts soon.</p>
        )}

        {error && (
          <p role="alert" className="mt-2 rounded-lg bg-[#F43F5E]/15 px-3 py-1.5 text-xs text-[#FDA4AF]">
            {error}
          </p>
        )}
      </section>

      {myPredictions.length > 0 && (
        <section className="rounded-2xl border border-white/10 bg-[#131822] p-3.5">
          <h4 className="text-xs font-bold uppercase tracking-wider text-slate-400">Your Picks</h4>
          <div className="mt-2 space-y-1.5 text-xs tabular-nums">
            {myPredictions.map((p) => (
              <div key={p.id} className="flex items-center justify-between rounded-lg bg-[#0A0D12] px-3 py-2">
                <span className="text-slate-200">
                  I{p.innings} Ov {p.over} · Picked <strong>{p.bucket}</strong>
                </span>
                {p.scoredAt ? (
                  <span className={p.pointsAwarded === 10 ? "font-bold text-[#22C55E]" : "font-semibold text-[#F59E0B]"}>
                    {p.actualRuns} runs · +{p.pointsAwarded} pts
                  </span>
                ) : (
                  <span className="text-slate-400">Pending</span>
                )}
              </div>
            ))}
          </div>
        </section>
      )}

      <section className="rounded-2xl border border-white/10 bg-[#131822] p-3.5">
        <h4 className="text-xs font-bold uppercase tracking-wider text-[#F59E0B]">Live Leaderboard</h4>
        {leaderboard.length === 0 ? (
          <p className="mt-2 text-xs text-slate-400">No settled predictions yet in this match.</p>
        ) : (
          <div className="mt-2 space-y-1.5 text-xs tabular-nums">
            {leaderboard.map((row) => (
              <div key={row.userId} className="flex items-center justify-between rounded-lg bg-[#0A0D12] px-3 py-2">
                <div className="flex items-center gap-2.5">
                  <span className="w-5 font-bold text-[#F59E0B]">#{row.rank}</span>
                  <span className="font-medium text-white">{row.name}</span>
                </div>
                <div className="text-slate-300">
                  <strong className="text-white">{row.points} pts</strong> · {row.exactHits} exact
                </div>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}

export function ChatTab({ onRequireAuth }: { onRequireAuth: () => void }) {
  const { chatMessages, user, isOnline } = useMatchStore();
  const [text, setText] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [sending, setSending] = useState(false);

  async function handleSend(e: FormEvent) {
    e.preventDefault();
    if (!user) {
      onRequireAuth();
      return;
    }
    const trimmed = text.trim();
    if (!trimmed) return;
    setError(null);
    setSending(true);
    try {
      await matchActions.sendChat(trimmed);
      setText("");
    } catch (err: unknown) {
      setError((err as Error).message);
    } finally {
      setSending(false);
    }
  }

  return (
    <div className="flex flex-col rounded-2xl border border-white/10 bg-[#131822] p-3.5">
      <div className="flex items-center justify-between border-b border-white/10 pb-2">
        <h3 className="text-sm font-bold text-white">Moderated Fan Chat</h3>
        <span className="text-[11px] text-slate-400">5 msgs / 10s</span>
      </div>

      <div className="mt-2.5 max-h-72 min-h-40 space-y-2 overflow-y-auto pr-1">
        {chatMessages.length === 0 ? (
          <p className="py-8 text-center text-xs text-slate-400">Say hello to start the match thread!</p>
        ) : (
          chatMessages.map((m) => (
            <div key={m.id} className="rounded-xl bg-[#0A0D12] px-3 py-2 text-xs">
              <div className="flex items-center justify-between text-[11px] text-slate-400">
                <strong className="text-[#38BDF8]">{m.userName}</strong>
                <span className="tabular-nums">{new Date(m.createdAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}</span>
              </div>
              <p className="mt-0.5 break-words text-slate-100">{m.text}</p>
            </div>
          ))
        )}
      </div>

      {error && (
        <p role="alert" className="mt-2 rounded-lg bg-[#F43F5E]/15 px-3 py-1.5 text-xs text-[#FDA4AF]">
          {error}
        </p>
      )}

      <form onSubmit={handleSend} className="mt-3 flex gap-2">
        <input
          type="text"
          value={text}
          onChange={(e) => setText(e.target.value)}
          maxLength={500}
          disabled={!isOnline || sending}
          placeholder={user ? "Cheer the shot..." : "Sign in to chat"}
          aria-label="Fan chat message"
          className="min-h-11 flex-1 rounded-xl border border-white/10 bg-[#0A0D12] px-3 text-sm text-white focus:border-[#38BDF8] focus:outline-none disabled:opacity-50"
        />
        <button
          type="submit"
          disabled={!isOnline || sending}
          className="min-h-11 rounded-xl bg-[#38BDF8] px-4 text-sm font-semibold text-[#082F49] hover:bg-[#7DD3FC] disabled:opacity-50"
        >
          Send
        </button>
      </form>
    </div>
  );
}

const SUGGESTIONS = [
  "Who is the top scorer so far?",
  "Who is the best bowler?",
  "What is the highest over?",
  "What is the current run rate?",
];

export function AskTab() {
  const { isOnline } = useMatchStore();
  const [question, setQuestion] = useState("");
  const [loading, setLoading] = useState(false);
  const [readAloud, setReadAloud] = useState(false);
  const [listening, setListening] = useState(false);
  const [voiceError, setVoiceError] = useState<string | null>(null);
  const [history, setHistory] = useState<Array<{ q: string; res: AskResponse }>>([]);

  async function submitQuestion(qText: string) {
    const trimmed = qText.trim();
    if (!trimmed) return;
    setLoading(true);
    setVoiceError(null);
    try {
      const res = await matchActions.askMatch(trimmed);
      setHistory((prev) => [{ q: trimmed, res }, ...prev]);
      setQuestion("");
      if (readAloud && "speechSynthesis" in window) {
        window.speechSynthesis.cancel();
        window.speechSynthesis.speak(new SpeechSynthesisUtterance(res.answer));
      }
    } catch {
      setVoiceError("Could not reach Ask the Match right now.");
    } finally {
      setLoading(false);
    }
  }

  function startVoiceInput() {
    setVoiceError(null);
    const w = window as unknown as {
      SpeechRecognition?: new () => {
        lang: string;
        interimResults: boolean;
        onresult: (e: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void;
        onerror: () => void;
        onend: () => void;
        start: () => void;
      };
      webkitSpeechRecognition?: new () => {
        lang: string;
        interimResults: boolean;
        onresult: (e: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void;
        onerror: () => void;
        onend: () => void;
        start: () => void;
      };
    };
    const Rec = w.SpeechRecognition || w.webkitSpeechRecognition;
    if (!Rec) {
      setVoiceError("Voice input is unavailable in this browser. Please type your question.");
      return;
    }
    const rec = new Rec();
    rec.lang = "en-IN";
    rec.interimResults = true;
    setListening(true);
    rec.onresult = (e) => {
      const transcript = e.results[0]?.[0]?.transcript ?? "";
      setQuestion(transcript);
    };
    rec.onerror = () => {
      setListening(false);
      setVoiceError("Microphone unavailable or permission denied.");
    };
    rec.onend = () => setListening(false);
    rec.start();
  }

  return (
    <div className="space-y-3 rounded-2xl border border-white/10 bg-[#131822] p-3.5">
      <div className="flex items-center justify-between">
        <div>
          <h3 className="text-sm font-bold text-white">Ask the Match</h3>
          <p className="text-[11px] text-slate-400">Grounded strictly in live database facts</p>
        </div>
        <button
          type="button"
          onClick={() => setReadAloud((v) => !v)}
          className={`min-h-9 rounded-full border px-2.5 text-xs ${
            readAloud ? "border-[#38BDF8] bg-[#38BDF8]/15 text-[#7DD3FC]" : "border-white/10 text-slate-300"
          }`}
        >
          {readAloud ? "🔊 TTS On" : "🔈 TTS Off"}
        </button>
      </div>

      <div className="flex flex-wrap gap-1.5">
        {SUGGESTIONS.map((s) => (
          <button
            key={s}
            type="button"
            disabled={!isOnline || loading}
            onClick={() => void submitQuestion(s)}
            className="rounded-full border border-white/10 bg-[#0A0D12] px-2.5 py-1 text-[11px] text-slate-300 hover:border-[#38BDF8]/50 hover:text-white"
          >
            {s}
          </button>
        ))}
      </div>

      <form
        onSubmit={(e: FormEvent) => {
          e.preventDefault();
          void submitQuestion(question);
        }}
        className="flex gap-2"
      >
        <input
          type="text"
          value={question}
          onChange={(e) => setQuestion(e.target.value)}
          disabled={!isOnline || loading}
          placeholder="Ask about scorers, bowlers, overs..."
          aria-label="Ask the match question"
          className="min-h-11 flex-1 rounded-xl border border-white/10 bg-[#0A0D12] px-3 text-sm text-white focus:border-[#38BDF8] focus:outline-none disabled:opacity-50"
        />
        <button
          type="button"
          onClick={startVoiceInput}
          disabled={!isOnline || loading}
          aria-label="Voice question"
          className={`min-h-11 min-w-11 rounded-xl border px-3 text-sm ${
            listening
              ? "border-[#EF4444] bg-[#EF4444]/20 text-[#FCA5A5] animate-pulse"
              : "border-white/10 bg-[#0A0D12] text-slate-200 hover:bg-white/5"
          }`}
        >
          🎙
        </button>
        <button
          type="submit"
          disabled={!isOnline || loading}
          className="min-h-11 rounded-xl bg-[#22C55E] px-4 text-sm font-semibold text-[#052E16] hover:bg-[#16A34A] disabled:opacity-50"
        >
          {loading ? "..." : "Ask"}
        </button>
      </form>

      {voiceError && <p className="text-xs text-[#FCD34D]">{voiceError}</p>}

      <div className="space-y-2.5">
        {history.map((item, idx) => (
          <div key={idx} className="rounded-xl border border-white/10 bg-[#0A0D12] p-3 text-xs">
            <div className="font-medium text-slate-400">Q: {item.q}</div>
            <p className={`mt-1 text-sm ${item.res.refused ? "text-[#FCD34D]" : "text-white"}`}>{item.res.answer}</p>
            {item.res.evidence.length > 0 && (
              <div className="mt-2 flex flex-wrap gap-1.5">
                {item.res.evidence.map((ev, i) => (
                  <button
                    key={i}
                    type="button"
                    onClick={() => matchActions.jumpToSeq(ev.seq)}
                    className="rounded-full border border-[#38BDF8]/40 bg-[#38BDF8]/10 px-2.5 py-1 text-[11px] font-medium text-[#7DD3FC] hover:bg-[#38BDF8]/20"
                  >
                    🔎 {ev.label} (#{ev.seq})
                  </button>
                ))}
              </div>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}
