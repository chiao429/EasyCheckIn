import { randomInt } from 'node:crypto';
import { assignKidsHouseholds, householdContactCovers, sameKidsDivision } from './kids-household';
import { google, type drive_v3, type sheets_v4 } from 'googleapis';
import { isMongoBackend } from './mongo/client';
import { createMongoDriveClient, createMongoSheetsClient } from './mongo/sheets-shim';

// 共用：從 Google Sheet 連結或 ID 中抽出 Sheet ID
export function extractSheetIdFromUrl(urlOrId: string): string {
  if (!urlOrId) return '';
  if (!urlOrId.includes('docs.google.com')) return urlOrId.trim();

  const match = urlOrId.match(/\/d\/([a-zA-Z0-9_-]+)/);
  return match ? match[1] : urlOrId.trim();
}

// Google Sheets API 客戶端
function getGoogleAuth(scope: string) {
  const clientEmail =
    process.env.GOOGLE_SERVICE_ACCOUNT_EMAIL || process.env.GOOGLE_CLIENT_EMAIL;
  const privateKey = process.env.GOOGLE_PRIVATE_KEY?.replace(/\\n/g, '\n');

  if (!clientEmail || !privateKey) {
    throw new Error(
      'Google Sheets credentials are missing: GOOGLE_CLIENT_EMAIL/GOOGLE_SERVICE_ACCOUNT_EMAIL and GOOGLE_PRIVATE_KEY are required'
    );
  }

  return new google.auth.GoogleAuth({
    credentials: {
      client_email: clientEmail,
      private_key: privateKey,
    },
    scopes: [scope],
  });

}

// Google Sheets 讀取配額（每分鐘）用完時會回 429。讀取（GET）自動退避重試 3 次（約 0.5s → 1.5s → 3.5s），
// 撐過短暫尖峰；寫入不自動重試，避免重複寫入。
const SHEETS_READ_RETRY = {
  retry: 3,
  httpMethodsToRetry: ['GET'],
  statusCodesToRetry: [[429, 429], [500, 599]],
  noResponseRetries: 1,
};

export function getGoogleSheetsClient(): sheets_v4.Sheets {
  // STORAGE_BACKEND=mongodb：同樣的 Sheets API 呼叫改由 MongoDB 處理（見 lib/mongo/sheets-shim.ts）
  if (isMongoBackend()) return createMongoSheetsClient() as unknown as sheets_v4.Sheets;
  return google.sheets({
    version: 'v4',
    auth: getGoogleAuth('https://www.googleapis.com/auth/spreadsheets'),
    retryConfig: SHEETS_READ_RETRY,
  });
}

/** Google API 是否因配額／流量限制而拒絕（429 或 rateLimitExceeded）。 */
export function isGoogleRateLimitError(error: unknown) {
  const e = error as any;
  const status = e?.code || e?.status || e?.response?.status;
  const reason = e?.errors?.[0]?.reason || e?.response?.data?.error?.errors?.[0]?.reason || e?.response?.data?.error?.status;
  return Number(status) === 429 || reason === 'rateLimitExceeded' || reason === 'RESOURCE_EXHAUSTED';
}

export function getGoogleDriveMetadataClient(): drive_v3.Drive {
  if (isMongoBackend()) return createMongoDriveClient() as unknown as drive_v3.Drive;
  return google.drive({ version: 'v3', auth: getGoogleAuth('https://www.googleapis.com/auth/drive.metadata.readonly') });
}

export function getGoogleDriveClient(): drive_v3.Drive {
  if (isMongoBackend()) return createMongoDriveClient() as unknown as drive_v3.Drive;
  return google.drive({ version: 'v3', auth: getGoogleAuth('https://www.googleapis.com/auth/drive') });
}

// 資料型別定義
export interface Attendee {
  序號: string;
  姓名: string;
  到達時間: string;
  已到: string;
  聯絡組?: string;
  需要聯繫?: string;
  詳細欄位?: DetailField[];
  /** 兒童版：同一戶的孩子有相同戶號（見 lib/kids-household.ts） */
  戶號?: string;
  /** 兒童版：年級欄原文 */
  年級?: string;
}

export interface DetailField {
  標題: string;
  值: string;
}

// 從活動設定試算表讀取後台密碼（資訊!A2）
export async function getAdminPasswordFromConfigSheet(configSheetId = process.env.GOOGLE_EVENT_CONFIG_SHEET_ID): Promise<string | null> {
  if (!configSheetId) {
    console.error('GOOGLE_EVENT_CONFIG_SHEET_ID is not set');
    return null;
  }

  const sheets = getGoogleSheetsClient();

  try {
    const response = await sheets.spreadsheets.values.get({
      spreadsheetId: configSheetId,
      range: '資訊!A2:A2',
    });

    const rows = response.data.values || [];
    const password = rows[0]?.[0];
    if (!password || typeof password !== 'string') {
      console.warn('Admin password not found in 資訊!A2');
      return null;
    }

    return password;
  } catch (error) {
    console.error('Error reading admin password from config sheet:', error);
    return null;
  }
}

// 取得所有參加者資料
export async function getAllAttendees(sheetId: string): Promise<Attendee[]> {
  const sheets = getGoogleSheetsClient();
  
  try {
    // 讀取標題列和資料列
    const response = await sheets.spreadsheets.values.get({
      spreadsheetId: sheetId,
      range: 'A1:Z', // 從第一列開始讀取，支援活動自訂欄位
    });

    const rows = response.data.values || [];
    const headerRow = rows[0] || [];
    const dataRows = rows.slice(1);
    
    // 除錯：檢查前幾筆資料
    if (dataRows.length > 0) {
      console.log('Google Sheets 原始資料（前3筆）:', dataRows.slice(0, 3).map((row, idx) => ({
        列號: idx + 2,
        row長度: row.length,
        序號: row[0],
        姓名: row[1],
        已到: row[3],
        '性別_E': row[4],
        '所屬小組_F': row[5],
        '聯絡組_G': row[6],
        '聯絡電話_H': row[7],
        '其他_I': row[8],
      })));
    }
    
    return dataRows.map((row) => {
      // E~I 欄位 (索引 4~8)
      const extraHeaders = headerRow.slice(4);
      const extraValues = row.slice(4).map((v) => (v ?? '').toString());
      const 詳細欄位: DetailField[] = extraHeaders.map((h, idx) => ({
        標題: (h || '').toString().trim(),
        值: extraValues[idx] || '',
      }));

      return {
        序號: row[0] || '',
        姓名: row[1] || '',
        到達時間: row[2] || '',
        已到: row[3] || 'FALSE',
        // 聯絡組別固定從 G 欄讀取（索引 6）
        聯絡組: (row[6] || '').toString().trim(),
        詳細欄位,
      };
    });
  } catch (error) {
    console.error('Error fetching attendees:', error);
    throw new Error('無法取得參加者資料');
  }
}

// 簽到功能
export async function checkIn(
  sheetId: string,
  identifier: string
): Promise<{ success: boolean; message: string; data?: Attendee }> {
  const sheets = getGoogleSheetsClient();

  try {
    // 取得所有資料（含標題列與 E~I 詳細欄位，供報到成功後顯示報名資訊）
    const response = await sheets.spreadsheets.values.get({
      spreadsheetId: sheetId,
      range: 'A1:I',
    });

    const allRows = response.data.values || [];
    const headerRow = allRows[0] || [];
    const rows = allRows.slice(1);
    const detailsOf = (row: any[]): DetailField[] =>
      headerRow
        .slice(4, 9)
        .map((h, idx) => ({ 標題: (h || '').toString(), 值: (row[4 + idx] ?? '').toString() }))
        .filter((f) => f.標題.trim() !== '');
    
    // 尋找符合的序號或姓名
    let rowIndex = -1;
    for (let i = 0; i < rows.length; i++) {
      const row = rows[i];
      if (row[0] === identifier || row[1] === identifier) {
        rowIndex = i;
        break;
      }
    }

    if (rowIndex === -1) {
      return {
        success: false,
        message: '找不到此序號或姓名，請確認後再試',
      };
    }

    // 檢查是否已簽到
    if (rows[rowIndex][3] === 'TRUE') {
      return {
        success: false,
        message: '此序號/姓名已經簽到過了',
        data: {
          序號: rows[rowIndex][0],
          姓名: rows[rowIndex][1],
          到達時間: rows[rowIndex][2],
          已到: rows[rowIndex][3],
          詳細欄位: detailsOf(rows[rowIndex]),
        },
      };
    }

    // 更新簽到時間和狀態
    const now = new Date().toLocaleString('zh-TW', {
      timeZone: 'Asia/Taipei',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });

    const actualRowIndex = rowIndex + 2; // +2 因為從第2列開始且索引從1開始
    await sheets.spreadsheets.values.update({
      spreadsheetId: sheetId,
      range: `C${actualRowIndex}:D${actualRowIndex}`,
      valueInputOption: 'RAW',
      requestBody: {
        values: [[now, 'TRUE']],
      },
    });

    return {
      success: true,
      message: '簽到成功！',
      data: {
        序號: rows[rowIndex][0],
        姓名: rows[rowIndex][1],
        到達時間: now,
        已到: 'TRUE',
        詳細欄位: detailsOf(rows[rowIndex]),
      },
    };
  } catch (error) {
    console.error('Error during check-in:', error);
    throw new Error('簽到過程發生錯誤');
  }
}

// 初始化 Google Sheet（建立標題列）
// ───────── 同一家人（聯絡電話相同）一起報到 ─────────

export interface FamilyMember {
  /** 試算表列號（1 起算，含標題列） */
  rowIndex: number;
  序號: string;
  姓名: string;
  已到: string;
  到達時間: string;
}

const normalizePhone = (v: unknown) => (v ?? '').toString().replace(/\D/g, '');

function taipeiNow() {
  return new Date().toLocaleString('zh-TW', {
    timeZone: 'Asia/Taipei',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
}

async function readAdultSheet(sheetId: string) {
  const sheets = getGoogleSheetsClient();
  const response = await sheets.spreadsheets.values.get({ spreadsheetId: sheetId, range: 'A1:I' });
  const allRows = response.data.values || [];
  const headerRow = (allRows[0] || []).map((h) => (h || '').toString());
  const rows = allRows.slice(1);
  // 聯絡電話欄：E~I 欄中標題含「電話」的第一欄
  const phoneCol = headerRow.findIndex((h, idx) => idx >= 4 && idx <= 8 && h.includes('電話'));
  const detailsOf = (row: any[]): DetailField[] =>
    headerRow
      .slice(4, 9)
      .map((h, idx) => ({ 標題: h, 值: (row[4 + idx] ?? '').toString() }))
      .filter((f) => f.標題.trim() !== '');
  return { sheets, headerRow, rows, phoneCol, detailsOf };
}

const toMember = (row: any[], i: number): FamilyMember => ({
  rowIndex: i + 2,
  序號: (row[0] || '').toString(),
  姓名: (row[1] || '').toString(),
  到達時間: (row[2] || '').toString(),
  已到: (row[3] || '').toString(),
});

/** 找到輸入的人，以及與他聯絡電話相同的其他人（家人） */
export async function findFamily(
  sheetId: string,
  identifier: string
): Promise<{ main: FamilyMember; others: FamilyMember[] } | null> {
  const { rows, phoneCol } = await readAdultSheet(sheetId);
  const idx = rows.findIndex((row) => row[0] === identifier || row[1] === identifier);
  if (idx === -1) return null;
  const main = toMember(rows[idx], idx);
  if (phoneCol === -1) return { main, others: [] };
  const phone = normalizePhone(rows[idx][phoneCol]);
  // 號碼太短（空白或不完整）不視為家人，避免把所有沒填電話的人湊在一起
  if (phone.length < 8) return { main, others: [] };
  const others = rows
    .map((row, i) => ({ row, i }))
    .filter(({ row, i }) => i !== idx && normalizePhone(row[phoneCol]) === phone && (row[1] || '').toString().trim())
    .map(({ row, i }) => toMember(row, i));
  return { main, others };
}

/**
 * 一次替多列報到（同一家人）。
 * 寫入前重新讀取並確認列號對應的姓名沒變，已報到者略過。
 */
export async function checkInRows(
  sheetId: string,
  targets: { rowIndex: number; 姓名: string }[]
): Promise<{ checkedIn: Attendee[]; skipped: { 姓名: string; reason: string }[] }> {
  const { sheets, rows, detailsOf } = await readAdultSheet(sheetId);
  const now = taipeiNow();
  const checkedIn: Attendee[] = [];
  const skipped: { 姓名: string; reason: string }[] = [];
  const data: { range: string; values: string[][] }[] = [];

  for (const t of targets) {
    const row = rows[t.rowIndex - 2];
    if (!row || (row[1] || '').toString() !== t.姓名) {
      skipped.push({ 姓名: t.姓名, reason: '資料已變動，請重新查詢' });
      continue;
    }
    if (row[3] === 'TRUE') {
      skipped.push({ 姓名: t.姓名, reason: `已於 ${row[2] || ''} 簽到` });
      continue;
    }
    data.push({ range: `C${t.rowIndex}:D${t.rowIndex}`, values: [[now, 'TRUE']] });
    checkedIn.push({
      序號: (row[0] || '').toString(),
      姓名: t.姓名,
      到達時間: now,
      已到: 'TRUE',
      詳細欄位: detailsOf(row),
    });
  }

  if (data.length > 0) {
    await sheets.spreadsheets.values.batchUpdate({
      spreadsheetId: sheetId,
      requestBody: { valueInputOption: 'RAW', data },
    });
  }
  return { checkedIn, skipped };
}

export async function initializeSheet(sheetId: string): Promise<void> {
  const sheets = getGoogleSheetsClient();

  try {
    // 檢查是否已有標題列
    const response = await sheets.spreadsheets.values.get({
      spreadsheetId: sheetId,
      range: 'A1:D1',
    });

    if (!response.data.values || response.data.values.length === 0) {
      // 建立標題列
      await sheets.spreadsheets.values.update({
        spreadsheetId: sheetId,
        range: 'A1:D1',
        valueInputOption: 'RAW',
        requestBody: {
          values: [['序號', '姓名', '到達時間', '已到']],
        },
      });
    }
  } catch (error) {
    console.error('Error initializing sheet:', error);
    throw new Error('無法初始化工作表');
  }
}

// 搜尋參加者
export interface AttendeeWithDetails extends Attendee {
  詳細欄位?: DetailField[];
}

function matchesSerialWithoutLeadingZeros(serial: string, query: string) {
  return /^0+\d+$/.test(serial) && /^[1-9]\d?$/.test(query)
    && serial.replace(/^0+/, '') === query;
}

export async function searchAttendee(
  sheetId: string,
  query: string
): Promise<AttendeeWithDetails[]> {
  const sheets = getGoogleSheetsClient();

  // 一次讀取 A1:Z，第一列為標題列，其餘為資料列
  const response = await sheets.spreadsheets.values.get({
    spreadsheetId: sheetId,
    range: 'A1:Z',
  });

  const rows = response.data.values || [];
  const headerRow = rows[0] || [];
  const dataRows = rows.slice(1);

  const trimmed = query.trim();
  const lowerQuery = trimmed.toLowerCase();

  const all: AttendeeWithDetails[] = dataRows.map((row) => {
    const 序號 = (row[0] || '').toString();
    const 姓名 = (row[1] || '').toString();
    const 到達時間 = (row[2] || '').toString();
    const 已到 = (row[3] || '').toString() || 'FALSE';

    // E 欄以後的詳細欄位
    const extraHeaders = headerRow.slice(4);
    const extraValues = row.slice(4).map((v) => (v ?? '').toString());
    const 詳細欄位: DetailField[] = extraHeaders.map((h, idx) => ({
      標題: (h || '').toString(),
      值: extraValues[idx] || '',
    }));

    return {
      序號,
      姓名,
      到達時間,
      已到,
      詳細欄位,
    };
  });

  // 1. 先用序號做「精準比對」
  const exactBySerial = all.filter(
    (attendee) => attendee.序號.toLowerCase() === lowerQuery
  );
  if (exactBySerial.length > 0) {
    return exactBySerial;
  }

  const unpaddedMatches = all.filter((attendee) => matchesSerialWithoutLeadingZeros(attendee.序號, lowerQuery));
  if (unpaddedMatches.length > 0) return unpaddedMatches;

  return all.filter((attendee) => attendee.姓名.toLowerCase().includes(lowerQuery));
}

// 兒童版：以不同欄位配置讀取出席名單
// 實際 Sheet 欄位：
// A: 已到, B: 到達時間, C~T: 其他欄位, U: 是否已聯繫, E: 報名序號, F: 兒童姓名
// 但在程式內統一轉成 Attendee 介面：
// 序號 = 報名序號(E), 姓名 = 兒童姓名(F), 到達時間 = B, 已到 = A, 需要聯繫 = U
export async function getAllKidsAttendees(sheetId: string): Promise<Attendee[]> {
  const sheets = getGoogleSheetsClient();

  try {
    // 讀取標題列和資料列，包含自訂欄位
    const response = await sheets.spreadsheets.values.get({
      spreadsheetId: sheetId,
      range: 'A1:Z',
    });

    const rows = response.data.values || [];
    const headerRow = rows[0] || [];
    const dataRows = rows.slice(1);
    const splitDivisions = (await getKidsSettings(sheetId)).splitDivisions;
    const households = assignKidsHouseholds(headerRow, dataRows, { splitDivisions });
    const gradeCol = headerRow.findIndex((h) => String(h ?? '').trim() === '年級');

    return dataRows
      .map((row, i) => {
        const 已到 = (row[0] || '').toString();
        const 到達時間 = (row[1] || '').toString();
        const 序號 = (row[4] || '').toString(); // E 欄
        const 姓名 = (row[5] || '').toString(); // F 欄
        const 需要聯繫 = (row[20] || '').toString(); // U 欄 (索引 20)

        const 詳細欄位: DetailField[] = headerRow.flatMap((h, idx) =>
          idx >= 2 && ![4, 5, 20].includes(idx) && String(h || '').trim()
            ? [{ 標題: String(h).trim(), 值: String(row[idx] ?? '') }]
            : [],
        );

        return {
          序號,
          姓名,
          到達時間,
          已到: 已到 || 'FALSE',
          需要聯繫,
          詳細欄位,
          戶號: households[i],
          年級: gradeCol === -1 ? '' : String(row[gradeCol] ?? ''),
        };
      })
      .filter((attendee) => {
        // 過濾掉姓名和序號都是空白的資料（合併儲存格造成的空白列）
        return attendee.姓名.trim() !== '' || attendee.序號.trim() !== '';
      });
  } catch (error) {
    console.error('Error fetching kids attendees:', error);
    throw new Error('無法取得兒童出席名單資料');
  }
}

export interface KidsDetailField {
  標題: string;
  值: string;
}

export interface KidsAttendeeDetails extends Attendee {
  詳細欄位?: KidsDetailField[];
  rowIndex?: number;
}

// 簡單的兒童名單快取：以 sheetId 為 key，短時間內重複查詢時共用同一份資料
interface KidsSheetCacheEntry {
  headerRow: any[];
  dataRows: any[][];
  fetchedAt: number;
}

const kidsSheetCache = new Map<string, KidsSheetCacheEntry>();
const KIDS_SHEET_CACHE_TTL_MS = 10_000; // 10 秒快取時間，可視情況調整

// 兒童名單 A1:U 的讀取：搜尋、小隊名單、同戶查詢原本各讀各的，現在共用同一次讀取。
// 同時進來的請求（例如 30 位小隊長同時開頁面）只會打一次 Google API。
const kidsValuesInflight = new Map<string, Promise<any[][]>>();

function storeKidsValues(sheetId: string, values: any[][]) {
  const fetchedAt = Date.now();
  kidsFullSheetCache.set(sheetId, { values, fetchedAt });
  kidsSheetCache.set(sheetId, { headerRow: values[0] || [], dataRows: values.slice(1), fetchedAt });
}

async function fetchKidsValues(sheetId: string, opts: { fresh?: boolean } = {}): Promise<any[][]> {
  const load = async () => {
    const response = await getGoogleSheetsClient().spreadsheets.values.get({ spreadsheetId: sheetId, range: 'A1:U' });
    const values = response.data.values || [];
    storeKidsValues(sheetId, values);
    return values;
  };
  // 寫入前的讀取一律重新讀，不共用進行中的請求
  if (opts.fresh) return load();
  const pending = kidsValuesInflight.get(sheetId);
  if (pending) return pending;
  const promise = load().finally(() => kidsValuesInflight.delete(sheetId));
  kidsValuesInflight.set(sheetId, promise);
  return promise;
}

export async function searchKidsAttendee(
  sheetId: string,
  query: string
): Promise<KidsAttendeeDetails[]> {
  // 兒童名單實際欄位：
  // A: 已到, B: 到達時間, C: ?(保留), D: 所屬小隊, E: 報名序號, F: 兒童姓名, G~K: 其他欄位
  // 這裡一次讀取 A1:U，第一列作為標題，第二列以後是資料

  const now = Date.now();
  let headerRow: any[] = [];
  let dataRows: any[][] = [];

  const cached = kidsSheetCache.get(sheetId);
  if (cached && now - cached.fetchedAt < KIDS_SHEET_CACHE_TTL_MS) {
    headerRow = cached.headerRow;
    dataRows = cached.dataRows;
  } else {
    const rows = await fetchKidsValues(sheetId);
    headerRow = rows[0] || [];
    dataRows = rows.slice(1);
  }

  const trimmed = query.trim();
  const lowerQuery = trimmed.toLowerCase();

  const unpaddedMatches: KidsAttendeeDetails[] = [];
  const nameMatches: KidsAttendeeDetails[] = [];
  const extraHeaders = headerRow.slice(3, 11); // D~K

  for (let i = 0; i < dataRows.length; i++) {
    const row = dataRows[i];
    const status = (row[0] || '').toString();
    const time = (row[1] || '').toString();
    const serial = (row[4] || '').toString();
    const name = (row[5] || '').toString();

    // 跳過姓名和序號都是空白的資料（合併儲存格造成的空白列）
    if (!serial.trim() && !name.trim()) continue;

    const serialLower = serial.toLowerCase();
    const nameLower = name.toLowerCase();
    const sheetRowIndex = i + 2;

    // 1. 若序號與查詢字串精準相同，立刻回傳單筆結果
    if (serialLower === lowerQuery) {
      const extraValues = row.slice(3, 11).map((v) => (v ?? '').toString());
      const 詳細欄位: KidsDetailField[] = extraHeaders.map((h, idx) => ({
        標題: (h || '').toString(),
        值: extraValues[idx] || '',
      }));
      return [
        {
          序號: serial,
          姓名: name,
          到達時間: time,
          已到: status || 'FALSE',
          詳細欄位,
          rowIndex: sheetRowIndex,
          需要聯繫: String(row[20] ?? ''),
        },
      ];
    }

    const unpaddedMatch = matchesSerialWithoutLeadingZeros(serial, lowerQuery);
    if (unpaddedMatch || nameLower.includes(lowerQuery)) {
      const extraValues = row.slice(3, 11).map((v) => (v ?? '').toString());
      const 詳細欄位: KidsDetailField[] = extraHeaders.map((h, idx) => ({
        標題: (h || '').toString(),
        值: extraValues[idx] || '',
      }));
      (unpaddedMatch ? unpaddedMatches : nameMatches).push({
        序號: serial,
        姓名: name,
        到達時間: time,
        已到: status || 'FALSE',
        詳細欄位,
        rowIndex: sheetRowIndex,
        需要聯繫: String(row[20] ?? ''),
      });
    }
  }

  return unpaddedMatches.length > 0 ? unpaddedMatches : nameMatches;
}

// 兒童版簽到：依照兒童名單欄位配置更新 A:已到, B:到達時間
export class KidsCheckInPendingError extends Error {
  constructor() {
    super('報到結果確認中，請先重新查詢報到狀態，避免重複送出。');
  }
}

async function writeKidsCheckIn(write: () => Promise<unknown>) {
  try {
    await write();
  } catch (error) {
    const status = (error as { response?: { status?: number } })?.response?.status;
    if (status && status < 500 && status !== 408) throw error;
    throw new KidsCheckInPendingError();
  }
}

export async function checkInKids(
  sheetId: string,
  identifier: string,
  rowIndex?: number,
  sheetTitle?: string,
): Promise<{ success: boolean; message: string; data?: Attendee }> {
  const sheets = getGoogleSheetsClient();

  const rangePrefix = sheetTitle ? "'" + sheetTitle.replaceAll("'", "''") + "'!" : '';

  try {
    if (typeof rowIndex === 'number' && rowIndex >= 2) {
      const targetRowNumber = rowIndex;
      // 寫入前重新讀取該列：已報到不得重複報到；列內容與序號/姓名不符時（列被移動）拒絕寫入
      const current = await sheets.spreadsheets.values.get({
        spreadsheetId: sheetId,
        range: `${rangePrefix}A${targetRowNumber}:F${targetRowNumber}`,
      });
      const currentRow = current.data.values?.[0] || [];
      const currentSerial = (currentRow[4] || '').toString();
      const currentName = (currentRow[5] || '').toString();
      if (identifier && identifier !== currentSerial && identifier !== currentName) {
        return { success: false, message: '資料已變動，請重新搜尋後再報到' };
      }
      if ((currentRow[0] || '').toString() === 'TRUE') {
        return {
          success: false,
          message: `此兒童已於 ${(currentRow[1] || '').toString()} 報到過，不可重複報到`,
          data: { 序號: currentSerial, 姓名: currentName, 到達時間: (currentRow[1] || '').toString(), 已到: 'TRUE' },
        };
      }
      const now = new Date().toLocaleString('zh-TW', {
        timeZone: 'Asia/Taipei',
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
      });

      await writeKidsCheckIn(() => sheets.spreadsheets.values.update({
        spreadsheetId: sheetId,
        range: `${rangePrefix}A${targetRowNumber}:B${targetRowNumber}`,
        valueInputOption: 'RAW',
        requestBody: {
          values: [['TRUE', now]],
        },
      }));

      if (!sheetTitle) patchKidsCaches(sheetId, [{ rowIndex: targetRowNumber, status: 'TRUE', time: now }]);

      return {
        success: true,
        message: '簽到成功！',
        data: {
          序號: identifier,
          姓名: identifier,
          到達時間: now,
          已到: 'TRUE',
        },
      };
    }

    const response = await sheets.spreadsheets.values.get({
      spreadsheetId: sheetId,
      range: `${rangePrefix}A2:F`,
    });

    const rows = response.data.values || [];

    let matchedIndex = -1;
    for (let i = 0; i < rows.length; i++) {
      const row = rows[i];
      const serial = (row[4] || '').toString();
      const name = (row[5] || '').toString();
      if (serial === identifier || name === identifier) {
        matchedIndex = i;
        break;
      }
    }

    if (matchedIndex === -1) {
      return {
        success: false,
        message: '找不到此序號或姓名，請確認後再試',
      };
    }

    const row = rows[matchedIndex];
    const currentStatus = (row[0] || '').toString();

    if (currentStatus === 'TRUE') {
      const 序號 = (row[4] || '').toString();
      const 姓名 = (row[5] || '').toString();
      const 到達時間 = (row[1] || '').toString();

      return {
        success: false,
        message: '此序號/姓名已經簽到過了',
        data: {
          序號,
          姓名,
          到達時間,
          已到: 'TRUE',
        },
      };
    }

    const now = new Date().toLocaleString('zh-TW', {
      timeZone: 'Asia/Taipei',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });

    const actualRowIndex = matchedIndex + 2;
    await writeKidsCheckIn(() => sheets.spreadsheets.values.update({
      spreadsheetId: sheetId,
      range: `${rangePrefix}A${actualRowIndex}:B${actualRowIndex}`,
      valueInputOption: 'RAW',
      requestBody: {
        values: [['TRUE', now]],
      },
    }));

    if (!sheetTitle) patchKidsCaches(sheetId, [{ rowIndex: actualRowIndex, status: 'TRUE', time: now }]);

    const updatedRow = rows[matchedIndex];
    const 序號 = (updatedRow[4] || '').toString();
    const 姓名 = (updatedRow[5] || '').toString();

    return {
      success: true,
      message: '簽到成功！',
      data: {
        序號,
        姓名,
        到達時間: now,
        已到: 'TRUE',
      },
    };
  } catch (error) {
    console.error('Error during kids check-in:', error);
    throw error;
  }
}

// ───────── 兒童版：同一家庭（家長電話相同）一起報到 ─────────

/**
 * 讀取兒童名單並找出家長電話欄。
 * 家長姓名/電話若是合併儲存格，只有第一列有值：兩欄都空白時沿用上一列（與 toggle-contact 相同作法）。
 */
const kidsFullSheetCache = new Map<string, { values: any[][]; fetchedAt: number }>();

async function readKidsSheet(sheetId: string, opts: { fresh?: boolean } = {}) {
  const sheets = getGoogleSheetsClient();
  // 查詢同戶資料用 10 秒快取（減少 Google API 讀取次數）；寫入前一律重新讀取
  const cachedFull = kidsFullSheetCache.get(sheetId);
  let allRows: any[][];
  if (!opts.fresh && cachedFull && Date.now() - cachedFull.fetchedAt < KIDS_SHEET_CACHE_TTL_MS) {
    allRows = cachedFull.values;
  } else {
    allRows = await fetchKidsValues(sheetId, opts);
  }
  const headerRow = (allRows[0] || []).map((h) => (h || '').toString());
  const rows = allRows.slice(1);
  const phoneCol =
    headerRow.findIndex((h) => h.includes('家長') && h.includes('電話')) !== -1
      ? headerRow.findIndex((h) => h.includes('家長') && h.includes('電話'))
      : headerRow.findIndex((h, idx) => idx >= 6 && h.includes('電話'));
  const parentCol = headerRow.findIndex((h) => h.includes('家長') && !h.includes('電話'));

  const phones: string[] = [];
  let lastPhone = '';
  rows.forEach((row, i) => {
    const hasKid = !!((row[4] || '').toString().trim() || (row[5] || '').toString().trim());
    let phone = phoneCol === -1 ? '' : normalizePhone(row[phoneCol]);
    const parent = parentCol === -1 ? '' : (row[parentCol] || '').toString().trim();
    if (!phone && !parent && hasKid && i > 0) phone = lastPhone;
    if (!hasKid) lastPhone = '';
    else lastPhone = phone;
    phones.push(phone);
  });

  // 與 searchKidsAttendee 相同：D~K 欄做為詳細資料（第一欄通常是所屬小隊）
  const detailsOf = (row: any[]): DetailField[] =>
    headerRow.slice(3, 11).map((h, idx) => ({ 標題: h, 值: (row[3 + idx] ?? '').toString() }));
  return { sheets, headerRow, rows, phones, detailsOf };
}

export interface KidsFamilyMember {
  rowIndex: number;
  序號: string;
  姓名: string;
  已到: string;
  需要聯繫: string;
  到達時間: string;
  小隊: string;
  詳細欄位: DetailField[];
}

export async function findKidsFamily(
  sheetId: string,
  rowIndex: number
): Promise<{ main: KidsFamilyMember; others: KidsFamilyMember[] } | null> {
  const [{ headerRow, rows, phones, detailsOf }, { splitDivisions }] = await Promise.all([
    readKidsSheet(sheetId),
    getKidsSettings(sheetId),
  ]);
  const gradeCol = headerRow.findIndex((h) => h.trim() === '年級');
  const sameDivision = (a: any[], b: any[]) =>
    !splitDivisions || gradeCol === -1 || sameKidsDivision(a[gradeCol], b[gradeCol]);
  const toMember = (row: any[], i: number): KidsFamilyMember => ({
    rowIndex: i + 2,
    序號: (row[4] || '').toString(),
    姓名: (row[5] || '').toString(),
    已到: (row[0] || '').toString(),
    需要聯繫: String(row[20] ?? ''),
    到達時間: (row[1] || '').toString(),
    小隊: detailsOf(row)[0]?.值 || '',
    詳細欄位: detailsOf(row),
  });
  const idx = rowIndex - 2;
  if (!rows[idx]) return null;
  const main = toMember(rows[idx], idx);
  const phone = phones[idx];
  if (!phone || phone.length < 8) return { main, others: [] };
  const others = rows
    .map((row, i) => ({ row, i }))
    .filter(({ row, i }) =>
      i !== idx && phones[i] === phone && (row[5] || '').toString().trim() && sameDivision(rows[idx], row))
    .map(({ row, i }) => toMember(row, i));
  return { main, others };
}

export async function checkInKidsRows(
  sheetId: string,
  targets: { rowIndex: number; 姓名: string }[],
  absentTargets: { rowIndex: number; 姓名: string }[] = []
): Promise<{
  checkedIn: (Attendee & { rowIndex: number })[];
  markedAbsent: { rowIndex: number; 序號: string; 姓名: string }[];
  skipped: { 姓名: string; reason: string }[];
}> {
  const { sheets, rows, detailsOf } = await readKidsSheet(sheetId, { fresh: true });
  const now = taipeiNow();
  const checkedIn: (Attendee & { rowIndex: number })[] = [];
  const skipped: { 姓名: string; reason: string }[] = [];
  const data: { range: string; values: string[][] }[] = [];

  for (const t of targets) {
    const row = rows[t.rowIndex - 2];
    if (!row || (row[5] || '').toString() !== t.姓名) {
      skipped.push({ 姓名: t.姓名, reason: '資料已變動，請重新查詢' });
      continue;
    }
    if (row[0] === 'TRUE') {
      skipped.push({ 姓名: t.姓名, reason: `已於 ${row[1] || ''} 報到` });
      continue;
    }
    data.push({ range: `A${t.rowIndex}:B${t.rowIndex}`, values: [['TRUE', now]] });
    checkedIn.push({
      rowIndex: t.rowIndex,
      序號: (row[4] || '').toString(),
      姓名: t.姓名,
      到達時間: now,
      已到: 'TRUE',
      詳細欄位: detailsOf(row),
    });
  }

  // 同戶未勾選者：標記為不會出席（與 mark-cancelled 相同：A=CANCELLED、B 清空）；已報到者不動
  const markedAbsent: { rowIndex: number; 序號: string; 姓名: string }[] = [];
  for (const t of absentTargets) {
    const row = rows[t.rowIndex - 2];
    if (!row || (row[5] || '').toString() !== t.姓名) {
      skipped.push({ 姓名: t.姓名, reason: '資料已變動，未標記不會出席' });
      continue;
    }
    if (row[0] === 'TRUE' || row[0] === 'CANCELLED') continue;
    data.push({ range: `A${t.rowIndex}:B${t.rowIndex}`, values: [['CANCELLED', '']] });
    markedAbsent.push({ rowIndex: t.rowIndex, 序號: (row[4] || '').toString(), 姓名: t.姓名 });
  }

  if (data.length > 0) {
    await writeKidsCheckIn(() => sheets.spreadsheets.values.batchUpdate({
      spreadsheetId: sheetId,
      requestBody: { valueInputOption: 'RAW', data },
    }));
    // 同步快取，避免 10 秒內查詢仍顯示未報到（直接更新，不清掉整份快取，避免小隊長頁、同戶查詢重讀整份名單）
    patchKidsCaches(sheetId, [
      ...checkedIn.map((c) => ({ rowIndex: c.rowIndex, status: 'TRUE', time: now })),
      ...markedAbsent.map((a) => ({ rowIndex: a.rowIndex, status: 'CANCELLED', time: '' })),
    ]);
  }
  return { checkedIn, markedAbsent, skipped };
}

// ───────── 兒童版：取消報到時一起列出同一戶 ─────────

/**
 * 找出某位兒童同一戶（戶號，與待聯繫同戶判斷相同）的其他孩子。
 * 有 rowIndex 且姓名相符時以 rowIndex 為準，否則依序號或姓名找第一筆（與單筆取消相同）。
 * 讀取共用 10 秒快取，不額外增加 Google 讀取。
 */
export async function findKidsHousehold(
  sheetId: string,
  target: { rowIndex?: number; identifier?: string; 姓名?: string }
): Promise<{ main: KidsFamilyMember; others: KidsFamilyMember[] } | null> {
  const [{ headerRow, rows, detailsOf }, { splitDivisions }] = await Promise.all([
    readKidsSheet(sheetId),
    getKidsSettings(sheetId),
  ]);
  const toMember = (row: any[], i: number): KidsFamilyMember => ({
    rowIndex: i + 2,
    序號: (row[4] || '').toString(),
    姓名: (row[5] || '').toString(),
    已到: (row[0] || '').toString(),
    需要聯繫: String(row[20] ?? ''),
    到達時間: (row[1] || '').toString(),
    小隊: detailsOf(row)[0]?.值 || '',
    詳細欄位: detailsOf(row),
  });
  let idx = -1;
  if (Number.isInteger(target.rowIndex) && (target.rowIndex as number) >= 2) {
    const row = rows[(target.rowIndex as number) - 2];
    if (row && (!target.姓名 || (row[5] || '').toString() === target.姓名)) idx = (target.rowIndex as number) - 2;
  }
  if (idx === -1 && target.identifier) {
    idx = rows.findIndex(
      (row) => (row[4] || '').toString() === target.identifier || (row[5] || '').toString() === target.identifier
    );
  }
  if (idx === -1 || !rows[idx]) return null;
  const households = assignKidsHouseholds(headerRow, rows, { splitDivisions });
  const key = households[idx];
  const main = toMember(rows[idx], idx);
  if (!key) return { main, others: [] };
  const others = rows
    .map((row, i) => ({ row, i }))
    .filter(({ i }) => i !== idx && households[i] === key)
    .map(({ row, i }) => toMember(row, i));
  return { main, others };
}

/** 一次取消多位兒童的報到（A/B 清空），只寫一次 Google；未報到或資料已變動的會略過 */
export async function cancelKidsRows(
  sheetId: string,
  targets: { rowIndex: number; 姓名: string }[]
): Promise<{
  cancelled: { rowIndex: number; 序號: string; 姓名: string }[];
  skipped: { 姓名: string; reason: string }[];
}> {
  const { sheets, rows } = await readKidsSheet(sheetId, { fresh: true });
  const cancelled: { rowIndex: number; 序號: string; 姓名: string }[] = [];
  const skipped: { 姓名: string; reason: string }[] = [];
  const data: { range: string; values: string[][] }[] = [];
  const seen = new Set<number>();
  for (const t of targets) {
    if (seen.has(t.rowIndex)) continue;
    seen.add(t.rowIndex);
    const row = rows[t.rowIndex - 2];
    if (!row || (row[5] || '').toString() !== t.姓名) {
      skipped.push({ 姓名: t.姓名, reason: '資料已變動，請重新查詢' });
      continue;
    }
    if (row[0] !== 'TRUE') {
      skipped.push({ 姓名: t.姓名, reason: '目前不是已報到' });
      continue;
    }
    data.push({ range: `A${t.rowIndex}:B${t.rowIndex}`, values: [['', '']] });
    cancelled.push({ rowIndex: t.rowIndex, 序號: (row[4] || '').toString(), 姓名: t.姓名 });
  }
  if (data.length > 0) {
    await sheets.spreadsheets.values.batchUpdate({
      spreadsheetId: sheetId,
      requestBody: { valueInputOption: 'RAW', data },
    });
    patchKidsCaches(sheetId, cancelled.map((c) => ({ rowIndex: c.rowIndex, status: '', time: '' })));
  }
  return { cancelled, skipped };
}

// 紀錄管理員相關操作（例如代為簽到、取消簽到、標記不會來）
// 以 eventId 為主鍵從活動設定表中找到對應列，依據該列 E 欄的 log sheet 連結寫入紀錄
export type ManagerLogEntry = {
  eventId: string;
  logSheetId?: string | null;
  action:
    | 'manager_checkin'
    | 'manager_checkin_failed'
    | 'cancel_checkin'
    | 'cancel_checkin_failed'
    | 'mark_cancelled'
    | 'mark_cancelled_failed'
    | 'mark_late'
    | 'mark_late_failed'
    | 'toggle_contact'
    | 'toggle_contact_failed'
    | 'admin_login'
    | 'import_attendees'
    | 'system_error'
    | 'system_warning';
  identifier: string;
  attendeeName?: string;
  result: 'SUCCESS' | 'FAILED';
  message?: string;
  operator?: string;
};

function displayActionOf(action: ManagerLogEntry['action']) {
  switch (action) {
      case 'manager_checkin':
        return '代為簽到-成功';
      case 'manager_checkin_failed':
        return '代為簽到-失敗';
      case 'cancel_checkin':
        return '取消簽到-成功';
      case 'cancel_checkin_failed':
        return '取消簽到-失敗';
      case 'mark_cancelled':
        return '標記不會來-成功';
      case 'mark_cancelled_failed':
        return '標記不會來-失敗';
      case 'mark_late':
        return '標記晚到-成功';
      case 'mark_late_failed':
        return '標記晚到-失敗';
      case 'admin_login':
        return '後台登入-成功';
      case 'import_attendees':
        return '匯入名單';
      case 'system_error':
        return '系統錯誤';
      case 'system_warning':
        return '系統警告';
      default:
        return action;
    }
}

// 日誌表已確認有標題列（同一 instance 內只檢查一次，省下每筆日誌一次讀取）
const logHeaderReady = new Set<string>();

export async function logManagerAction(params: ManagerLogEntry) {
  return logManagerActions([params]);
}

/**
 * 寫入多筆日誌（同一活動），只呼叫一次 append，節省 Google 寫入配額。
 * 限流（429）時表示沒有寫入，等 1.5~3 秒重試一次；仍失敗只記錄錯誤，不影響報到結果。
 */
export async function logManagerActions(entries: ManagerLogEntry[]) {
  if (entries.length === 0) return;
  const { eventId } = entries[0];

  const configSheetId = process.env.GOOGLE_EVENT_CONFIG_SHEET_ID;
  let logSheetId = entries[0].logSheetId;
  if (logSheetId === null || (logSheetId === undefined && (process.env.GOOGLE_YEAR_ROOT_FOLDER_ID || process.env.GOOGLE_YEAR_REGISTRY_SHEET_ID || !configSheetId))) return;

  const sheets = getGoogleSheetsClient();

  try {
    if (logSheetId === undefined && configSheetId) {
      const response = await sheets.spreadsheets.values.get({ spreadsheetId: configSheetId, range: 'A2:E' });
      const row = response.data.values?.find((item) => String(item[2] || '') === eventId);
      logSheetId = extractSheetIdFromUrl(row?.[4] || '');
    }

    if (!logSheetId) {
      console.warn('logManagerAction: cannot find matching log sheet for eventId', eventId);
      return;
    }

    const now = new Date().toLocaleString('zh-TW', {
      timeZone: 'Asia/Taipei',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });

    // 確保 log Sheet 有標題列
    if (!logHeaderReady.has(logSheetId)) {
      const headerResponse = await sheets.spreadsheets.values.get({
        spreadsheetId: logSheetId,
        range: 'A1:G1',
      });

      if (!headerResponse.data.values || headerResponse.data.values.length === 0) {
        await sheets.spreadsheets.values.update({
          spreadsheetId: logSheetId,
          range: 'A1:G1',
          valueInputOption: 'RAW',
          requestBody: {
            values: [['時間', '操作人員', '動作', '序號', '姓名', '操作結果', '備註']],
          },
        });
      }
      logHeaderReady.add(logSheetId);
    }

    // 欄位順序：時間, 操作人員, 動作, 序號, 姓名, 操作結果, 備註
    const values = entries.map(({ action, identifier, attendeeName, result, message, operator }) => [
      now,
      operator || '',
      displayActionOf(action),
      identifier,
      attendeeName || '',
      result,
      message && message.trim() ? message : '-',
    ]);
    const append = () => sheets.spreadsheets.values.append({
      spreadsheetId: logSheetId as string,
      range: 'A:G',
      valueInputOption: 'RAW',
      requestBody: { values },
    });
    try {
      await append();
    } catch (error) {
      if (!isGoogleRateLimitError(error)) throw error;
      await new Promise((resolve) => setTimeout(resolve, 1500 + Math.floor(Math.random() * 1500)));
      await append();
    }
  } catch (error) {
    console.error('Error logging manager action:', error);
  }
}

/** 報到寫入成功後，直接更新記憶體中的名單快取（A 欄狀態、B 欄時間） */
function patchKidsCaches(sheetId: string, updates: { rowIndex: number; status: string; time: string }[]) {
  const full = kidsFullSheetCache.get(sheetId);
  const part = kidsSheetCache.get(sheetId);
  for (const { rowIndex, status, time } of updates) {
    for (const row of [full?.values[rowIndex - 1], part?.dataRows[rowIndex - 2]]) {
      if (!row) continue;
      row[0] = status;
      row[1] = time;
    }
    // 快取裡找不到這一列（名單在快取後有新增列）：整份重讀比較安全
    if (full && !full.values[rowIndex - 1]) kidsFullSheetCache.delete(sheetId);
  }
}

/** 兒童名單被其他 API 直接修改後呼叫，清除搜尋與同戶查詢的快取 */
export function invalidateKidsCache(sheetId: string) {
  kidsSheetCache.delete(sheetId);
  kidsFullSheetCache.delete(sheetId);
}

// ───────── 兒童版：小隊時間表（活動試算表的「小隊時間表」分頁） ─────────

export const KIDS_SCHEDULE_TAB = '小隊時間表';
const kidsScheduleHeaders = ['小隊', '區域', '開始', '結束', '地點'];

export interface SquadScheduleItem {
  area: string;
  time: string;
  place: string;
}

const kidsScheduleCache = new Map<string, { data: Record<string, SquadScheduleItem[]> | null; fetchedAt: number }>();
const KIDS_SCHEDULE_CACHE_TTL_MS = 30_000;

/** "9:41"、"09:41:00"、"下午 1:30" → "9:41"、"13:30"；無法辨識回傳空字串 */
function normalizeClock(value: unknown): string {
  const s = (value ?? '').toString().trim();
  const m = s.match(/(\d{1,2})[:：](\d{2})/);
  if (!m) return '';
  let h = parseInt(m[1], 10);
  if (/下午|PM/i.test(s) && h < 12) h += 12;
  if (/上午|AM/i.test(s) && h === 12) h = 0;
  return `${h}:${m[2]}`;
}

/**
 * 讀取小隊時間表，回傳 { 小隊代碼: [{ area, time: "9:41-9:56", place }] }。
 * 依標題名稱對應欄位（小隊、區域、開始、結束、地點），欄位順序可自由調整。
 * 分頁不存在時回傳 null（頁面會改用 public/groupSchedule.json）。
 */
const kidsScheduleInflight = new Map<string, Promise<Record<string, SquadScheduleItem[]> | null>>();

export async function getKidsSchedule(sheetId: string): Promise<Record<string, SquadScheduleItem[]> | null> {
  const cached = kidsScheduleCache.get(sheetId);
  if (cached && Date.now() - cached.fetchedAt < KIDS_SCHEDULE_CACHE_TTL_MS) return cached.data;
  // 快取過期時，同時進來的請求（例如 30 位小隊長同時設定好小隊）共用同一次 Google API 讀取
  const pending = kidsScheduleInflight.get(sheetId);
  if (pending) return pending;
  const promise = loadKidsSchedule(sheetId).finally(() => kidsScheduleInflight.delete(sheetId));
  kidsScheduleInflight.set(sheetId, promise);
  return promise;
}

async function loadKidsSchedule(sheetId: string): Promise<Record<string, SquadScheduleItem[]> | null> {

  const sheets = getGoogleSheetsClient();
  let values: any[][];
  try {
    const response = await sheets.spreadsheets.values.get({
      spreadsheetId: sheetId,
      range: `'${KIDS_SCHEDULE_TAB}'`,
    });
    values = response.data.values || [];
  } catch (error: any) {
    // 分頁不存在：Google 回傳 400 Unable to parse range
    const status = error?.code || error?.response?.status;
    if (status === 400) {
      kidsScheduleCache.set(sheetId, { data: null, fetchedAt: Date.now() });
      return null;
    }
    throw error;
  }

  const header = (values[0] || []).map((h) => (h || '').toString().trim());
  const col = (name: string) => header.indexOf(name);
  const [cTeam, cArea, cStart, cEnd, cPlace] = kidsScheduleHeaders.map(col);
  if (cTeam === -1 || cStart === -1 || cEnd === -1) {
    throw new Error(`「${KIDS_SCHEDULE_TAB}」分頁缺少必要欄位：小隊、開始、結束`);
  }

  const data: Record<string, SquadScheduleItem[]> = {};
  for (const row of values.slice(1)) {
    const team = (row[cTeam] || '').toString().trim().toUpperCase();
    const start = normalizeClock(row[cStart]);
    const end = normalizeClock(row[cEnd]);
    if (!team || !start || !end) continue;
    (data[team] ??= []).push({
      area: cArea === -1 ? '' : (row[cArea] || '').toString().trim(),
      time: `${start}-${end}`,
      place: cPlace === -1 ? '' : (row[cPlace] || '').toString().trim(),
    });
  }
  for (const list of Object.values(data)) {
    const minutes = (t: string) => {
      const [h, m] = t.split('-')[0].split(':').map(Number);
      return h * 60 + m;
    };
    list.sort((a, b) => minutes(a.time) - minutes(b.time));
  }

  kidsScheduleCache.set(sheetId, { data, fetchedAt: Date.now() });
  return data;
}

// ───────── 兒童版：小隊長頁（/kids-squad） ─────────

export interface SquadKid {
  rowIndex: number;
  序號: string;
  姓名: string;
  性別: string;
  年級: string;
  已到: string;
  到達時間: string;
  已聯繫: boolean;
  家長: string;
  電話: string;
  備註: string;
  詳細欄位: DetailField[];
  戶號: string;
  /** 待聯繫時，同戶由這位年級較高的手足代表聯繫（例如「王小明（小三，B 隊）」）；本人是代表或不需聯繫時為空 */
  由手足聯繫?: string;
}

/**
 * 依「所屬小隊」分組的名單（使用 10 秒快取的完整名單）。
 * 家長姓名/電話若為合併儲存格，沿用上一列。
 */
export async function getKidsBySquad(sheetId: string): Promise<{ squadTitle: string; bySquad: Map<string, SquadKid[]> }> {
  const { headerRow, rows, phones, detailsOf } = await readKidsSheet(sheetId);
  const find = (pred: (h: string) => boolean) => headerRow.findIndex(pred);
  let squadCol = find((h) => h.trim() === '所屬小隊');
  if (squadCol === -1) squadCol = find((h) => h.includes('小隊') && !h.includes('手足'));
  if (squadCol === -1) squadCol = 3;
  const col = (name: string) => find((h) => h.trim() === name);
  const genderCol = col('性別');
  const gradeCol = col('年級');
  const noteCol = col('備註');
  const parentCol = find((h) => h.includes('家長') && !h.includes('電話'));

  const { splitDivisions } = await getKidsSettings(sheetId);
  const households = assignKidsHouseholds(headerRow, rows, { splitDivisions });
  const bySquad = new Map<string, SquadKid[]>();
  const allKids: { kid: SquadKid; squad: string }[] = [];
  let lastParent = '';
  rows.forEach((row, i) => {
    const name = (row[5] || '').toString().trim();
    const serial = (row[4] || '').toString().trim();
    if (!name && !serial) {
      lastParent = '';
      return;
    }
    const parentRaw = parentCol === -1 ? '' : (row[parentCol] || '').toString().trim();
    const parent = parentRaw || lastParent;
    lastParent = parent;
    const squad = (row[squadCol] || '').toString().trim().toUpperCase();
    const digits = phones[i] || '';
    const kid: SquadKid = {
      rowIndex: i + 2,
      序號: serial,
      姓名: name,
      性別: genderCol === -1 ? '' : (row[genderCol] || '').toString(),
      年級: gradeCol === -1 ? '' : (row[gradeCol] || '').toString(),
      已到: (row[0] || '').toString(),
      到達時間: (row[1] || '').toString(),
      已聯繫: (row[20] || '').toString() === 'TRUE',
      家長: parent,
      電話: digits.length === 9 && digits.startsWith('9') ? `0${digits}` : digits,
      備註: noteCol === -1 ? '' : (row[noteCol] || '').toString(),
      詳細欄位: detailsOf(row),
      戶號: households[i],
    };
    allKids.push({ kid, squad });
    if (!squad) return;
    bySquad.set(squad, [...(bySquad.get(squad) ?? []), kid]);
  });

  // 待聯繫的孩子同戶只聯絡一次：由年級最高的手足代表（手足可能在別的小隊，所以用整份名單算）
  const pool = allKids
    .filter(({ kid }) => kid.已到 !== 'TRUE' && kid.已到 !== 'CANCELLED' && !kid.已聯繫)
    .map(({ kid, squad }) => ({ kid, squad, 戶號: kid.戶號, 年級: kid.年級 }));
  householdContactCovers(pool).forEach((rep, covered) => {
    const extra = [rep.kid.年級, rep.squad && rep.squad !== covered.squad ? `${rep.squad} 隊` : ''].filter(Boolean).join('，');
    covered.kid.由手足聯繫 = extra ? `${rep.kid.姓名}（${extra}）` : rep.kid.姓名;
  });
  return { squadTitle: headerRow[squadCol] || '所屬小隊', bySquad };
}

export async function saveKidsSchedule(spreadsheetId: string, entries: string[][]) {
  const sheets = getGoogleSheetsClient();
  const metadata = await sheets.spreadsheets.get({
    spreadsheetId, fields: 'sheets(properties(sheetId,title,gridProperties(rowCount,columnCount)))',
  });
  const existing = metadata.data.sheets?.find(sheet => sheet.properties?.title === KIDS_SCHEDULE_TAB)?.properties;
  const sheetId = existing?.sheetId ?? randomInt(1, 2 ** 31);
  const requests: sheets_v4.Schema$Request[] = [];
  const values = [kidsScheduleHeaders, ...entries];
  const cell = (value: string) => ({ userEnteredValue: { stringValue: value } });

  if (!existing) {
    requests.push({ addSheet: { properties: {
      sheetId, title: KIDS_SCHEDULE_TAB, gridProperties: {
        rowCount: Math.max(1000, values.length), columnCount: kidsScheduleHeaders.length,
      },
    } } });
    requests.push({ updateCells: {
      start: { sheetId, rowIndex: 0, columnIndex: 0 },
      rows: values.map(row => ({ values: row.map(cell) })),
      fields: 'userEnteredValue',
    } });
  } else {
    const header = (await sheets.spreadsheets.values.get({
      spreadsheetId, range: `'${KIDS_SCHEDULE_TAB}'!1:1`,
    })).data.values?.[0] || [];
    let nextColumn = header.length;
    const columns = kidsScheduleHeaders.map(label => {
      const index = header.findIndex(value => String(value).trim() === label);
      return index < 0 ? nextColumn++ : index;
    });
    const rowCount = existing.gridProperties?.rowCount ?? 0;
    const columnCount = existing.gridProperties?.columnCount ?? 0;
    if (values.length > rowCount) requests.push({ appendDimension: { sheetId, dimension: 'ROWS', length: values.length - rowCount } });
    if (nextColumn > columnCount) requests.push({ appendDimension: { sheetId, dimension: 'COLUMNS', length: nextColumn - columnCount } });
    columns.forEach((column, index) => requests.push({ updateCells: {
      range: { sheetId, startRowIndex: 0, endRowIndex: Math.max(rowCount, values.length), startColumnIndex: column, endColumnIndex: column + 1 },
      rows: values.map(row => ({ values: [cell(row[index])] })),
      fields: 'userEnteredValue',
    } }));
  }
  await sheets.spreadsheets.batchUpdate({ spreadsheetId, requestBody: { requests } });
  kidsScheduleCache.delete(spreadsheetId);
}

// ───────── 兒童版：活動設定（活動試算表的「活動設定」分頁） ─────────
// A 欄設定名稱、B 欄值。分頁或設定不存在時用預設值，舊活動不需要任何調整。
// Google Sheets 與 MongoDB 後端都走同一套 sheets API（MongoDB 由 sheets-shim 模擬）。

export const KIDS_SETTINGS_TAB = '活動設定';
const SPLIT_DIVISIONS_LABEL = '國小幼兒園分開點名';

export interface KidsSettings {
  /** true：國小與幼兒園分開點名；false（預設）：同一家庭的國小、幼兒園孩子一起點名 */
  splitDivisions: boolean;
}

const DEFAULT_KIDS_SETTINGS: KidsSettings = { splitDivisions: false };
const kidsSettingsCache = new Map<string, { data: KidsSettings; fetchedAt: number }>();
const kidsSettingsInflight = new Map<string, Promise<KidsSettings>>();
const KIDS_SETTINGS_CACHE_TTL_MS = 30_000;

const isTruthySetting = (v: unknown) => ['TRUE', '是', 'Y', 'YES', '1', '分開'].includes(String(v ?? '').trim().toUpperCase());

/** 讀取兒童活動設定（30 秒快取，並行請求共用一次讀取）；讀取失敗時回傳預設值，不影響報到 */
export async function getKidsSettings(sheetId: string): Promise<KidsSettings> {
  const cached = kidsSettingsCache.get(sheetId);
  if (cached && Date.now() - cached.fetchedAt < KIDS_SETTINGS_CACHE_TTL_MS) return cached.data;
  const pending = kidsSettingsInflight.get(sheetId);
  if (pending) return pending;
  const promise = loadKidsSettings(sheetId).finally(() => kidsSettingsInflight.delete(sheetId));
  kidsSettingsInflight.set(sheetId, promise);
  return promise;
}

async function loadKidsSettings(sheetId: string): Promise<KidsSettings> {
  let data = DEFAULT_KIDS_SETTINGS;
  try {
    const response = await getGoogleSheetsClient().spreadsheets.values.get({
      spreadsheetId: sheetId,
      range: `'${KIDS_SETTINGS_TAB}'!A1:B`,
    });
    const rows = response.data.values || [];
    const row = rows.find((r) => String(r[0] ?? '').trim() === SPLIT_DIVISIONS_LABEL);
    data = { splitDivisions: row ? isTruthySetting(row[1]) : false };
  } catch (error: any) {
    const status = error?.code || error?.response?.status;
    // 分頁不存在：400 Unable to parse range → 使用預設值
    if (status !== 400) {
      console.error('Unable to read kids settings, using defaults:', error);
      // 讀取失敗（例如配額）時短暫使用預設值，不寫入長快取
      return data;
    }
  }
  kidsSettingsCache.set(sheetId, { data, fetchedAt: Date.now() });
  return data;
}

export async function saveKidsSettings(spreadsheetId: string, settings: KidsSettings) {
  const sheets = getGoogleSheetsClient();
  const metadata = await sheets.spreadsheets.get({ spreadsheetId, fields: 'sheets(properties(sheetId,title))' });
  const exists = metadata.data.sheets?.some((sheet) => sheet.properties?.title === KIDS_SETTINGS_TAB);
  if (!exists) {
    await sheets.spreadsheets.batchUpdate({
      spreadsheetId,
      requestBody: { requests: [{ addSheet: { properties: {
        sheetId: randomInt(1, 2 ** 31), title: KIDS_SETTINGS_TAB, gridProperties: { rowCount: 100, columnCount: 2 },
      } } }] },
    });
  }
  const current = exists
    ? (await sheets.spreadsheets.values.get({ spreadsheetId, range: `'${KIDS_SETTINGS_TAB}'!A1:B` })).data.values || []
    : [];
  const rowIdx = current.findIndex((r) => String(r[0] ?? '').trim() === SPLIT_DIVISIONS_LABEL);
  const data: { range: string; values: string[][] }[] = [];
  if (!current.length) data.push({ range: `'${KIDS_SETTINGS_TAB}'!A1:B1`, values: [['設定', '值']] });
  const targetRow = rowIdx !== -1 ? rowIdx + 1 : Math.max(current.length, 1) + 1;
  data.push({
    range: `'${KIDS_SETTINGS_TAB}'!A${targetRow}:B${targetRow}`,
    values: [[SPLIT_DIVISIONS_LABEL, settings.splitDivisions ? 'TRUE' : 'FALSE']],
  });
  await sheets.spreadsheets.values.batchUpdate({ spreadsheetId, requestBody: { valueInputOption: 'RAW', data } });
  kidsSettingsCache.set(spreadsheetId, { data: { ...settings }, fetchedAt: Date.now() });
  invalidateKidsCache(spreadsheetId);
}
