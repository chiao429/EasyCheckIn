import { NextRequest, NextResponse } from 'next/server';
import { hasAdminSession } from '@/lib/admin-session';
import { getGoogleSheetsClient } from '@/lib/google-sheets';
import { resolveRequestedActivity } from '@/lib/year-registry';
import { POST as checkIn } from '../../kids/checkin/route';

export async function POST(request: NextRequest) {
  try {
    const { eventId, configId, count } = await request.json();
    if (typeof eventId !== 'string' || !eventId || typeof configId !== 'string' || !configId || ![5, 10, 20].includes(count)) {
      return NextResponse.json({ message: '活動或並行數不符合壓測設定' }, { status: 400 });
    }
    if (!hasAdminSession(request, eventId)) {
      return NextResponse.json({ message: '請先登入此活動後台' }, { status: 403 });
    }
    const { sheetId, version, checkinClosed } = await resolveRequestedActivity(eventId, null, configId, true);
    if (!sheetId || !version?.includes('兒童') || checkinClosed) {
      return NextResponse.json({ message: '找不到已開放報到的兒童活動' }, { status: 409 });
    }

    const sheets = getGoogleSheetsClient();
    async function readRoster() {
      return (await sheets.spreadsheets.values.get({ spreadsheetId: sheetId!, range: 'A2:F' })).data.values || [];
    }
    const before = await readRoster();
    const targets = before.flatMap((row, index) => row[0] !== 'TRUE' && row[0] !== 'CANCELLED'
      && /^LOADTEST-[0-9]+$/.test(String(row[4])) && row[5]
      ? [{ rowIndex: index + 2, identifier: String(row[4]), name: String(row[5]) }] : []).slice(0, count);
    if (targets.length !== count || new Set(targets.map(t => t.identifier)).size !== targets.length) {
      return NextResponse.json({ message: '未報到的測試序號不足或重複（須使用 LOADTEST-數字）' }, { status: 409 });
    }

    const outcomes = await Promise.all(targets.map(async (target) => {
      const start = Date.now();
      try {
        const response = await checkIn(new NextRequest(new URL('/api/kids/checkin', request.url), {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ ...target, eventId, configId, sheetId, operator: '壓力測試' }),
        }));
        const data = await response.json();
        return { status: response.status, success: data.success === true, arrival: data.data?.到達時間, ms: Date.now() - start };
      } catch {
        return { status: 500, success: false, arrival: undefined, ms: Date.now() - start };
      }
    }));

    const after = await readRoster();
    const confirmed = targets.map((t, i) => {
      const row = after[t.rowIndex - 2];
      return row?.[0] === 'TRUE' && String(row[4]) === t.identifier && row[5] === t.name
        && Boolean(row[1]) && (!outcomes[i].success || row[1] === outcomes[i].arrival);
    });
    const times = outcomes.map(item => item.ms).sort((a, b) => a - b);
    return NextResponse.json({
      sent: targets.length,
      success: outcomes.filter(item => item.success).length,
      confirmed: confirmed.filter(Boolean).length,
      mismatched: outcomes.filter((item, i) => item.success && !confirmed[i]).length,
      pending: outcomes.filter(item => item.status === 202).length,
      busy: outcomes.filter(item => item.status === 409).length,
      limited: outcomes.filter(item => item.status === 429).length,
      p95: times[Math.ceil(times.length * 0.95) - 1],
    });
  } catch {
    return NextResponse.json({ message: '壓測或回讀失敗，請先檢查測試名單再重跑' }, { status: 500 });
  }
}
