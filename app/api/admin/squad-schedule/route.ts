import { NextRequest, NextResponse } from 'next/server';
import { readActivityStates } from '@/lib/activity-state';
import { ACTIVITY_CLOSED_MESSAGE, hasYearAdminSession, resolveYearEvent } from '@/lib/year-registry';
import { saveKidsSchedule } from '@/lib/google-sheets';

const clock = /^(?:[01]?\d|2[0-3]):[0-5]\d$/;
const minutes = (time: string) => {
  const [hours, mins] = time.split(':').map(Number);
  return hours * 60 + mins;
};

export async function PUT(request: NextRequest) {
  if (!(await hasYearAdminSession())) return NextResponse.json({ message: '請先登入年度管理' }, { status: 401 });

  const body = await request.json().catch(() => null);
  if (!body || typeof body.configId !== 'string' || !body.configId ||
      typeof body.eventId !== 'string' || !body.eventId || !Array.isArray(body.rows)) {
    return NextResponse.json({ message: '缺少活動或時間表資料' }, { status: 400 });
  }

  const rows: string[][] = [];
  for (const row of body.rows) {
    const fields = [row?.team, row?.area, row?.start, row?.end, row?.place];
    if (!fields.every(value => typeof value === 'string')) {
      return NextResponse.json({ message: `第 ${rows.length + 1} 筆資料格式不正確` }, { status: 400 });
    }
    const [team, area, start, end, place] = fields.map(value => value.trim());
    if (!team || !clock.test(start) || !clock.test(end) || minutes(start) >= minutes(end)) {
      return NextResponse.json({ message: `第 ${rows.length + 1} 筆請填寫小隊和有效起訖時間，結束須晚於開始` }, { status: 400 });
    }
    rows.push([team.toUpperCase(), area, start, end, place]);
  }

  try {
    const match = await resolveYearEvent(body.eventId, body.configId);
    const state = match ? (await readActivityStates(match.registryId)).get(`${body.eventId}:${match.event.sheetId}`) : undefined;
    if (!match?.event.sheetId || !match.event.version.includes('兒童') || state === 'deleted') {
      return NextResponse.json({ message: '找不到指定的兒童活動' }, { status: 404 });
    }
    if (state === 'archived' || match.config.status === 'archived') {
      return NextResponse.json({ message: ACTIVITY_CLOSED_MESSAGE }, { status: 409 });
    }
    await saveKidsSchedule(match.event.sheetId, rows);
    return NextResponse.json({ success: true });
  } catch (error) {
    console.error('Unable to save squad schedule:', error);
    return NextResponse.json({ message: '無法儲存小隊闖關設定，請確認活動試算表的寫入權限後再試' }, { status: 500 });
  }
}
