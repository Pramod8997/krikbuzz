# 12 — Production Deployment Blueprint: Cloudflare + Vercel Frontend + Realtime Backend

## 1. Recommended Production Topology (Single-Domain Edge Routing)

Because Vercel Serverless/Edge Functions cannot host persistent stateful WebSocket hubs or infinite background simulators, deploy the **React/Vite PWA on Vercel** and the **Dual Fastify API + WS Hub + Postgres + Redis** on a container host (VPS with Docker Compose, Railway, Render, or Fly.io in **Mumbai `bom` / Bengaluru / Singapore `sin`** for lowest India latency), unified behind **Cloudflare Edge**:

```text
                       ┌──────────────────────────────────────────┐
  Mobile / Evaluator   │  Cloudflare Edge (India PoPs: BLR/BOM)   │
  https://krikbuzz...  │  • TLS Full (Strict) + HTTP/3 + Brotli   │
                       │  • WAF + DDoS Protection                 │
                       │  • Smart Path Routing (Origin Rules /    │
                       │    Cloudflare Worker Reverse Proxy)      │
                       └───────────┬──────────────────┬───────────┘
                                   │                  │
                 /* (SPA, PWA,     │                  │ /api/* and /ws*
                 static assets)    │                  │ (REST + WSS)
                                   ▼                  ▼
                     ┌──────────────────────┐  ┌─────────────────────────────┐
                     │ Vercel CDN           │  │ Cloudflare Tunnel / Origin  │
                     │ (apps/web Vite PWA)  │  │ -> Nginx -> api-1 & api-2   │
                     │ • Immutable assets   │  │ -> PostgreSQL 16 + Redis 7  │
                     └──────────────────────┘  └─────────────────────────────┘
```

### Why Unified Single-Domain Routing Beats Split Subdomains (`app.` vs `api.`)
1. **Zero CORS Preflight Penalty:** Same-origin `/api/*` eliminates `OPTIONS` preflight round-trips on every `POST` (`predictions`, `chat`, `ask`), cutting perceived mobile latency by 50–120ms per action.
2. **One URL for Automated Evaluators:** Any test runner pointing at `https://krikbuzz.yourdomain.com` automatically resolves `/`, `/api/health`, `/api/matches/demo/balls`, and `wss://krikbuzz.yourdomain.com/ws?matchId=demo&since=0`.
3. **Alternative Split-Domain Mode (Also Supported):** If deploying on free `*.vercel.app` without a custom domain on Cloudflare, set `VITE_API_BASE_URL=https://api.yourdomain.com` and `VITE_WS_BASE_URL=wss://api.yourdomain.com` in Vercel env vars, and add the exact `https://<project>.vercel.app` origin to backend `CORS_ORIGIN` and `ALLOWED_ORIGINS`.

## 2. Frontend Deployment on Vercel (`apps/web/vercel.json`)

Create `apps/web/vercel.json` with exact SPA routing and cache headers:

```json
{
  "buildCommand": "pnpm --filter @krikbuzz/shared build && pnpm --filter @krikbuzz/web build",
  "outputDirectory": "dist",
  "rewrites": [
    { "source": "/((?!assets/|icons/|sw\.js|manifest\.webmanifest).*)", "destination": "/index.html" }
  ],
  "headers": [
    {
      "source": "/assets/(.*)",
      "headers": [
        { "key": "Cache-Control", "value": "public, max-age=31536000, immutable" }
      ]
    },
    {
      "source": "/(sw\.js|manifest\.webmanifest|index\.html)",
      "headers": [
        { "key": "Cache-Control", "value": "public, max-age=0, must-revalidate" }
      ]
    },
    {
      "source": "/(.*)",
      "headers": [
        { "key": "X-Content-Type-Options", "value": "nosniff" },
        { "key": "Referrer-Policy", "value": "strict-origin-when-cross-origin" }
      ]
    }
  ]
}
```

- **Vercel Environment Variables (Public Only — NEVER Secrets!):**
  - `VITE_API_BASE_URL` (empty string `""` for unified Cloudflare domain, or `https://api.yourdomain.com` for split domain)
  - `VITE_WS_BASE_URL` (empty string `""` to auto-derive `wss://${location.host}/ws`, or `wss://api.yourdomain.com`)

## 3. Cloudflare Edge Configuration Checklist (Critical Gotchas)

Configure these exact settings in Cloudflare Dashboard to prevent common Vercel/WebSocket breakages:

1. **SSL/TLS Mode:** Set to **`Full (Strict)`**. (NEVER use `Flexible` — causes infinite HTTPS redirect loops with Vercel.)
2. **Rocket Loader:** Set to **`OFF`**. (Rocket Loader rewrites `<script>` loading and breaks Vite/React hydration and Service Worker registration.)
3. **Network -> WebSockets:** Set to **`ON`** + enable **HTTP/3 (with QUIC)** and **Brotli** compression.
4. **ACME Certificate Exemption:** Add a Cache/WAF skip rule for `/.well-known/acme-challenge/*` so Vercel's TLS certificate renewal never fails when Cloudflare proxies the domain.
5. **Cloudflare Cache Rules (Prevent Stale Live Data):**
   - `URI Path starts with /ws` -> **Bypass Cache**
   - `URI Path starts with /api/` -> **Bypass Cache**
   - `URI Path equals /sw.js` or `/index.html` -> **Bypass Cache** (respect origin `max-age=0, must-revalidate`)
   - `URI Path starts with /assets/` -> **Eligible for Cache** (respect origin 1-year immutable header)
6. **Cloudflare WAF / Bot Rules (Protect WS Upgrades):**
   - Skip interactive JS/Managed Challenges on `/ws` and `/api/health` (an interactive HTML challenge on an HTTP 101 WebSocket upgrade breaks WS clients with a `403`).
   - Note: Cloudflare WAF inspects only the initial HTTP 101 upgrade request, not individual WS frames—so backend validation (`maxPayload: 16384`, auth, moderation) remains mandatory.
7. **Cloudflare Idle Timeouts & Edge Restarts:**
   - Cloudflare closes idle WebSocket connections (~100–125s read/idle timeouts) and periodically restarts edge servers during deployments (sending close code `1001`).
   - **Our defense:** Server sends WS protocol `ping` frames every **`20s`** (well under Cloudflare's 100s timeout), and the browser client treats close code `1001` as a normal transparent reconnect with `?since=<lastSeq>` and zero UI error flash!
8. **True Client IP Behind Cloudflare + Nginx:**
   - Backend reads real client IP from `CF-Connecting-IP` (falling back to `X-Forwarded-For` via Fastify `trustProxy: true`).
   - Nginx config includes `real_ip_header CF-Connecting-IP;` so rate limiters and `MAX_WS_PER_IP` track actual end users rather than Cloudflare edge IPs.

## 4. Optional Unified Cloudflare Worker Router (`infra/cloudflare-worker/src/index.ts`)
Include a lightweight, ready-to-deploy Cloudflare Worker router in `infra/cloudflare-worker/` with `wrangler.toml` so a single custom domain seamlessly fronts both Vercel and the backend origin:
- Routes `/api/*` and `/ws*` (preserving WebSocket `Upgrade: websocket` header) -> `BACKEND_ORIGIN` (e.g., Cloudflare Tunnel hostname or container origin).
- Routes all other paths (`/*`) -> `VERCEL_ORIGIN` (`https://<project>.vercel.app`), preserving `Host` / SNI headers cleanly.

## 5. End-to-End India Latency Budget (Cloudflare Edge + Mumbai Origin)

| Hop / Stage | Target Latency | Optimization |
|---|---|---|
| Mobile -> Cloudflare PoP (BLR/BOM) | `15–30 ms` | Anycast edge + HTTP/3 QUIC |
| Static SPA Shell + Assets | `< 35 ms` | Vercel CDN + immutable `/assets/*` + PWA SW cache (`0 ms` repeat!) |
| Cached REST (`GET /matches`, `/leaderboard`) | `30–65 ms` | Redis pre-serialized JSON + single-domain (no CORS preflight) |
| Live Ball Commit -> WS Fan-out to Client | `60–180 ms` | Short PG TX (`12ms`) + Redis Pub/Sub (`3ms`) + `TCP_NODELAY` + pre-encoded WS buffer |
| AI Commentary Enrichment (Async) | `450–900 ms` | Non-blocking (`0 ms` impact on live score) via `gemini-3.5-flash-lite` |

## 6. Origin Lockdown (Prevent Direct-IP WAF Bypass)
- **Primary (Recommended):** Run **`cloudflared`** (Cloudflare Tunnel) as a Docker Compose sidecar routing outbound to Cloudflare Edge and forwarding internally to `http://nginx:80`. Expose **zero** public inbound ports (`80`, `443`, `5432`, `6379`, `9090`) on the VPS firewall.
- **Fallback (Direct DNS Origin):** Lock host firewall (`ufw`/Security Group) so `80`/`443` accept traffic ONLY from official Cloudflare IPv4/IPv6 ranges, enable Cloudflare **Authenticated Origin Pulls (mTLS)** in Nginx, and restrict `set_real_ip_from` to Cloudflare CIDRs so `CF-Connecting-IP` cannot be spoofed.
- **Database & Redis Isolation:** Bind `postgres` (`5432`), `redis` (`6379`), and API internal metrics (`9090`) strictly to the private Docker bridge network (`expose:`, never public `ports: 0.0.0.0:...` in production compose).
