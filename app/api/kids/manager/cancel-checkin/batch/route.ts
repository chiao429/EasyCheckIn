import { NextRequest, NextResponse } from 'next/server';
import { KidsSheetBusyError, withKidsSheetWrite } from '@/lib/kids-checkin-redis';
import { cancelKidsRows, isGoogleRateLimitError, logManagerActions } from '@/lib/google-sheets';
import { ACTIVITY_CLOSED_MESSAGE, resolveRequestedActivity } from '@/lib/year-registry';

// 兒童版：同一戶一起取消報到（最多 10 人）。名單只寫一次、日誌也合併成一次寫入，節省 Google 寫入配額
export async function POST(request: NextRequest) {
  try {
    const body = (await request.json()) as {
      sheetId?: string;
      targets?: { rowIndex: number; 姓名: string }[];
      eventId?: string;
      operator?: string;
      configId?: string;
    };
    const { targets, eventId, operator, configId } = body;
    const { sheetId, logSheetId, archived } = await resolveRequestedActivity(eventId || null, body.sheetId || null, configId, false, true);
    if (archived) return NextResponse.json({ success: false, message: ACTIVITY_CLOSED_MESSAGE }, { status: 409 });
    if (!sheetId || !eventId || !Array.isArray(targets) || targets.length === 0) {
      return NextResponse.json({ success: false, message: '請至少選擇一位' }, { status: 400 });
    }
    if (targets.length > 10) {
      return NextResponse.json({ success: false, message: '一次最多 10 位' }, { status: 400 });
    }
    const validTargets = targets.filter(
      (t) => Number.isInteger(t?.rowIndex) && t.rowIndex >= 2 && typeof t.姓名 === 'string'
    );
    const { cancelled, skipped } = await withKidsSheetWrite(
      sheetId,
      () => cancelKidsRows(sheetId, validTargets),
      validTargets.map((t) => t.rowIndex),
    );

    await logManagerActions([
      ...cancelled.map((c) => ({
        logSheetId,
        eventId,
        action: 'cancel_checkin' as const,
        identifier: c.序號 || c.姓名,
        attendeeName: c.姓名,
        result: 'SUCCESS' as const,
        message: cancelled.length > 1 ? `同戶一起取消報到（${cancelled.length} 位）` : '',
        operator,
      })),
      ...skipped.map((s) => ({
        logSheetId,
        eventId,
        action: 'cancel_checkin_failed' as const,
        identifier: s.姓名,
        attendeeName: s.姓名,
        result: 'FAILED' as const,
        message: s.reason,
        operator,
      })),
    ]);

    return NextResponse.json({
      success: cancelled.length > 0,
      message: cancelled.length > 0 ? `已取消報到 ${cancelled.length} 位` : skipped[0]?.reason || '沒有可取消的人',
      data: cancelled,
      skipped,
    });
  } catch (error) {
    if (error instanceof KidsSheetBusyError) {
      return NextResponse.json({ success: false, message: '這位兒童正在由其他同工處理，請重新查詢後再操作。' }, { status: 409 });
    }
    console.error('Kids batch cancel check-in API error:', error);
    return isGoogleRateLimitError(error)
      ? NextResponse.json({ success: false, message: '多人訪問系統中，請稍後10秒再重試' }, { status: 429 })
      : NextResponse.json({ success: false, message: '取消報到失敗，請稍後再試' }, { status: 500 });
  }
}
