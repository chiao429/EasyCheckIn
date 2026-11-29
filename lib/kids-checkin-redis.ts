import { randomUUID } from 'node:crypto';
import { KidsCheckInPendingError } from '@/lib/google-sheets';

export class KidsSheetBusyError extends Error {}

export async function withKidsSheetWrite<T>(sheetId: string, write: () => Promise<T>): Promise<T> {
  if (!process.env.KV_REST_API_URL && !process.env.UPSTASH_REDIS_REST_URL) return write();

  const owner = randomUUID();
  if (!await reserveKidsSheetWrite(sheetId, owner)) {
    throw new KidsSheetBusyError('這份名單正在處理報到，請先查詢報到狀態再操作。');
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
    if (settled) await releaseKidsSheetWrite(sheetId, owner).catch((error) => {
      console.error('Unable to release settled kids sheet reservation:', error);
    });
  }
}

/**
 * A reservation survives a function exit. Release it only after the
 * Sheets operation is conclusively settled, never on a lease timeout.
 */
export async function reserveKidsSheetWrite(sheetId: string, operationId: string) {
  const result = await redisCommand<string | null>([
    'SET', reservationKey(sheetId), operationId, 'NX',
  ]);
  return result === 'OK';
}

export async function releaseKidsSheetWrite(sheetId: string, operationId: string) {
  await redisCommand<number>([
    'EVAL',
    "if redis.call('GET', KEYS[1]) == ARGV[1] then return redis.call('DEL', KEYS[1]) end return 0",
    1,
    reservationKey(sheetId),
    operationId,
  ]);
}

function reservationKey(sheetId: string) {
  return `easycheckin:kids:sheet-write:${sheetId}`;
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
