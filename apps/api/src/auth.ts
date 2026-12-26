import { randomBytes, scrypt as scryptCb, timingSafeEqual } from "node:crypto";
import { promisify } from "node:util";
import type { FastifyReply, FastifyRequest } from "fastify";
import type { Role } from "@krikbuzz/shared";
import type { Database } from "./db.ts";
import type { RedisBus } from "./redis.ts";

const scrypt = promisify(scryptCb);

// Constant-time equalization hash used when login email does not exist
export const DUMMY_SCRYPT_HASH = `00112233445566778899aabbccddeeff:${"0".repeat(128)}`;

export interface JwtUser {
  id: string;
  email: string;
  name: string;
  role: Role;
  jti?: string;
  exp?: number;
}

export function sanitizeText(input: string): string {
  return input
    .normalize("NFC")
    .replace(/[\u0000-\u001F\u007F-\u009F\u200B-\u200F\u202A-\u202E\u2066-\u2069\uFEFF]/g, "")
    .replace(/\p{M}{2,}/gu, "")
    .replace(/\s+/g, " ")
    .trim();
}

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16).toString("hex");
  const derived = (await scrypt(password, salt, 64)) as Buffer;
  return `${salt}:${derived.toString("hex")}`;
}

export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const [salt, hashHex] = stored.split(":");
  if (!salt || !hashHex) return false;
  const expected = Buffer.from(hashHex, "hex");
  const actual = (await scrypt(password, salt, 64)) as Buffer;
  if (expected.length !== actual.length) return false;
  return timingSafeEqual(expected, actual);
}

export function makeAuthGuards(db: Database, redis: RedisBus) {
  async function getOptionalUser(req: FastifyRequest): Promise<JwtUser | null> {
    const authHeader = req.headers.authorization;
    if (!authHeader?.startsWith("Bearer ")) return null;
    try {
      await req.jwtVerify();
      const user = req.user as JwtUser;
      if (!user.jti) return null;
      const revoked = await redis.isJtiRevoked(user.jti, false);
      return revoked ? null : user;
    } catch {
      return null;
    }
  }

  async function requireAuth(req: FastifyRequest, reply: FastifyReply): Promise<void> {
    try {
      await req.jwtVerify();
    } catch {
      return reply.code(401).send({ error: "UNAUTHORIZED", message: "Valid Bearer token required" });
    }
    const user = req.user as JwtUser;
    if (!user.jti) {
      return reply.code(401).send({ error: "UNAUTHORIZED", message: "Valid Bearer token required" });
    }
    try {
      const revoked = await redis.isJtiRevoked(user.jti, user.role === "admin");
      if (revoked) {
        return reply.code(401).send({ error: "TOKEN_REVOKED", message: "Token has been revoked" });
      }
    } catch {
      return reply.code(503).send({ error: "SERVICE_UNAVAILABLE", message: "Auth revocation check unavailable" });
    }
  }

  async function requireAdmin(req: FastifyRequest, reply: FastifyReply): Promise<void> {
    try {
      await req.jwtVerify();
    } catch {
      return reply.code(401).send({ error: "UNAUTHORIZED", message: "Valid Bearer token required" });
    }
    const jwtUser = req.user as JwtUser;
    const { rows } = await db.query<{ role: Role }>("SELECT role FROM users WHERE id = $1", [jwtUser.id]);
    if (rows.length === 0 || rows[0].role !== "admin") {
      return reply.code(403).send({ error: "FORBIDDEN", message: "Admin role required" });
    }
    if (!jwtUser.jti) {
      return reply.code(401).send({ error: "UNAUTHORIZED", message: "Valid Bearer token required" });
    }
    try {
      const revoked = await redis.isJtiRevoked(jwtUser.jti, true);
      if (revoked) {
        return reply.code(401).send({ error: "TOKEN_REVOKED", message: "Token has been revoked" });
      }
    } catch {
      return reply.code(503).send({ error: "SERVICE_UNAVAILABLE", message: "Auth revocation check unavailable" });
    }
  }

  return { getOptionalUser, requireAuth, requireAdmin };
}
