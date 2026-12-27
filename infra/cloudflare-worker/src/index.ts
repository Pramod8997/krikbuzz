export interface Env {
  BACKEND_ORIGIN: string;
  VERCEL_ORIGIN: string;
}

const BLOCKED_PATHS = [
  /^\/internal(?:\/|$)/i,
  /^\/\.env/i,
  /^\/\.git/i,
  /^\/docs(?:\/|$)/i,
  /^\/swagger(?:\/|$)/i,
];

function isBackendPath(pathname: string): boolean {
  return pathname === "/api" || pathname.startsWith("/api/") || pathname.startsWith("/ws");
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const incomingUrl = new URL(request.url);

    if (BLOCKED_PATHS.some((re) => re.test(incomingUrl.pathname))) {
      return new Response("Not Found", { status: 404 });
    }

    const toBackend = isBackendPath(incomingUrl.pathname);
    const rawOrigin = toBackend ? env.BACKEND_ORIGIN : env.VERCEL_ORIGIN;
    if (!rawOrigin) {
      return Response.json(
        { error: "WORKER_MISCONFIGURED", message: "Target origin is not configured" },
        { status: 500 }
      );
    }

    const originUrl = new URL(rawOrigin);
    const targetUrl = new URL(`${incomingUrl.pathname}${incomingUrl.search}`, originUrl);

    const headers = new Headers(request.headers);
    headers.delete("host");
    headers.set("x-forwarded-host", incomingUrl.host);
    headers.set("x-forwarded-proto", incomingUrl.protocol.replace(":", ""));

    const cfConnectingIp = request.headers.get("cf-connecting-ip");
    if (cfConnectingIp) {
      headers.set("cf-connecting-ip", cfConnectingIp);
      headers.set("x-real-ip", cfConnectingIp);
    }

    const cfRay = request.headers.get("cf-ray");
    if (cfRay && !headers.has("x-request-id")) {
      headers.set("x-request-id", cfRay);
    }

    if (request.headers.get("upgrade")?.toLowerCase() === "websocket") {
      return fetch(targetUrl.toString(), {
        method: request.method,
        headers,
      });
    }

    const init: RequestInit & { cf?: { cacheTtl: number; cacheEverything: boolean } } = {
      method: request.method,
      headers,
      redirect: "manual",
    };

    if (request.method !== "GET" && request.method !== "HEAD") {
      init.body = request.body;
    }

    if (toBackend) {
      init.cf = { cacheTtl: 0, cacheEverything: false };
    }

    return fetch(targetUrl.toString(), init);
  },

  async scheduled(_event: unknown, env: Env): Promise<void> {
    if (!env.BACKEND_ORIGIN) return;
    const healthUrl = new URL("/api/health", env.BACKEND_ORIGIN).toString();
    await fetch(healthUrl, { method: "GET" }).catch(() => undefined);
  },
};
