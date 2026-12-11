'use client';

import { Search, X } from 'lucide-react';
import { Input } from '@/components/ui/input';

interface AdminSearchBoxProps {
  value: string;
  onChange: (value: string) => void;
  placeholder: string;
  matchCount?: number;
}

// 後台名單即時搜尋框：輸入即過濾已載入的名單，不會額外讀取試算表。
export function AdminSearchBox({ value, onChange, placeholder, matchCount }: AdminSearchBoxProps) {
  const hasQuery = value.trim().length > 0;
  return (
    <div className="flex flex-col sm:flex-row sm:items-center gap-2">
      <div className="relative flex-1">
        <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
        <Input
          type="search"
          aria-label="搜尋名單"
          placeholder={placeholder}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Escape') onChange('');
          }}
          className="pl-9 pr-9"
        />
        {hasQuery && (
          <button
            type="button"
            aria-label="清除搜尋"
            onClick={() => onChange('')}
            className="absolute right-2 top-1/2 -translate-y-1/2 rounded p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-600"
          >
            <X className="h-4 w-4" />
          </button>
        )}
      </div>
      {hasQuery && typeof matchCount === 'number' && (
        <span className="text-xs text-slate-500 whitespace-nowrap">符合 {matchCount} 筆</span>
      )}
    </div>
  );
}
