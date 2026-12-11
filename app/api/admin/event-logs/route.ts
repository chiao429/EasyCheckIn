import { NextRequest, NextResponse } from 'next/server';
import { hasAdminSession } from '@/lib/admin-session';
import { isGoogleRateLimitError } from '@/lib/google-sheets';
import { readEventLogs, resolveLogSheetId } from '@/lib/event-logs';

export const dynamic = 'force-dynamic';

export async function GET(request: NextRequest) {
  const params = request.nextUrl.searchParams;
  const eventId = (params.get('eventId') || '').trim();
  if (!eventId) return NextResponse.json({ success: false, message: '缺少 eventId 參數' }, { status: 400 });
  if (!hasAdminSession(request, eventId)) {
    return NextResponse.json({ success: false, message: '後台登入已逾期，請重新登入後再查看' }, { status: 401 });
  }
  try {
    const logSheetId = await resolveLogSheetId(eventId, params.get('configId') || undefined, params.get('sheetId') || undefined);
    if (logSheetId === undefined) return NextResponse.json({ success: false, message: '找不到對應活動的設定資料' }, { status: 404 });
    if (!logSheetId) return NextResponse.json({ success: false, message: '此活動尚未設定日誌試算表' }, { status: 404 });
    const { rows, total, at, cached } = await readEventLogs(logSheetId, params.get('refresh') === '1');
    return NextResponse.json(
      { success: true, data: { rows, total, fetchedAt: at, cached, logSheetUrl: `https://docs.google.com/spreadsheets/d/${logSheetId}/edit` } },
      { headers: { 'Cache-Control': 'no-store' } },
    );
  } catch (error) {
    if (isGoogleRateLimitError(error)) {
      return NextResponse.json({ success: false, message: '讀取次數過多，請稍候 1 分鐘再重新整理' }, { status: 429 });
    }
    console.error('event-logs API error:', error);
    return NextResponse.json({ success: false, message: '無法讀取操作日誌' }, { status: 500 });
  }
}
