import { randomUUID } from 'node:crypto';
import { NextRequest, NextResponse } from 'next/server';
import { hasAdminSession } from '@/lib/admin-session';
import { checkInKids, getGoogleSheetsClient, KidsCheckInPendingError } from '@/lib/google-sheets';
import { resolveRequestedActivity } from '@/lib/year-registry';
import { KidsSheetBusyError, withKidsSheetWrite } from '@/lib/kids-checkin-redis';

export async function POST(request: NextRequest) {
  let failureMessage = '無法完成壓測，請稍後再試';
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
    const sheetTitle = `LOADTEST-${randomUUID()}`;
    const tempSheet = await sheets.spreadsheets.batchUpdate({
      spreadsheetId: sheetId,
      requestBody: { requests: [{ addSheet: { properties: { title: sheetTitle, hidden: true } } }] },
    });
    const tempSheetId = tempSheet.data.replies?.[0]?.addSheet?.properties?.sheetId;
    if (tempSheetId == null) throw new Error('無法取得暫存工作表 ID');

    try {
      const targets = Array.from({ length: count }, (_, index) => ({
        rowIndex: index + 2,
        identifier: `LOADTEST-${index + 1}`,
        name: `測試兒童 ${index + 1}`,
      }));
      const range = `'${sheetTitle}'!A2:F${targets.length + 1}`;
      await sheets.spreadsheets.values.update({
        spreadsheetId: sheetId,
        range,
        valueInputOption: 'RAW',
        requestBody: { values: targets.map(({ identifier, name }) => ['', '', '', '', identifier, name]) },
      });

      const outcomes = await Promise.all(targets.map(async ({ rowIndex, identifier }) => {
        const start = Date.now();
        try {
          const result = await withKidsSheetWrite(`${sheetId}:${sheetTitle}`,
            () => checkInKids(sheetId, identifier, rowIndex, sheetTitle), [rowIndex]);
          return { status: 200, success: result.success, arrival: result.data?.到達時間, ms: Date.now() - start };
        } catch (error) {
          const code = (error as { code?: number; response?: { status?: number } } | null)?.response?.status
            ?? (error as { code?: number } | null)?.code;
          const status = error instanceof KidsCheckInPendingError ? 202
            : error instanceof KidsSheetBusyError ? 409 : code === 429 ? 429 : 500;
          return { status, success: false, arrival: undefined, ms: Date.now() - start };
        }
      }));

      const after = (await sheets.spreadsheets.values.get({ spreadsheetId: sheetId, range })).data.values || [];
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
    } finally {
      try {
        await sheets.spreadsheets.batchUpdate({
          spreadsheetId: sheetId,
          requestBody: { requests: [{ deleteSheet: { sheetId: tempSheetId } }] },
        });
      } catch (error) {
        failureMessage = `無法確認暫存工作表「${sheetTitle}」已刪除`;
        throw error;
      }
    }
  } catch (error) {
    console.error('Kids load test failed:', error);
    return NextResponse.json({ message: failureMessage }, { status: 500 });
  }
}
