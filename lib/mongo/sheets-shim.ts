import { randomBytes, randomInt } from 'node:crypto';
import type { AnyBulkWriteOperation, Db } from 'mongodb';
import { getMongoDb } from './client';

/*
 * 以 MongoDB 模擬本專案用到的 Google Sheets / Drive API 子集合。
 *
 * 程式其他部分照舊呼叫 sheets.spreadsheets.values.get/update/append…，
 * 只要 STORAGE_BACKEND=mongodb，就改由這裡讀寫 MongoDB，因此不受 Google Sheets 每分鐘寫入配額限制。
 *
 * 資料模型
 * - files：試算表與資料夾 { _id, name, mimeType, parents, sheets: [{ sheetId, title, index, hidden, rowCount, columnCount }] }
 * - rows ：每一列一份文件 { s: 試算表 ID, t: 分頁 sheetId, r: 列號(1 起算), v: { "欄位索引(0 起算)": 值 } }
 *          更新儲存格用 $set "v.<欄>"，同一列不同欄位同時寫入也不會互相覆蓋。
 * - cursors：append 用的列號計數器，多個執行個體同時 append 也不會寫到同一列。
 */

const SPREADSHEET_MIME = 'application/vnd.google-apps.spreadsheet';
const FOLDER_MIME = 'application/vnd.google-apps.folder';
export const MONGO_ROOT_FOLDER_ID = 'mongo-root';

type Cell = string | number | boolean | null | undefined;
type TabMeta = { sheetId: number; title: string; index: number; hidden?: boolean; rowCount: number; columnCount: number };
type FileDoc = { _id: string; name: string; mimeType: string; parents: string[]; sheets?: TabMeta[]; createdAt?: Date };
type RowDoc = { s: string; t: number; r: number; v: Record<string, Cell> };

function apiError(code: number, message: string) {
  return Object.assign(new Error(message), { code, status: code, response: { status: code, data: { error: { code, message } } } });
}

// ───────── A1 範圍解析 ─────────

export function columnIndex(letters: string) {
  let n = 0;
  for (const ch of letters.toUpperCase()) n = n * 26 + (ch.charCodeAt(0) - 64);
  return n - 1;
}

export type ParsedRange = { tab?: string; c1: number; c2: number; r1: number; r2: number };

/** 支援 'Tab'!A1:B2、Tab!A2:F、A:G、1:1、B2、Tab 等寫法。列號 1 起算、欄位 0 起算，上限為 Infinity。 */
export function parseA1(range: string): ParsedRange {
  let tab: string | undefined;
  let ref = range;
  const bang = range.lastIndexOf('!');
  if (bang >= 0) {
    tab = range.slice(0, bang);
    ref = range.slice(bang + 1);
    if (tab.startsWith("'") && tab.endsWith("'")) tab = tab.slice(1, -1).replaceAll("''", "'");
  } else if (!/^[A-Za-z]*\d*(:[A-Za-z]*\d*)?$/.test(range)) {
    tab = range.startsWith("'") && range.endsWith("'") ? range.slice(1, -1).replaceAll("''", "'") : range;
    ref = '';
  }
  const result: ParsedRange = { tab, c1: 0, c2: Infinity, r1: 1, r2: Infinity };
  if (!ref) return result;
  const [start, end = start] = ref.split(':');
  const parse = (part: string) => {
    const m = part.match(/^([A-Za-z]*)(\d*)$/);
    if (!m) throw apiError(400, `Unable to parse range: ${range}`);
    return { col: m[1] ? columnIndex(m[1]) : undefined, row: m[2] ? Number(m[2]) : undefined };
  };
  const a = parse(start);
  const b = parse(end);
  if (a.col !== undefined) result.c1 = a.col;
  if (a.row !== undefined) result.r1 = a.row;
  if (b.col !== undefined) result.c2 = b.col;
  if (b.row !== undefined) result.r2 = b.row;
  return result;
}

/** 依 Google Sheets 預設 FORMATTED_VALUE 的樣子回傳字串。 */
function formatted(value: Cell): string {
  if (value === null || value === undefined) return '';
  if (typeof value === 'boolean') return value ? 'TRUE' : 'FALSE';
  return String(value);
}

function isEmpty(value: Cell) {
  return value === null || value === undefined || value === '';
}

// ───────── 共用存取 ─────────

async function db() {
  return getMongoDb();
}

async function getFile(database: Db, id: string | null | undefined): Promise<FileDoc> {
  if (!id) throw apiError(400, 'Missing file ID');
  const file = await database.collection<FileDoc>('files').findOne({ _id: id });
  if (!file) throw apiError(404, `Requested entity was not found: ${id}`);
  return file;
}

async function getSpreadsheet(database: Db, id: string | null | undefined) {
  const file = await getFile(database, id);
  if (file.mimeType !== SPREADSHEET_MIME) throw apiError(400, `${id} is not a spreadsheet`);
  return file;
}

function resolveTab(file: FileDoc, title?: string) {
  const tabs = [...(file.sheets || [])].sort((a, b) => a.index - b.index);
  const tab = title === undefined ? tabs[0] : tabs.find((item) => item.title === title);
  if (!tab) throw apiError(400, `Unable to parse range: ${title ?? '(first sheet)'} not found in ${file._id}`);
  return tab;
}

async function readRows(database: Db, s: string, t: number, r1: number, r2: number) {
  const filter: Record<string, unknown> = { s, t, r: r2 === Infinity ? { $gte: r1 } : { $gte: r1, $lte: r2 } };
  return database.collection<RowDoc>('rows').find(filter).sort({ r: 1 }).toArray();
}

/** 把列文件轉成 Sheets values.get 的回傳格式：去掉每列尾端空白、去掉結尾空列，中間空列保留為 []。 */
function toValues(docs: RowDoc[], range: ParsedRange) {
  const values: string[][] = [];
  for (const doc of docs) {
    const keys = Object.keys(doc.v || {}).map(Number).filter((c) => c >= range.c1 && c <= range.c2 && !isEmpty(doc.v[c]));
    if (!keys.length) continue;
    const last = Math.max(...keys);
    const row: string[] = [];
    for (let c = range.c1; c <= last; c++) row.push(formatted(doc.v[c]));
    while (values.length < doc.r - range.r1) values.push([]);
    values.push(row);
  }
  return values;
}

function lastDataRow(docs: RowDoc[], c1: number, c2: number) {
  let last = 0;
  for (const doc of docs) {
    if (Object.keys(doc.v || {}).some((key) => Number(key) >= c1 && Number(key) <= c2 && !isEmpty(doc.v[key]))) last = Math.max(last, doc.r);
  }
  return last;
}

/** 把一個二維陣列寫到 (startRow, startCol) 起的位置。null/undefined 略過（與 Sheets API 相同），'' 清除儲存格。 */
function writeOps(s: string, t: number, startRow: number, startCol: number, values: Cell[][]): AnyBulkWriteOperation<RowDoc>[] {
  const ops: AnyBulkWriteOperation<RowDoc>[] = [];
  values.forEach((row, i) => {
    const $set: Record<string, Cell> = {};
    const $unset: Record<string, ''> = {};
    (row || []).forEach((value, j) => {
      if (value === null || value === undefined) return;
      const key = `v.${startCol + j}`;
      if (value === '') $unset[key] = '';
      else $set[key] = value;
    });
    if (!Object.keys($set).length && !Object.keys($unset).length) return;
    const update: Record<string, unknown> = { $setOnInsert: { s, t, r: startRow + i } };
    if (Object.keys($set).length) update.$set = $set;
    if (Object.keys($unset).length) update.$unset = $unset;
    ops.push({ updateOne: { filter: { s, t, r: startRow + i }, update, upsert: true } });
  });
  return ops;
}

async function clearRect(database: Db, s: string, t: number, range: ParsedRange) {
  if (range.c1 === 0 && range.c2 === Infinity) {
    const filter = { s, t, r: range.r2 === Infinity ? { $gte: range.r1 } : { $gte: range.r1, $lte: range.r2 } };
    await database.collection<RowDoc>('rows').deleteMany(filter);
    return;
  }
  const docs = await readRows(database, s, t, range.r1, range.r2);
  const ops: AnyBulkWriteOperation<RowDoc>[] = [];
  for (const doc of docs) {
    const $unset: Record<string, ''> = {};
    for (const key of Object.keys(doc.v || {})) if (Number(key) >= range.c1 && Number(key) <= range.c2) $unset[`v.${key}`] = '';
    if (Object.keys($unset).length) ops.push({ updateOne: { filter: { s, t, r: doc.r }, update: { $unset } } });
  }
  if (ops.length) await database.collection<RowDoc>('rows').bulkWrite(ops, { ordered: false });
}

async function applyWrite(database: Db, spreadsheetId: string, range: string, values: Cell[][]) {
  const file = await getSpreadsheet(database, spreadsheetId);
  const parsed = parseA1(range);
  const tab = resolveTab(file, parsed.tab);
  const ops = writeOps(spreadsheetId, tab.sheetId, parsed.r1, parsed.c1, values || []);
  if (ops.length) await database.collection<RowDoc>('rows').bulkWrite(ops, { ordered: true });
  const rows = values?.length || 0;
  const cols = Math.max(0, ...(values || []).map((row) => row?.length || 0));
  return { spreadsheetId, updatedRange: range, updatedRows: rows, updatedColumns: cols, updatedCells: rows * cols };
}

function newId() {
  return randomBytes(33).toString('base64url');
}

function cellValue(cell: { userEnteredValue?: { stringValue?: string; numberValue?: number; boolValue?: boolean; formulaValue?: string } } | undefined): Cell {
  const v = cell?.userEnteredValue;
  if (!v) return '';
  return v.stringValue ?? v.numberValue ?? v.boolValue ?? v.formulaValue ?? '';
}

// ───────── Sheets API shim ─────────

type Params = Record<string, any>;

export function createMongoSheetsClient() {
  const values = {
    async get(params: Params) {
      const database = await db();
      const file = await getSpreadsheet(database, params.spreadsheetId);
      const parsed = parseA1(params.range);
      const tab = resolveTab(file, parsed.tab);
      const docs = await readRows(database, file._id, tab.sheetId, parsed.r1, parsed.r2);
      const rows = toValues(docs, parsed);
      return { data: { range: params.range, majorDimension: 'ROWS', ...(rows.length ? { values: rows } : {}) } };
    },

    async batchGet(params: Params) {
      const ranges: string[] = params.ranges || [];
      const valueRanges = await Promise.all(ranges.map(async (range) => (await values.get({ ...params, range })).data));
      return { data: { spreadsheetId: params.spreadsheetId, valueRanges } };
    },

    async update(params: Params) {
      const database = await db();
      return { data: await applyWrite(database, params.spreadsheetId, params.range, params.requestBody?.values || []) };
    },

    async batchUpdate(params: Params) {
      const database = await db();
      const responses = [];
      for (const item of params.requestBody?.data || []) {
        responses.push(await applyWrite(database, params.spreadsheetId, item.range, item.values || []));
      }
      return { data: { spreadsheetId: params.spreadsheetId, responses } };
    },

    async clear(params: Params) {
      const database = await db();
      const file = await getSpreadsheet(database, params.spreadsheetId);
      const parsed = parseA1(params.range);
      const tab = resolveTab(file, parsed.tab);
      await clearRect(database, file._id, tab.sheetId, parsed);
      return { data: { spreadsheetId: file._id, clearedRange: params.range } };
    },

    /**
     * 在範圍內最後一列有資料的列之後寫入。列號用 cursors 集合原子遞增配發，
     * 因此多個 Cloud Run 執行個體同時寫操作紀錄也不會寫到同一列。
     */
    async append(params: Params) {
      const database = await db();
      const file = await getSpreadsheet(database, params.spreadsheetId);
      const parsed = parseA1(params.range);
      const tab = resolveTab(file, parsed.tab);
      const rowsToWrite: Cell[][] = params.requestBody?.values || [];
      if (!rowsToWrite.length) return { data: { spreadsheetId: file._id } };

      const docs = await readRows(database, file._id, tab.sheetId, parsed.r1, Infinity);
      const dataEnd = Math.max(lastDataRow(docs, parsed.c1, parsed.c2), parsed.r1 - 1);
      const cursors = database.collection<{ _id: string; row: number }>('cursors');
      const key = `${file._id}:${tab.sheetId}:${parsed.c1}`;
      await cursors.updateOne({ _id: key }, { $max: { row: dataEnd } }, { upsert: true });
      const allocated = await cursors.findOneAndUpdate({ _id: key }, { $inc: { row: rowsToWrite.length } }, { returnDocument: 'after' });
      const startRow = (allocated?.row ?? dataEnd + rowsToWrite.length) - rowsToWrite.length + 1;

      const ops = writeOps(file._id, tab.sheetId, startRow, parsed.c1, rowsToWrite);
      if (ops.length) await database.collection<RowDoc>('rows').bulkWrite(ops, { ordered: true });
      return { data: { spreadsheetId: file._id, updates: { updatedRows: rowsToWrite.length } } };
    },
  };

  const spreadsheets = {
    values,

    async get(params: Params) {
      const database = await db();
      const file = await getSpreadsheet(database, params.spreadsheetId);
      return {
        data: {
          spreadsheetId: file._id,
          properties: { title: file.name },
          sheets: [...(file.sheets || [])].sort((a, b) => a.index - b.index).map((tab) => ({
            properties: {
              sheetId: tab.sheetId, title: tab.title, index: tab.index, hidden: Boolean(tab.hidden),
              gridProperties: { rowCount: tab.rowCount, columnCount: tab.columnCount },
            },
          })),
        },
      };
    },

    async create(params: Params) {
      const database = await db();
      const body = params.requestBody || {};
      const id = newId();
      const tabs = (body.sheets?.length ? body.sheets : [{ properties: { title: '工作表1' } }]).map((sheet: Params, index: number): TabMeta => ({
        sheetId: sheet.properties?.sheetId ?? (index === 0 ? 0 : randomInt(1, 2 ** 31)),
        title: sheet.properties?.title || `工作表${index + 1}`,
        index,
        hidden: Boolean(sheet.properties?.hidden),
        rowCount: sheet.properties?.gridProperties?.rowCount ?? 1000,
        columnCount: sheet.properties?.gridProperties?.columnCount ?? 26,
      }));
      await database.collection<FileDoc>('files').insertOne({
        _id: id, name: body.properties?.title || '未命名試算表', mimeType: SPREADSHEET_MIME,
        parents: [MONGO_ROOT_FOLDER_ID], sheets: tabs, createdAt: new Date(),
      });
      return { data: { spreadsheetId: id, properties: body.properties, sheets: tabs.map((tab: TabMeta) => ({ properties: tab })) } };
    },

    async batchUpdate(params: Params) {
      const database = await db();
      const files = database.collection<FileDoc>('files');
      const rowsCollection = database.collection<RowDoc>('rows');
      const spreadsheetId: string = params.spreadsheetId;
      const replies: Params[] = [];

      for (const request of params.requestBody?.requests || []) {
        const file = await getSpreadsheet(database, spreadsheetId);
        const tabs = file.sheets || [];
        const findTab = (sheetId: number | null | undefined) => {
          const tab = tabs.find((item) => item.sheetId === (sheetId ?? 0));
          if (!tab) throw apiError(400, `No grid with id: ${sheetId}`);
          return tab;
        };

        if (request.addSheet) {
          const props = request.addSheet.properties || {};
          const title = props.title || `工作表${tabs.length + 1}`;
          if (tabs.some((tab) => tab.title === title)) throw apiError(400, `A sheet with the name "${title}" already exists.`);
          const tab: TabMeta = {
            sheetId: props.sheetId ?? randomInt(1, 2 ** 31), title, index: props.index ?? tabs.length,
            hidden: Boolean(props.hidden), rowCount: props.gridProperties?.rowCount ?? 1000,
            columnCount: props.gridProperties?.columnCount ?? 26,
          };
          const result = await files.updateOne({ _id: spreadsheetId, 'sheets.title': { $ne: title } }, { $push: { sheets: tab } });
          if (!result.modifiedCount) throw apiError(400, `A sheet with the name "${title}" already exists.`);
          replies.push({ addSheet: { properties: { ...tab, gridProperties: { rowCount: tab.rowCount, columnCount: tab.columnCount } } } });
        } else if (request.deleteSheet) {
          const tab = findTab(request.deleteSheet.sheetId);
          await files.updateOne({ _id: spreadsheetId }, { $pull: { sheets: { sheetId: tab.sheetId } } });
          await rowsCollection.deleteMany({ s: spreadsheetId, t: tab.sheetId });
          await database.collection('cursors').deleteMany({ _id: { $regex: `^${spreadsheetId}:${tab.sheetId}:` } } as Params);
          replies.push({});
        } else if (request.appendDimension) {
          const { sheetId, dimension, length } = request.appendDimension;
          const tab = findTab(sheetId);
          const field = dimension === 'COLUMNS' ? 'sheets.$.columnCount' : 'sheets.$.rowCount';
          await files.updateOne({ _id: spreadsheetId, 'sheets.sheetId': tab.sheetId }, { $inc: { [field]: Number(length) || 0 } });
          replies.push({});
        } else if (request.updateCells) {
          const { range, start, rows = [] } = request.updateCells;
          const tab = findTab((range || start)?.sheetId);
          const startRow = (range?.startRowIndex ?? start?.rowIndex ?? 0) + 1;
          const startCol = range?.startColumnIndex ?? start?.columnIndex ?? 0;
          if (range) {
            // 有指定 range 時，range 內沒有提供資料的儲存格會被清除（與 Sheets API 相同）
            await clearRect(database, spreadsheetId, tab.sheetId, {
              r1: startRow, r2: range.endRowIndex ?? Infinity, c1: startCol, c2: range.endColumnIndex != null ? range.endColumnIndex - 1 : Infinity,
            });
          }
          const matrix: Cell[][] = rows.map((row: Params) => (row.values || []).map(cellValue));
          const ops = writeOps(spreadsheetId, tab.sheetId, startRow, startCol, matrix);
          if (ops.length) await rowsCollection.bulkWrite(ops, { ordered: true });
          replies.push({});
        } else {
          throw apiError(400, `MongoDB 後端尚未支援此 batchUpdate 請求：${Object.keys(request).join(',')}`);
        }
      }
      return { data: { spreadsheetId, replies } };
    },
  };

  return { spreadsheets };
}

// ───────── Drive API shim ─────────

function parseDriveQuery(q: string) {
  const parent = q.match(/'([^']+)'\s+in\s+parents/)?.[1];
  const name = q.match(/name\s*=\s*'((?:[^'\\]|\\.)*)'/)?.[1]?.replace(/\\(.)/g, '$1');
  const mimeType = q.match(/mimeType\s*=\s*'([^']+)'/)?.[1];
  return { parent, name, mimeType };
}

export function createMongoDriveClient() {
  const files = {
    async list(params: Params) {
      const database = await db();
      const { parent, name, mimeType } = parseDriveQuery(params.q || '');
      const filter: Record<string, unknown> = {};
      if (parent) filter.parents = parent;
      if (name !== undefined) filter.name = name;
      if (mimeType) filter.mimeType = mimeType;
      const limit = Math.min(Number(params.pageSize) || 100, 1000);
      const docs = await database.collection<FileDoc>('files').find(filter).limit(limit + 1).toArray();
      return {
        data: {
          files: docs.slice(0, limit).map((doc) => ({ id: doc._id, name: doc.name, mimeType: doc.mimeType, parents: doc.parents })),
          ...(docs.length > limit ? { nextPageToken: 'more' } : {}),
        },
      };
    },

    async get(params: Params) {
      const database = await db();
      // MongoDB 模式下「年度 Drive 資料夾」只是一個分組標籤：第一次用到時自動建立
      if (String(params.fields || '').includes('canAddChildren') && /^[\w-]+$/.test(String(params.fileId || ''))) {
        await database.collection<FileDoc>('files').updateOne(
          { _id: params.fileId },
          { $setOnInsert: { name: params.fileId, mimeType: FOLDER_MIME, parents: [MONGO_ROOT_FOLDER_ID], createdAt: new Date() } },
          { upsert: true },
        );
      }
      const file = await getFile(database, params.fileId);
      return {
        data: {
          id: file._id, name: file.name, mimeType: file.mimeType, parents: file.parents,
          capabilities: { canEdit: true, canAddChildren: file.mimeType === FOLDER_MIME },
        },
      };
    },

    async update(params: Params) {
      const database = await db();
      const file = await getFile(database, params.fileId);
      const remove = new Set(String(params.removeParents || '').split(',').filter(Boolean));
      const add = String(params.addParents || '').split(',').filter(Boolean);
      const parents = [...new Set([...file.parents.filter((id) => !remove.has(id)), ...add])];
      const $set: Record<string, unknown> = { parents };
      if (params.requestBody?.name) $set.name = params.requestBody.name;
      await database.collection<FileDoc>('files').updateOne({ _id: file._id }, { $set });
      return { data: { id: file._id, parents } };
    },

    async copy(params: Params) {
      const database = await db();
      const source = await getFile(database, params.fileId);
      const id = newId();
      const parents = params.requestBody?.parents?.length ? params.requestBody.parents : source.parents;
      await database.collection<FileDoc>('files').insertOne({
        ...source, _id: id, name: params.requestBody?.name || `${source.name} 的副本`, parents, createdAt: new Date(),
      });
      const rowsCollection = database.collection<RowDoc>('rows');
      const batch: RowDoc[] = [];
      for await (const row of rowsCollection.find({ s: source._id }, { projection: { _id: 0 } })) {
        batch.push({ ...row, s: id });
        if (batch.length >= 500) await rowsCollection.insertMany(batch.splice(0));
      }
      if (batch.length) await rowsCollection.insertMany(batch);
      return { data: { id, parents } };
    },

    async delete(params: Params) {
      const database = await db();
      const file = await getFile(database, params.fileId);
      await database.collection<FileDoc>('files').deleteOne({ _id: file._id });
      await database.collection<RowDoc>('rows').deleteMany({ s: file._id });
      await database.collection('cursors').deleteMany({ _id: { $regex: `^${file._id}:` } } as Params);
      return { data: {} };
    },
  };
  return { files };
}

export { SPREADSHEET_MIME, FOLDER_MIME };
