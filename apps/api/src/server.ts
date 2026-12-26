import { loadEnv } from "./config/env.ts";
import { buildApp } from "./app.ts";

async function start(): Promise<void> {
  const env = loadEnv();
  const { app, redis, simulator, wsHub, instanceId } = await buildApp({ startSimulator: true, env });

  let shuttingDown = false;
  const shutdown = async (signal: string) => {
    if (shuttingDown) return;
    shuttingDown = true;
    app.log.info({ signal, instanceId }, "Graceful shutdown initiated");
    const forceTimer = setTimeout(() => process.exit(1), 5000);
    forceTimer.unref?.();

    simulator.stop();
    await redis.releaseSimLock("krikbuzz:lock:simulator:demo", instanceId).catch(() => {});
    wsHub.closeAll(1001, "Server Restarting");
    await app.close();
    clearTimeout(forceTimer);
    process.exit(0);
  };

  process.on("SIGTERM", () => void shutdown("SIGTERM"));
  process.on("SIGINT", () => void shutdown("SIGINT"));

  await app.listen({ port: env.PORT, host: env.HOST });
  app.log.info({ port: env.PORT, host: env.HOST, instanceId }, "Krikbuzz API listening");
}

start().catch((err) => {
  console.error("Failed to start Krikbuzz API:", err);
  process.exit(1);
});
