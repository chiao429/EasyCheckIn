import { KidsSheetBusyError, withKidsSheetWrite } from '@/lib/kids-checkin-redis';
import { KidsCheckInPendingError } from '@/lib/google-sheets';
import { NextRequest, NextResponse } from 'next/server';
import { checkInKidsRows, isGoogleRateLimitError, logManagerActions } from '@/lib/google-sheets';
import { ACTIVITY_CLOSED_MESSAGE, resolveRequestedActivity } from '@/lib/year-registry';

// 兒童版：同一家庭一次報到（最多 10 人），每位各寫一筆日誌
export async function POST(request: NextRequest) {
  try {
    const body = (await request.json()) as {
      sheetId?: string;
      targets?: { rowIndex: number; 姓名: string }[];
      /** 同戶未勾選者，標記為不會出席 */
      absentTargets?: { rowIndex: number; 姓名: string }[];
      eventId?: string;
      operator?: string;
      configId?: string;
    };
    const { targets, absentTargets, eventId, operator, configId } = body;
    const { archived, checkinClosed, sheetId, logSheetId } = await resolveRequestedActivity(eventId || null, body.sheetId || null, configId, true);
    if (archived) return NextResponse.json({ success: false, message: ACTIVITY_CLOSED_MESSAGE }, { status: 409 });
    if (checkinClosed) return NextResponse.json({ success: false, message: '此活動目前未開放報到' }, { status: 409 });
    if (!sheetId || !Array.isArray(targets) || targets.length === 0) {
      return NextResponse.json({ success: false, message: '請至少選擇一位' }, { status: 400 });
    }
    if (targets.length + (absentTargets?.length ?? 0) > 10) {
      return NextResponse.json({ success: false, message: '一次最多 10 位' }, { status: 400 });
    }
    const isValid = (t: { rowIndex: number; 姓名: string }) =>
      Number.isInteger(t.rowIndex) && t.rowIndex >= 2 && typeof t.姓名 === 'string';
    const validTargets = targets.filter(isValid);
    const validAbsent = (Array.isArray(absentTargets) ? absentTargets : []).filter(isValid);
    const { checkedIn, markedAbsent, skipped } = await withKidsSheetWrite(
      sheetId,
      () => checkInKidsRows(sheetId, validTargets, validAbsent),
      [...validTargets, ...validAbsent].map((t) => t.rowIndex),
    );

    if (eventId) {
      // 同戶的日誌合併成一次寫入（每位一列），節省 Google 寫入配額
      await logManagerActions([
        ...checkedIn.map((c) => ({
          logSheetId,
          eventId,
          action: 'manager_checkin' as const,
          identifier: c.序號 || c.姓名,
          attendeeName: c.姓名,
          result: 'SUCCESS' as const,
          message: checkedIn.length > 1 ? `家庭一起報到（${checkedIn.length} 位）` : '',
          operator,
        })),
        ...markedAbsent.map((a) => ({
          logSheetId,
          eventId,
          action: 'mark_cancelled' as const,
          identifier: a.序號 || a.姓名,
          attendeeName: a.姓名,
          result: 'SUCCESS' as const,
          message: '同戶一起報到時未勾選',
          operator,
        })),
      ]);
    }

    return NextResponse.json({
      success: checkedIn.length > 0,
      message: checkedIn.length > 0 ? `報到成功 ${checkedIn.length} 位` : skipped[0]?.reason || '沒有可報到的人',
      data: checkedIn,
      markedAbsent,
      skipped,
    });
  } catch (error) {
    if (error instanceof KidsSheetBusyError) {
      return NextResponse.json({ success: false, message: error.message }, { status: 409 });
    }
    if (error instanceof KidsCheckInPendingError) {
      return NextResponse.json({ success: false, pending: true, message: error.message }, { status: 202 });
    }
    console.error('Kids batch check-in API error:', error);
    return isGoogleRateLimitError(error)
      ? NextResponse.json({ success: false, message: '多人訪問系統中，請稍後10秒再重試' }, { status: 429 })
      : NextResponse.json({ success: false, message: '報到失敗，請稍後再試' }, { status: 500 });
  }
}
