import { randomUUID } from "node:crypto";
import Fastify, { type FastifyInstance } from "fastify";
import cors from "@fastify/cors";
import helmet from "@fastify/helmet";
import jwt from "@fastify/jwt";
import websocket from "@fastify/websocket";
import { loadEnv, type EnvConfig } from "./config/env.ts";
import { createDatabase, type Database } from "./db.ts";
import { createRedisBus, type RedisBus } from "./redis.ts";
import { DemoSimulator } from "./simulator/demoSimulator.ts";
import { registerWebSocketHub, type WsHubHandle } from "./ws/hub.ts";
import { registerApiRoutes } from "./routes/api.ts";

export interface BuiltApp {
  app: FastifyInstance;
  db: Database;
  redis: RedisBus;
  simulator: DemoSimulator;
  wsHub: WsHubHandle;
  instanceId: string;
  env: EnvConfig;
}

export async function buildApp(opts?: { startSimulator?: boolean; env?: EnvConfig }): Promise<BuiltApp> {
  const env = opts?.env ?? loadEnv();
  const instanceId = env.INSTANCE_ID || `api-${randomUUID().slice(0, 6)}`;
  const db = await createDatabase();
  const redis = await createRedisBus();
  const simulator = new DemoSimulator(db, redis, instanceId);

  const app = Fastify({
    trustProxy: true,
    bodyLimit: 65_536,
    keepAliveTimeout: 65_000,
    genReqId: (req) => {
      const hdr = req.headers["x-request-id"] ?? req.headers["cf-ray"];
      const val = Array.isArray(hdr) ? hdr[0] : hdr;
      return val?.trim() || randomUUID();
    },
    logger: {
      level: env.NODE_ENV === "test" ? "silent" : "info",
      base: { instanceId },
      redact: [
        "req.headers.authorization",
        "req.headers.cookie",
        "*.password",
        "*.token",
        "*.apiKey",
        "*.secret",
      ],
    },
  });

  app.addHook("onSend", async (req, reply) => {
    reply.header("X-Request-ID", req.id);
  });

  await app.register(helmet, {
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'self'"],
        scriptSrc: ["'self'"],
        objectSrc: ["'none'"],
        frameAncestors: ["'none'"],
      },
    },
    crossOriginResourcePolicy: { policy: "cross-origin" },
  });

  const prodOrigins = env.CORS_ORIGIN.length > 0 ? env.CORS_ORIGIN : env.ALLOWED_ORIGINS;
  await app.register(cors, {
    origin: env.NODE_ENV === "production" ? (prodOrigins.length > 0 ? prodOrigins : false) : true,
    methods: ["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
    allowedHeaders: ["Content-Type", "Authorization", "X-Request-ID", "X-Demo-Passcode"],
    credentials: true,
  });

  await app.register(jwt, {
    secret: env.JWT_SECRET,
    sign: {
      algorithm: "HS256",
      iss: "krikbuzz-live",
      aud: "krikbuzz-api",
    },
    verify: {
      algorithms: ["HS256"],
      allowedIss: "krikbuzz-live",
      allowedAud: "krikbuzz-api",
      requiredClaims: ["jti"],
    },
  });

  let wsHubRef: WsHubHandle | null = null;
  await app.register(websocket, {
    options: {
      maxPayload: 16_384,
      perMessageDeflate: false,
    },
    preClose: (done) => {
      wsHubRef?.closeAll(1001, "Server Restarting");
      app.websocketServer?.close();
      done();
    },
  });

  await registerApiRoutes(app, db, redis, simulator, instanceId);
  await redis.hydrateChatCache("demo", []);
  const wsHub = await registerWebSocketHub(app, db, redis);
  wsHubRef = wsHub;

  app.setErrorHandler((err, req, reply) => {
    const statusCode = (err as { statusCode?: number }).statusCode ?? 500;
    if (statusCode >= 500) {
      req.log.error({ err, requestId: req.id }, "Unhandled server error");
      return reply.code(statusCode === 503 ? 503 : 500).send({
        error: statusCode === 503 ? "SERVICE_UNAVAILABLE" : "INTERNAL_ERROR",
        message: "Unexpected server error",
        requestId: req.id,
      });
    }
    const code = (err as { code?: string }).code ?? "BAD_REQUEST";
    return reply.code(statusCode).send({ error: code, message: (err as Error).message, requestId: req.id });
  });

  if (opts?.startSimulator !== false) {
    simulator.start();
  }

  app.addHook("onClose", async () => {
    simulator.stop();
    await redis.releaseSimLock("krikbuzz:lock:simulator:demo", instanceId);
    await redis.close();
    await db.close();
  });

  return { app, db, redis, simulator, wsHub, instanceId, env };
}
