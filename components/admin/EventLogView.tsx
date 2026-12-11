'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useParams, useSearchParams } from 'next/navigation';
import { ArrowLeft, ExternalLink, Loader2, RefreshCw, Search } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Card, CardContent } from '@/components/ui/card';
import { SiteFooter } from '@/components/SiteFooter';
import { useActivityInfo } from '@/components/useActivityWording';
import { ActivityClosed } from '@/components/ActivityClosed';

type LogRow = {
  row: number;
  time: string;
  operator: string;
  action: string;
  identifier: string;
  name: string;
  result: string;
  note: string;
};

const PAGE_SIZE = 50;
const REFRESH_COOLDOWN_MS = 10_000;

/** 後台「操作日誌」頁：admin（同工）與 kids-admin（兒童）共用 */
export function EventLogView({ variant }: { variant: '同工' | '兒童' }) {
  const params = useParams();
  const eventId = String(params.eventId || '');
  const searchParams = useSearchParams();
  const configId = searchParams.get('configId') || '';
  const sheetId = searchParams.get('sheet') || '';
  const { name: activityName, archived } = useActivityInfo(variant);

  const [rows, setRows] = useState<LogRow[]>([]);
  const [total, setTotal] = useState(0);
  const [fetchedAt, setFetchedAt] = useState<number | null>(null);
  const [logSheetUrl, setLogSheetUrl] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<{ message: string; status: number } | null>(null);
  const [cooldownUntil, setCooldownUntil] = useState(0);
  const [now, setNow] = useState(Date.now());
  const [query, setQuery] = useState('');
  const [actionFilter, setActionFilter] = useState('');
  const [resultFilter, setResultFilter] = useState<'' | 'SUCCESS' | 'FAILED'>('');
  const [page, setPage] = useState(1);

  const adminBase = variant === '兒童' ? `/kids-admin/${encodeURIComponent(eventId)}` : `/admin/${encodeURIComponent(eventId)}`;
  const backHref = `${adminBase}${searchParams.toString() ? `?${searchParams.toString()}` : ''}`;

  const load = useCallback(async (refresh: boolean) => {
    setLoading(true);
    setError(null);
    try {
      const search = new URLSearchParams({ eventId });
      if (configId) search.set('configId', configId);
      if (sheetId) search.set('sheetId', sheetId);
      if (refresh) search.set('refresh', '1');
      const response = await fetch(`/api/admin/event-logs?${search}`, { cache: 'no-store' });
      const data = await response.json().catch(() => ({}));
      if (!response.ok || !data.success) {
        setError({ message: data.message || '無法讀取操作日誌', status: response.status });
        return;
      }
      setRows(data.data.rows || []);
      setTotal(data.data.total || 0);
      setFetchedAt(data.data.fetchedAt || Date.now());
      setLogSheetUrl(data.data.logSheetUrl || null);
    } catch {
      setError({ message: '網路連線失敗，請稍後再試', status: 0 });
    } finally {
      setLoading(false);
      setCooldownUntil(Date.now() + REFRESH_COOLDOWN_MS);
    }
  }, [eventId, configId, sheetId]);

  useEffect(() => {
    if (eventId) void load(false);
  }, [eventId, load]);

  // 只用來更新「重新整理」冷卻倒數，不會呼叫 API
  useEffect(() => {
    if (cooldownUntil <= Date.now()) return;
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [cooldownUntil]);

  const actions = useMemo(() => Array.from(new Set(rows.map((row) => row.action).filter(Boolean))).sort(), [rows]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return rows.filter((row) => {
      if (actionFilter && row.action !== actionFilter) return false;
      if (resultFilter && row.result !== resultFilter) return false;
      if (!q) return true;
      return [row.time, row.operator, row.action, row.identifier, row.name, row.note].some((value) => value.toLowerCase().includes(q));
    });
  }, [rows, query, actionFilter, resultFilter]);

  useEffect(() => setPage(1), [query, actionFilter, resultFilter]);

  const pageCount = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const currentPage = Math.min(page, pageCount);
  const visible = filtered.slice((currentPage - 1) * PAGE_SIZE, currentPage * PAGE_SIZE);
  const cooldownLeft = Math.max(0, Math.ceil((cooldownUntil - now) / 1000));
  const failedCount = useMemo(() => rows.filter((row) => row.result === 'FAILED').length, [rows]);

  // 活動已封存：只顯示「此活動已關閉」，不顯示任何操作畫面
  if (archived) return <ActivityClosed name={activityName} />;
  return (
    <div className="min-h-screen craft-field p-4 md:p-8 flex flex-col">
      <div className="max-w-7xl mx-auto w-full space-y-6 flex-1">
        <div className="flex flex-col md:flex-row md:items-end md:justify-between gap-4">
          <div>
            <Link href={backHref} className="mb-3 inline-flex items-center gap-2 rounded-full border border-slate-300 bg-white/70 px-4 py-2 text-sm text-slate-700 transition-colors hover:bg-white">
              <ArrowLeft className="h-4 w-4" />
              返回管理後台
            </Link>
            {activityName && <p className="mb-1 text-sm font-semibold text-slate-700">{activityName}</p>}
            <h1 className="text-3xl font-bold text-slate-900">操作日誌</h1>
            <p className="text-slate-600 mt-1">活動 ID: {eventId}</p>
            {fetchedAt && (
              <p className="text-xs text-slate-500 mt-2">
                更新時間：{new Date(fetchedAt).toLocaleTimeString('zh-TW', { hour12: false })}
                {total > rows.length ? `（共 ${total} 筆，僅顯示最新 ${rows.length} 筆）` : `（共 ${total} 筆）`}
              </p>
            )}
          </div>
          <div className="flex flex-wrap gap-2 justify-end">
            {logSheetUrl && (
              <a href={logSheetUrl} target="_blank" rel="noopener noreferrer">
                <Button variant="outline" className="whitespace-nowrap">
                  <ExternalLink className="w-4 h-4 mr-2" />
                  日誌試算表
                </Button>
              </a>
            )}
            <Button variant="outline" onClick={() => void load(true)} disabled={loading || cooldownLeft > 0}>
              <RefreshCw className={`w-4 h-4 mr-2 ${loading ? 'animate-spin' : ''}`} />
              {cooldownLeft > 0 && !loading ? `重新整理（${cooldownLeft}）` : '重新整理'}
            </Button>
          </div>
        </div>

        {error ? (
          <Card>
            <CardContent className="py-10 text-center space-y-4">
              <p className="text-slate-700">{error.message}</p>
              {error.status === 401 ? (
                <Link href={backHref}><Button>回後台登入</Button></Link>
              ) : (
                <Button variant="outline" onClick={() => void load(true)} disabled={loading || cooldownLeft > 0}>
                  {cooldownLeft > 0 ? `再試一次（${cooldownLeft}）` : '再試一次'}
                </Button>
              )}
            </CardContent>
          </Card>
        ) : (
          <Card>
            <CardContent className="pt-6 space-y-4">
              <div className="flex flex-col md:flex-row gap-3">
                <div className="relative flex-1">
                  <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                  <Input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="搜尋姓名、序號、操作人員、備註…" className="pl-9" />
                </div>
                <select value={actionFilter} onChange={(e) => setActionFilter(e.target.value)} className="h-10 rounded-md border border-input bg-background px-3 text-sm">
                  <option value="">全部動作</option>
                  {actions.map((action) => <option key={action} value={action}>{action}</option>)}
                </select>
                <select value={resultFilter} onChange={(e) => setResultFilter(e.target.value as '' | 'SUCCESS' | 'FAILED')} className="h-10 rounded-md border border-input bg-background px-3 text-sm">
                  <option value="">全部結果</option>
                  <option value="SUCCESS">成功</option>
                  <option value="FAILED">失敗{failedCount ? `（${failedCount}）` : ''}</option>
                </select>
              </div>

              {loading && rows.length === 0 ? (
                <div className="py-12 flex justify-center text-slate-500"><Loader2 className="w-6 h-6 animate-spin" /></div>
              ) : filtered.length === 0 ? (
                <p className="py-12 text-center text-slate-500">{rows.length === 0 ? '目前還沒有任何操作紀錄' : '沒有符合條件的紀錄'}</p>
              ) : (
                <>
                  {/* 桌機：表格 */}
                  <div className="hidden md:block overflow-x-auto">
                    <table className="w-full text-sm">
                      <thead>
                        <tr className="border-b text-left text-slate-500">
                          <th className="py-2 pr-3 font-medium whitespace-nowrap">時間</th>
                          <th className="py-2 pr-3 font-medium whitespace-nowrap">操作人員</th>
                          <th className="py-2 pr-3 font-medium whitespace-nowrap">動作</th>
                          <th className="py-2 pr-3 font-medium whitespace-nowrap">序號</th>
                          <th className="py-2 pr-3 font-medium whitespace-nowrap">姓名</th>
                          <th className="py-2 pr-3 font-medium whitespace-nowrap">結果</th>
                          <th className="py-2 font-medium">備註</th>
                        </tr>
                      </thead>
                      <tbody>
                        {visible.map((row) => (
                          <tr key={row.row} className="border-b last:border-0 align-top">
                            <td className="py-2 pr-3 whitespace-nowrap text-slate-600">{row.time}</td>
                            <td className="py-2 pr-3 whitespace-nowrap">{row.operator || '-'}</td>
                            <td className="py-2 pr-3 whitespace-nowrap">{row.action}</td>
                            <td className="py-2 pr-3 whitespace-nowrap">{row.identifier || '-'}</td>
                            <td className="py-2 pr-3 whitespace-nowrap">{row.name || '-'}</td>
                            <td className="py-2 pr-3 whitespace-nowrap"><ResultBadge result={row.result} /></td>
                            <td className="py-2 text-slate-600 break-all">{row.note || '-'}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                  {/* 手機：卡片 */}
                  <div className="md:hidden space-y-2">
                    {visible.map((row) => (
                      <div key={row.row} className="rounded-lg border bg-white/80 p-3 text-sm space-y-1">
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-medium">{row.action}</span>
                          <ResultBadge result={row.result} />
                        </div>
                        <div className="text-slate-600">{row.time}{row.operator ? `・${row.operator}` : ''}</div>
                        {(row.identifier || row.name) && <div>{[row.identifier, row.name].filter(Boolean).join('　')}</div>}
                        {row.note && <div className="text-slate-500 break-all">{row.note}</div>}
                      </div>
                    ))}
                  </div>
                  {pageCount > 1 && (
                    <div className="flex items-center justify-between pt-2 text-sm text-slate-600">
                      <span>第 {currentPage} / {pageCount} 頁（{filtered.length} 筆）</span>
                      <div className="flex gap-2">
                        <Button variant="outline" size="sm" disabled={currentPage <= 1} onClick={() => setPage(currentPage - 1)}>上一頁</Button>
                        <Button variant="outline" size="sm" disabled={currentPage >= pageCount} onClick={() => setPage(currentPage + 1)}>下一頁</Button>
                      </div>
                    </div>
                  )}
                </>
              )}
            </CardContent>
          </Card>
        )}
      </div>
      <SiteFooter />
    </div>
  );
}

function ResultBadge({ result }: { result: string }) {
  if (result === 'SUCCESS') return <span className="rounded-full bg-green-100 px-2 py-0.5 text-xs text-green-700">成功</span>;
  if (result === 'FAILED') return <span className="rounded-full bg-red-100 px-2 py-0.5 text-xs text-red-700">失敗</span>;
  return <span className="text-xs text-slate-500">{result || '-'}</span>;
}
