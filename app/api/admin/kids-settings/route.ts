import { NextRequest, NextResponse } from 'next/server';
import { hasAdminSession } from '@/lib/admin-session';
import { getKidsSettings, isGoogleRateLimitError, saveKidsSettings } from '@/lib/google-sheets';
import { ACTIVITY_CLOSED_MESSAGE, resolveRequestedActivity, resolveRequestedSheet } from '@/lib/year-registry';

export const dynamic = 'force-dynamic';

// 兒童活動設定：國小與幼兒園一起點名（預設，同一家庭）或分開點名
export async function GET(request: NextRequest) {
  const params = request.nextUrl.searchParams;
  const sheetId = await resolveRequestedSheet(params.get('eventId'), params.get('sheetId'), params.get('configId'));
  if (!sheetId) return NextResponse.json({ success: false, message: '缺少 sheetId 參數' }, { status: 400 });
  try {
    return NextResponse.json({ success: true, data: await getKidsSettings(sheetId) }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    console.error('Kids settings read error:', error);
    return NextResponse.json({ success: false, message: '讀取活動設定失敗' }, { status: 500 });
  }
}

export async function PUT(request: NextRequest) {
  const body = (await request.json().catch(() => null)) as
    | { eventId?: string; configId?: string; sheetId?: string; splitDivisions?: unknown }
    | null;
  const eventId = (body?.eventId || '').trim();
  if (!body || !eventId || typeof body.splitDivisions !== 'boolean') {
    return NextResponse.json({ success: false, message: '缺少活動或設定資料' }, { status: 400 });
  }
  if (!hasAdminSession(request, eventId)) {
    return NextResponse.json({ success: false, message: '後台登入已逾期，請重新登入後再設定' }, { status: 401 });
  }
  const { sheetId, archived } = await resolveRequestedActivity(eventId, body.sheetId || null, body.configId, false, true);
  if (archived) return NextResponse.json({ success: false, message: ACTIVITY_CLOSED_MESSAGE }, { status: 409 });
  if (!sheetId) return NextResponse.json({ success: false, message: '找不到對應活動' }, { status: 404 });
  try {
    await saveKidsSettings(sheetId, { splitDivisions: body.splitDivisions });
    return NextResponse.json({ success: true, data: { splitDivisions: body.splitDivisions } });
  } catch (error) {
    console.error('Kids settings save error:', error);
    return isGoogleRateLimitError(error)
      ? NextResponse.json({ success: false, message: '多人訪問系統中，請稍後10秒再重試' }, { status: 429 })
      : NextResponse.json({ success: false, message: '無法儲存設定，請確認活動試算表的寫入權限後再試' }, { status: 500 });
  }
}
