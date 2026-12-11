#!/usr/bin/env node
/*
 * 新環境（Cloud Run + MongoDB）兒童報到壓力測試。
 *
 *   node scripts/loadtest/cloudrun-kids.mjs setup     建立暫時的「壓力測試」兒童活動並寫入測試名單
 *   node scripts/loadtest/cloudrun-kids.mjs run       執行測試並輸出結果 JSON
 *   node scripts/loadtest/cloudrun-kids.mjs cleanup   把測試活動標記刪除，並移除 MongoDB 裡的測試資料
 *
 * 環境變數：BASE（服務網址）、YEAR_ADMIN_PASSWORD、MONGODB_URI、MONGODB_DB（預設 easycheckin）、YEAR（預設 2026）
 * 測試參數：HOUSEHOLDS（預設 60）、WINDOW_S（幾秒內到齊，預設 60）、DESK（櫃台人數，預設 8）、
 *          LEADERS（小隊長人數，預設 30）、LEADER_BURSTS（30 人同時重新讀取的次數，預設 6）、BURST_GAP_S（預設 10）
 */
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { MongoClient } from 'mongodb';

const E = process.env;
const BASE = (E.BASE || '').replace(/\/$/, '');
const STATE_FILE = E.STATE_FILE || '/tmp/easycheckin-loadtest.json';
const YEAR = E.YEAR || '2026';
const EVENT_NAME = '壓力測試（測完刪除）';
if (!BASE) throw new Error('需要 BASE');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const rand = (a, b) => a + Math.random() * (b - a);
const pct = (arr, p) => { const s = [...arr].sort((a, b) => a - b); return s.length ? s[Math.min(s.length - 1, Math.floor(p * s.length))] : 0; };

function jar(who, res) {
  for (const c of res.headers.getSetCookie?.() || []) {
    const kv = c.split(';')[0];
    const map = new Map((who.cookie || '').split('; ').filter(Boolean).map((p) => [p.split('=')[0], p]));
    map.set(kv.split('=')[0], kv);
    who.cookie = [...map.values()].join('; ');
  }
}

async function request(who, path, body) {
  const res = await fetch(BASE + path, {
    method: body ? 'POST' : 'GET',
    headers: { ...(body ? { 'content-type': 'application/json' } : {}), ...(who.cookie ? { cookie: who.cookie } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  jar(who, res);
  const json = await res.json().catch(() => null);
  return { status: res.status, body: json };
}

async function adminLogin() {
  const admin = { cookie: '' };
  const r = await request(admin, '/api/admin/years', { action: 'login', password: E.YEAR_ADMIN_PASSWORD });
  if (!r.body?.success) throw new Error(`年度管理登入失敗：${r.status}`);
  return admin;
}

async function mongo() {
  const client = await new MongoClient(E.MONGODB_URI).connect();
  return { client, db: client.db(E.MONGODB_DB || 'easycheckin') };
}

// 約 1.4 人/戶，60 戶約 84 位兒童，分在 30 個小隊
function buildRoster(households) {
  const header = ['已到', '到達時間', '備註', '所屬小隊', '報名序號', '兒童姓名', '性別', '年級', '家長姓名', '家長電話'];
  while (header.length < 20) header.push('');
  header.push('是否已聯繫');
  const rows = [header];
  const hh = [];
  let n = 0;
  for (let h = 1; h <= households; h++) {
    const size = h % 5 === 0 ? 3 : h % 3 === 0 ? 2 : 1;
    const members = [];
    for (let k = 0; k < size; k++) {
      n++;
      const r = ['FALSE', '', '', `S${((n * 7) % 30) + 1}`, `LT${String(n).padStart(3, '0')}`, `測試兒童${n}`, n % 2 ? '男' : '女', String(1 + ((n + k) % 6)), `測試家長${h}`, `0900${String(h).padStart(6, '0')}`];
      while (r.length < 20) r.push('');
      r.push('FALSE');
      rows.push(r);
      members.push(rows.length); // 列號（1 起算）
    }
    hh.push(members);
  }
  return { rows, households: hh };
}

async function setup() {
  const admin = await adminLogin();
  const created = await request(admin, '/api/admin/years', { action: 'create-event', year: YEAR, eventName: EVENT_NAME, version: '兒童', eventType: '其他' });
  if (!created.body?.success) throw new Error(`建立測試活動失敗：${JSON.stringify(created.body)}`);
  const { eventId, configId, activitySheetUrl, logSheetUrl } = created.body;
  const sheetId = activitySheetUrl.match(/\/d\/([\w-]+)/)[1];
  const logSheetId = logSheetUrl.match(/\/d\/([\w-]+)/)[1];
  const { rows, households } = buildRoster(Number(E.HOUSEHOLDS || 60));

  const { client, db } = await mongo();
  try {
    const file = await db.collection('files').findOne({ _id: sheetId });
    const t = file.sheets[0].sheetId;
    await db.collection('rows').deleteMany({ s: sheetId, t });
    await db.collection('rows').insertMany(rows.map((row, i) => ({
      s: sheetId, t, r: i + 1, v: Object.fromEntries(row.map((v, c) => [c, v]).filter(([, v]) => v !== '')),
    })));
  } finally { await client.close(); }

  // 不在首頁前台顯示測試活動
  await request(admin, '/api/admin/years', { action: 'activity-visibility', visible: false, eventId, configId });
  const open = await request(admin, '/api/admin/years', { action: 'activity-state', state: 'open', eventId, configId });
  if (!open.body?.success) throw new Error(`開放報到失敗：${JSON.stringify(open.body)}`);
  writeFileSync(STATE_FILE, JSON.stringify({ eventId, configId, sheetId, logSheetId, households, kids: rows }));
  console.log(JSON.stringify({ eventId, configId, sheetId, kids: rows.length - 1, households: households.length }));
}

async function run() {
  const S = JSON.parse(readFileSync(STATE_FILE, 'utf8'));
  const P = { eventId: S.eventId, configId: S.configId };
  const Q = `eventId=${S.eventId}&configId=${S.configId}`;
  const HOUSEHOLDS = S.households.length, WINDOW_S = Number(E.WINDOW_S || 60), DESK = Number(E.DESK || 8);
  const LEADERS = Number(E.LEADERS || 30), BURSTS = Number(E.LEADER_BURSTS || 6), GAP = Number(E.BURST_GAP_S || 10);
  const t0 = Date.now();
  const calls = [];
  const kid = (r) => S.kids[r - 1];

  async function call(who, kind, path, body) {
    const start = Date.now();
    let status = -1, json = null;
    try { ({ status, body: json } = await request(who, path, body ? { ...P, ...body } : undefined)); } catch { /* 網路錯誤 */ }
    calls.push({ kind, status, ok: status === 200 && json?.success, ms: Date.now() - start, at: start - t0, msg: json?.message || '' });
    return { status, body: json };
  }

  // ── 小隊長：開頁設定好小隊後，所有人在同一秒重新讀取，重複 BURSTS 次 ──
  const leaders = Array.from({ length: LEADERS }, (_, i) => ({ id: i, cookie: '', squad: `S${i + 1}` }));
  const leaderTask = (async () => {
    await Promise.all(leaders.map((L) => Promise.all([
      call(L, '小隊長-活動名稱', `/api/events/list?onlyEventId=${S.eventId}&configId=${S.configId}`),
      call(L, '小隊長-第一次讀名單', `/api/kids/squad/roster?${Q}&squad=${L.squad}`),
    ])));
    for (let b = 0; b < BURSTS; b++) {
      await sleep(GAP * 1000);
      await Promise.all(leaders.map((L) => call(L, '小隊長-同時重新讀取', `/api/kids/squad/roster?${Q}&squad=${L.squad}`)));
    }
  })();

  // ── 櫃台：WINDOW_S 秒內 HOUSEHOLDS 戶陸續到達，DESK 位同工處理（搜尋 → 同戶 → 報到）──
  const intended = new Set();
  const outcomes = [];
  const queue = S.households.map((hh, i) => ({ hh, at: (i / HOUSEHOLDS) * WINDOW_S * 1000 })).sort((a, b) => a.at - b.at);
  async function handle(op, hh) {
    const main = hh[0];
    hh.forEach((r) => intended.add(r));
    const startedAt = Date.now();
    for (let tries = 1; tries <= 3; tries++) {
      const s = await call(op, '櫃台-搜尋', `/api/kids/search?${Q}&query=${encodeURIComponent(kid(main)[5])}`);
      const hit = s.body?.data?.find?.((x) => x.rowIndex === main);
      if (!hit) { await sleep(rand(2000, 4000)); continue; }
      let r;
      if (hh.length > 1) {
        const f = await call(op, '櫃台-同戶', '/api/kids/family', { rowIndex: main });
        if (!f.body?.success) { await sleep(rand(2000, 4000)); continue; }
        const members = [f.body.data.main, ...f.body.data.others];
        const targets = members.filter((m) => hh.includes(m.rowIndex) && m.已到 !== 'TRUE').map((m) => ({ rowIndex: m.rowIndex, 姓名: m.姓名 }));
        if (!targets.length) { outcomes.push({ ok: true, tries, ms: Date.now() - startedAt }); return; }
        r = await call(op, '櫃台-同戶報到', '/api/kids/checkin/batch', { targets, absentTargets: [], operator: '壓力測試' });
      } else {
        r = await call(op, '櫃台-單筆報到', '/api/kids/checkin', { identifier: kid(main)[4], attendeeName: kid(main)[5], rowIndex: main, operator: '壓力測試' });
      }
      if (r.body?.success || /已於|已經簽到/.test(r.body?.message || '')) { outcomes.push({ ok: true, tries, ms: Date.now() - startedAt }); return; }
      await sleep(rand(2000, 4000));
    }
    outcomes.push({ ok: false, tries: 3, ms: Date.now() - startedAt });
  }
  const desks = Array.from({ length: DESK }, (_, i) => ({ id: i, cookie: '' }));
  await Promise.all(desks.map(async (op) => {
    while (queue.length) {
      const item = queue.shift();
      const wait = item.at - (Date.now() - t0);
      if (wait > 0) await sleep(wait);
      await handle(op, item.hh);
    }
  }));
  const deskDoneS = (Date.now() - t0) / 1000;
  await leaderTask;

  // ── 從 MongoDB 檢查結果 ──
  const { client, db } = await mongo();
  let check;
  try {
    const file = await db.collection('files').findOne({ _id: S.sheetId });
    const docs = await db.collection('rows').find({ s: S.sheetId, t: file.sheets[0].sheetId, r: { $gt: 1 } }).toArray();
    const byRow = new Map(docs.map((d) => [d.r, d.v || {}]));
    const notChecked = [...intended].filter((r) => byRow.get(r)?.[0] !== 'TRUE');
    const noTime = [...intended].filter((r) => byRow.get(r)?.[0] === 'TRUE' && !byRow.get(r)?.[1]);
    const logs = await db.collection('rows').find({ s: S.logSheetId, r: { $gt: 1 } }).toArray();
    const dupRows = await db.collection('rows').aggregate([
      { $match: { s: { $in: [S.sheetId, S.logSheetId] } } },
      { $group: { _id: { s: '$s', t: '$t', r: '$r' }, n: { $sum: 1 } } }, { $match: { n: { $gt: 1 } } },
    ]).toArray();
    check = { 應報到兒童: intended.size, 已到: intended.size - notChecked.length, 沒報到成功: notChecked.length, 已到但缺時間: noTime.length, 操作紀錄筆數: logs.length, 重複列: dupRows.length };
  } finally { await client.close(); }

  const byKind = {};
  for (const c of calls) (byKind[c.kind] ??= []).push(c);
  const api = {};
  for (const [k, cs] of Object.entries(byKind)) {
    const errs = cs.filter((c) => !c.ok && !/已於|已經簽到/.test(c.msg));
    const msgs = {};
    for (const c of errs) { const m = `${c.status} ${c.msg.slice(0, 30)}`; msgs[m] = (msgs[m] || 0) + 1; }
    api[k] = { 次數: cs.length, 失敗: errs.length, p50ms: pct(cs.map((c) => c.ms), 0.5), p95ms: pct(cs.map((c) => c.ms), 0.95), maxms: Math.max(...cs.map((c) => c.ms)), 錯誤: msgs };
  }
  const result = {
    設定: { HOUSEHOLDS, WINDOW_S, DESK, LEADERS, LEADER_BURSTS: BURSTS, BURST_GAP_S: GAP },
    家庭: { 總戶數: HOUSEHOLDS, 成功: outcomes.filter((o) => o.ok).length, 失敗: outcomes.filter((o) => !o.ok).length, 需重試: outcomes.filter((o) => o.tries > 1).length, 每戶耗時p50ms: pct(outcomes.map((o) => o.ms), 0.5), 每戶耗時p95ms: pct(outcomes.map((o) => o.ms), 0.95), 最後一戶完成秒數: Math.round(deskDoneS) },
    資料正確性: check,
    API: api,
  };
  console.log(JSON.stringify(result, null, 1));
}

async function cleanup() {
  if (!existsSync(STATE_FILE)) throw new Error(`找不到 ${STATE_FILE}`);
  const S = JSON.parse(readFileSync(STATE_FILE, 'utf8'));
  const admin = await adminLogin();
  const del = await request(admin, '/api/admin/years', { action: 'activity-state', state: 'deleted', eventId: S.eventId, configId: S.configId });
  const { client, db } = await mongo();
  try {
    for (const id of [S.sheetId, S.logSheetId]) {
      await db.collection('rows').deleteMany({ s: id });
      await db.collection('cursors').deleteMany({ _id: { $regex: `^${id}:` } });
    }
  } finally { await client.close(); }
  console.log(JSON.stringify({ 標記刪除: del.body?.success ?? false, eventId: S.eventId }));
}

const cmd = process.argv[2];
await ({ setup, run, cleanup }[cmd] || (() => { throw new Error('用法：setup | run | cleanup'); }))();
process.exit(0);
