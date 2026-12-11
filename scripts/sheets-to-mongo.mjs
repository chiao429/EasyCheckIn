#!/usr/bin/env node
/*
 * 把現有 Google Sheets 資料（年度登記表、活動設定表、名單、操作紀錄）複製到 MongoDB，
 * 試算表 ID 維持不變，所以既有的 QR Code / 報到連結在 Cloud Run 環境也能直接使用。
 *
 * 只讀取 Google，不會修改任何 Google 試算表。對同一份試算表重跑會以 Google 上的最新內容覆蓋 MongoDB 那一份。
 *
 * 用法：
 *   GOOGLE_CLIENT_EMAIL=... GOOGLE_PRIVATE_KEY="..." MONGODB_URI="mongodb+srv://..." \
 *   GOOGLE_YEAR_REGISTRY_SHEET_ID=...   # 或 GOOGLE_YEAR_ROOT_FOLDER_ID=...
 *   node scripts/sheets-to-mongo.mjs [--dry-run] [其他要一併複製的試算表 ID 或連結 ...]
 *
 * 會自動找出：
 * - GOOGLE_YEAR_ROOT_FOLDER_ID 資料夾（含子資料夾）裡所有試算表
 * - GOOGLE_YEAR_REGISTRY_SHEET_ID / GOOGLE_SHEET_ID / GOOGLE_EVENT_CONFIG_SHEET_ID
 * - 以上試算表內出現的其他試算表連結（活動設定表 → 名單、操作紀錄）
 * - 每份試算表所在的資料夾鏈（年度設定驗證會檢查檔案是否在年度資料夾內）
 */
import { google } from 'googleapis';
import { MongoClient } from 'mongodb';

const SPREADSHEET_MIME = 'application/vnd.google-apps.spreadsheet';
const FOLDER_MIME = 'application/vnd.google-apps.folder';

const args = process.argv.slice(2);
const dryRun = args.includes('--dry-run');
const extraIds = args.filter((arg) => !arg.startsWith('--')).map(extractId).filter(Boolean);

function extractId(value) {
  const text = String(value || '').trim();
  if (!text) return '';
  const match = text.match(/\/(?:d|folders)\/([a-zA-Z0-9_-]+)/);
  if (match) return match[1];
  return /^[a-zA-Z0-9_-]{20,}$/.test(text) ? text : '';
}

const clientEmail = process.env.GOOGLE_SERVICE_ACCOUNT_EMAIL || process.env.GOOGLE_CLIENT_EMAIL;
const privateKey = process.env.GOOGLE_PRIVATE_KEY?.replace(/\\n/g, '\n');
if (!clientEmail || !privateKey) throw new Error('需要 GOOGLE_CLIENT_EMAIL 與 GOOGLE_PRIVATE_KEY（與 Vercel 環境相同的服務帳號）');
if (!dryRun && !process.env.MONGODB_URI) throw new Error('需要 MONGODB_URI');

const auth = new google.auth.GoogleAuth({
  credentials: { client_email: clientEmail, private_key: privateKey },
  scopes: ['https://www.googleapis.com/auth/spreadsheets.readonly', 'https://www.googleapis.com/auth/drive.readonly'],
});
const sheets = google.sheets({ version: 'v4', auth });
const drive = google.drive({ version: 'v3', auth });

async function withRetry(label, fn) {
  for (let attempt = 0; ; attempt++) {
    try {
      return await fn();
    } catch (error) {
      const status = Number(error?.code || error?.response?.status);
      if ((status === 429 || status >= 500) && attempt < 6) {
        const wait = Math.min(60_000, 2000 * 2 ** attempt);
        console.warn(`  ${label}：Google 回應 ${status}，${wait / 1000} 秒後重試`);
        await new Promise((resolve) => setTimeout(resolve, wait));
        continue;
      }
      throw error;
    }
  }
}

const folders = new Map(); // id -> { name, parents }
const spreadsheets = new Map(); // id -> { name, parents, tabs, rows }
const queue = [];
const seen = new Set();
function enqueue(id) {
  if (id && !seen.has(id)) { seen.add(id); queue.push(id); }
}

async function walkFolder(folderId, depth = 0) {
  const meta = await withRetry('讀取資料夾', () => drive.files.get({ fileId: folderId, fields: 'id,name,parents', supportsAllDrives: true }));
  folders.set(folderId, { name: meta.data.name, parents: meta.data.parents || [] });
  let pageToken;
  do {
    const { data } = await withRetry('列出資料夾', () => drive.files.list({
      q: `'${folderId}' in parents and trashed = false`, fields: 'nextPageToken,files(id,name,mimeType)',
      pageSize: 1000, pageToken, supportsAllDrives: true, includeItemsFromAllDrives: true,
    }));
    for (const file of data.files || []) {
      if (file.mimeType === SPREADSHEET_MIME) enqueue(file.id);
      else if (file.mimeType === FOLDER_MIME && depth < 5) await walkFolder(file.id, depth + 1);
    }
    pageToken = data.nextPageToken;
  } while (pageToken);
}

async function recordParents(parents) {
  for (const parentId of parents || []) {
    if (folders.has(parentId)) continue;
    try {
      const meta = await withRetry('讀取上層資料夾', () => drive.files.get({ fileId: parentId, fields: 'id,name,mimeType,parents', supportsAllDrives: true }));
      if (meta.data.mimeType !== FOLDER_MIME) continue;
      folders.set(parentId, { name: meta.data.name, parents: meta.data.parents || [] });
      await recordParents(meta.data.parents);
    } catch {
      // 服務帳號看不到上層資料夾（例如「我的雲端硬碟」根目錄）時停止往上找
    }
  }
}

function quoteTab(title) {
  return `'${title.replaceAll("'", "''")}'`;
}

async function readSpreadsheet(id) {
  const file = await withRetry('讀取檔案資訊', () => drive.files.get({ fileId: id, fields: 'id,name,parents', supportsAllDrives: true }));
  const meta = await withRetry('讀取分頁', () => sheets.spreadsheets.get({ spreadsheetId: id, fields: 'properties.title,sheets.properties' }));
  const tabs = (meta.data.sheets || []).map((sheet) => sheet.properties);
  const ranges = tabs.map((tab) => quoteTab(tab.title));
  const result = ranges.length
    ? await withRetry('讀取內容', () => sheets.spreadsheets.values.batchGet({ spreadsheetId: id, ranges, valueRenderOption: 'FORMATTED_VALUE' }))
    : { data: { valueRanges: [] } };
  const rows = [];
  tabs.forEach((tab, index) => {
    const values = result.data.valueRanges?.[index]?.values || [];
    values.forEach((row, rowIndex) => {
      const v = {};
      row.forEach((value, col) => { if (value !== '' && value != null) v[col] = value; });
      if (Object.keys(v).length) rows.push({ s: id, t: tab.sheetId, r: rowIndex + 1, v });
      // 從儲存格中找出其他試算表連結（活動設定表 → 名單／操作紀錄、年度登記表 → 活動設定表）
      row.forEach((value, col) => {
        const text = String(value || '');
        for (const match of text.matchAll(/docs\.google\.com\/spreadsheets\/d\/([a-zA-Z0-9_-]+)/g)) enqueue(match[1]);
        if (tab.title === '年度設定' && rowIndex >= 3 && col === 3) enqueue(extractId(text));
        if (tab.title === '工作表1' && rowIndex >= 1 && (col === 1 || col === 4)) enqueue(extractId(text));
      });
    });
  });
  return {
    name: file.data.name || meta.data.properties?.title || id,
    parents: file.data.parents || [],
    tabs: tabs.map((tab) => ({
      sheetId: tab.sheetId, title: tab.title, index: tab.index, hidden: Boolean(tab.hidden),
      rowCount: tab.gridProperties?.rowCount ?? 1000, columnCount: tab.gridProperties?.columnCount ?? 26,
    })),
    rows,
  };
}

async function main() {
  if (process.env.GOOGLE_YEAR_ROOT_FOLDER_ID) {
    const root = extractId(process.env.GOOGLE_YEAR_ROOT_FOLDER_ID) || process.env.GOOGLE_YEAR_ROOT_FOLDER_ID;
    console.log(`掃描年度根資料夾 ${root} ...`);
    await walkFolder(root);
  }
  [process.env.GOOGLE_YEAR_REGISTRY_SHEET_ID, process.env.GOOGLE_SHEET_ID, process.env.GOOGLE_EVENT_CONFIG_SHEET_ID, ...extraIds]
    .map(extractId).forEach(enqueue);
  if (!queue.length) throw new Error('沒有可複製的試算表：請設定 GOOGLE_YEAR_ROOT_FOLDER_ID 或 GOOGLE_YEAR_REGISTRY_SHEET_ID，或在參數列出試算表 ID');

  const failed = [];
  while (queue.length) {
    const id = queue.shift();
    try {
      const sheet = await readSpreadsheet(id);
      spreadsheets.set(id, sheet);
      await recordParents(sheet.parents);
      console.log(`✓ ${sheet.name}（${id}）：${sheet.tabs.length} 個分頁、${sheet.rows.length} 列`);
    } catch (error) {
      failed.push(id);
      console.warn(`✗ 無法讀取 ${id}：${error?.message || error}`);
    }
  }

  console.log(`\n共 ${spreadsheets.size} 份試算表、${folders.size} 個資料夾${failed.length ? `；${failed.length} 份讀取失敗（多半是服務帳號沒有權限）` : ''}`);
  if (dryRun) { console.log('--dry-run：未寫入 MongoDB'); return; }

  const client = await new MongoClient(process.env.MONGODB_URI).connect();
  try {
    const db = client.db(process.env.MONGODB_DB || 'easycheckin');
    await db.collection('rows').createIndex({ s: 1, t: 1, r: 1 }, { unique: true });
    await db.collection('files').createIndex({ parents: 1, name: 1 });
    for (const [id, folder] of folders) {
      await db.collection('files').updateOne({ _id: id }, { $set: { name: folder.name, mimeType: FOLDER_MIME, parents: folder.parents } }, { upsert: true });
    }
    for (const [id, sheet] of spreadsheets) {
      await db.collection('files').updateOne(
        { _id: id },
        { $set: { name: sheet.name, mimeType: SPREADSHEET_MIME, parents: sheet.parents, sheets: sheet.tabs, migratedAt: new Date() } },
        { upsert: true },
      );
      await db.collection('rows').deleteMany({ s: id });
      await db.collection('cursors').deleteMany({ _id: { $regex: `^${id}:` } });
      for (let i = 0; i < sheet.rows.length; i += 1000) await db.collection('rows').insertMany(sheet.rows.slice(i, i + 1000));
    }
    console.log(`已寫入 MongoDB 資料庫「${db.databaseName}」`);
  } finally {
    await client.close();
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
