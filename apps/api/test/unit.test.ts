import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { hashPassword, verifyPassword } from "../src/auth.ts";
import { deterministicModerationCheck, extractVerifiedNumbers, verifyAnswerNumbers } from "../src/ai/services.ts";

describe("API unit checks", () => {
  it("hashes and verifies passwords with per-user salt", async () => {
    const h1 = await hashPassword("Secret123!");
    const h2 = await hashPassword("Secret123!");
    assert.notEqual(h1, h2);
    assert.equal(await verifyPassword("Secret123!", h1), true);
    assert.equal(await verifyPassword("wrong", h1), false);
  });

  it("blocks leetspeak abuse and spam links while allowing cricket banter", () => {
    assert.equal(deterministicModerationCheck("What a killer yorker by Bumrah!").allowed, true);
    assert.equal(deterministicModerationCheck("Bumrah destroyed his stumps!").allowed, true);
    assert.equal(deterministicModerationCheck("stfu u id1ot").allowed, false);
    assert.equal(deterministicModerationCheck("join https://t.me/spam for free coins").allowed, false);
  });

  it("rejects hallucinated numbers in AI numeric post-verifier", () => {
    const facts = { runs: 48, wickets: 2, overs: "3.4", striker: { name: "V. Kohli", runs: 24, balls: 11 } };
    const verified = extractVerifiedNumbers(facts);
    assert.equal(verifyAnswerNumbers("V. Kohli has 24 runs off 11 balls.", verified), true);
    assert.equal(verifyAnswerNumbers("V. Kohli has 100 runs off 11 balls.", verified), false);
  });
});
