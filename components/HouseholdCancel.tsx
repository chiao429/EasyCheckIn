'use client';

import { useActivityWording } from '@/components/useActivityWording';

import { useState, type ReactNode } from 'react';
import { Loader2 } from 'lucide-react';
import { Button } from '@/components/ui/button';

interface HouseholdMember {
  rowIndex: number;
  序號: string;
  姓名: string;
  已到: string;
  到達時間: string;
  小隊: string;
}

export interface HouseholdCancelTarget {
  rowIndex?: number;
  序號: string;
  姓名: string;
}

/**
 * 兒童版取消報到：同一戶還有其他已報到的孩子時，先列出來讓同工勾選一起取消。
 * open() 回傳 true 表示已開啟勾選視窗（之後由視窗送出並呼叫 onDone）；
 * 回傳 false 表示沒有同戶已報到的孩子（或查詢失敗），頁面照原本單筆取消即可。
 */
export function useHouseholdCancel({
  configId,
  sheetId,
  eventId,
  operator,
}: {
  configId?: string;
  sheetId?: string | null;
  eventId: string;
  operator?: string;
}): {
  open: (kid: HouseholdCancelTarget, onDone: (message: string, success: boolean) => void | Promise<void>) => Promise<boolean>;
  dialog: ReactNode;
} {
  const wording = useActivityWording();
  const [state, setState] = useState<{
    members: HouseholdMember[];
    onDone: (message: string, success: boolean) => void | Promise<void>;
  } | null>(null);
  const [picked, setPicked] = useState<Set<number>>(new Set());
  const [loading, setLoading] = useState(false);

  const open: ReturnType<typeof useHouseholdCancel>['open'] = async (kid, onDone) => {
    try {
      const res = await fetch('/api/kids/manager/cancel-checkin/household', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          configId,
          sheetId,
          eventId,
          rowIndex: kid.rowIndex,
          identifier: kid.序號 || kid.姓名,
          attendeeName: kid.姓名,
        }),
      });
      const data = await res.json();
      if (!data.success) return false;
      const main = data.data.main as HouseholdMember;
      const others = data.data.others as HouseholdMember[];
      if (main.已到 !== 'TRUE' || !others.some((m) => m.已到 === 'TRUE')) return false;
      const members = [main, ...others].sort((a, b) => (Number(a.序號) || 0) - (Number(b.序號) || 0));
      // 預設只勾這位；同戶其他已報到的孩子列出來，需要一起取消再勾
      setPicked(new Set([main.rowIndex]));
      setState({ members, onDone });
      return true;
    } catch (error) {
      console.error('Kids household cancel lookup error:', error);
      return false;
    }
  };

  const confirm = async () => {
    if (!state) return;
    const targets = state.members
      .filter((m) => picked.has(m.rowIndex) && m.已到 === 'TRUE')
      .map((m) => ({ rowIndex: m.rowIndex, 姓名: m.姓名 }));
    if (targets.length === 0) return;
    setLoading(true);
    let message: string;
    let success = false;
    try {
      const res = await fetch('/api/kids/manager/cancel-checkin/batch', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ configId, sheetId, eventId, operator, targets }),
      });
      const data = await res.json();
      const names = ((data.data || []) as { 姓名: string }[]).map((c) => c.姓名).join('、');
      const skippedText = ((data.skipped || []) as { 姓名: string; reason: string }[])
        .map((x) => `${x.姓名}：${x.reason}`)
        .join('；');
      success = !!data.success;
      message = data.success
        ? wording(`✅ 已取消報到：${names}，狀態恢復為未報到`) + (skippedText ? `；${skippedText}` : '')
        : wording(`❌ 取消報到失敗：${data.message || '請稍等 10 秒後再重試'}`);
    } catch (error) {
      console.error('Kids household cancel error:', error);
      message = wording('❌ 取消報到時發生錯誤');
    }
    const { onDone } = state;
    setState(null);
    setLoading(false);
    await onDone(message, success);
  };

  const dialog = state ? (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="household-cancel-title"
    >
      <div className="max-h-[90vh] w-full max-w-sm overflow-y-auto rounded-2xl bg-white p-6 shadow-2xl">
        <p id="household-cancel-title" className="text-xl font-bold text-gray-900">
          {wording('取消報到')}
        </p>
        <p className="mt-1 text-sm text-gray-600">
          {wording('同一戶還有其他已報到的孩子，要一起取消請勾選。')}
        </p>
        <ul className="mt-4 space-y-2">
          {state.members.map((m) => {
            const arrived = m.已到 === 'TRUE';
            return (
              <li key={m.rowIndex}>
                <label
                  className={`flex items-center gap-3 rounded-lg border p-3 ${
                    arrived ? 'border-gray-300' : 'border-gray-200 bg-gray-50 text-gray-400'
                  }`}
                >
                  <input
                    type="checkbox"
                    className="h-5 w-5"
                    disabled={!arrived || loading}
                    checked={arrived && picked.has(m.rowIndex)}
                    onChange={(e) => {
                      const next = new Set(picked);
                      if (e.target.checked) next.add(m.rowIndex);
                      else next.delete(m.rowIndex);
                      setPicked(next);
                    }}
                  />
                  <span className="flex-1">
                    <span className="block text-lg font-medium">{m.姓名}</span>
                    <span className="block text-xs text-gray-500">
                      {[m.序號 ? `#${m.序號}` : '', m.小隊 ? `小隊 ${m.小隊}` : ''].filter(Boolean).join('・')}
                    </span>
                  </span>
                  <span className="text-right text-sm">
                    {arrived
                      ? wording(`已報到 ${m.到達時間}`)
                      : m.已到 === 'CANCELLED'
                        ? wording('不會出席')
                        : wording('未報到')}
                  </span>
                </label>
              </li>
            );
          })}
        </ul>
        <Button
          className="mt-5 h-12 w-full text-lg"
          variant="destructive"
          disabled={loading || picked.size === 0}
          onClick={confirm}
        >
          {loading ? (
            <>
              <Loader2 className="mr-2 h-5 w-5 animate-spin" />
              處理中...
            </>
          ) : (
            wording(`確認取消報到（${picked.size} 位）`)
          )}
        </Button>
        <Button variant="ghost" className="mt-2 w-full" disabled={loading} onClick={() => setState(null)}>
          返回
        </Button>
      </div>
    </div>
  ) : null;

  return { open, dialog };
}
