import { NextRequest, NextResponse } from 'next/server';
import { findKidsHousehold, isGoogleRateLimitError } from '@/lib/google-sheets';
import { resolveRequestedSheet } from '@/lib/year-registry';

// 兒童版：取消報到前，列出同一戶的其他孩子（只讀快取，不寫入）
export async function POST(request: NextRequest) {
  try {
    const body = (await request.json()) as {
      sheetId?: string;
      rowIndex?: number;
      identifier?: string;
      attendeeName?: string;
      eventId?: string;
      configId?: string;
    };
    const { rowIndex, identifier, attendeeName, eventId, configId } = body;
    const sheetId = await resolveRequestedSheet(eventId || null, body.sheetId || null, configId);
    if (!sheetId || (!Number.isInteger(rowIndex) && !identifier)) {
      return NextResponse.json({ success: false, message: '缺少必要參數' }, { status: 400 });
    }
    const household = await findKidsHousehold(sheetId, { rowIndex, identifier, 姓名: attendeeName });
    if (!household) {
      return NextResponse.json({ success: false, message: '找不到此筆資料，請重新搜尋' });
    }
    return NextResponse.json({ success: true, data: household });
  } catch (error) {
    console.error('Kids cancel household lookup API error:', error);
    return isGoogleRateLimitError(error)
      ? NextResponse.json({ success: false, message: '多人訪問系統中，請稍後10秒再重試' }, { status: 429 })
      : NextResponse.json({ success: false, message: '查詢失敗，請稍後再試' }, { status: 500 });
  }
}
