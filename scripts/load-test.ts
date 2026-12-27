import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";

const NUM_CLIENTS = Math.max(1, Number(process.env.LOAD_CLIENTS ?? 50) || 50);
const DISCONNECT_COUNT = Math.max(
  0,
  Math.min(NUM_CLIENTS - 1, Number(process.env.LOAD_DISCONNECTS ?? 15) || 15)
);
const TOTAL_BALLS = Math.max(1, Number(process.env.LOAD_BALLS ?? 20) || 20);

interface ClientTracker {
  id: number;
  ws: WebSocket | null;
  seqs: number[];
  seenSeqs: Set<number>;
  latenciesMs: number[];
  lastSeq: number;
  epoch: number;
  disconnected: boolean;
  sawReplayComplete: boolean;
  replayedOnConnect: number;
  totalDelivered: number;
}

function parseUrlList(raw: string | undefined): string[] {
  return (raw ?? "")
    .split(",")
    .map((s) => s.trim().replace(/\/+$/, ""))
    .filter(Boolean);
}

function normalizeWsUrl(raw: string): string {
  const url = new URL(raw);
  if (url.pathname === "/" || url.pathname === "") {
    url.pathname = "/ws";
  }
  return url.toString().replace(/\/$/, "");
}

function deriveHttpFromWs(wsUrl: string): string {
  const url = new URL(wsUrl);
  url.protocol = url.protocol === "wss:" ? "https:" : "http:";
  url.pathname = "";
  url.search = "";
  return url.toString().replace(/\/$/, "");
}

function percentile(sorted: number[], p: number): number {
  if (sorted.length === 0) return 0;
  const idx = Math.min(sorted.length - 1, Math.floor((p / 100) * sorted.length));
  return sorted[idx];
}

async function resolveEndpoints(): Promise<{
  apiUrls: string[];
  wsUrls: string[];
  closeEmbedded: (() => Promise<void>) | null;
}> {
  let apiUrls = parseUrlList(process.env.API_URLS);
  let wsUrls = parseUrlList(process.env.WS_URLS).map(normalizeWsUrl);
  const targetUrl = process.env.TARGET_URL?.trim().replace(/\/+$/, "");

  if (apiUrls.length === 0 && targetUrl) {
    apiUrls = [targetUrl];
  }
  if (wsUrls.length === 0 && apiUrls.length > 0) {
    wsUrls = apiUrls.map((u) => `${u.replace(/^http/, "ws")}/ws`);
  }
  if (apiUrls.length === 0 && wsUrls.length > 0) {
    apiUrls = wsUrls.map(deriveHttpFromWs);
  }

  const shouldSelfHost =
    process.env.SELF_HOST === "1" || (apiUrls.length === 0 && wsUrls.length === 0);

  if (shouldSelfHost) {
    process.env.USE_EMBEDDED_DB = "1";
    if (!process.env.JWT_SECRET || process.env.JWT_SECRET.length < 32) {
      process.env.JWT_SECRET = "load-test-embedded-jwt-secret-min-32-chars";
    }
    const { buildApp } = await import("../apps/api/src/app.ts");
    const built = await buildApp({ startSimulator: false });
    await built.app.listen({ port: 0, host: "127.0.0.1" });
    const addr = built.app.server.address() as AddressInfo;
    const baseUrl = `http://127.0.0.1:${addr.port}`;
    return {
      apiUrls: [baseUrl],
      wsUrls: [`ws://127.0.0.1:${addr.port}/ws`],
      closeEmbedded: () => built.app.close(),
    };
  }

  return { apiUrls, wsUrls, closeEmbedded: null };
}

async function run() {
  const { apiUrls, wsUrls, closeEmbedded } = await resolveEndpoints();
  console.log(
    `Running ${NUM_CLIENTS}-client WS load & reconnect test (API=${apiUrls.join(",")}, WS=${wsUrls.join(",")})`
  );

  const adminLogin = await fetch(`${apiUrls[0]}/api/auth/login`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      email: "admin@krikbuzz.live",
      password: process.env.ADMIN_SEED_PASSWORD || "Admin@1234",
    }),
  });
  assert.equal(adminLogin.status, 200, "Admin login failed");
  const { token: adminToken } = (await adminLogin.json()) as { token: string };

  // Pause background simulator on all known API nodes so only deterministic test steps emit balls
  await Promise.all(
    apiUrls.map((u) =>
      fetch(`${u}/api/matches/demo/simulate`, {
        method: "POST",
        headers: { "content-type": "application/json", authorization: `Bearer ${adminToken}` },
        body: JSON.stringify({ action: "pause" }),
      }).catch(() => undefined)
    )
  );

  // Ensure enough balls remain in current epoch so we test continuous monotonic sequence without wraparound
  const matchesRes = await fetch(`${apiUrls[0]}/api/matches`);
  if (matchesRes.ok) {
    const matchesBody = (await matchesRes.json()) as { matches?: Array<{ id: string; lastSeq?: number }> };
    const demoMatch = matchesBody.matches?.find((m) => m.id === "demo");
    if (demoMatch && (demoMatch.lastSeq ?? 0) > 25) {
      await fetch(`${apiUrls[0]}/api/matches/demo/simulate`, {
        method: "POST",
        headers: { "content-type": "application/json", authorization: `Bearer ${adminToken}` },
        body: JSON.stringify({ action: "reset" }),
      });
    }
  }

  const trackers: ClientTracker[] = Array.from({ length: NUM_CLIENTS }, (_, i) => ({
    id: i,
    ws: null,
    seqs: [],
    seenSeqs: new Set<number>(),
    latenciesMs: [],
    lastSeq: 0,
    epoch: 1,
    disconnected: false,
    sawReplayComplete: false,
    replayedOnConnect: 0,
    totalDelivered: 0,
  }));

  const connectClient = (c: ClientTracker, since: number, wsEndpoint: string) =>
    new Promise<void>((resolve, reject) => {
      const epochParam = c.lastSeq > 0 ? `&epoch=${c.epoch}` : "";
      const ws = new WebSocket(`${wsEndpoint}?matchId=demo&since=${since}${epochParam}`);
      c.ws = ws;
      c.sawReplayComplete = false;
      c.replayedOnConnect = 0;

      const timer = setTimeout(() => {
        reject(new Error(`Client ${c.id} timed out waiting for replay_complete on ${wsEndpoint}`));
      }, 10_000);

      ws.onmessage = (ev) => {
        const msg = JSON.parse(String(ev.data)) as {
          type: string;
          seq?: number;
          matchEpoch?: number;
          epoch?: number;
          newEpoch?: number;
          createdAt?: string;
        };

        if (msg.type === "replay_start") {
          const ep = msg.matchEpoch ?? msg.epoch;
          if (typeof ep === "number" && ep !== c.epoch) {
            c.epoch = ep;
            c.seqs = [];
            c.seenSeqs.clear();
            c.lastSeq = 0;
          }
          return;
        }

        if (msg.type === "ball" && typeof msg.seq === "number") {
          const ballEpoch = msg.matchEpoch ?? c.epoch;
          if (ballEpoch !== c.epoch) {
            c.epoch = ballEpoch;
            c.seqs = [];
            c.seenSeqs.clear();
          }
          assert.ok(
            !c.seenSeqs.has(msg.seq),
            `Client ${c.id} received duplicate seq=${msg.seq} in epoch=${c.epoch}`
          );
          if (c.seqs.length > 0) {
            assert.equal(
              msg.seq,
              c.seqs[c.seqs.length - 1] + 1,
              `Client ${c.id} out-of-order/gap: got ${msg.seq}, expected ${c.seqs[c.seqs.length - 1] + 1}`
            );
          }

          c.seenSeqs.add(msg.seq);
          c.seqs.push(msg.seq);
          c.lastSeq = msg.seq;
          c.totalDelivered += 1;

          if (!c.sawReplayComplete) {
            c.replayedOnConnect += 1;
          } else if (!c.disconnected && msg.createdAt) {
            const latency = Math.max(0, Date.now() - new Date(msg.createdAt).getTime());
            if (latency < 10_000) c.latenciesMs.push(latency);
          }
          return;
        }

        if (msg.type === "match_reset") {
          c.epoch = msg.newEpoch ?? c.epoch + 1;
          c.seqs = [];
          c.seenSeqs.clear();
          c.lastSeq = 0;
          return;
        }

        if (msg.type === "replay_complete" && !c.sawReplayComplete) {
          c.sawReplayComplete = true;
          clearTimeout(timer);
          resolve();
        }
      };

      ws.onerror = () => {
        clearTimeout(timer);
        reject(new Error(`Client ${c.id} WS error on ${wsEndpoint}`));
      };
    });

  // Round-robin distribute 50 WS clients across all configured WS instances
  await Promise.all(trackers.map((c) => connectClient(c, 0, wsUrls[c.id % wsUrls.length])));
  console.log(`All ${NUM_CLIENTS} WS clients connected across ${wsUrls.length} instance(s) and completed initial replay.`);

  // Trigger 20 balls; disconnect 15 clients at ball 7 and reconnect them at ball 13
  let ballsMissedWindow = 0;
  for (let i = 1; i <= TOTAL_BALLS; i++) {
    if (i === 7) {
      console.log(`Disconnecting ${DISCONNECT_COUNT} clients mid-stream...`);
      for (let k = 0; k < DISCONNECT_COUNT; k++) {
        trackers[k].disconnected = true;
        trackers[k].ws?.close();
        trackers[k].ws = null;
      }
    }

    if (i === 13) {
      console.log(`Reconnecting ${DISCONNECT_COUNT} clients with ?since=<lastSeq>...`);
      await Promise.all(
        trackers.slice(0, DISCONNECT_COUNT).map((c) => {
          const targetWs = wsUrls[(c.id + 1) % wsUrls.length];
          return connectClient(c, c.lastSeq, targetWs);
        })
      );
      for (let k = 0; k < DISCONNECT_COUNT; k++) {
        assert.ok(
          trackers[k].replayedOnConnect >= ballsMissedWindow,
          `Reconnected client ${k} replayed ${trackers[k].replayedOnConnect} balls, expected >= ${ballsMissedWindow}`
        );
        trackers[k].disconnected = false;
      }
    }

    const simApiUrl = apiUrls[i % apiUrls.length];
    const res = await fetch(`${simApiUrl}/api/matches/demo/simulate`, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({}),
    });
    assert.equal(res.status, 200, `Simulate step ${i} failed on ${simApiUrl}`);
    if (i >= 7 && i < 13) {
      ballsMissedWindow += 1;
    }
    await new Promise((r) => setTimeout(r, 120));
  }

  // Wait for cross-instance Pub/Sub delivery convergence across all clients
  const deadline = Date.now() + 4000;
  while (Date.now() < deadline) {
    const states = new Set(trackers.map((t) => `${t.epoch}:${t.lastSeq}:${t.seqs.length}`));
    if (states.size === 1 && trackers[0].totalDelivered >= TOTAL_BALLS) break;
    await new Promise((r) => setTimeout(r, 50));
  }

  const memMb = Math.round((process.memoryUsage().rss / (1024 * 1024)) * 10) / 10;
  const baseline = trackers[NUM_CLIENTS - 1];
  assert.ok(baseline.totalDelivered >= TOTAL_BALLS, `Expected at least ${TOTAL_BALLS} balls delivered, got ${baseline.totalDelivered}`);

  const allLatencies: number[] = [];
  for (const c of trackers) {
    assert.equal(c.epoch, baseline.epoch, `Client ${c.id} epoch mismatch (${c.epoch} vs ${baseline.epoch})`);
    assert.equal(
      c.seqs.length,
      baseline.seqs.length,
      `Client ${c.id} missed balls (${c.seqs.length} vs ${baseline.seqs.length})`
    );
    assert.equal(c.lastSeq, baseline.lastSeq, `Client ${c.id} lastSeq mismatch (${c.lastSeq} vs ${baseline.lastSeq})`);
    allLatencies.push(...c.latenciesMs);
    c.ws?.close();
  }

  assert.ok(allLatencies.length > 0, "No live ball latency samples collected");
  allLatencies.sort((a, b) => a - b);
  const p50 = percentile(allLatencies, 50);
  const p95 = percentile(allLatencies, 95);
  const max = allLatencies[allLatencies.length - 1] ?? 0;
  console.log(
    `Load test PASSED: ${NUM_CLIENTS} clients x ${baseline.seqs.length} balls (${wsUrls.length} WS endpoint(s)), ${DISCONNECT_COUNT} mid-stream reconnects, 0 gaps/dups.`
  );
  console.log(`Live receipt latency: p50=${p50}ms, p95=${p95}ms, max=${max}ms (samples=${allLatencies.length}, rss=${memMb}MB)`);
  assert.ok(max < 1000, `Max latency ${max}ms exceeded 1000ms gate`);

  if (closeEmbedded) await closeEmbedded();
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
