'use client';

import { useActivityInfo } from '@/components/useActivityWording';
import { ActivityClosed } from '@/components/ActivityClosed';
import { householdContactCovers } from '@/lib/kids-household';

import { useEffect, useState } from 'react';
import { useParams, useSearchParams } from 'next/navigation';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { SiteFooter } from '@/components/SiteFooter';
import { Users, UserCheck, UserX, Ban, RefreshCw } from 'lucide-react';

interface DetailField {
  標題: string;
  值: string;
}

interface Attendee {
  序號: string;
  姓名: string;
  到達時間: string;
  已到: string;
  需要聯繫?: string;
  詳細欄位?: DetailField[];
  戶號?: string;
  年級?: string;
}

const LIST_MODES = ['all', 'checked', 'cancelled', 'unchecked', 'contacted', 'toContact'] as const;
type ListMode = (typeof LIST_MODES)[number];

export default function KidsDashboardPage() {
  const { wording, name: activityName, archived } = useActivityInfo();
  const params = useParams();
  const eventId = params.eventId as string;
  const searchParams = useSearchParams();
  const configId = searchParams.get('configId') || undefined;
  const sheetFromQuery = searchParams.get('sheet');

  const [attendees, setAttendees] = useState<Attendee[]>([]);
  const [loading, setLoading] = useState(false);
  const [lastUpdated, setLastUpdated] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  // contacted / toContact：聯繫狀態卡點選後，只列未報到中的已聯繫 / 待聯繫
  const [listMode, setListMode] = useState<ListMode>('checked');
  const [showDetails, setShowDetails] = useState(false);
  const [showUsageGuide, setShowUsageGuide] = useState(false);
  const [hydrated, setHydrated] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [showContactedInUnchecked, setShowContactedInUnchecked] = useState(true);
  const [currentPage, setCurrentPage] = useState(1);
  const [pageSize, setPageSize] = useState<number>(5);
  const [selectedSquad, setSelectedSquad] = useState<string>('all');
  // 追蹤展開詳細資料的項目（使用序號+姓名作為唯一識別）
  const [expandedItem, setExpandedItem] = useState<string | null>(null);

  const effectiveSheetId = sheetFromQuery || process.env.GOOGLE_SHEET_ID || eventId;

  const fetchData = async () => {
    if (!effectiveSheetId) {
      setError('缺少 sheetId，請確認網址有帶 ?sheet= 參數');
      return;
    }

    setLoading(true);
    setError(null);

    try {
      const response = await fetch(
        `/api/kids/attendees?sheetId=${encodeURIComponent(effectiveSheetId)}&filter=all&eventId=${encodeURIComponent(eventId)}${configId ? '&configId=' + encodeURIComponent(configId) : ''}`
      );
      const data = await response.json();

      if (data.success) {
        setAttendees(data.data || []);
        setLastUpdated(
          new Date().toLocaleTimeString('zh-TW', {
            hour12: false,
            hour: '2-digit',
            minute: '2-digit',
            second: '2-digit',
          })
        );
      } else {
        setError(data.message || '載入資料失敗');
      }
    } catch (err) {
      console.error('Kids dashboard fetch error:', err);
      setError('載入資料時發生錯誤，請稍後再試');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (typeof window === 'undefined') return;
    try {
      const listKey = `kids_dashboard_list_mode_${eventId}`;
      const storedMode = window.localStorage.getItem(listKey) as ListMode | null;
      if (storedMode && (LIST_MODES as readonly string[]).includes(storedMode)) {
        setListMode(storedMode);
      }

      const detailsKey = `kids_dashboard_show_details_${eventId}`;
      const storedDetails = window.localStorage.getItem(detailsKey);
      if (storedDetails === 'true') {
        setShowDetails(true);
      } else if (storedDetails === 'false') {
        setShowDetails(false);
      }

      setShowUsageGuide(window.localStorage.getItem(`kids_dashboard_usage_guide_${eventId}`) !== 'seen');

      const pageSizeKey = `kids_dashboard_page_size_${eventId}`;
      const storedPageSize = window.localStorage.getItem(pageSizeKey);
      if (storedPageSize !== null) {
        const parsed = Number(storedPageSize);
        if (!Number.isNaN(parsed) && parsed >= 0) {
          setPageSize(parsed);
        }
      }

      const squadKey = `kids_dashboard_selected_squad_${eventId}`;
      const storedSquad = window.localStorage.getItem(squadKey);
      if (storedSquad && storedSquad.trim().length > 0) {
        setSelectedSquad(storedSquad);
      }
    } catch {
      // ignore
    }

    setHydrated(true);
  }, [eventId]);

  useEffect(() => {
    fetchData();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [effectiveSheetId]);

  useEffect(() => {
    if (!hydrated) return;
    try {
      if (typeof window !== 'undefined') {
        const storageKey = `kids_dashboard_show_details_${eventId}`;
        window.localStorage.setItem(storageKey, showDetails ? 'true' : 'false');
      }
    } catch {
      // ignore
    }
  }, [showDetails, eventId, hydrated]);

  useEffect(() => {
    if (!hydrated) return;
    try {
      if (typeof window !== 'undefined') {
        const storageKey = `kids_dashboard_list_mode_${eventId}`;
        window.localStorage.setItem(storageKey, listMode);
      }
    } catch {
      // ignore
    }
  }, [listMode, eventId, hydrated]);

  useEffect(() => {
    if (!hydrated) return;
    try {
      if (typeof window !== 'undefined') {
        const storageKey = `kids_dashboard_page_size_${eventId}`;
        window.localStorage.setItem(storageKey, String(pageSize));
      }
    } catch {
      // ignore
    }
  }, [pageSize, eventId, hydrated]);

  useEffect(() => {
    if (!hydrated) return;
    try {
      if (typeof window !== 'undefined') {
        const storageKey = `kids_dashboard_selected_squad_${eventId}`;
        window.localStorage.setItem(storageKey, selectedSquad);
      }
    } catch {
      // ignore
    }
  }, [selectedSquad, eventId, hydrated]);

  const getSquadValue = (a: Attendee) => {
    const fields = a.詳細欄位 || [];
    const byTitle = fields.find((f) => (f.標題 || '').toString().includes('小隊'));
    const raw = (byTitle?.值 ?? fields[0]?.值 ?? '').toString().trim();
    return raw;
  };

  const squadOptions = Array.from(
    new Set(
      attendees
        .map((a) => getSquadValue(a))
        .map((v) => v.trim())
        .filter((v) => v.length > 0)
    )
  ).sort((a, b) => a.localeCompare(b, 'zh-Hant'));

  const attendeesBySquad =
    selectedSquad === 'all'
      ? attendees
      : attendees.filter((a) => getSquadValue(a) === selectedSquad);

  const total = attendeesBySquad.length;
  const checked = attendeesBySquad.filter((a) => a.已到 === 'TRUE').length;
  const cancelled = attendeesBySquad.filter((a) => a.已到 === 'CANCELLED').length;
  const unchecked = total - checked - cancelled;
  const effectiveTotalForRate = total - cancelled;
  const rate = effectiveTotalForRate > 0 ? (checked / effectiveTotalForRate) * 100 : 0;

  const contacted = attendeesBySquad.filter(
    (a) => a.已到 !== 'TRUE' && a.已到 !== 'CANCELLED' && a.需要聯繫 === 'TRUE'
  ).length;
  const uncontacted = attendeesBySquad.filter(
    (a) => a.已到 !== 'TRUE' && a.已到 !== 'CANCELLED' && a.需要聯繫 !== 'TRUE'
  ).length;

  // 待聯繫同戶只需聯絡一次：由年級最高的孩子代表，其他手足收起來。
  // 用全部名單計算（手足可能在不同小隊），再依目前選的小隊篩選。
  const householdCovers = householdContactCovers(
    attendees.filter((a) => a.已到 !== 'TRUE' && a.已到 !== 'CANCELLED' && a.需要聯繫 !== 'TRUE')
  );
  const coveredSiblingsOf = new Map<Attendee, Attendee[]>();
  householdCovers.forEach((rep, kid) => coveredSiblingsOf.set(rep, [...(coveredSiblingsOf.get(rep) ?? []), kid]));

  const checkedList = attendeesBySquad.filter((a) => a.已到 === 'TRUE');
  const cancelledList = attendeesBySquad.filter((a) => a.已到 === 'CANCELLED');
  const uncheckedList = attendeesBySquad.filter((a) => a.已到 !== 'TRUE' && a.已到 !== 'CANCELLED');
  const contactedList = uncheckedList.filter((a) => a.需要聯繫 === 'TRUE');
  const toContactList = uncheckedList.filter((a) => a.需要聯繫 !== 'TRUE' && !householdCovers.has(a));

  const getDetailList = () => {
    switch (listMode) {
      case 'all':
        return attendeesBySquad;
      case 'checked':
        return checkedList;
      case 'cancelled':
        return cancelledList;
      case 'contacted':
        return contactedList;
      case 'toContact':
        return toContactList;
      case 'unchecked':
      default:
        return uncheckedList;
    }
  };

  const rawDetailList = getDetailList();
  let detailList = rawDetailList;

  if (listMode === 'unchecked' && showContactedInUnchecked) {
    detailList = detailList.filter((a) => a.需要聯繫 !== 'TRUE');
  }

  detailList =
    searchQuery.trim().length === 0
      ? detailList
      : detailList.filter((a) =>
          a.姓名.toLowerCase().includes(searchQuery.trim().toLowerCase())
        );

  const effectivePageSize = pageSize === 0 ? detailList.length : pageSize;
  const totalPages = Math.max(1, Math.ceil(detailList.length / Math.max(effectivePageSize, 1)));
  const safePage = Math.min(currentPage, totalPages);
  const startIndex = (safePage - 1) * effectivePageSize;
  const pagedList = detailList.slice(startIndex, startIndex + effectivePageSize);

  const handleChangeListMode = (mode: ListMode) => {
    dismissUsageGuide();
    setListMode(mode);
    setCurrentPage(1);
  };

  const dismissUsageGuide = () => {
    setShowUsageGuide(false);
    try {
      window.localStorage.setItem(`kids_dashboard_usage_guide_${eventId}`, 'seen');
    } catch {
      // ignore
    }
  };

  const handleStatCardClick = (mode: ListMode) => {
    if (showDetails && listMode === mode) {
      dismissUsageGuide();
      setShowDetails(false);
      return;
    }
    handleChangeListMode(mode);
    setShowDetails(true);
  };

  // 活動已封存：只顯示「此活動已關閉」，不顯示任何操作畫面
  if (archived) return <ActivityClosed name={activityName} />;
  if (!hydrated) {
    return null;
  }

  return (
    <div className="min-h-screen craft-field dashboard-dark p-4 md:p-8 flex flex-col">
      <div className="max-w-6xl mx-auto space-y-6 flex-1">
        <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-4">
          <div>
            <h1 className="text-2xl md:text-3xl font-bold tracking-tight text-stone-950">
              {wording("\n              兒童出席狀況儀表板\n            ")}
              {activityName && <span className="ml-2">{activityName}</span>}
            </h1>
            <p className="text-sm text-stone-700 mt-1">{wording("即時觀看兒童出席狀況")}</p>
          </div>
          <div className="flex flex-col items-end gap-2">
            <div className="flex items-center gap-2">
              <div className="flex items-center gap-2">
                <span className="text-[11px] text-stone-700">小隊</span>
                <select
                  value={selectedSquad}
                  onChange={(e) => {
                    setSelectedSquad(e.target.value);
                    setCurrentPage(1);
                    setExpandedItem(null);
                  }}
                  className="h-8 rounded-md border border-stone-300 bg-stone-50 px-2 text-[12px] text-stone-950 focus:outline-none focus:ring-2 focus:ring-emerald-500"
                >
                  <option value="all">全部</option>
                  {squadOptions.map((s) => (
                    <option key={s} value={s}>
                      {s}
                    </option>
                  ))}
                </select>
              </div>
              <Button
                variant="outline"
                size="sm"
                onClick={fetchData}
                disabled={loading}
                className="border-stone-300 text-stone-800 bg-stone-50 hover:bg-stone-100"
              >
                <RefreshCw className={`w-4 h-4 mr-2 ${loading ? 'animate-spin' : ''}`} />
                重新整理
              </Button>
            </div>
            <p className="text-[11px] text-stone-600">
              最後更新時間：{lastUpdated || '尚未載入'}
            </p>
          </div>
        </div>

        {error && (
          <div className="rounded-md border border-red-200 bg-red-50 px-4 py-2 text-sm text-red-700">
            {error}
          </div>
        )}

        {/* KPI Cards */}
        {showUsageGuide && <div className="flex items-center justify-between gap-3 rounded-lg border border-emerald-700 bg-emerald-950/60 px-4 py-3 text-sm text-emerald-100">
          <p>點擊統計卡查看對應名單，再點同一張卡片收合。</p>
          <Button type="button" variant="ghost" size="sm" className="shrink-0 text-emerald-100 hover:bg-emerald-900" onClick={dismissUsageGuide}>知道了</Button>
        </div>}
        <div className="grid grid-cols-2 md:grid-cols-5 gap-4">
          <Card
            data-list-mode="all"
            className={`dashboard-list-trigger bg-stone-100 border-stone-300 transition-all cursor-pointer hover:shadow-md ${
              showDetails && listMode === 'all'
                ? 'ring-4 ring-slate-200 ring-offset-2 ring-offset-slate-900 shadow-xl scale-[1.05] -translate-y-1'
                : 'shadow-sm'
            }`}
            onClick={() => handleStatCardClick('all')}
          >
            <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
              <div className="flex flex-col gap-1">
                <div className="text-xs text-stone-600">總人數：{total}</div>
                <CardTitle className="text-base md:text-lg font-medium text-white">
                  {wording("\n                  兒童應出席人數\n                ")}</CardTitle>
              </div>
              <Users className="h-4 w-4 text-stone-700" />
            </CardHeader>
            <CardContent>
              <div className="text-5xl md:text-6xl font-extrabold text-stone-950 text-right leading-tight">
                {effectiveTotalForRate}
              </div>
              <p className="text-xs text-stone-700 mt-1">{wording("點擊查看兒童名單（不含不會出席）")}</p>
            </CardContent>
          </Card>

          <Card
            data-list-mode="checked"
            className={`dashboard-list-trigger bg-emerald-600 cursor-pointer transition-all hover:shadow-md ${
              showDetails && listMode === 'checked'
                ? 'ring-4 ring-emerald-300 ring-offset-2 ring-offset-slate-900 shadow-xl scale-[1.05] -translate-y-1'
                : 'shadow-sm'
            }`}
            onClick={() => handleStatCardClick('checked')}
          >
            <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
              <CardTitle className="text-base md:text-lg font-medium text-white">{wording("已報到")}</CardTitle>
              <UserCheck className="h-4 w-4 text-emerald-200" />
            </CardHeader>
            <CardContent>
              <div className="text-5xl md:text-6xl font-extrabold text-emerald-100 text-right leading-tight">
                {checked}
              </div>
              <p className="text-xs text-emerald-100 mt-1">{wording("點擊查看已報到兒童")}</p>
            </CardContent>
          </Card>

          <Card
            data-list-mode="unchecked"
            className={`dashboard-list-trigger bg-red-600 cursor-pointer transition-all hover:shadow-md ${
              showDetails && listMode === 'unchecked'
                ? 'ring-4 ring-red-300 ring-offset-2 ring-offset-slate-900 shadow-xl scale-[1.05] -translate-y-1'
                : 'shadow-sm'
            }`}
            onClick={() => handleStatCardClick('unchecked')}
          >
            <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
              <CardTitle className="text-base md:text-lg font-medium text-white">{wording("尚未簽到")}</CardTitle>
              <UserX className="h-4 w-4 text-red-200" />
            </CardHeader>
            <CardContent>
              <div className="text-5xl md:text-6xl font-extrabold text-red-100 text-right leading-tight">
                {unchecked}
              </div>
              <p className="text-xs text-red-100 mt-1">{wording("點擊查看尚未報到兒童")}</p>
            </CardContent>
          </Card>

          <Card
            data-list-mode="cancelled"
            className={`dashboard-list-trigger bg-amber-600 cursor-pointer transition-all hover:shadow-md ${
              showDetails && listMode === 'cancelled'
                ? 'ring-4 ring-amber-300 ring-offset-2 ring-offset-slate-900 shadow-xl scale-[1.05] -translate-y-1'
                : 'shadow-sm'
            }`}
            onClick={() => handleStatCardClick('cancelled')}
          >
            <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
              <CardTitle className="text-base md:text-lg font-medium text-white">{wording("不會出席")}</CardTitle>
              <Ban className="h-4 w-4 text-amber-200" />
            </CardHeader>
            <CardContent>
              <div className="text-5xl md:text-6xl font-extrabold text-amber-100 text-right leading-tight">
                {cancelled}
              </div>
              <p className="text-xs text-amber-100 mt-1">{wording("點擊查看不會出席兒童")}</p>
            </CardContent>
          </Card>

          <Card className="cursor-default transition-shadow hover:shadow-md bg-white/80 border border-stone-200">
            <CardHeader className="space-y-1 pb-2">
              <CardTitle className="text-sm font-medium text-white">{wording("聯繫狀態（未報到）")}</CardTitle>
              <p className="text-[11px] text-stone-600">{wording("只統計尚未報到、未標記不會出席的名單")}</p>
            </CardHeader>
            <CardContent>
              <div className="flex flex-col gap-1 text-sm">
                {(
                  [
                    { mode: 'contacted', label: '已聯繫', value: contacted, color: 'text-emerald-300', ring: 'ring-emerald-400' },
                    { mode: 'toContact', label: '待聯繫', value: `${toContactList.length}/${uncontacted}`, color: 'text-amber-300', ring: 'ring-amber-400' },
                  ] as const
                ).map((item) => (
                  <button
                    key={item.mode}
                    type="button"
                    title={`在下方列出${item.label}的兒童`}
                    onClick={() => {
                      // 名單區塊關閉時一併打開
                      if (!showDetails) setShowDetails(true);
                      handleChangeListMode(item.mode);
                    }}
                    className={`flex items-baseline justify-between rounded-md px-2 py-1 -mx-2 text-left transition cursor-pointer hover:bg-stone-50
                      ${showDetails && listMode === item.mode ? `bg-stone-50 ring-2 ${item.ring}` : ''}`}
                  >
                    <span className="text-stone-700">
                      {item.label}
                      {item.mode === 'toContact' && (
                        <span className="ml-1 text-[11px] text-stone-500">（實際需聯絡/總人數）</span>
                      )}
                    </span>
                    <span className={`text-lg font-semibold ${item.color}`}>{item.value}</span>
                  </button>
                ))}
              </div>
            </CardContent>
          </Card>
        </div>

        {showDetails && (
          <Card
            className={`cursor-default transition-shadow hover:shadow-md bg-white/80 border border-stone-200
              ${listMode === 'checked' && 'border-emerald-700 bg-emerald-950/60'}
              ${listMode === 'unchecked' && 'border-red-700 bg-red-950/60'}
              ${listMode === 'cancelled' && 'border-amber-700 bg-amber-950/60'}
              ${listMode === 'contacted' && 'border-emerald-700 bg-white/80'}
              ${listMode === 'toContact' && 'border-amber-600 bg-white/80'}`}
          >
            <CardHeader>
              <CardTitle
                className={`text-base md:text-lg font-semibold 
                  ${listMode === 'all' && 'text-stone-950'}
                  ${listMode === 'checked' && 'text-emerald-200'}
                  ${listMode === 'unchecked' && 'text-red-200'}
                  ${listMode === 'cancelled' && 'text-amber-200'}
                  ${listMode === 'contacted' && 'text-emerald-200'}
                  ${listMode === 'toContact' && 'text-amber-200'}`}
              >
                {listMode === 'all' && '全部兒童名單'}
                {listMode === 'checked' && wording('已報到兒童名單')}
                {listMode === 'unchecked' && wording('尚未報到兒童名單')}
                {listMode === 'cancelled' && wording('不會出席兒童名單')}
                {listMode === 'contacted' && wording('已聯繫（尚未報到）兒童名單')}
                {listMode === 'toContact' && wording('待聯繫（尚未報到）兒童名單')}
                {listMode === 'toContact' && (
                  <span className="ml-2 text-xs font-normal">同戶只列年級最高的一位</span>
                )}
              </CardTitle>
              <div className="mt-2 flex flex-col gap-2 md:flex-row md:items-center md:justify-between">
                {listMode === 'unchecked' && (
                  <div className="flex items-center justify-end">
                    <label className="inline-flex items-center gap-2 text-xs text-stone-800">
                      <input
                        type="checkbox"
                        checked={showContactedInUnchecked}
                        onChange={(e) => {
                          setShowContactedInUnchecked(e.target.checked);
                          setCurrentPage(1);
                        }}
                        className="w-3 h-3 text-emerald-500 bg-white border-stone-300 focus:ring-emerald-500 focus:ring-2"
                      />
                      只顯示待聯繫
                    </label>
                  </div>
                )}
                <div className="flex w-full md:w-auto items-center gap-2">
                  <input
                    type="text"
                    value={searchQuery}
                    onChange={(e) => {
                      setSearchQuery(e.target.value);
                      setCurrentPage(1);
                    }}
                    placeholder="輸入兒童姓名關鍵字進行搜尋"
                    className="w-full md:w-72 rounded-md border border-stone-300 bg-white px-3 py-1.5 text-sm text-stone-950 placeholder:text-stone-600 focus:outline-none focus:ring-2 focus:ring-emerald-500 focus:border-emerald-500"
                  />
                  <button
                    type="button"
                    onClick={() => {
                      setSearchQuery('');
                      setCurrentPage(1);
                    }}
                    disabled={searchQuery.trim().length === 0}
                    className={`px-3 py-1.5 rounded-md text-xs font-medium border transition-colors
                      ${searchQuery.trim().length === 0
                        ? 'border-stone-200 text-stone-600 bg-stone-50 cursor-not-allowed'
                        : 'border-stone-400 text-stone-950 bg-stone-50 hover:bg-stone-100'}`}
                  >
                    清除
                  </button>
                </div>
                <p
                  className={`text-xs 
                    ${listMode === 'all' && 'text-stone-950'}
                    ${listMode === 'checked' && 'text-emerald-300'}
                    ${listMode === 'unchecked' && 'text-red-300'}
                    ${listMode === 'cancelled' && 'text-amber-300'}
                    ${listMode === 'contacted' && 'text-emerald-300'}
                    ${listMode === 'toContact' && 'text-amber-300'}`}
                >
                  {listMode === 'all' && wording('顯示所有兒童名單（包含已報到、未報到與不會出席）')}
                  {listMode === 'checked' && wording('顯示目前已報到的兒童')}
                  {listMode === 'unchecked' && wording('顯示目前尚未報到的兒童')}
                  {listMode === 'cancelled' && wording('顯示已標記不會出席的兒童')}
                  {listMode === 'contacted' && wording('顯示尚未報到、已經聯繫過的兒童')}
                  {listMode === 'toContact' && wording('顯示尚未報到、還沒聯繫的兒童')}
                </p>
              </div>
            </CardHeader>
            <CardContent>
              {detailList.length === 0 ? (
                <p className="text-sm text-stone-600 text-center py-4">
                  目前尚無符合條件的紀錄
                </p>
              ) : (
                <>
                  <div className="space-y-2">
                    {pagedList.map((a, idx) => {
                      const itemKey = `${a.序號}-${a.姓名}`;
                      const isExpanded = expandedItem === itemKey;
                      
                      return (
                        <div
                          key={`${itemKey}-${idx}`}
                          className="bg-stone-50 rounded-md border border-stone-200 overflow-hidden"
                        >
                          <div
                            className="flex items-center justify-between py-2 px-3 text-sm cursor-pointer hover:bg-stone-100 transition-colors"
                            onClick={() => setExpandedItem(isExpanded ? null : itemKey)}
                          >
                            <div>
                              <p className="font-medium text-stone-950">
                                <span className="mr-2 text-stone-600">{a.序號}</span>
                                {a.姓名}
                                {a.已到 !== 'TRUE' && a.已到 !== 'CANCELLED' && (
                                  a.需要聯繫 === 'TRUE' ? (
                                    <span className="ml-2 inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-semibold bg-emerald-900 text-emerald-200 border border-emerald-800">
                                      ✓ 已聯繫
                                    </span>
                                  ) : (
                                    <span className="ml-2 inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-semibold bg-amber-900 text-amber-200 border border-amber-800">
                                      待聯繫
                                    </span>
                                  )
                                )}
                              </p>
                              <p className="text-[11px] text-stone-600 mt-0.5">
                                {a.到達時間 || '-'}
                              </p>
                              {listMode === 'toContact' && coveredSiblingsOf.has(a) && (
                                <p className="text-[11px] text-amber-700 mt-0.5">
                                  同戶手足：
                                  {coveredSiblingsOf
                                    .get(a)!
                                    .map((k) => [k.姓名, k.年級].filter(Boolean).join(' '))
                                    .join('、')}
                                </p>
                              )}
                            </div>
                            <div className="flex items-center gap-2">
                              {listMode === 'checked' && (
                                <span className="text-[11px] text-emerald-300">{wording("已報到")}</span>
                              )}
                              {(listMode === 'unchecked' || listMode === 'contacted' || listMode === 'toContact') && (
                                <span className="text-[11px] text-stone-600">{wording("未報到")}</span>
                              )}
                              {listMode === 'cancelled' && (
                                <span className="text-[11px] text-amber-300">{wording("不會出席")}</span>
                              )}
                              {listMode === 'all' && (
                                <span className="text-[11px] font-semibold">
                                  {a.已到 === 'TRUE' && (
                                    <span className="text-emerald-300">{wording("已報到")}</span>
                                  )}
                                  {a.已到 === 'CANCELLED' && (
                                    <span className="text-amber-300">{wording("不會出席")}</span>
                                  )}
                                  {a.已到 !== 'TRUE' && a.已到 !== 'CANCELLED' && (
                                    <span className="text-stone-700">{wording("未報到")}</span>
                                  )}
                                </span>
                              )}
                              <span className="text-stone-600 text-xs">
                                {isExpanded ? '▲' : '▼'}
                              </span>
                            </div>
                          </div>
                          
                          {/* 展開的詳細資料 */}
                          {isExpanded && a.詳細欄位 && a.詳細欄位.length > 0 && (
                            <div className="px-3 py-2 border-t border-stone-200 bg-white">
                              <div className="space-y-1 text-xs">
                                {a.詳細欄位.map((field, fieldIdx) => {
                                  const hasValue = field.值 && field.值.trim().length > 0;
                                  const hasTitle = field.標題 && field.標題.trim().length > 0;
                                  if (!hasTitle && !hasValue) return null;
                                  
                                  return (
                                    <div key={fieldIdx} className="flex justify-between gap-2">
                                      <span className="text-stone-600">
                                        {field.標題 || `欄位 ${fieldIdx + 1}`}：
                                      </span>
                                      <span className="text-stone-800 break-all">
                                        {field.值 || '-'}
                                      </span>
                                    </div>
                                  );
                                })}
                              </div>
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                  <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 pt-3 text-[11px] text-stone-700">
                    <div className="flex items-center gap-2">
                      <span>每頁</span>
                      <select
                        value={pageSize}
                        onChange={(e) => {
                          const size = Number(e.target.value);
                          setPageSize(Number.isNaN(size) ? 5 : size);
                          setCurrentPage(1);
                        }}
                        className="rounded border border-stone-300 bg-white px-2 py-0.5 text-[11px] text-stone-800 focus:outline-none focus:ring-1 focus:ring-emerald-500"
                      >
                        <option value={5}>5</option>
                        <option value={10}>10</option>
                        <option value={0}>全部</option>
                      </select>
                      <span>
                        第 {safePage} / {totalPages} 頁（共 {detailList.length} 筆）
                      </span>
                    </div>
                    <div className="flex items-center gap-2">
                      <Button
                        variant="outline"
                        size="sm"
                        disabled={safePage <= 1}
                        onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
                        className="h-6 px-2 border-stone-300 text-stone-800 bg-white hover:bg-stone-50 disabled:opacity-40 disabled:cursor-not-allowed"
                      >
                        上一頁
                      </Button>
                      <div className="flex items-center gap-1 max-w-[200px] overflow-x-auto">
                        {Array.from({ length: totalPages }, (_, i) => i + 1)
                          .filter((page) =>
                            page >= Math.max(1, safePage - 2) &&
                            page <= Math.min(totalPages, safePage + 2)
                          )
                          .map((page) => (
                            <button
                              key={page}
                              type="button"
                              onClick={() => setCurrentPage(page)}
                              className={`min-w-[28px] h-6 rounded-full border text-[11px] px-2 transition-colors
                                ${page === safePage
                                  ? 'border-emerald-400 bg-emerald-500/20 text-emerald-200'
                                  : 'border-stone-300 bg-white text-stone-800 hover:bg-stone-50'}`}
                            >
                              {page}
                            </button>
                          ))}
                      </div>
                      <Button
                        variant="outline"
                        size="sm"
                        disabled={safePage >= totalPages}
                        onClick={() => setCurrentPage((p) => Math.min(totalPages, p + 1))}
                        className="h-6 px-2 border-stone-300 text-stone-800 bg-white hover:bg-stone-50 disabled:opacity-40 disabled:cursor-not-allowed"
                      >
                        下一頁
                      </Button>
                    </div>
                  </div>
                </>
              )}
            </CardContent>
          </Card>
        )}

        <Card className="bg-white/60 border border-stone-200 shadow-2xl mb-4">
          <CardHeader>
            <CardTitle className="text-base font-semibold text-white tracking-wide flex items-center gap-2">
              <span className="w-2 h-2 rounded-full bg-emerald-400 animate-pulse" />
              {wording("\n              兒童出席與未出席概況\n            ")}</CardTitle>
          </CardHeader>
          <CardContent className="space-y-6">
            <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
              <div className="flex flex-col items-center justify-center">
                <div className="w-full max-w-[190px] rounded-2xl bg-stone-50/60 border border-stone-200 p-4 shadow-inner">
                  <div className="relative w-full aspect-square">
                    <div
                      className="absolute inset-0 rounded-full"
                      style={{
                        backgroundImage:
                          rate > 0
                            ? `conic-gradient(#22c55e 0deg ${Math.min(
                                100,
                                rate
                              )}%, #e5e7eb ${Math.min(100, rate)}% 100%)`
                            : 'conic-gradient(#e5e7eb 0deg 100%)',
                      }}
                    />
                    <div className="absolute inset-5 rounded-full bg-white flex flex-col items-center justify-center border border-stone-200">
                      <span className="text-[11px] uppercase tracking-wide text-stone-600">
                        {wording("\n                        出席率\n                      ")}</span>
                      <span className="text-xl font-semibold text-white">
                        {rate.toFixed(1)}%
                      </span>
                    </div>
                  </div>
                  <p className="mt-3 text-xs text-stone-700 text-center">{wording("目前已報到兒童比例")}</p>
                </div>
              </div>

              <div className="flex flex-col items-center justify-center">
                <div className="w-full max-w-[190px] rounded-2xl bg-stone-50/60 border border-stone-200 p-4 shadow-inner">
                  <div className="relative w-full aspect-square">
                    {(() => {
                      const safeTotal = effectiveTotalForRate > 0 ? effectiveTotalForRate : 1;
                      const uncheckedRate = Math.max(
                        0,
                        Math.min(100, (unchecked / safeTotal) * 100)
                      );
                      const hasData = uncheckedRate > 0;
                      return (
                        <div
                          className="absolute inset-0 rounded-full"
                          style={{
                            backgroundImage: hasData
                              ? `conic-gradient(#ef4444 0deg ${uncheckedRate}%, #e5e7eb ${uncheckedRate}% 100%)`
                              : 'conic-gradient(#e5e7eb 0deg 100%)',
                          }}
                        />
                      );
                    })()}
                    <div className="absolute inset-5 rounded-full bg-white flex flex-col items-center justify-center border border-stone-200">
                      <span className="text-[11px] uppercase tracking-wide text-stone-600">
                        {wording("\n                        尚未簽到率\n                      ")}</span>
                      <span className="text-xl font-semibold text-white">
                        {effectiveTotalForRate > 0
                          ? ((unchecked / effectiveTotalForRate) * 100).toFixed(1)
                          : '0.0'}
                        %
                      </span>
                    </div>
                  </div>
                  <p className="mt-3 text-xs text-stone-700 text-center">仍未到場的兒童</p>
                </div>
              </div>

              <div className="flex flex-col items-center justify-center">
                <div className="w-full max-w-[190px] rounded-2xl bg-stone-50/60 border border-stone-200 p-4 shadow-inner">
                  <div className="relative w-full aspect-square">
                    {(() => {
                      const safeTotal = effectiveTotalForRate > 0 ? effectiveTotalForRate : 1;
                      const cancelledRate = Math.max(
                        0,
                        Math.min(100, (cancelled / safeTotal) * 100)
                      );
                      const hasData = cancelledRate > 0;
                      return (
                        <div
                          className="absolute inset-0 rounded-full"
                          style={{
                            backgroundImage: hasData
                              ? `conic-gradient(#f97316 0deg ${cancelledRate}%, #e5e7eb ${cancelledRate}% 100%)`
                              : 'conic-gradient(#e5e7eb 0deg 100%)',
                          }}
                        />
                      );
                    })()}
                    <div className="absolute inset-5 rounded-full bg-white flex flex-col items-center justify-center border border-stone-200">
                      <span className="text-[11px] uppercase tracking-wide text-stone-600">
                        {wording("\n                        不會出席率\n                      ")}</span>
                      <span className="text-xl font-semibold text-white">
                        {effectiveTotalForRate > 0
                          ? ((cancelled / effectiveTotalForRate) * 100).toFixed(1)
                          : '0.0'}
                        %
                      </span>
                    </div>
                  </div>
                  <p className="mt-3 text-xs text-stone-700 text-center">{wording("已標記不會出席的兒童比例")}</p>
                </div>
              </div>
            </div>

            <div className="space-y-3 text-xs text-stone-800">
              <p className="leading-relaxed">
                {wording("\n                目前兒童出席率為")}{' '}
                <span className="text-emerald-300 font-semibold">{rate.toFixed(1)}%</span>
                {wording("\n                ，尚未簽到約")}{' '}
                <span className="text-stone-800 font-semibold">
                  {effectiveTotalForRate > 0
                    ? ((unchecked / effectiveTotalForRate) * 100).toFixed(1)
                    : '0.0'}
                  %
                </span>
                {wording("\n                ，不會出席約")}{' '}
                <span className="text-amber-300 font-semibold">
                  {effectiveTotalForRate > 0
                    ? ((cancelled / effectiveTotalForRate) * 100).toFixed(1)
                    : '0.0'}
                  %
                </span>
                。
              </p>
              <div className="flex flex-wrap items-center gap-4 text-[13px]">
                <div className="flex items-center gap-1">
                  <span className="w-3 h-3 rounded-full bg-emerald-400" />
                  <span>{wording("已報到兒童人數：")}{checked}</span>
                </div>
                <div className="flex items-center gap-1">
                  <span className="w-3 h-3 rounded-full bg-slate-400" />
                  <span>{wording("尚未報到兒童人數：")}{unchecked}</span>
                </div>
                <div className="flex items-center gap-1">
                  <span className="w-3 h-3 rounded-full bg-amber-300" />
                  <span>{wording("已標記不會出席兒童人數：")}{cancelled}</span>
                </div>
              </div>
            </div>
          </CardContent>
        </Card>
      </div>
      <SiteFooter />
    </div>
  );
}
