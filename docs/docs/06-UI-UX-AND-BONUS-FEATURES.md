# 06 — Broadcast UI/UX Design System & Bonus Features

## 1. Visual Design System (Apple TV + JioHotstar + JioTV + Netflix)
- **Palette:**
  - Canvas: `#0A0D12` (Obsidian broadcast dark)
  - Elevated Surface / Cards: `#131822` with subtle `1px solid rgba(255,255,255,0.08)`
  - Live Pulse Accent: `#EF4444` (Live dot) & `#22C55E` (Boundary/6/Win energy)
  - Electric Cricket Accent: `#38BDF8` (Selected states, interactive timeline scrubber)
  - Wicket Alert Accent: `#F43F5E`
  - Gold Leaderboard / Prediction Accent: `#F59E0B`
- **Typography:**
  - Clean geometric sans (`Inter` / system-ui), **mandatory `font-variant-numeric: tabular-nums`** on all scores, overs, run rates, countdowns, and leaderboard points so numbers never jitter during live updates.
- **Mobile-First Layout (375px primary, scales gracefully to 1280px 3-column command centre on desktop):**
  1. **Sticky Broadcast Header:** Teams, live score (`IND 48/2`), overs (`3.4`), CRR / RRR, Live/Reconnecting/Offline pill, and JioTV-inspired **"Catch Up / Jump to Live"** button whenever user scrolls back in history.
  2. **Recent Balls Strip + Interactive Match Timeline:** Horizontal scrollable over pills color-coded (`W` red, `6` emerald, `4` sky, `Wd/Nb` amber, dots muted). Tapping any wicket/boundary marker jumps to that ball without disconnecting the live stream.
  3. **Bottom Tab Bar (Mobile) / Split Panels (Desktop):**
     - **Live Feed** (Ball-by-ball + inline AI commentary badge + Innings Summary cards)
     - **Scorecard** (Full batting, bowling, extras, fall of wickets — works 100% offline)
     - **Predict** (Prediction Arena: active next-over countdown card, 3 large tactile bucket buttons `0-5`, `6-10`, `11+`, lock status, instant score pop-ups, personal streak + Live Leaderboard)
     - **Chat** (Realtime fan chat, rate-limit cooldown indicator, clear inline moderation error banner on 422)
     - **Ask AI** ("Ask the Match" chat + quick suggestion pills + Voice mic button + clickable Evidence chips)

## 2. Signature Feature: "While You Were Away" (Netflix + JioTV Catch-Up)
When the client reconnects after being disconnected (`replayedCount >= 2`):
- Automatically compute a client-side instant recap from the replayed balls:
  - Runs scored while away, wickets fallen (with batter names), boundaries hit (`4s` and `6s`), and whether any of the user's predictions were scored!
- Display a sleek dismissible bottom-sheet / banner: **"While you were away (7 balls missed): 14 runs, 1 wicket (R. Sharma b Starc), +10 prediction pts!"** with a **"Back to Live"** CTA.

## 3. Accessibility (M7)
- `aria-live="polite"` region announcing each new ball summary; `aria-live="assertive"` on wickets.
- Full keyboard navigation (`Tab`, `Enter`, `Space`, `Escape` for modals) with visible focus rings (`focus-visible:ring-2`).
- High-contrast text (`>= 4.5:1` WCAG AA) and semantic landmarks (`<header>`, `<main>`, `<nav>`, `<section>`).
- Dedicated Loading skeletons, Empty states (e.g., "First ball coming up...", "No predictions yet"), and Error states with retry actions.

## 4. Bonus Features (+30 Points)

### Bonus 1 — Web Push Wicket Notifications
- Generate VAPID keys via `npx web-push generate-vapid-keys` (auto-generated fallback in dev if env unset).
- Service Worker (`apps/web/src/sw.ts`) listens to `push` event and calls `self.registration.showNotification("WICKET! V. Kohli OUT!", { body: "IND 48/2 (3.4) — Caught off Starc", tag: "wicket-seq-22" })`.
- Header bell toggle subscribes via `PushManager.subscribe` and POSTs to `/api/push/subscribe`.
- Backend triggers `sendWicketPushNotifications(ball)` asynchronously on every `ball.isWicket === true`.

### Bonus 2 — Offline-First PWA Scorecard
- Configured via `vite-plugin-pwa` with `injectManifest` strategy and complete Web App Manifest (installable icons, standalone display, theme `#0A0D12`).
- Every live ball & scorecard sync writes asynchronously to IndexedDB (`krikbuzz-offline-db`: stores `matchMeta`, `balls`, `leaderboard`, `lastSeq`).
- On `window` `offline` event (or airplane mode):
  - App stays 100% functional for viewing the cached Scorecard, Ball Feed, and Leaderboard.
  - Persistent amber banner: **"Offline — Showing cached scorecard up to Over 3.4 (Seq #22)"**.
  - On `online` event: WS auto-reconnects with `?matchId=demo&since=22`, replays missed balls, updates IndexedDB, and triggers the **"While You Were Away"** recap!

### Bonus 3 — Voice "Ask the Match"
- Uses browser `SpeechRecognition` / `webkitSpeechRecognition` (`en-IN` / `en-US`).
- Animated pulsing microphone button inside the "Ask AI" tab; live interim transcript shown while speaking; auto-submits to `POST /api/matches/:id/ask` on final transcript.
- Optional "Read Answer Aloud" toggle using `window.speechSynthesis`.
- Graceful fallback tooltip if browser lacks SpeechRecognition API.
