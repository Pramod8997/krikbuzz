import { randomUUID } from "node:crypto";
import Fastify, { type FastifyInstance } from "fastify";
import cors from "@fastify/cors";
import jwt from "@fastify/jwt";
import websocket from "@fastify/websocket";
import { createDatabase, type Database } from "./db.ts";
import { createRedisBus, type RedisBus } from "./redis.ts";
import { DemoSimulator } from "./simulator/demoSimulator.ts";
import { registerWebSocketHub } from "./ws/hub.ts";
import { registerApiRoutes } from "./routes/api.ts";

export interface BuiltApp {
  app: FastifyInstance;
  db: Database;
  redis: RedisBus;
  simulator: DemoSimulator;
}

export async function buildApp(opts?: { startSimulator?: boolean }): Promise<BuiltApp> {
  const instanceId = process.env.INSTANCE_ID || `api-${randomUUID().slice(0, 6)}`;
  const db = await createDatabase();
  const redis = await createRedisBus();
  const simulator = new DemoSimulator(db, redis, instanceId);

  const app = Fastify({ logger: false });
  await app.register(cors, { origin: true, credentials: true });
  await app.register(jwt, {
    secret: process.env.JWT_SECRET || "dev-secret-change-in-production-min-32-chars",
  });
  await app.register(websocket);

  await registerApiRoutes(app, db, redis, simulator, instanceId);
  await registerWebSocketHub(app, db, redis);

  app.setErrorHandler((err, _req, reply) => {
    const statusCode = (err as { statusCode?: number }).statusCode ?? 500;
    if (statusCode >= 500) {
      return reply.code(500).send({ error: "INTERNAL_ERROR", message: "Unexpected server error" });
    }
    return reply.code(statusCode).send({ error: "BAD_REQUEST", message: (err as Error).message });
  });

  if (opts?.startSimulator !== false) {
    simulator.start();
  }

  app.addHook("onClose", async () => {
    simulator.stop();
    await redis.close();
    await db.close();
  });

  return { app, db, redis, simulator };
}
