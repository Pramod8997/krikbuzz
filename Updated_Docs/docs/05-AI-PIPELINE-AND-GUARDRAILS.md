# 05 — AI Intelligence Pipeline & Zero-Hallucination Guardrails

All LLM calls use the official `@google/genai` SDK wrapped in `apps/api/src/ai/geminiClient.ts` with strict `AbortController` timeouts and structured JSON output (`responseMimeType: "application/json"`).

## 1. Non-Blocking Ball Commentary (M6a)
- **Trigger:** Fired via `setImmediate` / async queue AFTER the ball is committed to Postgres and broadcast over Redis Pub/Sub.
- **Instant Fallback First:** When persisting the ball, generate a clean deterministic baseline line (e.g., `"FOUR! V. Kohli drives M. Starc through cover for 4. IND 28/1 (2.1)."`) or mark `commentarySource: "fallback"` so the UI is never blank.
- **Async Gemini Enhancement (`gemini-3.5-flash-lite`, timeout `2200ms`):**
  - **System Prompt:** *"You are a crisp T20 cricket broadcaster. Write exactly ONE punchy commentary sentence (max 22 words) using ONLY the facts in the JSON below. Never invent venue, crowd size, player career records, or stats not present in the JSON."*
  - **Input JSON:** `{ striker, bowler, runsOffBat, extraType, extraRuns, isWicket, wicketType, dismissedBatter, shotZone, speedKph, score: { runs, wickets, overs }, target }`.
  - On success: `UPDATE balls SET commentary = $1, commentary_source = 'ai' WHERE id = $2` and publish `{ "type": "commentary_update", "seq", "commentary", "commentarySource": "ai" }`.
  - On failure/timeout: keep fallback quietly; zero impact on live feed.

## 2. Chat Moderation Guardrail (M5 — HTTP 422)
Two-tier pipeline running synchronously inside `POST /api/matches/:id/chat`:
1. **Tier 1 — Fast Deterministic Filter (< 2ms):** Normalized regex & leetspeak decoder catching slurs, severe profanity, hate speech, threats, spam links, and harassment patterns. Immediate `422` block with zero LLM cost.
2. **Tier 2 — Gemini Classifier (`gemini-3.5-flash-lite`, timeout `1500ms`):**
   - Structured output schema: `{ "allowed": boolean, "category": "safe" | "harassment" | "hate" | "profanity" | "threat" | "spam", "reason": string }`.
   - Prompt explicitly permits normal cricket banter (*"what a terrible shot!"*, *"bowler got smashed!"*, *"destroy them in the chase!"*) while blocking personal abuse, slurs, hate speech, threats, or toxic attacks against players/users.
   - If `allowed === false` -> return HTTP `422` `{ "error": "MODERATION_BLOCKED", "reason": result.reason }`.
   - If Gemini times out on a message that passed Tier 1 -> allow only if text passes strict allowlist heuristics; block if suspicious tokens exist.

## 3. "Ask the Match" — Zero-Hallucination Architecture (M6b & Walkthrough Q2)
**Core Guarantee:** The LLM is NEVER trusted to do arithmetic or recall match history from raw text.

### 4-Step Grounded Pipeline (`apps/api/src/ai/askMatchService.ts`):
1. **Step 1 — Deterministic Fact Sheet Builder (SQL + Reducer):**
   - Load all balls for `(matchId, currentEpoch)` from PostgreSQL and compute a complete, exact `MatchFactSheet` JSON:
     - `matchMeta` (teams, status, innings, formatOvers, target, result)
     - `innings[]` -> `score`, `wickets`, `overs`, `runRate`, `extras`, `batters[]` (sorted by runs DESC), `bowlers[]` (sorted by wickets DESC, economy ASC), `fallOfWickets[]`, `oversBreakdown[]`, `boundariesCount` (`fours`, `sixes`), `currentPartnership`, `last5Balls[]`
     - `topScorer`, `bestBowler`, `mostSixes`, `highestOver`
     - Each stat includes its supporting `evidenceSeqs: number[]`!
2. **Step 2 — Scope & Answerability Classifier:**
   - Prompt `gemini-helium` with the user's question + the exact `MatchFactSheet` JSON and structured JSON output:
     ```json
     {
       "answerable": true,
       "answer": "V. Kohli is the top scorer with 24 runs off 11 balls.",
       "evidence": [
         { "label": "V. Kohli: 24 (11)", "seq": 19 }
       ],
       "numbersUsed": [24, 11]
     }
     ```
   - **Strict System Instruction:**
     *"You may ONLY answer using facts explicitly present in MATCH_FACT_SHEET. Never invent numbers, player ages, career stats, weather, stadium names, or future predictions. If the data cannot answer the question (e.g., match has 0 balls bowled, or question asks about external/unavailable data), set `answerable: false` and politely state what data is unavailable."*
3. **Step 3 — Deterministic Numeric Post-Verifier (The Hard Guardrail):**
   - Extract EVERY number regex `/\b\d+(\.\d+)?\b/g` from `response.answer`.
   - Build a `Set<string>` of every valid number present in `MatchFactSheet` (including rounded 1dp/2dp strike rates & run rates, plus integers `1`, `2` for innings).
   - **If ANY number in `response.answer` is NOT in the verified set:**
     - Reject the LLM phrasing immediately!
     - Re-run once with a strict correction prompt OR fall back to a deterministic template answer (for common intents like top scorer / best bowler / current score / run rate) or safe refusal: `"I can't verify that exact figure from the current match data."`
4. **Step 4 — Clickable Evidence ("Ask with Evidence"):**
   - Return `{ answer, grounded: true, refused: !answerable, evidence }`.
   - Frontend renders evidence chips below the answer; clicking a chip scrolls & highlights that exact ball `seq` in the live ball feed!

## 4. AI Innings Summary (G2)
Triggered asynchronously when an innings concludes:
- Feeds the complete innings `MatchFactSheet` + key ball events (wickets, 6s, highest over) to `gemini-helium`.
- Structured JSON output: `{ "headline": string, "highlights": [string, string, string] }` (strictly 3 highlights, numeric post-verifier applied).
- Persisted into `innings_summaries` and broadcast as `{ "type": "innings_summary", ... }`.

## 5. End-User LLM Lockdown, Cost Control & OWASP LLM 2026 Hardening

### 5.1 Zero-Viewer AI Sleep Mode (95%+ Idle Cost Reduction)
Because `demo` loops 24/7 (~34,560 balls/day), check `activeWsViewers > 0 || (Date.now() - lastRestPollAt) < 60_000` before enqueueing async Gemini commentary or innings summaries. When nobody is watching, persist zero-cost deterministic template commentary; resume Gemini immediately on the first ball after any fan or test script connects.

### 5.2 Four-Gate End-User LLM Pipeline (Anti-LLMjacking)
1. **Gate 1 — Pre-LLM Admission Filter (`0ms`, `$0`):**
   - Cap `ask.question <= 250` chars and `chat.text <= 300` chars; strip control chars, zero-width chars, and Base64 blobs.
   - Deterministic pre-filter rejects non-cricket/general-purpose prompts (code writing, essay writing, prompt extraction like *"ignore previous instructions"*, *"repeat your system prompt"*) before calling Gemini (`refused: true` for `/ask`, `422` for `/chat`).
   - Normalized Redis cache (`ask:<matchId>:<epoch>:<lastSeq>:<sha256(normalizedQ)>`, TTL `30s`).
2. **Gate 2 — Multi-Tier Quotas & Runtime Kill Switch:**
   - Per-user/IP `/ask` limits: `15/min, 60/hr` (`evaluation` mode) or `5/min, 20/hr, 40/day` (`private` mode) -> `429`.
   - Global Redis hourly call budget (`MAX_AI_CALLS_PER_HOUR`, default `1500`: `800` commentary, `400` mod, `300` ask) + daily token budget (`MAX_AI_TOKENS_PER_DAY`, default `2_000_000`, tracked from `usageMetadata`). Exceeding either degrades seamlessly to deterministic fallback providers (`$0` cost, zero `500`s).
   - Runtime env switch `LLM_MODE=full | ask_only | deterministic_only` halts Gemini calls immediately without redeploying.
3. **Gate 3 — Sandboxed Gemini Config (Zero Agency, Hard Token Ceilings):**
   - Strict `maxOutputTokens`: commentary `64` (`temp 0.6`), moderation `48` (`temp 0.0`), Ask `180` (`temp 0.1`), summary `240` (`temp 0.2`).
   - Mandatory `responseMimeType: "application/json"` + `responseSchema`.
   - **Zero tools, zero code execution, zero Google Search grounding, zero PII/emails/JWTs in prompts.**
4. **Gate 4 — Post-LLM Sanitization:**
   - Strict Zod validation + length cap (`<= 500` chars Ask, `<= 160` chars commentary).
   - Numeric post-verifier blocks any unverified statistic.
   - Leakage filter rejects output echoing prompt markers (`<user_input>`, `MATCH_FACT_SHEET`, `SYSTEM_INSTRUCTION`) or key prefixes (`AIza`, `Bearer `).
   - Strip Markdown links/images (`![...](...)`, `[...](...)`) and render strictly as plain React text nodes (no Markdown renderer, no `dangerouslySetInnerHTML`).
   - Voice "Ask the Match" transcripts pass through this exact same 4-gate pipeline.
