import { memo, useEffect, useRef, useState, type FormEvent } from "react";
import type { AskResponse, ChatMessagePayload, PredictionBucket } from "@krikbuzz/shared";
import {
  ArrowUpRight,
  Check,
  CheckCircle2,
  Clock,
  Info,
  Lock,
  Mic,
  Send,
  ShieldAlert,
  Trophy,
  Volume2,
  VolumeX,
} from "lucide-react";
import { matchActions, useMatchSelector } from "../store/matchStore.ts";
import { TrophyCrownIcon, VoiceWaveIcon } from "./icons/CricketIcons.tsx";

const BUCKETS: Array<{ value: PredictionBucket; label: string; hint: string }> = [
  { value: "0-5", label: "0-5", hint: "Tight over" },
  { value: "6-10", label: "6-10", hint: "Balanced" },
  { value: "11+", label: "11+", hint: "Big over" },
];

export function PredictTab({ onRequireAuth }: { onRequireAuth: () => void }) {
  const scorecard = useMatchSelector((s) => s.scorecard);
  const myPredictions = useMatchSelector((s) => s.myPredictions);
  const leaderboard = useMatchSelector((s) => s.leaderboard);
  const user = useMatchSelector((s) => s.user);
  const isOnline = useMatchSelector((s) => s.isOnline);

  const [submitting, setSubmitting] = useState<PredictionBucket | null>(null);
  const [error, setError] = useState<string | null>(null);

  const target = scorecard.activePredictionWindow;
  const existingPick = target
    ? myPredictions.find((p) => p.innings === target.innings && p.over === target.over)
    : null;

  async function pick(bucket: PredictionBucket) {
    if (!target) return;
    navigator.vibrate?.(15);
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
      <section className="rounded-2xl border border-border-hairline bg-bg-surface p-4">
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-sm font-bold text-text-primary tabular-nums">
            {target ? `Predict Innings ${target.innings} · Over ${target.over}` : "Over Predictions Closed"}
          </h3>
          <span className="text-[11px] font-medium text-text-muted tabular-nums">10 exact · 3 adjacent</span>
        </div>

        {target ? (
          <>
            <p className="mt-1 text-xs text-text-secondary">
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
                    className={`min-h-14 rounded-xl border px-2 py-2 text-center transition active:scale-[0.98] focus-visible:outline-2 focus-visible:outline-accent-four ${
                      selected
                        ? "border-accent-six bg-accent-six/20 text-text-primary"
                        : "border-border-hairline bg-bg-elevated text-text-primary hover:border-accent-four/60 disabled:opacity-55"
                    }`}
                  >
                    <div className="font-mono text-base font-bold tabular-nums">{b.label}</div>
                    <div className="mt-0.5 flex items-center justify-center gap-1 text-[11px] text-text-secondary">
                      {selected ? (
                        <>
                          <Check size={12} strokeWidth={2.25} className="text-accent-six" aria-hidden="true" />
                          <span className="font-semibold text-accent-six">Picked</span>
                        </>
                      ) : existingPick ? (
                        <>
                          <Lock size={11} strokeWidth={1.75} aria-hidden="true" />
                          <span>Locked</span>
                        </>
                      ) : (
                        b.hint
                      )}
                    </div>
                  </button>
                );
              })}
            </div>
          </>
        ) : (
          <p className="mt-1 text-xs text-text-muted">
            All overs in this match are complete or underway. Next match starts soon.
          </p>
        )}

        {error && (
          <p role="alert" className="mt-2 rounded-lg bg-accent-live/15 px-3 py-1.5 text-xs text-accent-live">
            {error}
          </p>
        )}
      </section>

      <section className="rounded-2xl border border-border-hairline bg-bg-surface p-3.5">
        <h4 className="text-[11px] font-bold uppercase tracking-[0.08em] text-text-muted">Your Picks</h4>
        {myPredictions.length === 0 ? (
          <p className="mt-2 text-xs text-text-muted">No predictions submitted yet.</p>
        ) : (
          <div className="mt-2 space-y-1.5 text-xs tabular-nums">
            {myPredictions.map((p) => (
              <div
                key={p.id}
                className="flex items-center justify-between rounded-xl border border-border-hairline bg-bg-elevated px-3 py-2"
              >
                <span className="text-text-secondary">
                  I{p.innings} Ov {p.over} · Picked <strong className="text-text-primary">{p.bucket}</strong>
                </span>
                {p.scoredAt ? (
                  <span
                    className={
                      p.pointsAwarded === 10
                        ? "inline-flex items-center gap-1 font-bold text-accent-six"
                        : "font-semibold text-accent-warn"
                    }
                  >
                    {p.pointsAwarded === 10 && <TrophyCrownIcon size={13} className="text-accent-gold" />}
                    {p.actualRuns} runs · +{p.pointsAwarded} pts
                  </span>
                ) : (
                  <span className="text-text-muted">Pending</span>
                )}
              </div>
            ))}
          </div>
        )}
      </section>

      <section className="rounded-2xl border border-border-hairline bg-bg-surface p-3.5">
        <div className="flex items-center gap-1.5">
          <Trophy size={14} strokeWidth={1.75} className="text-accent-gold" aria-hidden="true" />
          <h4 className="text-[11px] font-bold uppercase tracking-[0.08em] text-accent-gold">Live Leaderboard</h4>
        </div>
        {leaderboard.length === 0 ? (
          <p className="mt-2 text-xs text-text-muted">No settled predictions yet in this match.</p>
        ) : (
          <div className="mt-2 space-y-1.5 text-xs tabular-nums">
            {leaderboard.map((row) => (
              <div
                key={row.userId}
                className="flex items-center justify-between rounded-xl border border-border-hairline bg-bg-elevated px-3 py-2"
              >
                <div className="flex items-center gap-2.5">
                  <span className="inline-flex w-6 items-center gap-1 font-mono font-bold text-accent-gold">
                    {row.rank === 1 ? <TrophyCrownIcon size={14} /> : `#${row.rank}`}
                  </span>
                  <span className="font-medium text-text-primary">{row.name}</span>
                </div>
                <div className="font-mono text-text-secondary">
                  <strong className="text-text-primary">{row.points} pts</strong> · {row.exactHits} exact
                </div>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}

const ChatRow = memo(function ChatRow({ message }: { message: ChatMessagePayload }) {
  return (
    <div className="kb-list-item rounded-xl border border-border-hairline bg-bg-elevated px-3 py-2 text-xs">
      <div className="flex items-center justify-between text-[11px] text-text-muted">
        <strong className="text-accent-four">{message.userName}</strong>
        <span className="font-mono tabular-nums">
          {new Date(message.createdAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}
        </span>
      </div>
      <p className="mt-0.5 break-words text-text-primary">{message.text}</p>
    </div>
  );
});

export function ChatTab({ onRequireAuth }: { onRequireAuth: () => void }) {
  const chatMessages = useMatchSelector((s) => s.chatMessages);
  const user = useMatchSelector((s) => s.user);
  const isOnline = useMatchSelector((s) => s.isOnline);

  const [text, setText] = useState("");
  const [modAlert, setModAlert] = useState<string | null>(null);
  const [cooldownSec, setCooldownSec] = useState(0);
  const [sending, setSending] = useState(false);
  const listRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const el = listRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [chatMessages.length]);

  useEffect(() => {
    if (cooldownSec <= 0) return;
    const id = window.setInterval(() => {
      setCooldownSec((c) => (c <= 1 ? 0 : c - 1));
    }, 1000);
    return () => clearInterval(id);
  }, [cooldownSec]);

  async function handleSend(e: FormEvent) {
    e.preventDefault();
    if (!user) {
      onRequireAuth();
      return;
    }
    const trimmed = text.trim();
    if (!trimmed || cooldownSec > 0) return;
    setModAlert(null);
    setSending(true);
    try {
      await matchActions.sendChat(trimmed);
      setText("");
    } catch (err: unknown) {
      const e2 = err as Error & { status?: number; retryAfterSec?: number };
      if (e2.status === 429) {
        setCooldownSec(Math.max(1, e2.retryAfterSec ?? 5));
      } else {
        setModAlert(e2.message);
      }
    } finally {
      setSending(false);
    }
  }

  return (
    <div className="flex h-full min-h-[340px] flex-col rounded-2xl border border-border-hairline bg-bg-surface p-3.5">
      <div className="flex shrink-0 items-center justify-between gap-2 border-b border-border-hairline pb-2">
        <h3 className="text-sm font-bold text-text-primary">Moderated Fan Chat</h3>
        <div className="flex items-center gap-2">
          {!user && (
            <button
              type="button"
              onClick={onRequireAuth}
              className="rounded-full border border-accent-four/50 bg-accent-four/15 px-2.5 py-0.5 text-[11px] font-semibold text-accent-four transition hover:bg-accent-four/25"
            >
              Sign in
            </button>
          )}
          <span className="font-mono text-[11px] text-text-muted tabular-nums">5 msgs / 10s</span>
        </div>
      </div>

      <div ref={listRef} className="kb-scroll mt-2.5 max-h-72 min-h-40 flex-1 space-y-2 overflow-y-auto pr-1 lg:max-h-none">
        {chatMessages.length === 0 ? (
          <p className="py-8 text-center text-xs text-text-muted">Say hello to start the match thread.</p>
        ) : (
          chatMessages.map((m) => <ChatRow key={m.id} message={m} />)
        )}
      </div>

      {cooldownSec > 0 && (
        <div
          role="status"
          className="mt-2 flex items-center gap-2 rounded-xl border border-accent-warn/40 bg-accent-warn/15 px-3 py-2 text-xs font-medium text-accent-warn tabular-nums"
        >
          <Clock size={14} strokeWidth={1.75} aria-hidden="true" />
          <span>Rate limit active. You can send again in {cooldownSec}s.</span>
        </div>
      )}

      {modAlert && (
        <div
          role="alert"
          className="mt-2 flex items-center gap-2 rounded-xl border border-accent-live/40 bg-accent-live/15 px-3 py-2 text-xs font-medium text-accent-live"
        >
          <ShieldAlert size={14} strokeWidth={1.75} className="shrink-0" aria-hidden="true" />
          <span>{modAlert}</span>
        </div>
      )}

      <form onSubmit={handleSend} className="mt-3 flex gap-2">
        <input
          type="text"
          value={text}
          onChange={(e) => setText(e.target.value)}
          maxLength={300}
          disabled={!isOnline || sending}
          placeholder={user ? "Cheer the shot..." : "Sign in to chat"}
          aria-label="Fan chat message"
          className="min-h-11 flex-1 rounded-xl border border-border-hairline bg-bg-canvas px-3 text-sm text-text-primary focus:border-accent-four focus:outline-none disabled:opacity-50"
        />
        <button
          type="submit"
          disabled={!isOnline || sending || cooldownSec > 0}
          aria-label="Send message"
          className="inline-flex min-h-11 items-center gap-1.5 rounded-xl bg-accent-four px-4 text-sm font-semibold text-[#041824] transition hover:opacity-90 disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-accent-four"
        >
          <Send size={15} strokeWidth={1.75} aria-hidden="true" />
          <span>Send</span>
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

interface SpeechRecLike {
  lang: string;
  interimResults: boolean;
  onresult: (e: {
    results: ArrayLike<{ isFinal?: boolean; 0?: { transcript?: string } }>;
  }) => void;
  onerror: () => void;
  onend: () => void;
  start: () => void;
}

export function AskTab() {
  const isOnline = useMatchSelector((s) => s.isOnline);
  const [question, setQuestion] = useState("");
  const [loading, setLoading] = useState(false);
  const [readAloud, setReadAloud] = useState(false);
  const [listening, setListening] = useState(false);
  const [voiceError, setVoiceError] = useState<string | null>(null);
  const [history, setHistory] = useState<Array<{ q: string; res: AskResponse }>>([]);

  const speechSupported =
    typeof window !== "undefined" &&
    Boolean(
      (window as unknown as { SpeechRecognition?: unknown; webkitSpeechRecognition?: unknown })
        .SpeechRecognition ||
        (window as unknown as { SpeechRecognition?: unknown; webkitSpeechRecognition?: unknown })
          .webkitSpeechRecognition
    );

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
    } catch (err: unknown) {
      setVoiceError((err as Error).message || "Could not reach Ask the Match right now.");
    } finally {
      setLoading(false);
    }
  }

  function startVoiceInput() {
    setVoiceError(null);
    const w = window as unknown as {
      SpeechRecognition?: new () => SpeechRecLike;
      webkitSpeechRecognition?: new () => SpeechRecLike;
    };
    const Rec = w.SpeechRecognition || w.webkitSpeechRecognition;
    if (!Rec) {
      setVoiceError("Voice input is unavailable in this browser. Please type your question.");
      return;
    }
    const rec = new Rec();
    rec.lang = "en-IN";
    rec.interimResults = true;
    let latestTranscript = "";
    let autoSubmitted = false;

    setListening(true);
    rec.onresult = (e) => {
      const last = e.results[e.results.length - 1];
      const transcript = last?.[0]?.transcript ?? "";
      latestTranscript = transcript;
      setQuestion(transcript);
      if (last?.isFinal && transcript.trim() && !autoSubmitted) {
        autoSubmitted = true;
        void submitQuestion(transcript);
      }
    };
    rec.onerror = () => {
      setListening(false);
      setVoiceError("Microphone unavailable or permission denied.");
    };
    rec.onend = () => {
      setListening(false);
      if (!autoSubmitted && latestTranscript.trim()) {
        autoSubmitted = true;
        void submitQuestion(latestTranscript);
      }
    };
    rec.start();
  }

  return (
    <div className="flex h-full min-h-[340px] flex-col space-y-3 rounded-2xl border border-border-hairline bg-bg-surface p-3.5">
      <div className="flex shrink-0 items-center justify-between gap-2">
        <div>
          <h3 className="text-sm font-bold text-text-primary">Ask the Match</h3>
          <p className="text-[11px] text-text-muted">Grounded strictly in live database facts</p>
        </div>
        <button
          type="button"
          onClick={() => setReadAloud((v) => !v)}
          aria-label={readAloud ? "Disable read answer aloud" : "Enable read answer aloud"}
          className={`inline-flex min-h-9 items-center gap-1.5 rounded-full border px-2.5 text-xs font-medium transition ${
            readAloud
              ? "border-accent-four bg-accent-four/15 text-accent-four"
              : "border-border-hairline bg-bg-elevated text-text-secondary"
          }`}
        >
          {readAloud ? (
            <Volume2 size={15} strokeWidth={1.75} aria-hidden="true" />
          ) : (
            <VolumeX size={15} strokeWidth={1.75} aria-hidden="true" />
          )}
          <span>{readAloud ? "TTS On" : "TTS Off"}</span>
        </button>
      </div>

      <div className="flex flex-wrap gap-1.5">
        {SUGGESTIONS.map((s) => (
          <button
            key={s}
            type="button"
            disabled={!isOnline || loading}
            onClick={() => void submitQuestion(s)}
            className="rounded-full border border-border-hairline bg-bg-elevated px-2.5 py-1 text-[11px] text-text-secondary transition hover:border-accent-four/60 hover:text-text-primary disabled:opacity-50"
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
          placeholder="Ask stats, bowler, score..."
          aria-label="Ask the match question"
          className="min-h-11 flex-1 rounded-xl border border-border-hairline bg-bg-canvas px-3 text-sm text-text-primary focus:border-accent-four focus:outline-none disabled:opacity-50"
        />
        <button
          type="button"
          onClick={startVoiceInput}
          disabled={!isOnline || loading}
          title={speechSupported ? "Ask by voice" : "Voice recognition unsupported in this browser"}
          aria-label={listening ? "Listening for voice question" : "Voice question"}
          className={`inline-flex min-h-11 min-w-11 items-center justify-center rounded-xl border px-3 transition focus-visible:outline-2 focus-visible:outline-accent-four ${
            listening
              ? "border-accent-live bg-accent-live/20 text-accent-live"
              : "border-border-hairline bg-bg-elevated text-text-primary hover:border-accent-four/50 disabled:opacity-50"
          }`}
        >
          {listening ? (
            <VoiceWaveIcon size={18} active />
          ) : (
            <Mic size={18} strokeWidth={1.75} aria-hidden="true" />
          )}
        </button>
        <button
          type="submit"
          disabled={!isOnline || loading}
          className="min-h-11 rounded-xl bg-accent-six px-4 text-sm font-semibold text-[#041d0e] transition hover:opacity-90 disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-accent-four"
        >
          {loading ? "..." : "Ask"}
        </button>
      </form>

      {voiceError && <p className="shrink-0 text-xs text-accent-warn">{voiceError}</p>}

      <div className="kb-scroll max-h-96 flex-1 space-y-2.5 overflow-y-auto pr-1 lg:max-h-none">
        {history.map((item, idx) => (
          <div key={idx} className="rounded-xl border border-border-hairline bg-bg-elevated p-3 text-xs">
            <div className="flex items-center justify-between gap-2">
              <span className="font-medium text-text-muted">Q: {item.q}</span>
              {item.res.refused ? (
                <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-accent-warn/15 px-2 py-0.5 text-[10px] font-semibold text-accent-warn">
                  <Info size={11} strokeWidth={1.75} aria-hidden="true" />
                  Out of Scope / Insufficient Data
                </span>
              ) : (
                <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-accent-six/15 px-2 py-0.5 text-[10px] font-semibold text-accent-six">
                  <CheckCircle2 size={11} strokeWidth={1.75} aria-hidden="true" />
                  Verified Match Data
                </span>
              )}
            </div>
            <p className={`mt-1.5 text-sm leading-relaxed ${item.res.refused ? "text-text-secondary" : "text-text-primary"}`}>
              {item.res.answer}
            </p>
            {item.res.evidence.length > 0 && (
              <div className="mt-2.5 flex flex-wrap gap-1.5">
                {item.res.evidence.map((ev, i) => (
                  <button
                    key={i}
                    type="button"
                    onClick={() => matchActions.jumpToSeq(ev.seq)}
                    className="inline-flex items-center gap-1 rounded-full border border-accent-four/40 bg-accent-four/12 px-2.5 py-1 font-mono text-[11px] font-medium text-accent-four transition hover:bg-accent-four/20 focus-visible:outline-2 focus-visible:outline-accent-four"
                  >
                    <ArrowUpRight size={12} strokeWidth={2} aria-hidden="true" />
                    <span>
                      SEQ #{ev.seq} · {ev.label}
                    </span>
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
