import { isIP } from "node:net";
import webpush from "web-push";
import type { BallEvent } from "@krikbuzz/shared";
import type { Database } from "./db.ts";
import { getEnv } from "./config/env.ts";

let vapidKeys: { publicKey: string; privateKey: string } | null = null;

export function validatePushEndpoint(rawUrl: string): { valid: boolean; reason?: string } {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return { valid: false, reason: "Invalid push endpoint URL" };
  }
  if (parsed.protocol !== "https:") {
    return { valid: false, reason: "Push endpoint must use https://" };
  }
  if (parsed.username || parsed.password) {
    return { valid: false, reason: "Credentials in push endpoint URL are forbidden" };
  }
  if (parsed.port && parsed.port !== "443") {
    return { valid: false, reason: "Custom ports are not allowed for push endpoints" };
  }

  const host = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, "");
  if (!host || isIP(host) !== 0 || host === "localhost" || host.endsWith(".local") || host.endsWith(".internal")) {
    return { valid: false, reason: "IP literals and internal hostnames are forbidden" };
  }

  const allowed =
    host === "fcm.googleapis.com" ||
    host === "updates.push.services.mozilla.com" ||
    host === "web.push.apple.com" ||
    (host.endsWith(".push.apple.com") && host.length > ".push.apple.com".length) ||
    (host.endsWith(".notify.windows.com") && host.length > ".notify.windows.com".length);

  if (!allowed) {
    return { valid: false, reason: "Push endpoint host is not on the allowlist" };
  }
  return { valid: true };
}

export function getVapidPublicKey(): string {
  if (!vapidKeys) {
    const env = getEnv();
    const pub = env.VAPID_PUBLIC_KEY?.trim();
    const priv = env.VAPID_PRIVATE_KEY?.trim();
    if (pub && priv) {
      vapidKeys = { publicKey: pub, privateKey: priv };
    } else {
      // shortcut: ephemeral VAPID keys in dev if env vars are unset; configure VAPID_PUBLIC_KEY/PRIVATE_KEY in prod
      vapidKeys = webpush.generateVAPIDKeys();
    }
    webpush.setVapidDetails(env.VAPID_SUBJECT, vapidKeys.publicKey, vapidKeys.privateKey);
  }
  return vapidKeys.publicKey;
}

export async function sendWicketPushNotifications(db: Database, ball: BallEvent): Promise<void> {
  if (!ball.isWicket) return;
  getVapidPublicKey();

  const { rows } = await db.query<{ id: string; endpoint: string; p256dh: string; auth: string }>(
    `SELECT id, endpoint, p256dh, auth FROM push_subscriptions WHERE match_id = $1`,
    [ball.matchId]
  );
  if (rows.length === 0) return;

  const payload = JSON.stringify({
    title: `WICKET! ${ball.dismissedBatter ?? ball.striker} OUT!`,
    body: `${ball.score.runs}/${ball.score.wickets} (${ball.score.overs}) - ${ball.wicketType ?? "out"} off ${ball.bowler}`,
    tag: `wicket-${ball.matchEpoch}-${ball.seq}`,
    url: `/?seq=${ball.seq}`,
  });

  for (let i = 0; i < rows.length; i += 25) {
    const batch = rows.slice(i, i + 25);
    await Promise.allSettled(
      batch.map(async (sub) => {
        try {
          await webpush.sendNotification(
            { endpoint: sub.endpoint, keys: { p256dh: sub.p256dh, auth: sub.auth } },
            payload,
            { TTL: 60 }
          );
        } catch (err: unknown) {
          const statusCode = (err as { statusCode?: number }).statusCode;
          if (statusCode === 404 || statusCode === 410) {
            await db.query("DELETE FROM push_subscriptions WHERE id = $1", [sub.id]).catch(() => {});
          }
        }
      })
    );
  }
}
