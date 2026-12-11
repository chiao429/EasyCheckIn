import { NextRequest, NextResponse } from 'next/server';
import { searchKidsAttendee, logManagerAction, isGoogleRateLimitError } from '@/lib/google-sheets';
import { resolveRequestedSheet } from '@/lib/year-registry';

export async function GET(request: NextRequest) {
  try {
    const searchParams = request.nextUrl.searchParams;
    const sheetId = await resolveRequestedSheet(searchParams.get('eventId'), searchParams.get('sheetId'), searchParams.get('configId'));
    const query = searchParams.get('query');
    const eventId = searchParams.get('eventId') || undefined;

    if (!sheetId || !query) {
      return NextResponse.json(
        { success: false, message: '缺少必要參數' },
        { status: 400 }
      );
    }

    const results = await searchKidsAttendee(sheetId, query);

    return NextResponse.json({
      success: true,
      data: results,
      count: results.length,
    });
  } catch (error) {
    console.error('Kids search API error:', error);
    // 被 Google 限流時不要再寫系統日誌（只會再多用配額），請同工稍後再試
    if (isGoogleRateLimitError(error)) {
      return NextResponse.json({ success: false, message: '多人訪問系統中，請稍後10秒再重試' }, { status: 429 });
    }

    try {
      const searchParams = request.nextUrl.searchParams;
      const eventId = searchParams.get('eventId') || undefined;
      if (eventId) {
        await logManagerAction({
          eventId,
          action: 'system_error',
          identifier: '/api/kids/search',
          result: 'FAILED',
          message:
            'Kids search API error: ' +
            (error instanceof Error ? error.message : String(error ?? 'unknown error')),
          operator: 'System',
        });
      }
    } catch (logError) {
      console.error('System error logging failed (kids search):', logError);
    }

    return NextResponse.json(
      { success: false, message: '搜尋失敗' },
      { status: 500 }
    );
  }
}
