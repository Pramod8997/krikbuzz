import { z } from "zod";

const emptyToUndefined = (val: unknown) =>
  typeof val === "string" && val.trim() === "" ? undefined : val;

const optStr = () => z.preprocess(emptyToUndefined, z.string().optional());

const parseOriginList = (val: unknown): string[] => {
  if (typeof val !== "string" || val.trim() === "") return [];
  return val
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
};

const RawEnvSchema = z
  .object({
    NODE_ENV: z.preprocess(emptyToUndefined, z.enum(["development", "test", "production"]).default("development")),
    PORT: z.preprocess(emptyToUndefined, z.coerce.number().int().min(1).max(65535).default(3001)),
    HOST: z.preprocess(emptyToUndefined, z.string().default("0.0.0.0")),
    INSTANCE_ID: optStr(),
    USE_EMBEDDED_DB: optStr(),
    DATABASE_URL: z.preprocess(
      emptyToUndefined,
      z.string().default("postgres://krikbuzz:krikbuzz@localhost:5432/krikbuzz")
    ),
    REDIS_URL: z.preprocess(emptyToUndefined, z.string().default("redis://localhost:6379")),
    JWT_SECRET: z.preprocess(
      emptyToUndefined,
      z.string().default("dev-secret-change-in-production-min-32-chars")
    ),
    ADMIN_SEED_PASSWORD: z.preprocess(emptyToUndefined, z.string().default("Admin@1234")),
    ADMIN_USERNAME: optStr(),
    GOOGLE_CLIENT_ID: optStr(),
    DEMO_MODE: z.preprocess(emptyToUndefined, z.enum(["evaluation", "private"]).default("evaluation")),
    REQUIRE_AUTH_FOR_ASK: optStr(),
    DEMO_INVITE_CODE: optStr(),
    LLM_MODE: z.preprocess(emptyToUndefined, z.enum(["full", "ask_only", "deterministic_only"]).default("ask_only")),
    AI_COMMENTARY_MODE: z.preprocess(emptyToUndefined, z.enum(["off", "events_only", "all"]).default("off")),
    GEMINI_API_KEY: optStr(),
    GEMINI_FAST_MODEL: z.preprocess(emptyToUndefined, z.string().default("gemini-3.5-flash-lite")),
    GEMINI_QA_MODEL: z.preprocess(emptyToUndefined, z.string().default("gemini-3.5-flash-lite")),
    MAX_AI_CALLS_PER_HOUR: z.preprocess(emptyToUndefined, z.coerce.number().int().positive().default(1500)),
    MAX_AI_TOKENS_PER_DAY: z.preprocess(emptyToUndefined, z.coerce.number().int().positive().default(2_000_000)),
    SIMULATOR_INTERVAL_MS: z.preprocess(emptyToUndefined, z.coerce.number().int().min(300).max(60000).default(3000)),
    MAX_WS_PER_IP: z.preprocess(emptyToUndefined, z.coerce.number().int().positive().optional()),
    MAX_WS_GLOBAL: z.preprocess(emptyToUndefined, z.coerce.number().int().positive().default(500)),
    MAX_TOTAL_USERS: z.preprocess(emptyToUndefined, z.coerce.number().int().positive().default(500)),
    MAX_SIGNUPS_PER_IP_DAY: z.preprocess(emptyToUndefined, z.coerce.number().int().positive().optional()),
    MAX_PUSH_SUBS_GLOBAL: z.preprocess(emptyToUndefined, z.coerce.number().int().positive().default(200)),
    ALLOWED_ORIGINS: z.preprocess(parseOriginList, z.array(z.string())),
    CORS_ORIGIN: z.preprocess(parseOriginList, z.array(z.string())),
    METRICS_TOKEN: optStr(),
    VAPID_PUBLIC_KEY: optStr(),
    VAPID_PRIVATE_KEY: optStr(),
    VAPID_SUBJECT: z.preprocess(emptyToUndefined, z.string().default("mailto:admin@krikbuzz.live")),
    SENTRY_DSN: optStr(),
  })
  .superRefine((data, ctx) => {
    if (data.NODE_ENV === "production") {
      if (data.JWT_SECRET.length < 32 || data.JWT_SECRET.includes("dev-secret")) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["JWT_SECRET"],
          message: "JWT_SECRET must be at least 32 characters and not a dev placeholder in production",
        });
      }
      if (data.ADMIN_SEED_PASSWORD === "Admin@1234") {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["ADMIN_SEED_PASSWORD"],
          message: "ADMIN_SEED_PASSWORD cannot be the default Admin@1234 in production",
        });
      }
    }
  });

export interface EnvConfig {
  NODE_ENV: "development" | "test" | "production";
  PORT: number;
  HOST: string;
  INSTANCE_ID?: string;
  USE_EMBEDDED_DB?: string;
  DATABASE_URL: string;
  REDIS_URL: string;
  JWT_SECRET: string;
  ADMIN_SEED_PASSWORD: string;
  ADMIN_USERNAME?: string;
  GOOGLE_CLIENT_ID?: string;
  DEMO_MODE: "evaluation" | "private";
  REQUIRE_AUTH_FOR_ASK: boolean;
  DEMO_INVITE_CODE?: string;
  LLM_MODE: "full" | "ask_only" | "deterministic_only";
  AI_COMMENTARY_MODE: "off" | "events_only" | "all";
  GEMINI_API_KEY?: string;
  GEMINI_FAST_MODEL: string;
  GEMINI_QA_MODEL: string;
  MAX_AI_CALLS_PER_HOUR: number;
  MAX_AI_TOKENS_PER_DAY: number;
  SIMULATOR_INTERVAL_MS: number;
  MAX_WS_PER_IP: number;
  MAX_WS_GLOBAL: number;
  MAX_TOTAL_USERS: number;
  MAX_SIGNUPS_PER_IP_DAY: number;
  MAX_PUSH_SUBS_GLOBAL: number;
  ALLOWED_ORIGINS: string[];
  CORS_ORIGIN: string[];
  METRICS_TOKEN?: string;
  VAPID_PUBLIC_KEY?: string;
  VAPID_PRIVATE_KEY?: string;
  VAPID_SUBJECT: string;
  SENTRY_DSN?: string;
}

export function parseEnv(raw: Record<string, string | undefined> = process.env): EnvConfig {
  const parsed = RawEnvSchema.parse(raw);
  const isPrivate = parsed.DEMO_MODE === "private";
  const reqAuthAsk =
    parsed.REQUIRE_AUTH_FOR_ASK !== undefined
      ? parsed.REQUIRE_AUTH_FOR_ASK === "true" || parsed.REQUIRE_AUTH_FOR_ASK === "1"
      : isPrivate;

  return {
    ...parsed,
    REQUIRE_AUTH_FOR_ASK: reqAuthAsk,
    MAX_WS_PER_IP: parsed.MAX_WS_PER_IP ?? (isPrivate ? 10 : 100),
    MAX_SIGNUPS_PER_IP_DAY: parsed.MAX_SIGNUPS_PER_IP_DAY ?? (isPrivate ? 5 : 25),
  };
}

let cachedEnv: EnvConfig | null = null;

export function loadEnv(raw?: Record<string, string | undefined>): EnvConfig {
  cachedEnv = parseEnv(raw ?? process.env);
  return cachedEnv;
}

export function getEnv(): EnvConfig {
  return cachedEnv ?? loadEnv();
}
