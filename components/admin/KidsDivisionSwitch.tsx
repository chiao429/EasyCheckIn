'use client';

import { useEffect, useState } from 'react';
import { Loader2 } from 'lucide-react';

type Props = { eventId: string; configId?: string; sheetId?: string | null; onChanged?: () => void };

/**
 * 兒童後台：國小與幼兒園點名一起或分開。
 * 開（預設）：同一家庭的國小、幼兒園孩子算同一戶，可一起報到、一起取消、只聯繫一次。
 * 關：國小與幼兒園各自分開，幼兒園孩子只和幼兒園的手足同戶。
 */
export function KidsDivisionSwitch({ eventId, configId, sheetId, onChanged }: Props) {
  const [together, setTogether] = useState<boolean | null>(null);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState('');

  const query = `eventId=${encodeURIComponent(eventId)}&sheetId=${encodeURIComponent(sheetId || '')}${configId ? `&configId=${encodeURIComponent(configId)}` : ''}`;

  useEffect(() => {
    let cancelled = false;
    fetch(`/api/admin/kids-settings?${query}`, { cache: 'no-store' })
      .then((res) => res.json())
      .then((data) => {
        if (cancelled) return;
        if (data.success) setTogether(!data.data.splitDivisions);
        else setMessage(data.message || '讀取設定失敗');
      })
      .catch(() => !cancelled && setMessage('讀取設定失敗'));
    return () => {
      cancelled = true;
    };
  }, [query]);

  async function toggle() {
    if (together === null || saving) return;
    const next = !together;
    setSaving(true);
    setMessage('');
    try {
      const res = await fetch('/api/admin/kids-settings', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ eventId, configId, sheetId, splitDivisions: !next }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.success) {
        setMessage(data.message || '儲存設定失敗');
        return;
      }
      setTogether(next);
      setMessage('已儲存，其他裝置約 30 秒內生效');
      onChanged?.();
    } catch {
      setMessage('儲存設定失敗');
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="flex flex-wrap items-center gap-3 rounded-lg border border-slate-200 bg-white px-4 py-3">
      <button
        type="button"
        role="switch"
        aria-checked={together === true}
        aria-label="國小與幼兒園同一家庭一起點名"
        disabled={together === null || saving}
        onClick={() => void toggle()}
        className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-400 focus-visible:ring-offset-2 disabled:opacity-50 ${
          together ? 'bg-emerald-500' : 'bg-slate-300'
        }`}
      >
        <span
          className={`inline-block h-5 w-5 transform rounded-full bg-white shadow transition-transform ${
            together ? 'translate-x-5' : 'translate-x-0.5'
          }`}
        />
      </button>
      <div className="min-w-0">
        <p className="text-sm font-medium text-slate-900">
          國小與幼兒園：{together === null ? '讀取中…' : together ? '同一家庭一起點名' : '分開點名'}
          {saving && <Loader2 aria-hidden="true" className="ml-2 inline h-4 w-4 motion-safe:animate-spin" />}
        </p>
        <p className="text-xs text-slate-500">
          開啟時，同一家庭的國小與幼兒園孩子可一起報到、一起取消，待聯繫只列一次；關閉後國小與幼兒園各自分開。
        </p>
        {message && <p className="text-xs text-slate-600 mt-1">{message}</p>}
      </div>
    </div>
  );
}
