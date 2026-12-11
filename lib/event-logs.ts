import { extractSheetIdFromUrl, getGoogleSheetsClient } from './google-sheets';
import { registryConfigured, resolveRequestedActivity } from './year-registry';

/*
 * 讀取某活動的操作日誌（日誌試算表 A:G：時間, 操作人員, 動作, 序號, 姓名, 操作結果, 備註）。
 * 一律透過 getGoogleSheetsClient()，STORAGE_BACKEND=mongodb 時會自動改讀 MongoDB。
 * 為了 Google Sheets 讀取配額（約每分鐘 60 次）：
 * - 同一份日誌 20 秒內重複讀取直接用快取，同時間多個請求共用同一次讀取
 * - 前端只有手動「重新整理」，不做自動輪詢
 */

export type EventLogRow = {
  row: number; // 試算表列號（1 起算，標題列為 1）
  time: string;
  operator: string;
  action: string;
  identifier: string;
  name: string;
  result: string;
  note: string;
};

const LOG_CACHE_MS = 20_000;
const MAX_ROWS = 5000; // 回傳最新的 5000 筆，避免回應過大
const cache = new Map<string, { at: number; rows: EventLogRow[]; total: number }>();
const inflight = new Map<string, Promise<{ rows: EventLogRow[]; total: number }>>();

/** 依 eventId（＋ configId / sheetId）找出日誌試算表 ID；找不到活動回傳 undefined，活動沒設定日誌表回傳 null。 */
export async function resolveLogSheetId(eventId: string, configId?: string, sheetId?: string): Promise<string | null | undefined> {
  if (registryConfigured()) {
    if (!configId && !sheetId) return undefined;
    // 共用報到 API 的活動解析（簽章 cookie＋60 秒快取），重複開啟日誌頁不會每次都重讀年度設定
    const activity = await resolveRequestedActivity(eventId, sheetId || null, configId || null);
    if (!activity.sheetId) return undefined;
    return activity.logSheetId || null;
  }
  const configSheetId = process.env.GOOGLE_EVENT_CONFIG_SHEET_ID;
  if (!configSheetId) return undefined;
  const response = await getGoogleSheetsClient().spreadsheets.values.get({ spreadsheetId: configSheetId, range: 'A2:E' });
  const row = (response.data.values || []).find((item) => String(item[2] || '').trim() === eventId);
  if (!row) return undefined;
  return row[4] ? extractSheetIdFromUrl(String(row[4])) || null : null;
}

async function loadLogs(logSheetId: string) {
  const response = await getGoogleSheetsClient().spreadsheets.values.get({ spreadsheetId: logSheetId, range: 'A:G' });
  const values = response.data.values || [];
  const rows: EventLogRow[] = [];
  values.forEach((cells, index) => {
    if (index === 0 && String(cells?.[0] || '').trim() === '時間') return; // 標題列
    if (!cells || cells.every((cell) => String(cell ?? '').trim() === '')) return;
    const at = (i: number) => String(cells[i] ?? '');
    rows.push({ row: index + 1, time: at(0), operator: at(1), action: at(2), identifier: at(3), name: at(4), result: at(5), note: at(6) === '-' ? '' : at(6) });
  });
  rows.reverse(); // 日誌是依時間 append，反轉後最新的在前
  return { rows: rows.slice(0, MAX_ROWS), total: rows.length };
}

export async function readEventLogs(logSheetId: string, force = false) {
  const cached = cache.get(logSheetId);
  if (cached && (Date.now() - cached.at < LOG_CACHE_MS || (force && Date.now() - cached.at < 5_000))) {
    return { ...cached, cached: true };
  }
  let pending = inflight.get(logSheetId);
  if (!pending) {
    pending = loadLogs(logSheetId).finally(() => inflight.delete(logSheetId));
    inflight.set(logSheetId, pending);
  }
  const result = await pending;
  const entry = { at: Date.now(), ...result };
  cache.set(logSheetId, entry);
  return { ...entry, cached: false };
}
