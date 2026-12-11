import { randomUUID } from 'node:crypto';
import { KidsCheckInPendingError } from '@/lib/google-sheets';
import { getMongoDb, isMongoBackend } from '@/lib/mongo/client';

export class KidsSheetBusyError extends Error {}

// 報到寫入鎖（需設定 Upstash / Vercel KV；STORAGE_BACKEND=mongodb 時改用 MongoDB 的 locks 集合）
// - 只鎖這次要寫入的那幾列，不同家庭同時報到互不影響；同一位兒童不會被兩人同時寫入。
// - 鎖有到期時間：寫入結果不確定（Google 5xx、逾時、函式被中止）時不主動解鎖，
//   讓同工先重新查詢狀態，避免重複送出；最多 LOCK_TTL_MS 後自動失效，不會讓整場報到卡死。
// - 搶不到鎖時在伺服器端短暫等待再試，大多數情況同工不會看到「正在處理」。
const LOCK_TTL_MS = 30_000;
const LOCK_WAIT_MS = 4_000;

export async function withKidsSheetWrite<T>(
  sheetId: string,
  write: () => Promise<T>,
  rowIndexes?: number[],
): Promise<T> {
  if (!hasRedis() && !isMongoBackend()) return write();

  const owner = randomUUID();
  const keys = lockKeys(sheetId, rowIndexes);
  if (!await acquireAll(keys, owner)) {
    throw new KidsSheetBusyError('這位兒童正在由其他同工報到，請重新查詢報到狀態後再操作。');
  }

  let settled = false;
  try {
    const result = await write();
    settled = true;
    return result;
  } catch (error) {
    settled = !(error instanceof KidsCheckInPendingError);
    throw error;
  } finally {
    if (settled) await releaseAll(keys, owner).catch((error) => {
      console.error('Unable to release settled kids sheet reservation:', error);
    });
  }
}

function lockKeys(sheetId: string, rowIndexes?: number[]) {
  const rows = Array.from(new Set((rowIndexes || []).filter((r) => Number.isInteger(r) && r >= 2))).sort((a, b) => a - b);
  // 不知道要寫哪一列（以序號/姓名搜尋報到）時才鎖整份名單
  return rows.length ? rows.map((row) => `easycheckin:kids:row-write:${sheetId}:${row}`) : [`easycheckin:kids:sheet-write2:${sheetId}`];
}

async function acquireAll(keys: string[], owner: string) {
  const deadline = Date.now() + LOCK_WAIT_MS;
  for (;;) {
    const taken: string[] = [];
    let ok = true;
    for (const key of keys) {
      if (await reserveKidsSheetWrite(key, owner)) taken.push(key);
      else { ok = false; break; }
    }
    if (ok) return true;
    await releaseAll(taken, owner).catch(() => undefined);
    if (Date.now() >= deadline) return false;
    await new Promise((resolve) => setTimeout(resolve, 200 + Math.floor(Math.random() * 300)));
  }
}

async function releaseAll(keys: string[], owner: string) {
  await Promise.all(keys.map((key) => releaseKidsSheetWrite(key, owner)));
}

function hasRedis() {
  return Boolean(process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL);
}

type LockDoc = { _id: string; owner: string; expiresAt: Date };

/** 取得一把鎖；LOCK_TTL_MS 後自動失效。 */
export async function reserveKidsSheetWrite(key: string, operationId: string) {
  if (!hasRedis() && isMongoBackend()) {
    const locks = (await getMongoDb()).collection<LockDoc>('locks');
    const now = new Date();
    try {
      // 沒有鎖或鎖已過期時才取得（_id 唯一，兩人同時搶只有一人成功）
      const result = await locks.updateOne(
        { _id: key, expiresAt: { $lte: now } },
        { $set: { owner: operationId, expiresAt: new Date(now.getTime() + LOCK_TTL_MS) } },
        { upsert: true },
      );
      return result.upsertedCount + result.modifiedCount > 0;
    } catch (error) {
      if ((error as { code?: number }).code === 11000) return false;
      throw error;
    }
  }
  const result = await redisCommand<string | null>([
    'SET', key, operationId, 'NX', 'PX', LOCK_TTL_MS,
  ]);
  return result === 'OK';
}

export async function releaseKidsSheetWrite(key: string, operationId: string) {
  if (!hasRedis() && isMongoBackend()) {
    await (await getMongoDb()).collection<LockDoc>('locks').deleteOne({ _id: key, owner: operationId });
    return;
  }
  await redisCommand<number>([
    'EVAL',
    "if redis.call('GET', KEYS[1]) == ARGV[1] then return redis.call('DEL', KEYS[1]) end return 0",
    1,
    key,
    operationId,
  ]);
}

async function redisCommand<T>(command: Array<string | number>): Promise<T> {
  const url = process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL;
  const token = process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN;
  if (!url || !token) throw new Error('兒童報到尚未設定 Redis');

  const response = await fetch(url, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(command),
    cache: 'no-store',
    signal: AbortSignal.timeout(5000),
  });
  if (!response.ok) throw new Error('兒童報到 Redis 請求失敗');
  const body = await response.json() as { result: T; error?: string };
  if (body.error) throw new Error('兒童報到 Redis 指令失敗');
  return body.result;
}
