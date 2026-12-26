# 13 — Observability, GitLab CI/CD Pipeline & Operations Runbook

## 1. GitLab CI/CD Pipeline (`.gitlab-ci.yml`)
A complete, production-ready `.gitlab-ci.yml` is checked into the repository root. Every MR and `main` commit automatically runs:

| Stage | Jobs | What It Verifies |
|---|---|---|
| **1. `validate`** | `typecheck_and_lint`, `unit_tests` | TypeScript strict check, ESLint, Vitest unit suite (cricket Over 1 truth table, prediction matrix, AI numeric verifier) + GitLab JUnit & Cobertura coverage widgets. |
| **2. `build`** | `build_monorepo` | Compiles `packages/shared`, `apps/api`, `apps/web` and enforces `< 120 KiB` gzipped initial JS entry bundle budget. |
| **3. `test`** | `contract_tests`, `ws_dual_instance_load_test` | Boots `postgres:16-alpine` + `redis:7-alpine` services, runs DB migrations, verifies every frozen REST contract (`401`/`403`/`409`/`422`/`429` + logout revocation), then boots **2 API instances (`api-1`, `api-2`)** and runs the **50-client WS latency (<1s) + 15-client reconnect replay load test**. |
| **4. `verify`** | `e2e_mobile_playwright` | Runs Playwright (`390x844` mobile viewport) including live updates, prediction, chat 422 moderation, Ask Evidence chips, and **airplane-mode offline -> online "While You Were Away"** catch-up. |
| **5. `security`** | `dependency_audit`, `frontend_secret_scan`, `secret_detection` | Enforces `pnpm audit --audit-level=high`, asserts `fastify >= 5.12.10`, scans `apps/web/dist` for zero leaked server secrets, and runs GitLab Secret Detection. |
| **6. `deploy`** | `deploy_vercel_preview`, `deploy_vercel_production`, `deploy_cloudflare_worker`, `build_push_api_image` | Auto-deploys Vercel preview on MRs; manual-gated production rollout to Vercel, Cloudflare Worker, and GitLab Container Registry on `main`. |

### Required GitLab CI/CD Variables (Settings -> CI/CD -> Variables, Masked & Protected)
- Frontend (Vercel): `VERCEL_TOKEN`, `VERCEL_ORG_ID`, `VERCEL_PROJECT_ID`
- Edge Router (Cloudflare): `CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ACCOUNT_ID`
- Backend Registry: Uses built-in `$CI_REGISTRY_USER`, `$CI_REGISTRY_PASSWORD`, `$CI_REGISTRY_IMAGE`

## 2. Distributed Request Tracing (`CF-Ray` -> `X-Request-ID`)
- Nginx forwards `proxy_set_header X-Request-ID $http_cf_ray;` (falling back to `$request_id`).
- Fastify `genReqId` preserves incoming `x-request-id` (or generates `crypto.randomUUID()`), echoes `X-Request-ID` in response headers, and binds `reqId` + `instanceId` to every Pino JSON log line.

## 3. Internal Prometheus Telemetry (`GET /internal/metrics`)
Exposed ONLY on internal port `9090` (or `Authorization: Bearer <METRICS_TOKEN>`, blocked externally at Nginx/Cloudflare):
- `krikbuzz_ws_connections_active` (gauge, by `instance`, `matchId`)
- `krikbuzz_ball_fanout_latency_ms` (histogram: DB commit -> last WS `.send()`; SLO p95 < 250ms, max < 1000ms)
- `krikbuzz_ws_replays_total` (counter, labeled `source="redis" | "postgres"`)
- `krikbuzz_pg_pool_active` & `krikbuzz_pg_pool_waiting` (gauges)
- `krikbuzz_ai_requests_total` (counter, labeled `feature`, `outcome="ai|fallback|sleep|budget_cap|circuit_open|error"`)
- `krikbuzz_ai_tokens_total` (counter, labeled `feature`, `direction="input|output"`)
- `krikbuzz_chat_blocked_total` (counter, labeled `reason="rate_limit|tier1_filter|tier2_llm"`)

## 4. Error Reporting, Zero-Downtime Migrations & Backups
- **Error Hook (`apps/api/src/observability/errors.ts`):** Logs structured error context locally; forwards to Sentry automatically when `SENTRY_DSN` is set.
- **Zero-Downtime Migrations:** Follow expand-contract (add nullable column -> deploy dual-read `api-1`/`api-2` -> backfill -> add constraints). Never run table-locking `ALTER`s during live match traffic.
- **Backups:** Schedule daily encrypted `pg_dump` to Cloudflare R2 / S3 (or enable managed Postgres PITR); `demo` match history stays bounded automatically via the 3-epoch pruner.
