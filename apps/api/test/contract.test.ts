import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";

process.env.USE_EMBEDDED_DB = "1";
process.env.JWT_SECRET = "test-secret-key-min-32-characters-long";

import { buildApp, type BuiltApp } from "../src/app.ts";

let built: BuiltApp;
let baseUrl: string;
let wsUrl: string;

describe("Frozen API & WebSocket contract tests", () => {
  before(async () => {
    built = await buildApp({ startSimulator: false });
    await built.app.listen({ port: 0, host: "127.0.0.1" });
    const addr = built.app.server.address() as AddressInfo;
    baseUrl = `http://127.0.0.1:${addr.port}`;
    wsUrl = `ws://127.0.0.1:${addr.port}/ws`;
  });

  after(async () => {
    await built.app.close();
  });

  it("GET /api/health returns 200 ok", async () => {
    const res = await fetch(`${baseUrl}/api/health`);
    assert.equal(res.status, 200);
    const body = (await res.json()) as { status: string; db: string; redis: string };
    assert.equal(body.status, "ok");
    assert.equal(body.db, "ok");
    assert.equal(body.redis, "ok");
  });

  it("enforces signup role=fan, normalized duplicate email 409, login 401, and admin-only simulate", async () => {
    const signupRes = await fetch(`${baseUrl}/api/auth/signup`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ email: "TestFan@Example.com", password: "Password123!", name: "Test Fan", role: "admin" }),
    });
    assert.equal(signupRes.status, 201);
    const signupData = (await signupRes.json()) as { token: string; user: { role: string; email: string } };
    assert.equal(signupData.user.role, "fan");
    assert.equal(signupData.user.email, "testfan@example.com");

    const dupRes = await fetch(`${baseUrl}/api/auth/signup`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ email: "testfan@example.com", password: "Password123!", name: "Dup" }),
    });
    assert.equal(dupRes.status, 409);

    const badLogin = await fetch(`${baseUrl}/api/auth/login`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ email: "testfan@example.com", password: "wrong" }),
    });
    assert.equal(badLogin.status, 401);

    const unauthSim = await fetch(`${baseUrl}/api/matches/demo/simulate`, { method: "POST" });
    assert.equal(unauthSim.status, 401);

    const fanSim = await fetch(`${baseUrl}/api/matches/demo/simulate`, {
      method: "POST",
      headers: { authorization: `Bearer ${signupData.token}` },
    });
    assert.equal(fanSim.status, 403);

    const adminLogin = await fetch(`${baseUrl}/api/auth/login`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ email: "admin@krikbuzz.live", password: process.env.ADMIN_SEED_PASSWORD ?? "Admin@1234" }),
    });
    assert.equal(adminLogin.status, 200);
    const adminData = (await adminLogin.json()) as { token: string };

    // Ask with 0 balls bowled -> refused cleanly
    const askZero = await fetch(`${baseUrl}/api/matches/demo/ask`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ question: "Who is top scorer?" }),
    });
    assert.equal(askZero.status, 200);
    const askZeroBody = (await askZero.json()) as { refused: boolean; grounded: boolean };
    assert.equal(askZeroBody.refused, true);
    assert.equal(askZeroBody.grounded, true);

    // Submit prediction for Over 1 BEFORE Over 1 starts
    const predOk = await fetch(`${baseUrl}/api/matches/demo/predictions`, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${signupData.token}` },
      body: JSON.stringify({ innings: 1, over: 1, bucket: "6-10" }),
    });
    assert.equal(predOk.status, 201);

    // Duplicate prediction for Over 1 -> 409
    const predDup = await fetch(`${baseUrl}/api/matches/demo/predictions`, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${signupData.token}` },
      body: JSON.stringify({ innings: 1, over: 1, bucket: "11+" }),
    });
    assert.equal(predDup.status, 409);

    // Simulate 1st ball of Over 1 (even a wide locks Over 1)
    const sim1 = await fetch(`${baseUrl}/api/matches/demo/simulate`, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${adminData.token}` },
      body: JSON.stringify({ forceEvent: "four" }),
    });
    assert.equal(sim1.status, 200);
    const sim1Body = (await sim1.json()) as { ok: boolean; ball: { seq: number; runsOffBat: number } };
    assert.equal(sim1Body.ok, true);
    assert.equal(sim1Body.ball.seq, 1);

    // Another user tries to predict Over 1 after ball 1 -> 409 PREDICTION_LOCKED
    const fan2Signup = await fetch(`${baseUrl}/api/auth/signup`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ email: "fan2@example.com", password: "Password123!", name: "Fan Two" }),
    });
    const fan2 = (await fan2Signup.json()) as { token: string };
    const predLocked = await fetch(`${baseUrl}/api/matches/demo/predictions`, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${fan2.token}` },
      body: JSON.stringify({ innings: 1, over: 1, bucket: "0-5" }),
    });
    assert.equal(predLocked.status, 409);

    // Complete Over 1 (5 more legal balls of 1 four + 4 dots? Let's simulate 5 balls with four/six)
    for (let i = 0; i < 5; i++) {
      const r = await fetch(`${baseUrl}/api/matches/demo/simulate`, {
        method: "POST",
        headers: { "content-type": "application/json", authorization: `Bearer ${adminData.token}` },
        body: JSON.stringify({ forceEvent: i === 0 ? "four" : "wide" }),
      });
      assert.equal(r.status, 200);
    }
    // Wait until 6 legal balls are bowled to finish over 1
    let matchesRes = await fetch(`${baseUrl}/api/matches`);
    let matchesBody = (await matchesRes.json()) as { matches: Array<{ scorecard: { innings1: { legalBalls: number } } }> };
    while (matchesBody.matches[0].scorecard.innings1.legalBalls < 6) {
      await fetch(`${baseUrl}/api/matches/demo/simulate`, {
        method: "POST",
        headers: { "content-type": "application/json", authorization: `Bearer ${adminData.token}` },
        body: JSON.stringify({ forceEvent: "four" }),
      });
      matchesRes = await fetch(`${baseUrl}/api/matches`);
      matchesBody = (await matchesRes.json()) as { matches: Array<{ scorecard: { innings1: { legalBalls: number } } }> };
    }

    // Leaderboard now reflects scored prediction for Over 1
    const lbRes = await fetch(`${baseUrl}/api/matches/demo/leaderboard`);
    assert.equal(lbRes.status, 200);
    const lbBody = (await lbRes.json()) as { leaderboard: Array<{ name: string; points: number }> };
    assert.equal(lbBody.leaderboard.length, 1);
    assert.equal(lbBody.leaderboard[0].name, "Test Fan");

    // GET /balls?since=2
    const ballsRes = await fetch(`${baseUrl}/api/matches/demo/balls?since=2`);
    assert.equal(ballsRes.status, 200);
    const ballsBody = (await ballsRes.json()) as { balls: Array<{ seq: number }> };
    assert.ok(ballsBody.balls.length > 0);
    assert.ok(ballsBody.balls.every((b) => b.seq > 2));

    // Malformed since returns 400
    const badSince = await fetch(`${baseUrl}/api/matches/demo/balls?since=-5`);
    assert.equal(badSince.status, 400);

    // Chat moderation 422 & rate limit 429
    const abuseRes = await fetch(`${baseUrl}/api/matches/demo/chat`, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${signupData.token}` },
      body: JSON.stringify({ text: "stfu id1ot" }),
    });
    assert.equal(abuseRes.status, 422);

    // Abusive attempt counts toward the 5-per-10s window, so 4 more succeed and 6th attempt gets 429
    for (let i = 1; i <= 4; i++) {
      const okChat = await fetch(`${baseUrl}/api/matches/demo/chat`, {
        method: "POST",
        headers: { "content-type": "application/json", authorization: `Bearer ${signupData.token}` },
        body: JSON.stringify({ text: `Great boundary #${i}!` }),
      });
      assert.equal(okChat.status, 201);
    }
    const rlChat = await fetch(`${baseUrl}/api/matches/demo/chat`, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${signupData.token}` },
      body: JSON.stringify({ text: "Sixth message in 10s" }),
    });
    assert.equal(rlChat.status, 429);
    assert.ok(rlChat.headers.get("retry-after"));

    // Ask the match: grounded answer + out-of-scope refusal
    const askTop = await fetch(`${baseUrl}/api/matches/demo/ask`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ question: "Who is the top scorer so far?" }),
    });
    assert.equal(askTop.status, 200);
    const askTopBody = (await askTop.json()) as { grounded: boolean; refused: boolean; evidence: Array<{ seq: number }> };
    assert.equal(askTopBody.grounded, true);
    assert.equal(askTopBody.refused, false);
    assert.ok(askTopBody.evidence.length > 0);

    const askWeather = await fetch(`${baseUrl}/api/matches/demo/ask`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ question: "What is Kohli's IPL 2024 salary?" }),
    });
    assert.equal(askWeather.status, 200);
    const askWeatherBody = (await askWeather.json()) as { refused: boolean };
    assert.equal(askWeatherBody.refused, true);

    // WebSocket replay + live delivery test
    const receivedSeqs: number[] = [];
    await new Promise<void>((resolve, reject) => {
      const ws = new WebSocket(`${wsUrl}?matchId=demo&since=2`);
      const timer = setTimeout(() => reject(new Error("WS timeout")), 5000);
      ws.onmessage = async (ev) => {
        const msg = JSON.parse(String(ev.data)) as { type: string; seq?: number };
        if (msg.type === "ball" && typeof msg.seq === "number") {
          receivedSeqs.push(msg.seq);
        }
        if (msg.type === "replay_complete") {
          // Trigger one more live ball over REST while connected
          await fetch(`${baseUrl}/api/matches/demo/simulate`, {
            method: "POST",
            headers: { "content-type": "application/json", authorization: `Bearer ${adminData.token}` },
            body: JSON.stringify({ forceEvent: "six" }),
          });
        }
        if (receivedSeqs.length > ballsBody.balls.length) {
          clearTimeout(timer);
          ws.close();
          resolve();
        }
      };
      ws.onerror = () => reject(new Error("WS error"));
    });

    assert.equal(receivedSeqs.length, ballsBody.balls.length + 1);
    for (let i = 1; i < receivedSeqs.length; i++) {
      assert.equal(receivedSeqs[i], receivedSeqs[i - 1] + 1);
    }
  });
});
