# 06 — Broadcast UI/UX Architecture & Bonus Features

> **Visual Tokens, Dual Themes & SVG-Only Icon Rules:** See `@docs/14-FRONTEND-DESIGN-SYSTEM.md` for exact Tailwind v4 `@theme` CSS variables, Broadcast Pro Hybrid layouts, and the strict **Zero-Emoji / SVG-Only** rule.

## 1. Core UX Architecture (Broadcast Pro Hybrid)
Combines Apple Sports Live Activity precision, F1 TV telemetry, JioHotstar zero-tab predictions, and Netflix catch-up resumption across both mobile (`390x844`) and desktop (`1280px+` 3-column Command Centre):

1. **Morphing Live Activity Score Stage:** Team crest SVGs, live score (`IND 54/2`), overs (`4.2`), CRR / RRR, 1-tap Stadium Dark / Daylight theme toggle, Push Bell SVG toggle, and Connection/Sync status (`LIVE • 42ms • #042`). Collapses into a compact sticky pill on scroll.
2. **F1 Tactical Telemetry & Interactive Manhattan Timeline:** Live SVG over-by-over bar chart with wicket pins + delivery speed/shot-zone ticker. Tapping any over jumps straight to those balls and surfaces a floating **"Jump to Live"** button without disconnecting WebSocket play.
3. **Zero-Tab Pre-Over Prediction Drawer:** Surfaces right under the telemetry bar whenever the next over is open (`0-5`, `6-10`, `11+`), locks instantaneously on delivery 1, and awards live points (`+10` / `+3`) with streak tracking.
4. **Core Views (Floating Frosted Glass Bottom Dock on Mobile / 3-Column Grid on Desktop):**
   - **Live Feed:** Ball-by-ball cards with SVG event badges (`4`, `6`, `W`, `WD`, `NB`), async AI commentary shimmer -> verified badge, and AI Innings Summary highlight cards.
   - **Scorecard:** Full batting, bowling, extras, and fall of wickets—works 100% offline from IndexedDB.
   - **Predict & Leaderboard:** Full prediction history, personal accuracy/streak, and live ranked leaderboard (`TrophyCrownIcon` for `#1`).
   - **Fan Chat:** Realtime chat with inline rate-limit cooldown countdown (`429`) and clear community-guideline moderation alert (`422`), zero emojis in system copy.
   - **Ask AI:** Grounded "Ask the Match" Q&A + quick suggestion chips + Voice mic SVG button + clickable ball-`seq` Evidence Chips.

## 2. Signature Feature: "While You Were Away" (Netflix + JioTV Catch-Up)
When the client reconnects after disconnection (`replay_complete` with `replayedCount >= 2`):
- Automatically computes an instant client-side catch-up recap from replayed deliveries:
  - Total balls missed, runs scored while away, wickets fallen (with batter/bowler details), boundaries (`4s` & `6s`), and any prediction points scored during disconnection.
- Presents an elevated frosted catch-up bottom-sheet (styled with crisp SVG icons, zero emojis) and a full-width high-contrast **"Resume Live"** button.

## 3. Accessibility & States (M7)
- `aria-live="polite"` region announcing each delivery summary; `aria-live="assertive"` for wickets.
- Full keyboard navigation (`Tab`, `Enter`, `Space`, `Escape` for modals) with high-visibility `focus-visible` rings.
- WCAG AA contrast (`>= 4.5:1`) verified in both **Stadium Dark** and **Daylight Pitch & Ink** themes.
- Explicit Skeleton Loading states, Empty states ("Waiting for first delivery...", "No predictions submitted yet"), and Error states with retry actions.

## 4. Bonus Features (+30 Points)

### Bonus 1 — Web Push Wicket Notifications
- Generate VAPID keys via `npx web-push generate-vapid-keys` (auto-generated dev fallback if env unset).
- Service Worker (`apps/web/src/sw.ts`) listens to `push` and triggers `self.registration.showNotification("WICKET: V. Kohli OUT", { body: "IND 48/2 (3.4) - Caught off M. Starc", tag: "wicket-seq-22", icon: "/icons/icon-192.png" })` (plain crisp text + PNG/SVG app icon, no emojis).
- Header bell SVG toggle subscribes via `PushManager.subscribe` and POSTs to `/api/push/subscribe` (protected by server-side HTTPS/host SSRF allowlist).
- Backend dispatches `sendWicketPushNotifications(ball)` asynchronously in batches of 25 on every `ball.isWicket === true`, pruning expired `404`/`410` endpoints automatically.

### Bonus 2 — Offline-First PWA Scorecard
- Configured via `vite-plugin-pwa` (`injectManifest`) with installable Web App Manifest (`standalone`, crisp SVG/PNG icons, theme `#07090d`).
- Workbox strictly **excludes `/api/*`** from SW HTTP caching (prevents auth/stale-data cache poisoning); offline match data is persisted exclusively in IndexedDB (`krikbuzz-offline-db`: stores `matchMeta`, `balls`, `leaderboard`, `lastSeq`).
- On `window` `offline` event (or airplane mode):
  - Cached Scorecard, Ball Feed, and Leaderboard remain 100% interactive.
  - Persistent amber status bar with `WifiOff` SVG icon: **"Offline - Showing cached scorecard up to Over 3.4 (Seq #22)"**.
  - On `online` event: WS auto-reconnects with `?matchId=demo&since=22`, replays missed balls in order, updates IndexedDB, and triggers the **"While You Were Away"** catch-up sheet.

### Bonus 3 — Voice "Ask the Match"
- Uses browser `SpeechRecognition` / `webkitSpeechRecognition` (`en-IN` / `en-US`).
- `Mic` SVG button inside Ask AI morphs into an animated 4-bar `VoiceWaveIcon` while listening; displays live interim transcript and auto-submits to `POST /api/matches/:id/ask` (passing through the exact same 4-gate LLM lockdown pipeline).
- Optional "Read Answer Aloud" toggle (`Volume2` SVG) using `window.speechSynthesis`.
- Graceful disabled tooltip when browser lacks SpeechRecognition API.
