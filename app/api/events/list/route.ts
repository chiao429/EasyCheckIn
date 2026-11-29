import { readActivitySettings, visibleOnHomepage } from '@/lib/activity-state';
import { NextRequest, NextResponse } from 'next/server';
import { unstable_cache } from 'next/cache';
import { getGoogleSheetsClient, extractSheetIdFromUrl } from '@/lib/google-sheets';
import { activityBindings, readYearConfigs, registryConfigured } from '@/lib/year-registry';

export const dynamic = 'force-dynamic';

async function loadEvents(onlyEventId?: string, requestedConfigId?: string, homepage = false) {
  try {
    let configSheetId = process.env.GOOGLE_EVENT_CONFIG_SHEET_ID;
    let publishedBindings: string | undefined;
    let configId: string | undefined;
    let settings: Awaited<ReturnType<typeof readActivitySettings>> | undefined;
    let acceptsCheckins = true;
    let currentYear: { year: string; name: string; folderUrl: string } | null = null;
    if (registryConfigured()) {
      const registry = await readYearConfigs();
      const active = registry.configs.find((config) => config.configId === registry.activeConfigId);
      const selected = !homepage && onlyEventId && requestedConfigId
        ? registry.configs.find((config) => config.configId === requestedConfigId && ['active', 'validated', 'archived'].includes(config.status))
        : active;
      if (!selected || (homepage && !['validated', 'active'].includes(selected.status))) {
        return { success: false, message: '目前沒有已驗證的啟用年度', status: 503 };
      }
      configSheetId = selected.configSheetId;
      acceptsCheckins = selected.acceptsCheckins;
      settings = await readActivitySettings(registry.registryId);
      configId = selected.configId;
      currentYear = {
        year: selected.year,
        name: selected.name,
        folderUrl: /^https:\/\/drive\.google\.com\/drive\/folders\/[\w-]+/.test(selected.folderUrl) ? selected.folderUrl : '',
      };
      publishedBindings = selected.publishedBindings;
    }

    if (!configSheetId) {
      return { success: false, message: 'GOOGLE_EVENT_CONFIG_SHEET_ID 未設定', status: 500 };
    }

    const sheets = getGoogleSheetsClient();

    const response = await sheets.spreadsheets.values.get({
      spreadsheetId: configSheetId,
      range: configId ? '工作表1!A2:G' : 'A2:G',
    });

    const rows = response.data.values || [];

    if (configId && publishedBindings !== activityBindings(rows)) {
      return { success: false, message: '活動對應已變更', status: 503 };
    }

    const events = rows
      .filter((row) => row[2] && (!onlyEventId || String(row[2]) === onlyEventId))
      .flatMap((row) => {
        const name = row[0] || '';
        const link = row[1] || '';
        const eventId = row[2] || '';
        const note = row[3] || '';
        // F 欄為版本（同工/兒童），G 欄為活動類型
        const version = row[5] || '';
        const eventType = row[6] || '';
        const sheetId = extractSheetIdFromUrl(link);
        const key = `${eventId}:${sheetId}`;
        const state = settings?.states.get(key) || 'open';
        const checkinOpen = acceptsCheckins && state === 'open';
        if (state === 'deleted' || (homepage && !visibleOnHomepage(state, checkinOpen, settings?.visibility.get(key)))) return [];

        return [{
          checkinOpen,
          eventId,
          name,
          sheetId,
          note,
          version,
          eventType,
          ...(configId ? { configId } : {}),
        }];
      });

    return { success: true, data: events, currentYear, configSheetId };
  } catch (error) {
    console.error('Events list API error:', error);
    return { success: false, message: '載入活動設定時發生錯誤', status: 500 };
  }
}

const loadCachedHomepageEvents = unstable_cache(
  () => loadEvents(undefined, undefined, true),
  ['homepage-events'],
  { revalidate: 20, tags: ['homepage-events'] },
);

export async function GET(req: NextRequest) {
  const onlyEventId = req.nextUrl.searchParams.get('onlyEventId') || undefined;
  const requestedConfigId = req.nextUrl.searchParams.get('configId') || undefined;
  const homepage = !onlyEventId || req.nextUrl.searchParams.get('homepage') === '1';
  const result = homepage
    ? await loadCachedHomepageEvents()
    : await loadEvents(onlyEventId, requestedConfigId);
  return NextResponse.json(result, { status: result.success ? 200 : result.status });
}
