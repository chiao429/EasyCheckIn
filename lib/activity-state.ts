import { getGoogleSheetsClient } from '@/lib/google-sheets';

export type ActivityState = 'draft' | 'open' | 'closed' | 'archived' | 'deleted';
const range = '年度設定!N4:Q';

export const activityStateLabel: Record<ActivityState, string> = {
  draft: '準備中', open: '報到開放', closed: '報到關閉', archived: '已封存', deleted: '已刪除',
};

export async function readActivitySettings(registryId: string) {
  const response = await getGoogleSheetsClient().spreadsheets.values.get({ spreadsheetId: registryId, range });
  const states = new Map<string, ActivityState>();
  const visibility = new Map<string, boolean>();
  for (const [eventId, sheetId, state] of response.data.values || []) {
    const key = `${eventId}:${sheetId}`;
    if (state === 'visible' || state === 'hidden') visibility.set(key, state === 'visible');
    else if (Object.prototype.hasOwnProperty.call(activityStateLabel, state)) states.set(key, state as ActivityState);
  }
  return { states, visibility };
}

export async function readActivityStates(registryId: string) {
  return (await readActivitySettings(registryId)).states;
}

export function visibleOnHomepage(state: ActivityState, checkinOpen: boolean, visibility?: boolean) {
  return state !== 'archived' && state !== 'deleted' && (visibility ?? checkinOpen);
}

async function appendActivitySetting(registryId: string, eventId: string, sheetId: string, value: ActivityState | 'visible' | 'hidden') {
  await getGoogleSheetsClient().spreadsheets.values.append({
    spreadsheetId: registryId, range, valueInputOption: 'RAW', insertDataOption: 'OVERWRITE',
    requestBody: { values: [[eventId, sheetId, value, new Date().toISOString()]] },
  });
}

export function saveActivityState(registryId: string, eventId: string, sheetId: string, state: ActivityState) {
  return appendActivitySetting(registryId, eventId, sheetId, state);
}

export function saveActivityVisibility(registryId: string, eventId: string, sheetId: string, visible: boolean) {
  return appendActivitySetting(registryId, eventId, sheetId, visible ? 'visible' : 'hidden');
}
