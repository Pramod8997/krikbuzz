import webpush from "web-push";
import type { BallEvent } from "@krikbuzz/shared";
import type { Database } from "./db.ts";

let vapidKeys: { publicKey: string; privateKey: string } | null = null;

export function getVapidPublicKey(): string {
  if (!vapidKeys) {
    const pub = process.env.VAPID_PUBLIC_KEY?.trim();
    const priv = process.env.VAPID_PRIVATE_KEY?.trim();
    if (pub && priv) {
      vapidKeys = { publicKey: pub, privateKey: priv };
    } else {
      // shortcut: ephemeral VAPID keys in dev if env vars are unset; configure VAPID_PUBLIC_KEY/PRIVATE_KEY in prod
      vapidKeys = webpush.generateVAPIDKeys();
    }
    webpush.setVapidDetails(
      process.env.VAPID_SUBJECT || "mailto:admin@krikbuzz.live",
      vapidKeys.publicKey,
      vapidKeys.privateKey
    );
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
    body: `${ball.score.runs}/${ball.score.wickets} (${ball.score.overs}) — ${ball.wicketType ?? "out"} off ${ball.bowler}`,
    tag: `wicket-${ball.matchEpoch}-${ball.seq}`,
    url: `/?seq=${ball.seq}`,
  });

  await Promise.allSettled(
    rows.map(async (sub) => {
      try {
        await webpush.sendNotification(
          { endpoint: sub.endpoint, keys: { p256dh: sub.p256dh, auth: sub.auth } },
          payload,
          { TTL: 60 }
        );
      } catch (err: unknown) {
        const statusCode = (err as { statusCode?: number }).statusCode;
        if (statusCode === 404 || statusCode === 410) {
          await db.query("DELETE FROM push_subscriptions WHERE id = $1", [sub.id]);
        }
      }
    })
  );
}
