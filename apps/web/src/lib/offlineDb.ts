import type { BallEvent, InningsSummaryPayload, LeaderboardEntry } from "@krikbuzz/shared";

const DB_NAME = "krikbuzz-offline-db";
const DB_VERSION = 3;
const SNAPSHOT_STORE = "snapshot";
const PRIVATE_STORE = "private_state";

export interface OfflineSnapshot {
  matchId: string;
  matchEpoch: number;
  lastSeq: number;
  balls: BallEvent[];
  leaderboard: LeaderboardEntry[];
  inningsSummaries: InningsSummaryPayload[];
  savedAt: string;
}

export interface PrivateUserSnapshot {
  userId: string;
  matchId: string;
  matchEpoch: number;
  predictions: Array<{
    id: string;
    innings: number;
    over: number;
    bucket: "0-5" | "6-10" | "11+";
    actualRuns: number | null;
    actualBucket: "0-5" | "6-10" | "11+" | null;
    pointsAwarded: number | null;
    scoredAt: string | null;
  }>;
}

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === "undefined") {
      reject(new Error("IndexedDB unavailable"));
      return;
    }
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(SNAPSHOT_STORE)) {
        db.createObjectStore(SNAPSHOT_STORE);
      }
      if (!db.objectStoreNames.contains(PRIVATE_STORE)) {
        db.createObjectStore(PRIVATE_STORE);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export async function loadOfflineSnapshot(matchId = "demo"): Promise<OfflineSnapshot | null> {
  try {
    const db = await openDb();
    return await new Promise((resolve) => {
      const tx = db.transaction(SNAPSHOT_STORE, "readonly");
      const req = tx.objectStore(SNAPSHOT_STORE).get(`snapshot:${matchId}`);
      req.onsuccess = () => {
        const snap = (req.result as OfflineSnapshot | undefined) ?? null;
        if (!snap) {
          resolve(null);
          return;
        }
        resolve({
          ...snap,
          balls: snap.balls.filter((b) => b.matchEpoch === snap.matchEpoch),
        });
      };
      req.onerror = () => resolve(null);
    });
  } catch {
    return null;
  }
}

export async function saveOfflineSnapshot(snapshot: OfflineSnapshot): Promise<void> {
  try {
    const db = await openDb();
    const pruned: OfflineSnapshot = {
      ...snapshot,
      balls: snapshot.balls.filter((b) => b.matchEpoch === snapshot.matchEpoch).slice(-500),
    };
    await new Promise<void>((resolve) => {
      const tx = db.transaction(SNAPSHOT_STORE, "readwrite");
      tx.objectStore(SNAPSHOT_STORE).put(pruned, `snapshot:${snapshot.matchId}`);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    });
  } catch {
    // Graceful no-op when storage is denied or quota exceeded
  }
}

export async function loadPrivateState(
  userId: string,
  matchEpoch: number,
  matchId = "demo"
): Promise<PrivateUserSnapshot | null> {
  try {
    const db = await openDb();
    return await new Promise((resolve) => {
      const tx = db.transaction(PRIVATE_STORE, "readonly");
      const req = tx.objectStore(PRIVATE_STORE).get(`private:${matchId}:${userId}`);
      req.onsuccess = () => {
        const data = (req.result as PrivateUserSnapshot | undefined) ?? null;
        if (!data || data.userId !== userId || data.matchId !== matchId || data.matchEpoch !== matchEpoch) {
          resolve(null);
          return;
        }
        resolve(data);
      };
      req.onerror = () => resolve(null);
    });
  } catch {
    return null;
  }
}

export async function savePrivateState(data: PrivateUserSnapshot): Promise<void> {
  try {
    const db = await openDb();
    await new Promise<void>((resolve) => {
      const tx = db.transaction(PRIVATE_STORE, "readwrite");
      tx.objectStore(PRIVATE_STORE).put(data, `private:${data.matchId}:${data.userId}`);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    });
  } catch {
    // Graceful no-op
  }
}

export async function clearPrivateState(): Promise<void> {
  try {
    const db = await openDb();
    await new Promise<void>((resolve) => {
      const tx = db.transaction(PRIVATE_STORE, "readwrite");
      tx.objectStore(PRIVATE_STORE).clear();
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    });
  } catch {
    // Graceful no-op
  }
}
