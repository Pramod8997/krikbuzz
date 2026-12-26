import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";

const NUM_CLIENTS = 50;
const DISCONNECT_COUNT = 15;
const TOTAL_BALLS = 20;

interface ClientTracker {
  id: number;
  ws: WebSocket | null;
  seqs: number[];
  latenciesMs: number[];
  lastSeq: number;
  epoch: number;
  disconnected: boolean;
}

function percentile(sorted: number[], p: number): number {
  if (sorted.length === 0) return 0;
  const idx = Math.min(sorted.length - 1, Math.floor((p / 100) * sorted.length));
  return sorted[idx];
}

async function run() {
  let baseUrl = process.env.TARGET_URL || "";
  let closeEmbedded: (() => Promise<void>) | null = null;

  if (!baseUrl) {
    // Self-host embedded API for local verification when Docker/Nginx is not running
    process.env.USE_EMBEDDED_DB = "1";
    const { buildApp } = await import("../apps/api/src/app.ts");
    const built = await buildApp({ startSimulator: false });
    await built.app.listen({ port: 0, host: "127.0.0.1" });
    const addr = built.app.server.address() as AddressInfo;
    baseUrl = `http://127.0.0.1:${addr.port}`;
    closeEmbedded = () => built.app.close();
  }

  const wsBase = baseUrl.replace(/^http/, "ws");
  console.log(`Running 50-client WS load & reconnect test against ${baseUrl}`);

  const adminLogin = await fetch(`${baseUrl}/api/auth/login`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ email: "admin@krikbuzz.live", password: process.env.ADMIN_SEED_PASSWORD || "Admin@1234" }),
  });
  assert.equal(adminLogin.status, 200, "Admin login failed");
  const { token: adminToken } = (await adminLogin.json()) as { token: string };

  const trackers: ClientTracker[] = Array.from({ length: NUM_CLIENTS }, (_, i) => ({
    id: i,
    ws: null,
    seqs: [],
    latenciesMs: [],
    lastSeq: 0,
    epoch: 1,
    disconnected: false,
  }));

  const connectClient = (c: ClientTracker, since: number) =>
    new Promise<void>((resolve, reject) => {
      const ws = new WebSocket(`${wsBase}/ws?matchId=demo&since=${since}`);
      c.ws = ws;
      let resolved = false;
      ws.onmessage = (ev) => {
        const msg = JSON.parse(String(ev.data)) as {
          type: string;
          seq?: number;
          matchEpoch?: number;
          createdAt?: string;
        };
        if (msg.type === "ball" && typeof msg.seq === "number") {
          // Strict monotonic order check (zero gaps, zero duplicates)
          if (c.seqs.length > 0 && msg.matchEpoch === c.epoch) {
            assert.equal(msg.seq, c.seqs[c.seqs.length - 1] + 1, `Client ${c.id} out-of-order/gap`);
          }
          if (msg.matchEpoch && msg.matchEpoch !== c.epoch) {
            c.epoch = msg.matchEpoch;
            c.seqs = [msg.seq];
          } else {
            c.seqs.push(msg.seq);
          }
          c.lastSeq = msg.seq;

          if (!c.disconnected && msg.createdAt) {
            const latency = Date.now() - new Date(msg.createdAt).getTime();
            if (latency >= 0 && latency < 10_000) c.latenciesMs.push(latency);
          }
        } else if (msg.type === "match_reset") {
          c.seqs = [];
          c.lastSeq = 0;
        } else if (msg.type === "replay_complete" && !resolved) {
          resolved = true;
          resolve();
        }
      };
      ws.onerror = () => reject(new Error(`Client ${c.id} WS error`));
    });

  await Promise.all(trackers.map((c) => connectClient(c, 0)));
  console.log("All 50 WS clients connected and completed initial replay.");

  // Trigger 10 balls, then disconnect 15 clients for 6 balls, reconnect, and finish 20 balls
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
      await Promise.all(trackers.slice(0, DISCONNECT_COUNT).map((c) => connectClient(c, c.lastSeq)));
      for (let k = 0; k < DISCONNECT_COUNT; k++) trackers[k].disconnected = false;
    }

    const res = await fetch(`${baseUrl}/api/matches/demo/simulate`, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({}),
    });
    assert.equal(res.status, 200);
    await new Promise((r) => setTimeout(r, 120));
  }

  // Allow final deliveries to settle
  await new Promise((r) => setTimeout(r, 400));

  const baselineCount = trackers[NUM_CLIENTS - 1].seqs.length;
  assert.ok(baselineCount >= TOTAL_BALLS, `Expected at least ${TOTAL_BALLS} balls, got ${baselineCount}`);

  const allLatencies: number[] = [];
  for (const c of trackers) {
    assert.equal(c.seqs.length, baselineCount, `Client ${c.id} missed balls (${c.seqs.length} vs ${baselineCount})`);
    allLatencies.push(...c.latenciesMs);
    c.ws?.close();
  }

  allLatencies.sort((a, b) => a - b);
  const p50 = percentile(allLatencies, 50);
  const p95 = percentile(allLatencies, 95);
  const max = allLatencies[allLatencies.length - 1] ?? 0;
  console.log(`Load test PASSED: 50 clients × ${baselineCount} balls, 15 mid-stream reconnects, 0 gaps/dups.`);
  console.log(`Live receipt latency: p50=${p50}ms, p95=${p95}ms, max=${max}ms`);
  assert.ok(max < 1000, `Max latency ${max}ms exceeded 1000ms gate`);

  if (closeEmbedded) await closeEmbedded();
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
