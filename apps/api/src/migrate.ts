import { loadEnv } from "./config/env.ts";
import { createDatabase } from "./db.ts";

async function migrate(): Promise<void> {
  loadEnv();
  const db = await createDatabase();
  try {
    console.log("Database migrations and seed completed.");
  } finally {
    await db.close();
  }
}

migrate().catch((err) => {
  console.error("Migration failed:", err);
  process.exit(1);
});
