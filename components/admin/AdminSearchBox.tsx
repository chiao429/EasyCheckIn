'use client';

import { Search, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';

interface AdminSearchBoxProps {
  value: string;
  onChange: (value: string) => void;
  placeholder: string;
  // 「清除」按鈕：清掉關鍵字並回到完整名單（例如同時把篩選切回「全部」）
  onClear?: () => void;
  // 有搜尋字或非「全部」篩選時才可按
  canClear?: boolean;
}

// 後台名單即時搜尋框：輸入即過濾已載入的名單，不會額外讀取試算表。
export function AdminSearchBox({ value, onChange, placeholder, onClear, canClear }: AdminSearchBoxProps) {
  const hasQuery = value.trim().length > 0;
  const clear = () => (onClear ? onClear() : onChange(''));
  const clearEnabled = canClear ?? hasQuery;
  return (
    <div className="flex items-center gap-2">
      <div className="relative flex-1">
        <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
        <Input
          type="text"
          inputMode="search"
          enterKeyHint="search"
          aria-label="搜尋名單"
          placeholder={placeholder}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Escape') clear();
          }}
          className="pl-9 pr-9"
        />
        {hasQuery && (
          <button
            type="button"
            aria-label="清除搜尋文字"
            onClick={() => onChange('')}
            className="absolute right-2 top-1/2 -translate-y-1/2 rounded p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-600"
          >
            <X className="h-4 w-4" />
          </button>
        )}
      </div>
      <Button type="button" variant="outline" onClick={clear} disabled={!clearEnabled} className="shrink-0">
        <X className="w-4 h-4 mr-1" />
        清除
      </Button>
    </div>
  );
}
