const LATENCY_BUCKETS = [5, 10, 25, 50, 100, 250, 500, 1000];

export type AiFeature = "commentary" | "moderation" | "ask" | "summary";
export type AiOutcome = "ai" | "fallback" | "sleep" | "budget_cap" | "circuit_open" | "error";
export type ChatBlockReason = "rate_limit" | "tier1_filter" | "tier2_llm";

export class MetricsRegistry {
  private readonly wsActiveByMatch = new Map<string, number>();
  private readonly latencyCounts = new Array<number>(LATENCY_BUCKETS.length).fill(0);
  private latencySum = 0;
  private latencyTotal = 0;
  private readonly wsReplays: Record<"redis" | "postgres", number> = { redis: 0, postgres: 0 };
  private readonly aiRequests = new Map<string, number>();
  private readonly aiTokens = new Map<string, number>();
  private readonly chatBlocked: Record<ChatBlockReason, number> = {
    rate_limit: 0,
    tier1_filter: 0,
    tier2_llm: 0,
  };
  private lastRestPollAt = 0;
  private readonly lastRestPollByMatch = new Map<string, number>();

  touchRestPoll(matchId?: string): void {
    const now = Date.now();
    this.lastRestPollAt = now;
    if (matchId) {
      this.lastRestPollByMatch.set(matchId, now);
    }
  }

  getActiveWsCount(matchId?: string): number {
    if (matchId) return this.wsActiveByMatch.get(matchId) ?? 0;
    let total = 0;
    for (const c of this.wsActiveByMatch.values()) total += c;
    return total;
  }

  isViewerActive(matchId?: string): boolean {
    if (matchId) {
      const last = this.lastRestPollByMatch.get(matchId) ?? 0;
      return this.getActiveWsCount(matchId) > 0 || Date.now() - last < 45_000;
    }
    return this.getActiveWsCount() > 0 || Date.now() - this.lastRestPollAt < 45_000;
  }

  isSimDemandActive(matchId?: string): boolean {
    // Only auto-advance or run background AI for matches currently open by a WS viewer or explicit match view
    if (matchId) {
      const last = this.lastRestPollByMatch.get(matchId) ?? 0;
      return this.getActiveWsCount(matchId) > 0 || Date.now() - last < 20_000;
    }
    return this.getActiveWsCount() > 0 || Date.now() - this.lastRestPollAt < 20_000;
  }

  setActiveWs(matchId: string, count: number): void {
    if (count <= 0) this.wsActiveByMatch.delete(matchId);
    else this.wsActiveByMatch.set(matchId, count);
  }

  observeFanoutLatency(ms: number): void {
    if (!Number.isFinite(ms) || ms < 0) return;
    this.latencySum += ms;
    this.latencyTotal += 1;
    for (let i = 0; i < LATENCY_BUCKETS.length; i++) {
      if (ms <= LATENCY_BUCKETS[i]) this.latencyCounts[i] += 1;
    }
  }

  incWsReplay(source: "redis" | "postgres"): void {
    this.wsReplays[source] += 1;
  }

  incAiRequest(feature: AiFeature, outcome: AiOutcome): void {
    const k = `${feature}|${outcome}`;
    this.aiRequests.set(k, (this.aiRequests.get(k) ?? 0) + 1);
  }

  incAiTokens(feature: AiFeature, inputTokens: number, outputTokens: number): void {
    if (inputTokens > 0) {
      const k = `${feature}|input`;
      this.aiTokens.set(k, (this.aiTokens.get(k) ?? 0) + inputTokens);
    }
    if (outputTokens > 0) {
      const k = `${feature}|output`;
      this.aiTokens.set(k, (this.aiTokens.get(k) ?? 0) + outputTokens);
    }
  }

  incChatBlocked(reason: ChatBlockReason): void {
    this.chatBlocked[reason] += 1;
  }

  renderPrometheus(instanceId: string, pool: { active: number; waiting: number }): string {
    const lines: string[] = [
      "# HELP krikbuzz_ws_connections_active Active WebSocket connections by match",
      "# TYPE krikbuzz_ws_connections_active gauge",
    ];
    if (this.wsActiveByMatch.size === 0) {
      lines.push(`krikbuzz_ws_connections_active{instance="${esc(instanceId)}",matchId="demo"} 0`);
    } else {
      for (const [matchId, cnt] of this.wsActiveByMatch) {
        lines.push(`krikbuzz_ws_connections_active{instance="${esc(instanceId)}",matchId="${esc(matchId)}"} ${cnt}`);
      }
    }

    lines.push(
      "# HELP krikbuzz_ball_fanout_latency_ms Ball commit to WS fanout latency in ms",
      "# TYPE krikbuzz_ball_fanout_latency_ms histogram"
    );
    for (let i = 0; i < LATENCY_BUCKETS.length; i++) {
      lines.push(`krikbuzz_ball_fanout_latency_ms_bucket{le="${LATENCY_BUCKETS[i]}"} ${this.latencyCounts[i]}`);
    }
    lines.push(`krikbuzz_ball_fanout_latency_ms_bucket{le="+Inf"} ${this.latencyTotal}`);
    lines.push(`krikbuzz_ball_fanout_latency_ms_sum ${this.latencySum}`);
    lines.push(`krikbuzz_ball_fanout_latency_ms_count ${this.latencyTotal}`);

    lines.push(
      "# HELP krikbuzz_ws_replays_total WebSocket and API ball replays served",
      "# TYPE krikbuzz_ws_replays_total counter",
      `krikbuzz_ws_replays_total{source="redis"} ${this.wsReplays.redis}`,
      `krikbuzz_ws_replays_total{source="postgres"} ${this.wsReplays.postgres}`,
      "# HELP krikbuzz_pg_pool_active Active Postgres pool clients",
      "# TYPE krikbuzz_pg_pool_active gauge",
      `krikbuzz_pg_pool_active ${pool.active}`,
      "# HELP krikbuzz_pg_pool_waiting Waiting Postgres pool requests",
      "# TYPE krikbuzz_pg_pool_waiting gauge",
      `krikbuzz_pg_pool_waiting ${pool.waiting}`,
      "# HELP krikbuzz_ai_requests_total AI requests by feature and outcome",
      "# TYPE krikbuzz_ai_requests_total counter"
    );
    for (const [k, v] of this.aiRequests) {
      const [feature, outcome] = k.split("|");
      lines.push(`krikbuzz_ai_requests_total{feature="${feature}",outcome="${outcome}"} ${v}`);
    }

    lines.push("# HELP krikbuzz_ai_tokens_total AI tokens consumed", "# TYPE krikbuzz_ai_tokens_total counter");
    for (const [k, v] of this.aiTokens) {
      const [feature, direction] = k.split("|");
      lines.push(`krikbuzz_ai_tokens_total{feature="${feature}",direction="${direction}"} ${v}`);
    }

    lines.push(
      "# HELP krikbuzz_chat_blocked_total Chat messages blocked",
      "# TYPE krikbuzz_chat_blocked_total counter",
      `krikbuzz_chat_blocked_total{reason="rate_limit"} ${this.chatBlocked.rate_limit}`,
      `krikbuzz_chat_blocked_total{reason="tier1_filter"} ${this.chatBlocked.tier1_filter}`,
      `krikbuzz_chat_blocked_total{reason="tier2_llm"} ${this.chatBlocked.tier2_llm}`
    );

    return lines.join("\n") + "\n";
  }
}

function esc(v: string): string {
  return v.replace(/\\/g, "\\\\").replace(/"/g, '\\"');
}

export const metrics = new MetricsRegistry();
