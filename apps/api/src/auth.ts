import { randomBytes, scrypt as scryptCb, timingSafeEqual } from "node:crypto";
import { promisify } from "node:util";
import type { FastifyReply, FastifyRequest } from "fastify";
import type { Role } from "@krikbuzz/shared";
import type { Database } from "./db.ts";

const scrypt = promisify(scryptCb);

export interface JwtUser {
  id: string;
  email: string;
  name: string;
  role: Role;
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

export async function getOptionalUser(req: FastifyRequest): Promise<JwtUser | null> {
  const authHeader = req.headers.authorization;
  if (!authHeader?.startsWith("Bearer ")) return null;
  try {
    await req.jwtVerify();
    return req.user as JwtUser;
  } catch {
    return null;
  }
}

export async function requireAuth(req: FastifyRequest, reply: FastifyReply): Promise<void> {
  try {
    await req.jwtVerify();
  } catch {
    return reply.code(401).send({ error: "UNAUTHORIZED", message: "Valid Bearer token required" });
  }
}

export function makeRequireAdmin(db: Database) {
  return async function requireAdmin(req: FastifyRequest, reply: FastifyReply): Promise<void> {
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
  };
}
