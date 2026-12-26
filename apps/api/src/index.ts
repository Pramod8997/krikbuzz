import { buildApp } from "./app.ts";

const port = Number(process.env.PORT ?? 3001);
const host = process.env.HOST ?? "0.0.0.0";

const { app } = await buildApp({ startSimulator: true });
await app.listen({ port, host });
console.log(`Krikbuzz API (${process.env.INSTANCE_ID || "local"}) listening on http://${host}:${port}`);
