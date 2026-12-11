import { redirect } from 'next/navigation';
import { CraftNav } from '@/components/CraftNav';
import { readActivityStates } from '@/lib/activity-state';
import { extractSheetIdFromUrl, getGoogleSheetsClient, getKidsSchedule } from '@/lib/google-sheets';
import { activityBindings, hasYearAdminSession, readYearConfigs } from '@/lib/year-registry';
import defaultSchedule from '@/public/groupSchedule.json';
import { ScheduleEditor } from './ScheduleEditor';

export const dynamic = 'force-dynamic';

export default async function SquadSchedulePage({ searchParams }: {
  searchParams: { configId?: string; eventId?: string };
}) {
  if (!(await hasYearAdminSession())) redirect('/years?next=squad-schedule');

  let content;
  try {
    const { configs, activeConfigId, registryId } = await readYearConfigs();
    const available = configs.filter(({ status }) => ['active', 'validated', 'archived'].includes(status));
    const config = available.find(({ configId }) => configId === (searchParams.configId || activeConfigId)) || available[0];
    if (!config) {
      content = <p>目前沒有已驗證的年度設定。</p>;
    } else {
      const sheets = getGoogleSheetsClient();
      const [result, states] = await Promise.all([
        sheets.spreadsheets.values.get({ spreadsheetId: config.configSheetId, range: '工作表1!A2:G' }),
        readActivityStates(registryId),
      ]);
      const rows = result.data.values || [];
      if (!config.publishedBindings || config.publishedBindings !== activityBindings(rows)) throw new Error('年度活動對應已變更，請先重新驗證年度設定。');
      const events = rows.flatMap(([name, link, eventId, , , version]) => {
        const sheetId = extractSheetIdFromUrl(link || '');
        return eventId && sheetId && String(version || '').includes('兒童') && states.get(`${eventId}:${sheetId}`) !== 'deleted'
          ? [{ name, eventId, sheetId }] : [];
      });
      const event = events.find(({ eventId }) => eventId === searchParams.eventId) || events[0];
      const schedule = event ? await getKidsSchedule(event.sheetId) : null;

      content = <>
        <section className="mb-6 flex flex-wrap gap-4 rounded-xl border bg-white p-5">
          <form className="flex flex-wrap items-end gap-2">
            <label className="grid gap-1 text-sm font-medium">年度設定
              <select name="configId" defaultValue={config.configId} className="rounded-md border px-3 py-2">
                {available.map(item => <option key={item.configId} value={item.configId}>{item.year} · {item.name}</option>)}
              </select>
            </label>
            <button className="craft-ghost" type="submit">切換年度</button>
          </form>
          {event && <form className="flex flex-wrap items-end gap-2">
            <input type="hidden" name="configId" value={config.configId} />
            <label className="grid gap-1 text-sm font-medium">兒童活動
              <select name="eventId" defaultValue={event.eventId} className="rounded-md border px-3 py-2">
                {events.map(item => <option key={item.eventId} value={item.eventId}>{item.name}</option>)}
              </select>
            </label>
            <button className="craft-ghost" type="submit">載入活動</button>
          </form>}
        </section>
        {event
          ? <ScheduleEditor key={`${config.configId}:${event.eventId}`} configId={config.configId}
              eventId={event.eventId} eventName={event.name} schedule={schedule ?? defaultSchedule} usingDefault={!schedule} />
          : <p>此年度沒有兒童活動。</p>}
      </>;
    }
  } catch (error) {
    content = <p role="alert" className="text-red-700">{error instanceof Error ? error.message : '無法載入小隊闖關設定'}</p>;
  }

  return <main className="craft craft-years">
    <CraftNav working />
    <div className="craft-content">
      <header className="mb-6"><h1 className="text-3xl font-bold">小隊闖關</h1></header>
      {content}
    </div>
  </main>;
}
