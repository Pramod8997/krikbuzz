import { useEffect, useState, type FormEvent } from "react";
import type { MatchSummaryItem } from "@krikbuzz/shared";
import {
  ArrowLeft,
  Check,
  Pause,
  Play,
  Plus,
  RefreshCw,
  RotateCcw,
  SlidersHorizontal,
  Trash2,
  Undo2,
  X,
} from "lucide-react";
import { matchActions, useMatchSelector } from "../store/matchStore.ts";
import { LivePulseIcon, TeamCrestBadge } from "./icons/CricketIcons.tsx";

const STATUS_BADGE: Record<string, { label: string; cls: string }> = {
  live: { label: "LIVE", cls: "border-accent-live/40 bg-accent-live/15 text-accent-live" },
  innings_break: { label: "BREAK", cls: "border-accent-warn/40 bg-accent-warn/15 text-accent-warn" },
  completed: { label: "FINAL", cls: "border-accent-six/40 bg-accent-six/15 text-accent-six" },
  scheduled: { label: "UPCOMING", cls: "border-border-hairline bg-bg-elevated text-text-muted" },
};

export function MatchesHubView({
  onOpenAdmin,
}: {
  onOpenAdmin?: (tab?: "control" | "create" | "manage") => void;
}) {
  const matchId = useMatchSelector((s) => s.matchId);
  const matchConfig = useMatchSelector((s) => s.matchConfig);
  const scorecard = useMatchSelector((s) => s.scorecard);
  const matchesList = useMatchSelector((s) => s.matchesList);
  const user = useMatchSelector((s) => s.user);

  const [refreshing, setRefreshing] = useState(false);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const isAdmin = user?.role === "admin";

  const cards: MatchSummaryItem[] =
    matchesList.length > 0
      ? matchesList
      : [
          {
            id: matchId,
            title: scorecard.title || matchConfig.title,
            teamA: matchConfig.teamA,
            teamB: matchConfig.teamB,
            teamAShort: matchConfig.teamAShort,
            teamBShort: matchConfig.teamBShort,
            formatOvers: scorecard.formatOvers,
            status: scorecard.status,
            matchEpoch: 1,
            lastSeq: scorecard.lastSeq,
            currentInnings: scorecard.currentInnings,
            autoSim: true,
            config: matchConfig,
            scorecard,
          },
        ];

  async function handleRefresh() {
    setRefreshing(true);
    setError(null);
    await matchActions.refreshMatchesList();
    setRefreshing(false);
  }

  async function handleDelete(id: string) {
    setError(null);
    setBusyId(id);
    try {
      await matchActions.deleteMatch(id);
      setConfirmDeleteId(null);
    } catch (err: unknown) {
      setError((err as Error).message);
    } finally {
      setBusyId(null);
    }
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-border-hairline bg-bg-surface px-4 py-3">
        <div className="flex items-center gap-2.5">
          <button
            type="button"
            onClick={() => matchActions.setTab("live")}
            aria-label="Back to live match"
            className="inline-flex h-8 w-8 items-center justify-center rounded-full border border-border-hairline bg-bg-elevated text-text-secondary transition hover:text-text-primary focus-visible:outline-2 focus-visible:outline-accent-four"
          >
            <ArrowLeft size={15} strokeWidth={1.75} aria-hidden="true" />
          </button>
          <div>
            <h2 className="text-base font-bold tracking-tight text-text-primary">Matches Hub</h2>
            <p className="text-[11px] text-text-muted tabular-nums">
              {cards.length} {cards.length === 1 ? "match" : "matches"} available · Tap any match to watch live
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => void handleRefresh()}
            disabled={refreshing}
            aria-label="Refresh matches list"
            className="inline-flex h-9 items-center gap-1.5 rounded-full border border-border-hairline bg-bg-elevated px-3 text-xs font-medium text-text-secondary transition hover:text-text-primary disabled:opacity-50"
          >
            <RefreshCw size={13} strokeWidth={1.75} className={refreshing ? "animate-spin" : ""} aria-hidden="true" />
            <span>Refresh</span>
          </button>

          {isAdmin && onOpenAdmin && (
            <button
              type="button"
              onClick={() => onOpenAdmin("create")}
              className="inline-flex h-9 items-center gap-1.5 rounded-full bg-accent-four px-3.5 text-xs font-bold text-[#041824] transition hover:opacity-90"
            >
              <Plus size={14} strokeWidth={2.25} aria-hidden="true" />
              <span>Create Match</span>
            </button>
          )}
        </div>
      </div>

      {error && (
        <p role="alert" className="rounded-xl border border-accent-live/40 bg-accent-live/15 px-3.5 py-2 text-xs text-accent-live">
          {error}
        </p>
      )}

      <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3">
        {cards.map((m) => {
          const isActive = m.id === matchId;
          const sc = isActive ? scorecard : m.scorecard;
          const badge = STATUS_BADGE[sc.status] ?? STATUS_BADGE.live;
          const inn1 = sc.innings1;
          const inn2 = sc.innings2;
          const inn2Started = inn2.legalBalls > 0 || inn2.runs > 0 || sc.currentInnings === 2;

          return (
            <article
              key={m.id}
              className={`flex flex-col justify-between rounded-2xl border p-4 transition ${
                isActive
                  ? "border-accent-four bg-bg-surface ring-1 ring-accent-four/60"
                  : "border-border-hairline bg-bg-surface hover:border-border-specular"
              }`}
            >
              <div>
                <div className="flex items-center justify-between gap-2">
                  <span
                    className={`inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 font-mono text-[10px] font-bold ${badge.cls}`}
                  >
                    {sc.status === "live" && <LivePulseIcon size={10} active />}
                    {badge.label}
                  </span>
                  <div className="flex items-center gap-1.5">
                    <span className="rounded-full border border-border-hairline bg-bg-elevated px-2 py-0.5 font-mono text-[10px] font-semibold text-text-muted tabular-nums">
                      T{m.formatOvers}
                    </span>
                    {isActive && (
                      <span className="inline-flex items-center gap-1 rounded-full bg-accent-four/15 px-2 py-0.5 text-[10px] font-bold text-accent-four">
                        <Check size={10} strokeWidth={2.5} aria-hidden="true" />
                        Watching
                      </span>
                    )}
                  </div>
                </div>

                <h3 className="mt-2.5 text-sm font-bold text-text-primary">{m.title}</h3>

                <div className="mt-3 space-y-2 tabular-nums">
                  <div className="flex items-center justify-between text-xs">
                    <div className="flex items-center gap-2">
                      <TeamCrestBadge code={m.teamAShort} size={22} />
                      <span className="font-semibold text-text-primary">{m.teamA}</span>
                    </div>
                    <span className="font-mono font-bold text-text-primary">
                      {inn1.legalBalls > 0 || inn1.runs > 0
                        ? `${inn1.runs}/${inn1.wickets} (${inn1.overs})`
                        : "Yet to bat"}
                    </span>
                  </div>

                  <div className="flex items-center justify-between text-xs">
                    <div className="flex items-center gap-2">
                      <TeamCrestBadge code={m.teamBShort} size={22} />
                      <span className="font-semibold text-text-primary">{m.teamB}</span>
                    </div>
                    <span className="font-mono font-bold text-text-secondary">
                      {inn2Started ? `${inn2.runs}/${inn2.wickets} (${inn2.overs})` : "Yet to bat"}
                    </span>
                  </div>
                </div>

                {sc.resultText && (
                  <p className="mt-2.5 text-xs font-semibold text-accent-six">{sc.resultText}</p>
                )}
              </div>

              <div className="mt-4 flex items-center justify-between gap-2 border-t border-border-hairline pt-3">
                <button
                  type="button"
                  onClick={() => void matchActions.selectMatch(m.id)}
                  className={`min-h-9 flex-1 rounded-xl px-3 text-xs font-semibold transition focus-visible:outline-2 focus-visible:outline-accent-four ${
                    isActive
                      ? "bg-accent-four text-[#041824] hover:opacity-90"
                      : "border border-border-hairline bg-bg-elevated text-text-primary hover:border-accent-four/50"
                  }`}
                >
                  {isActive ? "Open Live View" : "Watch Match"}
                </button>

                {isAdmin && (
                  <div className="flex items-center gap-1.5">
                    {onOpenAdmin && (
                      <button
                        type="button"
                        onClick={() => {
                          void matchActions.selectMatch(m.id).then(() => onOpenAdmin("control"));
                        }}
                        aria-label={`Manage ${m.title}`}
                        className="inline-flex h-9 items-center gap-1 rounded-xl border border-border-hairline bg-bg-elevated px-2.5 text-xs font-medium text-text-secondary hover:text-text-primary"
                      >
                        <SlidersHorizontal size={13} strokeWidth={1.75} aria-hidden="true" />
                      </button>
                    )}

                    {confirmDeleteId === m.id ? (
                      <button
                        type="button"
                        disabled={busyId === m.id}
                        onClick={() => void handleDelete(m.id)}
                        className="inline-flex h-9 items-center rounded-xl bg-accent-live px-2.5 text-[11px] font-bold text-white"
                      >
                        Confirm
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteId(m.id)}
                        aria-label={`Delete ${m.title}`}
                        className="inline-flex h-9 w-9 items-center justify-center rounded-xl border border-border-hairline bg-bg-elevated text-text-muted transition hover:border-accent-live/50 hover:text-accent-live"
                      >
                        <Trash2 size={14} strokeWidth={1.75} aria-hidden="true" />
                      </button>
                    )}
                  </div>
                )}
              </div>
            </article>
          );
        })}
      </div>
    </div>
  );
}

const KEYPAD_BUTTONS: Array<{
  label: string;
  forceEvent: "zero" | "one" | "two" | "three" | "four" | "six" | "wicket" | "wide" | "no_ball";
  tone: string;
}> = [
  { label: "0", forceEvent: "zero", tone: "border-border-hairline bg-bg-elevated text-text-secondary" },
  { label: "1", forceEvent: "one", tone: "border-border-hairline bg-bg-elevated text-text-primary" },
  { label: "2", forceEvent: "two", tone: "border-border-hairline bg-bg-elevated text-text-primary" },
  { label: "3", forceEvent: "three", tone: "border-border-hairline bg-bg-elevated text-text-primary" },
  { label: "4", forceEvent: "four", tone: "border-accent-four/50 bg-accent-four/18 text-accent-four" },
  { label: "6", forceEvent: "six", tone: "border-accent-six/50 bg-accent-six/20 text-accent-six" },
  { label: "W", forceEvent: "wicket", tone: "border-accent-live/60 bg-accent-live/20 text-accent-live" },
  { label: "Wd", forceEvent: "wide", tone: "border-accent-warn/50 bg-accent-warn/18 text-accent-warn" },
  { label: "Nb", forceEvent: "no_ball", tone: "border-accent-warn/50 bg-accent-warn/18 text-accent-warn" },
];

export function AdminConsoleModal({
  onClose,
  initialTab = "control",
}: {
  onClose: () => void;
  initialTab?: "control" | "create" | "manage";
}) {
  const user = useMatchSelector((s) => s.user);
  const matchId = useMatchSelector((s) => s.matchId);
  const scorecard = useMatchSelector((s) => s.scorecard);
  const matchesList = useMatchSelector((s) => s.matchesList);
  const matchEpoch = useMatchSelector((s) => s.matchEpoch);
  const lastSeq = useMatchSelector((s) => s.lastSeq);

  const [tab, setTab] = useState<"control" | "create" | "manage">(initialTab);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Create match form state
  const [title, setTitle] = useState("");
  const [teamA, setTeamA] = useState("");
  const [teamAShort, setTeamAShort] = useState("");
  const [teamB, setTeamB] = useState("");
  const [teamBShort, setTeamBShort] = useState("");
  const [formatOvers, setFormatOvers] = useState(5);
  const [createStatus, setCreateStatus] = useState<"live" | "scheduled">("live");
  const [autoSim, setAutoSim] = useState(true);

  // Edit match inline state
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editTitle, setEditTitle] = useState("");
  const [editOvers, setEditOvers] = useState(5);
  const [editStatus, setEditStatus] = useState<"scheduled" | "live" | "innings_break" | "completed">("live");
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  if (user?.role !== "admin") return null;

  const activeMeta = matchesList.find((m) => m.id === matchId);
  const inn = scorecard.currentInnings === 1 ? scorecard.innings1 : scorecard.innings2;

  async function runCommand(
    label: string,
    fn: () => Promise<unknown>
  ) {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      await fn();
      setNotice(label);
    } catch (err: unknown) {
      setError((err as Error).message || "Admin command failed");
    } finally {
      setBusy(false);
    }
  }

  async function handleCreateMatch(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const created = await matchActions.createMatch({
        title: title.trim(),
        teamA: teamA.trim(),
        teamB: teamB.trim(),
        teamAShort: teamAShort.trim().toUpperCase(),
        teamBShort: teamBShort.trim().toUpperCase(),
        formatOvers: Number(formatOvers) || 5,
        status: createStatus,
        autoSim,
      });
      setTitle("");
      setTeamA("");
      setTeamAShort("");
      setTeamB("");
      setTeamBShort("");
      setNotice(`Created and switched to ${created.title}`);
      setTab("control");
    } catch (err: unknown) {
      setError((err as Error).message || "Could not create match");
    } finally {
      setBusy(false);
    }
  }

  function startEdit(m: MatchSummaryItem) {
    setEditingId(m.id);
    setEditTitle(m.title);
    setEditOvers(m.formatOvers);
    setEditStatus(m.status);
    setConfirmDeleteId(null);
  }

  async function saveEdit(id: string) {
    await runCommand("Match updated", () =>
      matchActions.updateMatch(id, {
        title: editTitle.trim(),
        formatOvers: Number(editOvers) || 5,
        status: editStatus,
      })
    );
    setEditingId(null);
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-3 backdrop-blur-md"
      role="dialog"
      aria-modal="true"
      aria-labelledby="admin-console-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="flex max-h-[90dvh] w-full max-w-2xl flex-col overflow-hidden rounded-3xl border kb-glass shadow-2xl">
        {/* Modal Header */}
        <div className="flex shrink-0 items-center justify-between border-b border-border-hairline px-5 py-3.5">
          <div>
            <h2 id="admin-console-title" className="text-base font-bold text-text-primary">
              Admin Console
            </h2>
            <p className="font-mono text-[11px] text-text-muted tabular-nums">
              {scorecard.title} · {inn.battingTeamShort} {inn.runs}/{inn.wickets} ({inn.overs}) · Epoch #{matchEpoch} · Seq #{lastSeq}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close Admin Console"
            className="inline-flex h-9 w-9 items-center justify-center rounded-full border border-border-hairline bg-bg-surface text-text-secondary hover:text-text-primary"
          >
            <X size={17} strokeWidth={1.75} aria-hidden="true" />
          </button>
        </div>

        {/* Navigation Tabs */}
        <div className="grid shrink-0 grid-cols-3 gap-1 border-b border-border-hairline bg-bg-canvas/50 p-2">
          {(
            [
              { id: "control", label: "Live Scoring" },
              { id: "create", label: "Create Match" },
              { id: "manage", label: `Manage (${matchesList.length})` },
            ] as const
          ).map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => {
                setTab(item.id);
                setError(null);
                setNotice(null);
              }}
              className={`min-h-9 rounded-xl text-xs font-semibold transition ${
                tab === item.id
                  ? "bg-accent-four text-[#041824]"
                  : "text-text-secondary hover:bg-bg-elevated hover:text-text-primary"
              }`}
            >
              {item.label}
            </button>
          ))}
        </div>

        {/* Modal Body */}
        <div className="kb-scroll min-h-0 flex-1 space-y-4 overflow-y-auto p-5">
          {notice && (
            <p role="status" className="rounded-xl border border-accent-six/40 bg-accent-six/15 px-3.5 py-2 text-xs font-medium text-accent-six">
              {notice}
            </p>
          )}
          {error && (
            <p role="alert" className="rounded-xl border border-accent-live/40 bg-accent-live/15 px-3.5 py-2 text-xs font-medium text-accent-live">
              {error}
            </p>
          )}

          {tab === "control" && (
            <div className="space-y-4">
              {matchesList.length > 0 && (
                <div>
                  <label className="block text-[11px] font-bold uppercase tracking-[0.07em] text-text-muted" htmlFor="admin-match-select">
                    Active Match Target
                  </label>
                  <select
                    id="admin-match-select"
                    value={matchId}
                    onChange={(e) => void matchActions.selectMatch(e.target.value)}
                    className="mt-1.5 min-h-10 w-full rounded-xl border border-border-hairline bg-bg-surface px-3 text-xs font-medium text-text-primary focus:border-accent-four focus:outline-none"
                  >
                    {matchesList.map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.title} ({m.status.toUpperCase()})
                      </option>
                    ))}
                  </select>
                </div>
              )}

              <div>
                <div className="mb-2 flex items-center justify-between">
                  <span className="text-[11px] font-bold uppercase tracking-[0.07em] text-text-muted">
                    Live Scoring Keypad
                  </span>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void runCommand("Simulated random delivery", () => matchActions.adminSimulate({ action: "step" }))}
                    className="rounded-full border border-accent-four/40 bg-accent-four/15 px-2.5 py-1 text-[11px] font-semibold text-accent-four hover:bg-accent-four/25 disabled:opacity-50"
                  >
                    Random Ball
                  </button>
                </div>

                <div className="grid grid-cols-5 gap-2">
                  {KEYPAD_BUTTONS.map((btn) => (
                    <button
                      key={btn.forceEvent}
                      type="button"
                      disabled={busy}
                      onClick={() =>
                        void runCommand(`Scored ${btn.label}`, () =>
                          matchActions.adminSimulate({ action: "step", forceEvent: btn.forceEvent })
                        )
                      }
                      className={`min-h-11 rounded-xl border font-mono text-sm font-extrabold transition hover:opacity-90 active:scale-[0.98] disabled:opacity-50 ${btn.tone}`}
                    >
                      {btn.label}
                    </button>
                  ))}
                  <button
                    type="button"
                    disabled={busy || lastSeq === 0}
                    onClick={() =>
                      void runCommand("Undid last delivery", () =>
                        matchActions.adminSimulate({ action: "undo_ball" })
                      )
                    }
                    className="inline-flex min-h-11 items-center justify-center gap-1 rounded-xl border border-border-hairline bg-bg-surface font-mono text-xs font-bold text-text-secondary transition hover:border-accent-warn/50 hover:text-accent-warn disabled:opacity-45"
                  >
                    <Undo2 size={14} strokeWidth={1.75} aria-hidden="true" />
                    <span>Undo</span>
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void runCommand("Simulator paused", () => matchActions.adminSimulate({ action: "pause" }))}
                  className="inline-flex min-h-10 items-center justify-center gap-1.5 rounded-xl border border-border-hairline bg-bg-surface px-3 text-xs font-semibold text-text-primary hover:bg-bg-elevated disabled:opacity-50"
                >
                  <Pause size={14} strokeWidth={1.75} aria-hidden="true" />
                  <span>Pause</span>
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void runCommand("Simulator resumed", () => matchActions.adminSimulate({ action: "resume" }))}
                  className="inline-flex min-h-10 items-center justify-center gap-1.5 rounded-xl border border-border-hairline bg-bg-surface px-3 text-xs font-semibold text-accent-six hover:bg-bg-elevated disabled:opacity-50"
                >
                  <Play size={14} strokeWidth={1.75} aria-hidden="true" />
                  <span>Resume</span>
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void runCommand("Match reset to new epoch", () => matchActions.adminSimulate({ action: "reset" }))}
                  className="inline-flex min-h-10 items-center justify-center gap-1.5 rounded-xl border border-accent-warn/40 bg-accent-warn/12 px-3 text-xs font-semibold text-accent-warn hover:bg-accent-warn/20 disabled:opacity-50"
                >
                  <RotateCcw size={14} strokeWidth={1.75} aria-hidden="true" />
                  <span>Reset</span>
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void runCommand("Cleared match chat", () => matchActions.adminClearChat())}
                  className="inline-flex min-h-10 items-center justify-center gap-1.5 rounded-xl border border-accent-live/40 bg-accent-live/12 px-3 text-xs font-semibold text-accent-live hover:bg-accent-live/20 disabled:opacity-50"
                >
                  <Trash2 size={14} strokeWidth={1.75} aria-hidden="true" />
                  <span>Clear Match Chat</span>
                </button>
              </div>

              {activeMeta && (
                <div className="flex items-center justify-between rounded-2xl border border-border-hairline bg-bg-surface px-3.5 py-2.5 text-xs">
                  <div>
                    <span className="font-semibold text-text-primary">Match Auto-Simulation</span>
                    <p className="text-[11px] text-text-muted">
                      Toggle automatic background ball ticking for {activeMeta.title}
                    </p>
                  </div>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() =>
                      void runCommand(
                        activeMeta.autoSim ? "Auto-sim disabled for match" : "Auto-sim enabled for match",
                        () => matchActions.updateMatch(activeMeta.id, { autoSim: !activeMeta.autoSim })
                      )
                    }
                    className={`min-h-8 rounded-full border px-3 font-mono text-[11px] font-bold transition ${
                      activeMeta.autoSim
                        ? "border-accent-six/45 bg-accent-six/15 text-accent-six"
                        : "border-border-hairline bg-bg-elevated text-text-muted"
                    }`}
                  >
                    {activeMeta.autoSim ? "AUTO ON" : "AUTO OFF"}
                  </button>
                </div>
              )}
            </div>
          )}

          {tab === "create" && (
            <form onSubmit={handleCreateMatch} className="space-y-3">
              <div>
                <label className="block text-xs font-medium text-text-secondary" htmlFor="cm-title">
                  Match Title
                </label>
                <input
                  id="cm-title"
                  type="text"
                  required
                  minLength={3}
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  placeholder="England vs New Zealand — T5 Showcase"
                  className="mt-1 min-h-10 w-full rounded-xl border border-border-hairline bg-bg-canvas px-3 text-sm text-text-primary focus:border-accent-four focus:outline-none"
                />
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className="block text-xs font-medium text-text-secondary" htmlFor="cm-teamA">
                    Team A Name
                  </label>
                  <input
                    id="cm-teamA"
                    type="text"
                    required
                    minLength={2}
                    value={teamA}
                    onChange={(e) => setTeamA(e.target.value)}
                    placeholder="England"
                    className="mt-1 min-h-10 w-full rounded-xl border border-border-hairline bg-bg-canvas px-3 text-sm text-text-primary focus:border-accent-four focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-text-secondary" htmlFor="cm-teamAShort">
                    Team A Short
                  </label>
                  <input
                    id="cm-teamAShort"
                    type="text"
                    required
                    minLength={2}
                    maxLength={5}
                    value={teamAShort}
                    onChange={(e) => setTeamAShort(e.target.value.toUpperCase())}
                    placeholder="ENG"
                    className="mt-1 min-h-10 w-full rounded-xl border border-border-hairline bg-bg-canvas px-3 font-mono text-sm uppercase text-text-primary focus:border-accent-four focus:outline-none"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className="block text-xs font-medium text-text-secondary" htmlFor="cm-teamB">
                    Team B Name
                  </label>
                  <input
                    id="cm-teamB"
                    type="text"
                    required
                    minLength={2}
                    value={teamB}
                    onChange={(e) => setTeamB(e.target.value)}
                    placeholder="New Zealand"
                    className="mt-1 min-h-10 w-full rounded-xl border border-border-hairline bg-bg-canvas px-3 text-sm text-text-primary focus:border-accent-four focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-text-secondary" htmlFor="cm-teamBShort">
                    Team B Short
                  </label>
                  <input
                    id="cm-teamBShort"
                    type="text"
                    required
                    minLength={2}
                    maxLength={5}
                    value={teamBShort}
                    onChange={(e) => setTeamBShort(e.target.value.toUpperCase())}
                    placeholder="NZ"
                    className="mt-1 min-h-10 w-full rounded-xl border border-border-hairline bg-bg-canvas px-3 font-mono text-sm uppercase text-text-primary focus:border-accent-four focus:outline-none"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-text-secondary" htmlFor="cm-overs">
                    Format Overs (1-20)
                  </label>
                  <input
                    id="cm-overs"
                    type="number"
                    min={1}
                    max={20}
                    required
                    value={formatOvers}
                    onChange={(e) => setFormatOvers(Number(e.target.value))}
                    className="mt-1 min-h-10 w-full rounded-xl border border-border-hairline bg-bg-canvas px-3 font-mono text-sm text-text-primary focus:border-accent-four focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-text-secondary" htmlFor="cm-status">
                    Initial Status
                  </label>
                  <select
                    id="cm-status"
                    value={createStatus}
                    onChange={(e) => setCreateStatus(e.target.value as "live" | "scheduled")}
                    className="mt-1 min-h-10 w-full rounded-xl border border-border-hairline bg-bg-canvas px-3 text-sm text-text-primary focus:border-accent-four focus:outline-none"
                  >
                    <option value="live">Live</option>
                    <option value="scheduled">Scheduled</option>
                  </select>
                </div>
              </div>

              <label className="flex items-center gap-2.5 rounded-xl border border-border-hairline bg-bg-surface px-3 py-2.5 text-xs text-text-primary">
                <input
                  type="checkbox"
                  checked={autoSim}
                  onChange={(e) => setAutoSim(e.target.checked)}
                  className="h-4 w-4 accent-accent-four"
                />
                <span>Enable auto-simulation (`autoSim`) for this match</span>
              </label>

              <button
                type="submit"
                disabled={busy}
                className="min-h-11 w-full rounded-xl bg-accent-six px-4 text-sm font-bold text-[#041d0e] transition hover:opacity-90 disabled:opacity-50"
              >
                {busy ? "Creating..." : "Create Match"}
              </button>
            </form>
          )}

          {tab === "manage" && (
            <div className="space-y-2.5">
              {matchesList.length === 0 ? (
                <p className="py-6 text-center text-xs text-text-muted">No matches found.</p>
              ) : (
                matchesList.map((m) => (
                  <div
                    key={m.id}
                    className="rounded-2xl border border-border-hairline bg-bg-surface p-3.5 text-xs"
                  >
                    {editingId === m.id ? (
                      <div className="space-y-2.5">
                        <input
                          type="text"
                          value={editTitle}
                          onChange={(e) => setEditTitle(e.target.value)}
                          aria-label="Edit match title"
                          className="min-h-9 w-full rounded-xl border border-border-hairline bg-bg-canvas px-3 text-xs text-text-primary"
                        />
                        <div className="grid grid-cols-2 gap-2">
                          <input
                            type="number"
                            min={1}
                            max={20}
                            value={editOvers}
                            onChange={(e) => setEditOvers(Number(e.target.value))}
                            aria-label="Edit format overs"
                            className="min-h-9 rounded-xl border border-border-hairline bg-bg-canvas px-3 font-mono text-xs text-text-primary"
                          />
                          <select
                            value={editStatus}
                            onChange={(e) =>
                              setEditStatus(
                                e.target.value as "scheduled" | "live" | "innings_break" | "completed"
                              )
                            }
                            aria-label="Edit match status"
                            className="min-h-9 rounded-xl border border-border-hairline bg-bg-canvas px-2 text-xs text-text-primary"
                          >
                            <option value="scheduled">Scheduled</option>
                            <option value="live">Live</option>
                            <option value="innings_break">Innings Break</option>
                            <option value="completed">Completed</option>
                          </select>
                        </div>
                        <div className="flex justify-end gap-2">
                          <button
                            type="button"
                            onClick={() => setEditingId(null)}
                            className="rounded-lg border border-border-hairline px-3 py-1.5 text-xs text-text-secondary"
                          >
                            Cancel
                          </button>
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => void saveEdit(m.id)}
                            className="rounded-lg bg-accent-six px-3 py-1.5 text-xs font-bold text-[#041d0e]"
                          >
                            Save
                          </button>
                        </div>
                      </div>
                    ) : (
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="min-w-0">
                          <div className="flex items-center gap-2">
                            <span className="truncate font-bold text-text-primary">{m.title}</span>
                            <span className="rounded-full bg-bg-elevated px-2 py-0.5 font-mono text-[10px] uppercase text-text-muted">
                              {m.status} · T{m.formatOvers}
                            </span>
                          </div>
                          <div className="mt-0.5 font-mono text-[11px] text-text-muted tabular-nums">
                            {m.teamAShort} vs {m.teamBShort} · Seq #{m.lastSeq} ·{" "}
                            {m.autoSim ? "AutoSim On" : "Manual"}
                          </div>
                        </div>

                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => void matchActions.selectMatch(m.id)}
                            className="rounded-lg border border-border-hairline bg-bg-elevated px-2.5 py-1.5 text-[11px] font-medium text-text-primary hover:border-accent-four/50"
                          >
                            Select
                          </button>
                          <button
                            type="button"
                            onClick={() => startEdit(m)}
                            className="rounded-lg border border-border-hairline bg-bg-elevated px-2.5 py-1.5 text-[11px] font-medium text-text-secondary hover:text-text-primary"
                          >
                            Edit
                          </button>
                          {confirmDeleteId === m.id ? (
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() =>
                                void runCommand(`Deleted ${m.title}`, async () => {
                                  await matchActions.deleteMatch(m.id);
                                  setConfirmDeleteId(null);
                                })
                              }
                              className="rounded-lg bg-accent-live px-2.5 py-1.5 text-[11px] font-bold text-white"
                            >
                              Confirm Delete
                            </button>
                          ) : (
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteId(m.id)}
                              aria-label={`Delete match ${m.title}`}
                              className="rounded-lg border border-accent-live/40 bg-accent-live/12 px-2.5 py-1.5 text-[11px] font-semibold text-accent-live hover:bg-accent-live/20"
                            >
                              Delete
                            </button>
                          )}
                        </div>
                      </div>
                    )}
                  </div>
                ))
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

export default AdminConsoleModal;
