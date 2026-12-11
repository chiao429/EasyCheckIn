#!/usr/bin/env node
/*
 * 建立一個全新的（空的）MongoDB 環境：只建立「年度登記表」。
 * 若要沿用現有 Google Sheets 資料，改用 scripts/sheets-to-mongo.mjs。
 *
 * 用法：MONGODB_URI="mongodb+srv://..." node scripts/mongo-init.mjs
 * 完成後在 Cloud Run 設定 GOOGLE_YEAR_REGISTRY_SHEET_ID=mongo-year-registry
 */
import { MongoClient } from 'mongodb';

const REGISTRY_ID = process.env.REGISTRY_ID || 'mongo-year-registry';
if (!process.env.MONGODB_URI) throw new Error('需要 MONGODB_URI');

const client = await new MongoClient(process.env.MONGODB_URI).connect();
try {
  const db = client.db(process.env.MONGODB_DB || 'easycheckin');
  await db.collection('rows').createIndex({ s: 1, t: 1, r: 1 }, { unique: true });
  await db.collection('files').createIndex({ parents: 1, name: 1 });
  const existing = await db.collection('files').findOne({ _id: REGISTRY_ID });
  if (existing) {
    console.log(`年度登記表 ${REGISTRY_ID} 已存在，未變更`);
  } else {
    await db.collection('files').insertOne({
      _id: REGISTRY_ID, name: '年度登記表', mimeType: 'application/vnd.google-apps.spreadsheet', parents: ['mongo-root'],
      sheets: [{ sheetId: 0, title: '年度設定', index: 0, hidden: false, rowCount: 1000, columnCount: 26 }], createdAt: new Date(),
    });
    const headers = ['configId', '年度', '顯示名稱', '活動設定試算表 ID', 'Drive 資料夾連結', '狀態', '接受簽到', '建立時間', '驗證時間', '已驗證活動對應'];
    await db.collection('rows').insertMany([
      { s: REGISTRY_ID, t: 0, r: 1, v: Object.fromEntries(headers.map((h, i) => [i, h])) },
      { s: REGISTRY_ID, t: 0, r: 2, v: { 0: '目前啟用' } },
    ]);
    console.log(`已建立年度登記表：${REGISTRY_ID}`);
  }
  console.log(`請在 Cloud Run 設定 GOOGLE_YEAR_REGISTRY_SHEET_ID=${REGISTRY_ID}`);
} finally {
  await client.close();
}
