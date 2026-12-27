import { readdir, readFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import pg from "pg";
import { buildMatchConfig, DEFAULT_DEMO_CONFIG, reduceMatchState } from "@krikbuzz/shared";
import { hashPassword } from "./auth.ts";
import { getEnv } from "./config/env.ts";

export interface QueryResult<T = Record<string, unknown>> {
  rows: T[];
  rowCount: number | null;
}

export interface Queryable {
  query<T = Record<string, unknown>>(sql: string, params?: unknown[]): Promise<QueryResult<T>>;
  exec?(sql: string): Promise<void>;
}

export interface Database extends Queryable {
  withTx<T>(fn: (tx: Queryable) => Promise<T>): Promise<T>;
  ping(): Promise<boolean>;
  getPoolStats(): { active: number; waiting: number };
  close(): Promise<void>;
}

const __dirname = dirname(fileURLToPath(import.meta.url));

export async function createDatabase(): Promise<Database> {
  const env = getEnv();
  const useEmbedded = env.USE_EMBEDDED_DB === "1";

  if (useEmbedded) {
    // shortcut: in-process PGlite for zero-Docker local tests; unset USE_EMBEDDED_DB and set DATABASE_URL in production
    const { PGlite } = await import("@electric-sql/pglite");
    const pglite = new PGlite();
    await pglite.waitReady;
    let txQueue: Promise<unknown> = Promise.resolve();

    const db: Database = {
      async query<T>(sql: string, params?: unknown[]) {
        const res = await pglite.query<T>(sql, params);
        return { rows: res.rows, rowCount: res.affectedRows ?? res.rows.length };
      },
      async withTx<T>(fn: (tx: Queryable) => Promise<T>): Promise<T> {
        const run = txQueue.then(() =>
          pglite.transaction(async (tx) =>
            fn({
              async query<R>(sql: string, params?: unknown[]) {
                const res = await tx.query<R>(sql, params);
                return { rows: res.rows, rowCount: res.affectedRows ?? res.rows.length };
              },
              async exec(sql: string) {
                await tx.exec(sql);
              },
            })
          )
        );
        txQueue = run.catch(() => {});
        return run;
      },
      async ping() {
        await pglite.query("SELECT 1");
        return true;
      },
      getPoolStats() {
        return { active: 0, waiting: 0 };
      },
      async close() {
        await pglite.close();
      },
    };
    await migrateAndSeed(db, env.ADMIN_SEED_PASSWORD, env.ADMIN_USERNAME);
    return db;
  }

  // Preserve libpq sslmode=require semantics in pg v8 so Supabase TLS chains connect cleanly
  let connectionString = env.DATABASE_URL;
  if (connectionString.includes("sslmode=require") && !connectionString.includes("uselibpqcompat=")) {
    connectionString += (connectionString.includes("?") ? "&" : "?") + "uselibpqcompat=true";
  }

  const pool = new pg.Pool({
    connectionString,
    max: 15,
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 3_000,
  });

  pool.on("connect", (client) => {
    client.query("SET statement_timeout = '5000ms'; SET lock_timeout = '2000ms';").catch(() => {});
  });
  pool.on("error", () => {});

  const db: Database = {
    async query<T>(sql: string, params?: unknown[]) {
      const res = await pool.query(sql, params);
      return { rows: res.rows as T[], rowCount: res.rowCount };
    },
    async withTx<T>(fn: (tx: Queryable) => Promise<T>): Promise<T> {
      const client = await pool.connect();
      try {
        await client.query("BEGIN");
        const result = await fn({
          async query<R>(sql: string, params?: unknown[]) {
            const res = await client.query(sql, params);
            return { rows: res.rows as R[], rowCount: res.rowCount };
          },
        });
        await client.query("COMMIT");
        return result;
      } catch (err) {
        await client.query("ROLLBACK");
        throw err;
      } finally {
        client.release();
      }
    },
    async ping() {
      await pool.query("SELECT 1");
      return true;
    },
    getPoolStats() {
      return {
        active: Math.max(0, pool.totalCount - pool.idleCount),
        waiting: pool.waitingCount,
      };
    },
    async close() {
      await pool.end();
    },
  };

  await migrateAndSeed(db, env.ADMIN_SEED_PASSWORD, env.ADMIN_USERNAME);
  return db;
}

async function migrateAndSeed(db: Database, adminPassword: string, adminUsername?: string): Promise<void> {
  const drizzleDir = join(__dirname, "../drizzle");
  const migrationFiles = (await readdir(drizzleDir)).filter((f) => f.endsWith(".sql")).sort();
  const migrationSqls = await Promise.all(migrationFiles.map((f) => readFile(join(drizzleDir, f), "utf8")));

  await db.withTx(async (tx) => {
    await tx.query("SELECT pg_advisory_xact_lock(7281904)");
    for (const sql of migrationSqls) {
      if (tx.exec) {
        await tx.exec(sql);
      } else {
        await tx.query(sql);
      }
    }

    const adminHash = await hashPassword(adminPassword);
    const fanHash = await hashPassword("Fan@1234");
    const cleanAdminUser = adminUsername?.trim() || null;

    await tx.query(
      `INSERT INTO users (email, username, password_hash, name, role)
       VALUES ($1, $2, $3, 'Match Admin', 'admin')
       ON CONFLICT (email) DO UPDATE
         SET password_hash = EXCLUDED.password_hash,
             username = COALESCE(EXCLUDED.username, users.username),
             role = 'admin'`,
      ["admin@krikbuzz.live", cleanAdminUser, adminHash]
    );
    await tx.query(
      `INSERT INTO users (email, password_hash, name, role)
       VALUES ($1, $2, 'Aarav (Demo Fan)', 'fan')
       ON CONFLICT (email) DO NOTHING`,
      ["fan@krikbuzz.live", fanHash]
    );

    const showcaseConfigs = [
      DEFAULT_DEMO_CONFIG,
      buildMatchConfig({
        id: "eng-nz",
        title: "England vs New Zealand — Krikbuzz T5 Live",
        teamA: "England",
        teamB: "New Zealand",
        teamAShort: "ENG",
        teamBShort: "NZ",
        formatOvers: 5,
      }),
      buildMatchConfig({
        id: "sa-pak",
        title: "South Africa vs Pakistan — Krikbuzz T5 Live",
        teamA: "South Africa",
        teamB: "Pakistan",
        teamAShort: "SA",
        teamBShort: "PAK",
        formatOvers: 5,
      }),
    ];

    for (const cfg of showcaseConfigs) {
      const initialScorecard = reduceMatchState(cfg, []);
      const conflictClause =
        cfg.id === "demo"
          ? `ON CONFLICT (id) DO UPDATE SET config_json = COALESCE(matches.config_json, EXCLUDED.config_json)`
          : `ON CONFLICT (id) DO NOTHING`;
      await tx.query(
        `INSERT INTO matches (id, title, team_a, team_b, team_a_short, team_b_short, format_overs, status, match_epoch, last_seq, current_innings, state_json, config_json, auto_sim)
         VALUES ($1, $2, $3, $4, $5, $6, $7, 'live', 1, 0, 1, $8::jsonb, $9::jsonb, TRUE)
         ${conflictClause}`,
        [
          cfg.id,
          cfg.title,
          cfg.teamA,
          cfg.teamB,
          cfg.teamAShort,
          cfg.teamBShort,
          cfg.formatOvers,
          JSON.stringify(initialScorecard),
          JSON.stringify(cfg),
        ]
      );
    }
  });
}
