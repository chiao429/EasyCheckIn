'use client';

import { useRef, useState } from 'react';
import { Loader2 } from 'lucide-react';
import { Button } from '@/components/ui/button';

type Props = { eventId: string; configId?: string; version: '同工' | '兒童'; onCleared: () => void };

export function AttendeeImport({ eventId, configId, version, onCleared }: Props) {
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [clearing, setClearing] = useState(false);
  const [message, setMessage] = useState('');

  function downloadTemplate() {
    void fetch(`/api/admin/import-attendees?template=${encodeURIComponent(version)}&eventId=${encodeURIComponent(eventId)}&configId=${encodeURIComponent(configId || '')}`)
      .then(async (response) => {
        if (!response.ok) throw new Error('範本下載失敗');
        const url = URL.createObjectURL(await response.blob());
        const link = document.createElement('a');
        link.href = url;
        link.download = `${version}版名單匯入範本.xlsx`;
        link.click();
        URL.revokeObjectURL(url);
      })
      .catch((error) => setMessage(error instanceof Error ? error.message : '範本下載失敗'));
  }

  async function importFile(file?: File) {
    if (!file) return;
    if (!window.confirm('匯入會完整取代此活動名單的現有資料，包含簽到狀態與紀錄。確定繼續嗎？')) {
      if (input.current) input.current.value = '';
      return;
    }
    setBusy(true);
    setMessage('');
    try {
      const form = new FormData();
      form.set('file', file);
      form.set('eventId', eventId);
      form.set('version', version);
      if (configId) form.set('configId', configId);
      const response = await fetch('/api/admin/import-attendees', { method: 'POST', body: form });
      const result = await response.json();
      if (!response.ok || !result.success) throw new Error(result.message || '匯入失敗');
      setMessage(`成功匯入 ${result.importedCount} 筆${result.cancelledCount ? `（其中 ${result.cancelledCount} 筆已取消，標記為不會出席）` : ''}，重新整理頁面以載入名單。`);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : '匯入失敗');
    } finally {
      setBusy(false);
      if (input.current) input.current.value = '';
    }
  }

  async function clearAttendees() {
    if (!window.confirm('確定清空此活動的所有名單與簽到資料？表頭與操作日誌會保留。此操作無法復原。')) return;
    setClearing(true);
    setMessage('');
    try {
      const form = new FormData();
      form.set('action', 'clear');
      form.set('eventId', eventId);
      form.set('version', version);
      if (configId) form.set('configId', configId);
      const response = await fetch('/api/admin/import-attendees', {
        method: 'POST', headers: { 'X-EasyCheckIn-Action': 'clear-attendees' }, body: form,
      });
      const result = await response.json();
      if (!response.ok || !result.success) throw new Error(result.message || '清空失敗');
      setMessage('已清空此活動的名單與簽到資料。');
      onCleared();
    } catch (error) {
      setMessage(error instanceof Error ? error.message : '清空失敗');
    } finally {
      setClearing(false);
    }
  }

  return (
    <div className="flex flex-wrap items-center gap-2">
      <Button type="button" variant="outline" onClick={downloadTemplate}>下載{version}版範本</Button>
      <Button type="button" variant="outline" disabled={busy || clearing} onClick={() => input.current?.click()}>
        {busy ? '匯入中…' : '匯入名單 XLSX'}
      </Button>
      <Button type="button" variant="outline" className="gap-2 border-red-200 text-red-700" disabled={busy || clearing} onClick={() => void clearAttendees()}>
        {clearing && <Loader2 aria-hidden="true" className="h-4 w-4 motion-safe:animate-spin" />}
        {clearing ? '正在清空…' : '清空所有資料'}
      </Button>
      <input ref={input} type="file" accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" className="hidden" onChange={(event) => void importFile(event.target.files?.[0])} />
      {message && <span role="status" className="text-sm text-muted-foreground">{message}</span>}
    </div>
  );
}
