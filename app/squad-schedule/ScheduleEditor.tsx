'use client';

import { type FormEvent, useRef, useState } from 'react';
import type { SquadScheduleItem } from '@/lib/google-sheets';

type ScheduleRow = { team: string; area: string; start: string; end: string; place: string };
const fields = [
  ['team', '小隊'], ['area', '區域'], ['start', '開始'], ['end', '結束'], ['place', '地點'],
] as const;

export function ScheduleEditor({ configId, eventId, eventName, schedule, usingDefault }: {
  configId: string;
  eventId: string;
  eventName: string;
  schedule: Record<string, SquadScheduleItem[]>;
  usingDefault: boolean;
}) {
  const [rows, setRows] = useState(() => Object.entries(schedule).flatMap(([team, items]) => items.map(({ area, time, place }) => {
    const [start, end] = time.split('-');
    return { team, area, start, end, place };
  })).map((row, id) => ({ ...row, id })));
  const nextId = useRef(rows.length);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState('');
  const [saved, setSaved] = useState(false);

  function editRow(id: number, field: keyof ScheduleRow, value: string) {
    setRows(current => current.map(row => row.id === id ? { ...row, [field]: value } : row));
    setMessage('');
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSaving(true);
    setMessage('');
    try {
      const response = await fetch('/api/admin/squad-schedule', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ configId, eventId, rows }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.message || '儲存失敗');
      setSaved(true);
      setMessage('已儲存小隊闖關設定。');
    } catch (error) {
      setMessage(error instanceof Error ? error.message : '儲存失敗');
    } finally {
      setSaving(false);
    }
  }

  return <form onSubmit={save} className="rounded-xl border bg-white p-5">
    <h2 className="text-xl font-semibold">{eventName}</h2>
    {usingDefault && !saved && <p className="mt-1 text-sm text-slate-600">目前使用預設時間表。儲存後會套用到此活動。</p>}
    <fieldset disabled={saving} className="mt-4 min-w-0">
      <div className="overflow-x-auto">
        <table className="w-full min-w-[40rem] text-sm">
          <thead><tr className="border-b text-left">
            {fields.map(([field, label]) => <th key={field} scope="col" className="p-2">{label}</th>)}
            <th scope="col" className="p-2">操作</th>
          </tr></thead>
          <tbody>{rows.map((row, index) => <tr key={row.id} className="border-b">
            {fields.map(([field, label]) => <td key={field} className="p-2">
              <input aria-label={`第 ${index + 1} 筆${label}`} value={row[field]}
                onChange={event => editRow(row.id, field, event.target.value)}
                required={field !== 'area' && field !== 'place'}
                placeholder={field === 'start' || field === 'end' ? '10:05' : undefined}
                className={`rounded-md border px-2 py-1.5 ${field === 'place' ? 'w-full min-w-48' : 'w-24'}`} />
            </td>)}
            <td className="p-2"><button type="button" aria-label={`移除第 ${index + 1} 筆`}
              className="craft-ghost whitespace-nowrap"
              onClick={() => { setRows(current => current.filter(item => item.id !== row.id)); setMessage(''); }}>移除</button></td>
          </tr>)}</tbody>
        </table>
      </div>
      <div className="mt-4 flex flex-wrap items-center gap-3">
        <button type="button" className="craft-ghost" onClick={() => {
          const id = nextId.current++;
          setRows(current => [...current, { id, team: '', area: '', start: '', end: '', place: '' }]);
          setMessage('');
        }}>新增時段</button>
        <button type="submit" className="craft-primary">{saving ? '儲存中…' : '儲存時間表'}</button>
        {message && <span role="status" className="text-sm">{message}</span>}
      </div>
    </fieldset>
  </form>;
}
