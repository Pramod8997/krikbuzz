# 14 — Frontend Design System: Broadcast Pro Hybrid (Strict SVG-Only, Zero Emojis)

This document is the authoritative visual and component specification for `apps/web`. Antigravity MUST follow these exact tokens, layouts, and SVG iconography rules so the shipped UI matches a flagship live sports broadcast product—never a generic Tailwind dashboard.

## 1. Visual Direction: "Broadcast Pro Hybrid"
Synthesizes four proven live-sports UX patterns into one cohesive interface:
1. **Apple Sports Live Activity Precision:** Team-color atmospheric top wash, ultra-legible `tabular-nums` hero score, zero box-border clutter, and a morphing top Live Score Pill that collapses cleanly on scroll.
2. **F1 TV Tactical Telemetry HUD:** Monospace telemetry (`JetBrains Mono` / `SF Mono`) for delivery speed (`144.2 kph`), shot zones, live Manhattan over-by-over mini bar chart, and a real-time sync telemetry pill (`LIVE • 38ms • #042`).
3. **JioHotstar Zero-Tab Pre-Over Predictions:** A compact, thumb-friendly next-over prediction strip (`0-5`, `6-10`, `11+`) that surfaces directly beneath the telemetry HUD before an over locks so fans never miss a ball while playing.
4. **Adaptive Dual-Theme Craft (Stadium Dark + Daylight Pitch & Ink):** Ships in **Stadium Dark** by default with a 1-tap header toggle to **Daylight Pitch & Ink** for crisp outdoor readability in sunlight, persisted to `localStorage` (`krikbuzz_theme`).

---

## 2. Strict Zero-Emoji & Vector SVG Icon Policy (NON-NEGOTIABLE)
- **ZERO UNICODE EMOJIS ANYWHERE:** Never use Unicode emojis (`🏏`, `🔥`, `🏆`, `🔔`, `🎉`, `⚡`, `🎤`, `✅`, `❌`, etc.) in JSX, fallback commentary, push notification titles/bodies, chat placeholders, leaderboard medals, empty states, or error banners.
- **Primary Icon Library:** Use **`lucide-react` (`>= 1.96.0`)** with **static named imports ONLY** (e.g., `import { Bell, Mic, Sun, Moon, WifiOff, Send, Sparkles, ShieldAlert, Trophy, Radio, ArrowUpRight, RotateCcw } from "lucide-react"`). NEVER import the full icon barrel or `icons` map (protects our `< 120 KiB` gzipped bundle budget).
- **Icon Consistency Standards:**
  - Standard sizes: `14px` (inline metadata/chips), `16px` (buttons/badges), `18px` (navigation dock), `20px` (header controls).
  - Consistent `strokeWidth={1.75}` and `aria-hidden="true"` on decorative icons; interactive icon-only buttons MUST include `aria-label`.
- **Custom Geometric Cricket SVGs (`apps/web/src/components/icons/`):**
  Build 6 crisp, lightweight (`< 1 KiB` each), `currentColor`-aware inline SVG components:
  1. `CricketBallIcon`: Stitched seam sphere (header brand mark & boundary markers).
  2. `StumpsWicketIcon`: Three upright stumps with a dislodged bail (used for Wicket badges, Manhattan wicket pins, and push alert UI).
  3. `LivePulseIcon`: Concentric geometric broadcast ring with subtle GPU opacity pulse (`LIVE` badge).
  4. `TeamCrestBadge`: Clean geometric monogram shield (`IND` royal blue `#1D4ED8`, `AUS` gold `#CA8A04`) with crisp white/obsidian initials—never flag emojis.
  5. `TrophyCrownIcon`: Minimal geometric crown for `#1` leaderboard rank and exact `10 pt` prediction hits.
  6. `VoiceWaveIcon`: 4-bar equalizer SVG that animates scaleY during active Web Speech recognition.

---

## 3. Tailwind CSS v4 Setup & Design Tokens (`apps/web/src/index.css`)
Use **Tailwind CSS v4** via the official `@tailwindcss/vite` plugin (`vite.config.ts`). Do NOT create legacy `tailwind.config.js` or PostCSS config files. Define all tokens CSS-first using `@import "tailwindcss";`, `@theme`, and `[data-theme]` custom properties:

```css
@import "tailwindcss";

@theme {
  --font-sans: -apple-system, BlinkMacSystemFont, "SF Pro Display", "Inter", system-ui, sans-serif;
  --font-mono: "JetBrains Mono", "SF Mono", ui-monospace, SFMono-Regular, Menlo, monospace;

  --color-bg-canvas: var(--kb-bg-canvas);
  --color-bg-surface: var(--kb-bg-surface);
  --color-bg-elevated: var(--kb-bg-elevated);
  --color-bg-glass: var(--kb-bg-glass);
  --color-border-hairline: var(--kb-border-hairline);
  --color-text-primary: var(--kb-text-primary);
  --color-text-secondary: var(--kb-text-secondary);
  --color-text-muted: var(--kb-text-muted);

  --color-accent-live: var(--kb-accent-live);
  --color-accent-six: var(--kb-accent-six);
  --color-accent-four: var(--kb-accent-four);
  --color-accent-gold: var(--kb-accent-gold);
  --color-accent-warn: var(--kb-accent-warn);
}

:root,
[data-theme="dark"] {
  --kb-bg-canvas: #07090d;
  --kb-bg-surface: #10141c;
  --kb-bg-elevated: #171d29;
  --kb-bg-glass: rgba(16, 20, 28, 0.78);
  --kb-border-hairline: rgba(255, 255, 255, 0.08);
  --kb-border-specular: rgba(255, 255, 255, 0.14);
  --kb-text-primary: #f4f6fa;
  --kb-text-secondary: #a1aab9;
  --kb-text-muted: #6c7587;

  /* Strictly reserved semantic broadcast signals */
  --kb-accent-live: #ff2a4b;   /* LIVE dot, Wickets, 422 moderation error */
  --kb-accent-six: #22c55e;    /* SIX, prediction win, positive momentum */
  --kb-accent-four: #38bdf8;   /* FOUR, active timeline focus, AI Evidence chips */
  --kb-accent-gold: #f5b915;   /* #1 leaderboard crown, exact 10pt hit */
  --kb-accent-warn: #f59e0b;   /* Wide/No-ball, Free Hit, Offline banner, 429 cooldown */
}

[data-theme="light"] {
  /* Daylight Pitch & Ink — outdoor high-contrast readability */
  --kb-bg-canvas: #f6f5f0;
  --kb-bg-surface: #ffffff;
  --kb-bg-elevated: #efede6;
  --kb-bg-glass: rgba(255, 255, 255, 0.86);
  --kb-border-hairline: rgba(15, 17, 21, 0.09);
  --kb-border-specular: rgba(15, 17, 21, 0.14);
  --kb-text-primary: #0f1115;
  --kb-text-secondary: #4a5260;
  --kb-text-muted: #6f7785;

  --kb-accent-live: #c81e1e;
  --kb-accent-six: #0b6e4f;
  --kb-accent-four: #0369a1;
  --kb-accent-gold: #b45309;
  --kb-accent-warn: #d97706;
}
```

---

## 4. Typography & Numeric Precision Rules
- **Mandatory `tabular-nums`:** Apply `font-variant-numeric: tabular-nums` (`tabular-nums`) to ALL scores, overs, run rates, required run rates, speeds, countdown timers, sequence IDs, and leaderboard points. Zero horizontal jitter during 2.5s ticks.
- **Scale:**
  - Hero Score (`IND 54/2`): `clamp(2.25rem, 6vw, 3.25rem)`, weight `800`, tracking `-0.04em`, line-height `1.0`.
  - Overs & Run Rates: `13px–14px`, `font-mono`, weight `600`.
  - Micro Labels (`CRR`, `RRR`, `TARGET`, `SEQ`): `11px`, uppercase, tracking `+0.08em`, `--kb-text-muted`.
  - Commentary & Ask AI Body: `14px–15px`, line-height `1.5`, crisp primary contrast (`>= 4.5:1` WCAG AA in both themes).

---

## 5. Component Anatomy & Layout Architecture

### 5.1 Responsive Breakpoints
- **Mobile-First (`< 1024px`, tuned for `390x844`):**
  1. Sticky Apple Sports Top Bar + Morphing Live Activity Score Stage.
  2. Collapsible F1 Telemetry Strip (Manhattan mini-bars + delivery speed/zone + `LIVE • 38ms • #042`).
  3. Zero-Tab JioHotstar Pre-Over Prediction Drawer (expands cleanly when an upcoming over is open, collapses into a 1-line locked status chip once submitted or locked).
  4. Active Tab Viewport (`Live Feed`, `Scorecard`, `Predict + Leaderboard`, `Chat`, `Ask AI`).
  5. Detached **Floating Frosted Glass Bottom Dock** (`bottom: max(12px, env(safe-area-inset-bottom))`, `backdrop-filter: blur(20px) saturate(160%)`, hairline specular rim) with 5 SVG icon + micro-label items.
- **Desktop Command Centre (`>= 1024px`, optimal `1280px–1440px`):**
  - 3-column persistent grid (no bottom dock needed):
    - **Left Column (`340px`):** Live Score Stage + F1 Manhattan Telemetry + Zero-Tab Prediction Arena & Live Leaderboard.
    - **Center Column (`minmax(420px, 1fr)`):** Segmented pill toggle (`Live Commentary` | `Full Scorecard`) + Interactive Over Timeline Scrubber + AI Innings Summary cards.
    - **Right Column (`360px`):** Segmented pill toggle (`Fan Chat` | `Ask the Match AI`) with Voice mic SVG button and clickable Evidence chips.

### 5.2 Key Interactive Components
1. **Morphing Live Activity Score Stage:**
   - Top ambient gradient wash (`height: 140px`, radial blur) subtly tinted by batting team color, briefly pulsing `--kb-accent-six` on a `6`, `--kb-accent-four` on a `4`, or `--kb-accent-live` on a `WICKET`.
   - Non-blocking `1.8s` broadcast event ribbon overlays cleanly inside the score header (`SIX • MAXIMUM`, `FOUR`, `WICKET`, `FREE HIT`) with `CLS = 0` (reserved slot, `transform`/`opacity` only).
   - When the user scrolls past `120px`, collapses smoothly into a single `52px` sticky pill: `[TeamCrest] IND 54/2 (4.2)  •  LIVE 42ms`.
2. **F1 Telemetry & Manhattan Mini-Chart:**
   - Compact SVG bar chart (`height: 44px`) rendering 1 vertical bar per over (`Ov 1`..`Ov 5`), with tiny `StumpsWicketIcon` crimson pins above overs containing wickets. Tapping any over bar filters/jumps to that over in the Live Feed and surfaces a floating **"Jump to Live"** button (`Radio` SVG icon).
   - Monospace telemetry strip below: `142.8 KPH  •  COVER DRIVE  •  SEQ #026  •  SYNC 42MS`.
3. **Zero-Tab Pre-Over Prediction Strip:**
   - Shows target over (`PREDICT OVER 5`), thin animated countdown bar (balls remaining in current over), and 3 full-width tactile bucket buttons (`0-5`, `6-10`, `11+`).
   - Optimistic selection state with subtle haptic (`navigator.vibrate?.(15)`), instant `LOCKED` badge (lock SVG icon) the moment delivery 1 of that over arrives, and compact `+10 PTS` / `+3 PTS` result toast when the over finishes.
4. **Netflix-Style "While You Were Away" Catch-Up Sheet:**
   - Triggered automatically when `replay_complete` reports `replayedCount >= 2`.
   - Frosted bottom-sheet modal with subtle scrim: headline (`7 Balls Missed While Offline`), 3 high-contrast metric tiles (`Runs Added`, `Wickets`, `Prediction Points`), concise wicket/boundary bullets with SVG icons, and a full-width high-contrast **"Resume Live"** button.
5. **Ask the Match ("Ask with Evidence"):**
   - Quick-prompt suggestion chips (`Top scorer?`, `Best bowler?`, `Last over summary?`, `Required run rate?`).
   - Input bar with `Mic` SVG button (turns into animated `VoiceWaveIcon` when listening) and `Volume2` SVG TTS toggle.
   - Grounded answers render a crisp `Verified Match Data` (`CheckCircle2` SVG) badge + clickable monospace Evidence Chips (`SEQ #19 • V. KOHLI 24(11)`) that scroll smoothly to and pulse-highlight that exact ball card in the Live Feed.
   - Refusals render a calm, distinct `Out of Scope / Insufficient Data` (`Info` SVG) state—never styled like a crash error.

---

## 6. Motion, Accessibility & Anti-Patterns
- **Motion Physics:** Spring-calibrated easing `cubic-bezier(0.22, 1, 0.36, 1)` (`180ms–260ms`); animate ONLY `transform` and `opacity`; honor `@media (prefers-reduced-motion: reduce)` by disabling all pulses, slides, and shimmer animations.
- **Accessibility:** Semantic landmarks (`<header>`, `<main>`, `<nav>`, `<aside>`), `aria-live="polite"` for ball summaries, `aria-live="assertive"` for wickets, `focus-visible:outline-2` rings, and keyboard `Escape` dismissal for modals.
- **Explicit Anti-Patterns (Forbidden):**
  - NO Unicode emojis anywhere in source code or UI copy.
  - NO generic Tailwind `bg-slate-800 border-gray-700` card boxes everywhere; use hairline borders and surface tonal contrast (`--kb-bg-canvas` -> `--kb-bg-surface` -> `--kb-bg-elevated`).
  - NO `dangerouslySetInnerHTML` or Markdown parser for chat/AI output.
  - NO `tailwind.config.js` or PostCSS boilerplate (use `@tailwindcss/vite`).
