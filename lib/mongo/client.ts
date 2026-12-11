import { MongoClient, type Db } from 'mongodb';

// 儲存後端切換：STORAGE_BACKEND=mongodb 時改用 MongoDB；未設定時維持 Google Sheets（Vercel 正式環境不受影響）。
export function isMongoBackend() {
  return (process.env.STORAGE_BACKEND || '').toLowerCase() === 'mongodb';
}

type MongoGlobal = { client?: MongoClient; db?: Promise<Db> };
const globalStore = globalThis as typeof globalThis & { __easycheckinMongo?: MongoGlobal };

/** 共用同一條連線池（Next.js 開發模式熱重載時也不會重複建立）。 */
export function getMongoDb(): Promise<Db> {
  const store = (globalStore.__easycheckinMongo ||= {});
  if (!store.db) {
    const uri = process.env.MONGODB_URI;
    if (!uri) throw new Error('STORAGE_BACKEND=mongodb 但未設定 MONGODB_URI');
    // M0 免費方案連線上限 500，Cloud Run 每個執行個體保留小連線池即可
    store.client = new MongoClient(uri, { maxPoolSize: Number(process.env.MONGODB_MAX_POOL_SIZE || 10) });
    store.db = store.client.connect()
      .then(async (client) => {
        const db = client.db(process.env.MONGODB_DB || 'easycheckin');
        await ensureIndexes(db);
        return db;
      })
      .catch((error) => {
        store.db = undefined;
        throw error;
      });
  }
  return store.db;
}

async function ensureIndexes(db: Db) {
  await Promise.all([
    db.collection('rows').createIndex({ s: 1, t: 1, r: 1 }, { unique: true }),
    db.collection('files').createIndex({ parents: 1, name: 1 }),
    db.collection('locks').createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 }),
  ]);
}
