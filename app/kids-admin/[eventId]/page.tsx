'use client';

import { filterAttendees } from '@/lib/attendee-search';
import { useActivityInfo } from '@/components/useActivityWording';
import { ActivityClosed } from '@/components/ActivityClosed';
import { householdContactCovers } from '@/lib/kids-household';

import { useState, useEffect } from 'react';
import { useParams, useSearchParams } from 'next/navigation';
import Link from 'next/link';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { SiteFooter } from '@/components/SiteFooter';
import { useHouseholdCancel } from '@/components/HouseholdCancel';
import { AttendeeImport } from '@/components/admin/AttendeeImport';
import { AdminSearchBox } from '@/components/admin/AdminSearchBox';
import { KidsDivisionSwitch } from '@/components/admin/KidsDivisionSwitch';
import { Users, UserCheck, UserX, RefreshCw, Download, Lock, Eye, EyeOff, Loader2, ArrowLeft, ScrollText } from 'lucide-react';

const KIDS_ADMIN_SESSION_KEY = 'easycheckin_kids_admin_session';
const ADMIN_SESSION_DURATION_MS = 15 * 60 * 1000;

interface Attendee {
  序號: string;
  姓名: string;
  到達時間: string;
  已到: string;
  需要聯繫?: string;
  詳細欄位?: Array<{ 標題: string; 值: string }>;
  戶號?: string;
  年級?: string;
}

export default function KidsAdminPage() {
  const { wording, name: activityName, archived } = useActivityInfo();
  const params = useParams();
  const eventId = params.eventId as string;
  const searchParams = useSearchParams();
  const configId = searchParams.get('configId') || undefined;
  const sheetFromQuery = searchParams.get('sheet');

  const [authenticated, setAuthenticated] = useState(false);
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [loginSubmitting, setLoginSubmitting] = useState(false);
  const [enteringAdmin, setEnteringAdmin] = useState(false);
  const [activeTab, setActiveTab] = useState<
    'all' | 'checked' | 'unchecked' | 'cancelled' | 'contacted' | 'uncontacted'
  >('all');
  const [attendees, setAttendees] = useState<Attendee[]>([]);
  const [searchQuery, setSearchQuery] = useState('');
  const [loading, setLoading] = useState(false);
  const [stats, setStats] = useState({
    total: 0,
    checked: 0,
    cancelled: 0,
    unchecked: 0,
    contacted: 0,
    uncontacted: 0,
    uncontactedHouseholds: 0,
  });
  const [pageSize, setPageSize] = useState(10);
  const [currentPage, setCurrentPage] = useState(1);
  const [sessionExpiry, setSessionExpiry] = useState<number | null>(null);
  const [loadTestCount, setLoadTestCount] = useState(10);
  const [loadTestRunning, setLoadTestRunning] = useState(false);
  const [loadTestStats, setLoadTestStats] = useState({ success: 0, failed: 0, limited: 0 });
  const [loadTestMessage, setLoadTestMessage] = useState<string | null>(null);
  const [randomWriteCount, setRandomWriteCount] = useState(10);
  const [randomWriteRunning, setRandomWriteRunning] = useState(false);
  const [randomWriteMessage, setRandomWriteMessage] = useState<string | null>(null);
  const [rowActionLoading, setRowActionLoading] = useState<string | null>(null);
  const [contactError, setContactError] = useState<string | null>(null);
  const [activitySheetUrl, setActivitySheetUrl] = useState<string | null>(null);
  const [logSheetUrl, setLogSheetUrl] = useState<string | null>(null);

  const effectiveSheetId = sheetFromQuery || process.env.GOOGLE_SHEET_ID || eventId;
  const householdCancel = useHouseholdCancel({ configId, sheetId: effectiveSheetId, eventId, operator: 'KidsAdmin後台' });

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!password.trim()) {
      alert('請輸入密碼');
      return;
    }

    setLoginSubmitting(true);
    try {
      const response = await fetch('/api/admin/login', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ password: password.trim(), eventId, configId, sheetId: sheetFromQuery }),
      });

      const data = await response.json();

      if (response.ok && data.success) {
        const expiresAt = Date.now() + ADMIN_SESSION_DURATION_MS;
        try {
          window.localStorage.setItem(
            KIDS_ADMIN_SESSION_KEY,
            JSON.stringify({ eventId, expiresAt })
          );
        } catch (e) {
          console.error('Failed to persist kids admin session:', e);
        }
        setSessionExpiry(expiresAt);
        setEnteringAdmin(true);
        setAuthenticated(true);
      } else {
        alert(data.message || '密碼錯誤');
      }
    } catch (error) {
      console.error('Kids admin login error:', error);
      alert('登入時發生錯誤，請稍後再試');
    } finally {
      setLoginSubmitting(false);
    }
  };

  const fetchAttendees = async (filter: 'all' | 'checked' | 'unchecked') => {
    setLoading(true);
    try {
      const response = await fetch(
        `/api/kids/attendees?sheetId=${encodeURIComponent(
          effectiveSheetId
        )}&filter=${filter}&eventId=${encodeURIComponent(eventId)}${configId ? '&configId=' + encodeURIComponent(configId) : ''}`
      );
      const data = await response.json();

      if (data.success) {
        setAttendees(data.data);
        updateStats(data.data);
        setCurrentPage(1);
      }
    } catch (error) {
      console.error('Kids admin: error fetching attendees:', error);
    } finally {
      setLoading(false);
      setEnteringAdmin(false);
    }
  };

  const updateStats = (data: Attendee[]) => {
    const checked = data.filter((a) => a.已到 === 'TRUE').length;
    const cancelled = data.filter((a) => a.已到 === 'CANCELLED').length;
    const total = data.length;
    const contacted = data.filter(
      (a) => a.已到 !== 'TRUE' && a.已到 !== 'CANCELLED' && a.需要聯繫 === 'TRUE'
    ).length;
    const uncontactedList = data.filter(
      (a) => a.已到 !== 'TRUE' && a.已到 !== 'CANCELLED' && a.需要聯繫 !== 'TRUE'
    );
    const uncontacted = uncontactedList.length;
    // 同戶只需聯絡一次（由年級最高的孩子代表）
    const uncontactedHouseholds = uncontacted - householdContactCovers(uncontactedList).size;
    setStats({
      total,
      checked,
      cancelled,
      unchecked: total - checked - cancelled,
      contacted,
      uncontacted,
      uncontactedHouseholds,
    });
  };

  const handleRowCancelCheckIn = async (attendee: Attendee) => {
    const identifier = attendee.序號 || attendee.姓名;
    if (!identifier) return;
    setRowActionLoading(identifier + '-cancel');
    // 同一戶還有其他已報到的孩子：先列出來讓同工勾選一起取消
    if (attendee.已到 === 'TRUE') {
      const opened = await householdCancel.open(attendee, (msg, success) => {
        if (!success) window.alert(msg);
        const backendFilter: 'all' | 'checked' | 'unchecked' =
          activeTab === 'checked' ? 'checked' : activeTab === 'unchecked' ? 'unchecked' : 'all';
        fetchAttendees(backendFilter);
      });
      if (opened) {
        setRowActionLoading(null);
        return;
      }
    }
    try {
      const response = await fetch('/api/kids/manager/cancel-checkin', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          configId,
          sheetId: effectiveSheetId,
          identifier,
          eventId,
          attendeeName: attendee.姓名,
          operator: 'KidsAdmin後台',
        }),
      });
      const data = await response.json();
      if (!data.success) {
        console.error('Kids admin row cancel check-in failed:', data.message);
      }
    } catch (error) {
      console.error('Kids admin row cancel check-in error:', error);
    } finally {
      setRowActionLoading(null);
      const backendFilter: 'all' | 'checked' | 'unchecked' =
        activeTab === 'checked' ? 'checked' : activeTab === 'unchecked' ? 'unchecked' : 'all';
      fetchAttendees(backendFilter);
    }
  };

  const handleRowMarkCancelled = async (attendee: Attendee) => {
    const identifier = attendee.序號 || attendee.姓名;
    if (!identifier) return;
    setRowActionLoading(identifier + '-cancelled');
    try {
      const response = await fetch('/api/kids/manager/mark-cancelled', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          configId,
          sheetId: effectiveSheetId,
          identifier,
          eventId,
          attendeeName: attendee.姓名,
          operator: 'KidsAdmin後台',
        }),
      });
      const data = await response.json();
      if (!data.success) {
        console.error('Kids admin row mark cancelled failed:', data.message);
      }
    } catch (error) {
      console.error('Kids admin row mark cancelled error:', error);
    } finally {
      setRowActionLoading(null);
      const backendFilter: 'all' | 'checked' | 'unchecked' =
        activeTab === 'checked'
          ? 'checked'
          : activeTab === 'unchecked'
          ? 'unchecked'
          : 'all';
      fetchAttendees(backendFilter);
    }
  };

  const handleRowToggleContact = async (attendee: Attendee) => {
    const markContacted = attendee.需要聯繫 !== 'TRUE';
    const identifier = attendee.序號 || attendee.姓名;
    if (!identifier || rowActionLoading) return;
    setRowActionLoading(identifier + '-contact');
    setContactError(null);
    try {
      const response = await fetch('/api/kids/manager/toggle-contact', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          configId,
          sheetId: effectiveSheetId,
          identifier,
          eventId,
          attendeeName: attendee.姓名,
          operator: 'KidsAdmin後台',
          markContacted,
        }),
      });
      const data = await response.json();
      const failText = markContacted ? '標記為已聯繫失敗' : '取消已聯繫失敗';
      if (!response.ok || !data.success) throw new Error(data.message || failText);
      await fetchAttendees('all');
    } catch (error) {
      setContactError(error instanceof Error ? error.message : (markContacted ? '標記為已聯繫失敗' : '取消已聯繫失敗'));
    } finally {
      setRowActionLoading(null);
    }
  };

  const handleTabChange = (
    tab: 'all' | 'checked' | 'unchecked' | 'cancelled' | 'contacted' | 'uncontacted'
  ) => {
    setActiveTab(tab);
    setCurrentPage(1);
    // 名單已在前端，切換篩選只需前端過濾；重新載入交給「重新整理」按鈕
  };

  const exportToCSV = () => {
    const header = ['報名序號', '兒童姓名', '到達時間', '已到'];
    const dataSource = attendees;
    const rows = dataSource.map((a) => [a.序號, a.姓名, a.到達時間, a.已到]);

    const csvContent = [header, ...rows]
      .map((row) => row.map((cell) => `"${(cell || '').toString().replace(/"/g, '""')}"`).join(','))
      .join('\n');

    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `kids_attendees_${eventId}.csv`;
    link.click();
    URL.revokeObjectURL(url);
  };

  const handleKidsLoadTest = async () => {
    const count = Math.max(1, Math.min(loadTestCount, 30));
    setLoadTestCount(count);
    setLoadTestRunning(true);
    setLoadTestStats({ success: 0, failed: 0, limited: 0 });
    setLoadTestMessage(null);

    let success = 0;
    let failed = 0;
    let limited = 0;
    let lastLimitedMessage: string | null = null;

    try {
      const requests = Array.from({ length: count }).map(async (_, index) => {
        try {
          const response = await fetch('/api/kids/checkin', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
            },
            body: JSON.stringify({
              identifier: `KIDS-LOADTEST-${index + 1}`,
              configId,
              sheetId: effectiveSheetId,
            }),
          });

          const data = await response.json();
          if (response.status === 429) {
            limited += 1;
            if (typeof data?.message === 'string') {
              lastLimitedMessage = data.message;
            }
          } else if (data.success) {
            success += 1;
          } else {
            failed += 1;
          }
        } catch (error) {
          failed += 1;
          console.error('Kids load test request error:', error);
        }
      });

      await Promise.all(requests);
    } finally {
      setLoadTestStats({ success, failed, limited });
      setLoadTestRunning(false);
      if (lastLimitedMessage) {
        setLoadTestMessage(lastLimitedMessage);
      }
    }
  };

  const handleKidsRandomWriteTest = async () => {
    if (randomWriteRunning) return;
    setRandomWriteRunning(true);
    setRandomWriteMessage(null);
    try {
      const response = await fetch('/api/admin/kids-load-test', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ eventId, configId, count: randomWriteCount }),
      });
      const data = await response.json();
      setRandomWriteMessage(response.ok
        ? `送出 ${data.sent}｜API 成功 ${data.success}｜回讀確認 ${data.confirmed}｜成功但回讀不符 ${data.mismatched}｜待確認 ${data.pending}｜忙碌 ${data.busy}｜限流 ${data.limited}｜P95 ${data.p95} ms`
        : data.message);
    } catch {
      setRandomWriteMessage('無法取得壓測結果，請先檢查測試名單。');
    } finally {
      setRandomWriteRunning(false);
    }
  };

  useEffect(() => {
    if (typeof window === 'undefined') return;
    try {
      const stored = window.localStorage.getItem(KIDS_ADMIN_SESSION_KEY);
      if (!stored) return;
      const parsed = JSON.parse(stored) as { eventId: string; expiresAt: number };
      if (parsed.eventId !== eventId) return;
      if (Date.now() > parsed.expiresAt) {
        window.localStorage.removeItem(KIDS_ADMIN_SESSION_KEY);
        return;
      }
      setSessionExpiry(parsed.expiresAt);
      setAuthenticated(true);
    } catch (e) {
      console.error('Failed to restore kids admin session:', e);
    }
  }, [eventId]);

  useEffect(() => {
    if (!authenticated || !sessionExpiry) {
      return;
    }
    const interval = window.setInterval(() => {
      if (Date.now() > sessionExpiry) {
        try {
          window.localStorage.removeItem(KIDS_ADMIN_SESSION_KEY);
        } catch (e) {
          console.error('Failed to clear expired kids admin session:', e);
        }
        setAuthenticated(false);
        setPassword('');
        setSessionExpiry(null);
        alert('兒童管理後台登入已超過 15 分鐘，請重新登入');
      }
    }, 30_000);

    return () => {
      window.clearInterval(interval);
    };
  }, [authenticated, sessionExpiry]);

  useEffect(() => {
    if (authenticated) {
      fetchAttendees('all');
      // 讀取此活動對應的活動試算表與日誌試算表連結
      (async () => {
        try {
          const res = await fetch(`/api/admin/event-sheets?eventId=${encodeURIComponent(eventId)}&sheetId=${encodeURIComponent(sheetFromQuery || '')}${configId ? '&configId=' + encodeURIComponent(configId) : ''}`);
          const data = await res.json();
          if (data.success && data.data) {
            setActivitySheetUrl(data.data.activitySheetUrl || data.data.activitySheetLink || null);
            setLogSheetUrl(data.data.logSheetUrl || data.data.logSheetLink || null);
          }
        } catch (e) {
          console.error('Kids admin: failed to load event sheets', e);
        }
      })();
    }
  }, [authenticated]);

  // 活動已封存：只顯示「此活動已關閉」，不顯示任何操作畫面
  if (archived) return <ActivityClosed name={activityName} />;
  if (!authenticated) {
    return (
      <div className="min-h-screen craft-field flex flex-col items-center justify-center p-4">
        <Link href={configId ? `/activities?configId=${encodeURIComponent(configId)}` : '/activities'} className="mb-4 inline-flex items-center gap-2 rounded-full border border-slate-300 bg-white/70 px-4 py-2 text-sm text-slate-700 transition-colors hover:bg-white">
          <ArrowLeft className="h-4 w-4" />
          返回活動列表
        </Link>
        <Card className="w-full max-w-md shadow-xl mb-8">
          <CardHeader className="text-center space-y-2">
            <div className="mx-auto w-16 h-16 bg-slate-900 rounded-full flex items-center justify-center mb-2">
              <Lock className="w-8 h-8 text-white" />
            </div>
            <CardTitle className="text-3xl">兒童管理後台</CardTitle>
            <CardDescription className="text-base">
              請輸入管理員密碼
            </CardDescription>
          </CardHeader>

          <CardContent>
            <form onSubmit={handleLogin} className="space-y-4">
              <div className="relative">
                <Input
                  type={showPassword ? 'text' : 'password'}
                  placeholder="管理員密碼"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  className="text-lg h-12 pr-12"
                  autoFocus
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((visible) => !visible)}
                  aria-label={showPassword ? '隱藏管理員密碼' : '顯示管理員密碼'}
                  title={showPassword ? '隱藏密碼' : '顯示密碼'}
                  className="absolute inset-y-0 right-0 flex w-12 items-center justify-center text-slate-500 hover:text-slate-800"
                >
                  {showPassword ? <EyeOff className="h-5 w-5" /> : <Eye className="h-5 w-5" />}
                </button>
              </div>
              <Button type="submit" className="w-full h-12 text-lg" disabled={loginSubmitting}>
                {loginSubmitting && <Loader2 className="w-5 h-5 mr-2 animate-spin" />}
                {loginSubmitting ? '正在驗證…' : '登入'}
              </Button>
            </form>
          </CardContent>
        </Card>
        <SiteFooter />
      </div>
    );
  }

  return (
    <div className="min-h-screen craft-field p-4 md:p-8 flex flex-col">
      <div className="max-w-7xl mx-auto space-y-6 flex-1">
        <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-4">
          <div>
            <Link href={configId ? `/activities?configId=${encodeURIComponent(configId)}` : '/activities'} className="mb-3 inline-flex items-center gap-2 rounded-full border border-slate-300 bg-white/70 px-4 py-2 text-sm text-slate-700 transition-colors hover:bg-white">
              <ArrowLeft className="h-4 w-4" />
              返回活動列表
            </Link>
            {/* 活動名稱：與小隊長頁相同，標題上方獨立一行小字 */}
            {activityName && <p className="mb-1 text-sm font-semibold text-slate-700">{activityName}</p>}
            <h1 className="text-3xl font-bold text-slate-900">兒童活動管理後台</h1>
            <p className="text-slate-600 mt-1">活動 ID: {eventId}</p>
            <p className="text-xs text-slate-500 mt-2">{wording("後台僅供檢視，無法進行簽到、標記晚到、聯繫等操作")}</p>
          </div>
          <div className="flex flex-wrap gap-2 justify-end">
            {activitySheetUrl && (
              <a
                href={activitySheetUrl}
                target="_blank"
                rel="noopener noreferrer"
              >
                <Button variant="outline" className="whitespace-nowrap">
                  活動試算表
                </Button>
              </a>
            )}
            {logSheetUrl && (
              <a
                href={logSheetUrl}
                target="_blank"
                rel="noopener noreferrer"
              >
                <Button variant="outline" className="whitespace-nowrap">
                  日誌試算表
                </Button>
              </a>
            )}
            <Link href={`/kids-admin/${encodeURIComponent(eventId)}/logs${searchParams.toString() ? `?${searchParams.toString()}` : ''}`}>
              <Button variant="outline" className="whitespace-nowrap">
                <ScrollText className="w-4 h-4 mr-2" />
                操作日誌
              </Button>
            </Link>
            {!activitySheetUrl && !logSheetUrl && (
              <Button variant="outline" disabled className="whitespace-nowrap opacity-70">
                試算表連結未設定
              </Button>
            )}
            <Button
              variant="outline"
              onClick={() => fetchAttendees('all')}
              disabled={loading}
            >
              <RefreshCw className={`w-4 h-4 mr-2 ${loading ? 'animate-spin' : ''}`} />
              重新整理
            </Button>
            <Button variant="outline" onClick={exportToCSV}>
              <Download className="w-4 h-4 mr-2" />
              匯出 CSV
            </Button>
          </div>
        </div>

        <AttendeeImport eventId={eventId} configId={configId} version="兒童" onCleared={() => {
          setSearchQuery('');
          void fetchAttendees('all');
        }} />

        <div className="my-4">
          <KidsDivisionSwitch eventId={eventId} configId={configId} sheetId={effectiveSheetId} onChanged={() => void fetchAttendees('all')} />
        </div>

        <div className="grid grid-cols-1 md:grid-cols-5 gap-4">
          <Card
            className={`mb-4 cursor-pointer transition-shadow hover:shadow-md ${
              activeTab === 'all' ? 'ring-2 ring-slate-400' : ''
            }`}
            onClick={() => handleTabChange('all')}
          >
            <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
              <CardTitle className="text-sm font-medium">總人數</CardTitle>
              <Users className="h-4 w-4 text-muted-foreground" />
            </CardHeader>
            <CardContent>
              <div className="text-2xl font-bold">{stats.total}</div>
              <p className="text-xs text-muted-foreground mt-1">
                {wording("\n                應到人數（已簽到＋未簽到，不含不會出席）：\n                ")}<span className="font-semibold ml-1">{stats.total - stats.cancelled}</span>
              </p>
            </CardContent>
          </Card>

          <Card
            className={`cursor-pointer transition-shadow hover:shadow-md ${
              activeTab === 'checked' ? 'ring-2 ring-emerald-400' : ''
            }`}
            onClick={() => handleTabChange('checked')}
          >
            <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
              <CardTitle className="text-sm font-medium">{wording("已簽到")}</CardTitle>
              <UserCheck className="h-4 w-4 text-green-600" />
            </CardHeader>
            <CardContent>
              <div className="text-2xl font-bold text-green-600">{stats.checked}</div>
              <p className="text-xs text-muted-foreground mt-1">
                {stats.total > 0 ? ((stats.checked / stats.total) * 100).toFixed(1) : 0}%
              </p>
            </CardContent>
          </Card>

          <Card
            className={`cursor-pointer transition-shadow hover:shadow-md ${
              activeTab === 'unchecked' ? 'ring-2 ring-red-400' : ''
            }`}
            onClick={() => handleTabChange('unchecked')}
          >
            <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
              <CardTitle className="text-sm font-medium">{wording("未簽到")}</CardTitle>
              <UserX className="h-4 w-4 text-red-600" />
            </CardHeader>
            <CardContent>
              <div className="text-2xl font-bold text-red-600">{stats.unchecked}</div>
              <p className="text-xs text-muted-foreground mt-1">
                {stats.total > 0 ? ((stats.unchecked / stats.total) * 100).toFixed(1) : 0}%
              </p>
            </CardContent>
          </Card>

          <Card
            className={`cursor-pointer transition-shadow hover:shadow-md ${
              activeTab === 'cancelled' ? 'ring-2 ring-amber-400' : ''
            }`}
            onClick={() => handleTabChange('cancelled')}
          >
            <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
              <CardTitle className="text-sm font-medium">{wording("不會出席")}</CardTitle>
              <UserX className="h-4 w-4 text-amber-600" />
            </CardHeader>
            <CardContent>
              <div className="text-2xl font-bold text-amber-600">{stats.cancelled}</div>
            </CardContent>
          </Card>

          <Card
            className={`cursor-pointer transition-shadow hover:shadow-md ${
              activeTab === 'contacted' ? 'ring-2 ring-emerald-400' : activeTab === 'uncontacted' ? 'ring-2 ring-amber-400' : ''
            }`}
            onClick={() => handleTabChange(activeTab === 'uncontacted' ? 'contacted' : 'uncontacted')}
            title="點擊切換顯示：待聯繫 ↔ 已聯繫"
          >
            <CardHeader className="space-y-1 pb-2">
              <CardTitle className="text-sm font-medium">{wording("聯繫狀態（未報到）")}</CardTitle>
              <CardDescription className="text-xs">{wording("只統計尚未報到、未標記不會出席的名單")}</CardDescription>
            </CardHeader>
            <CardContent>
              <div className="flex flex-col gap-1 text-sm">
                <div
                  role="button"
                  className={`-mx-1 flex items-baseline justify-between rounded px-1 hover:bg-emerald-50 ${activeTab === 'contacted' ? 'bg-emerald-50' : ''}`}
                  onClick={(e) => { e.stopPropagation(); handleTabChange('contacted'); }}
                >
                  <span className="text-slate-600">已聯繫</span>
                  <span className="text-lg font-semibold text-emerald-600">{stats.contacted}</span>
                </div>
                <div
                  role="button"
                  className={`-mx-1 flex items-baseline justify-between rounded px-1 hover:bg-amber-50 ${activeTab === 'uncontacted' ? 'bg-amber-50' : ''}`}
                  onClick={(e) => { e.stopPropagation(); handleTabChange('uncontacted'); }}
                >
                  <span className="text-slate-600" title="實際需聯絡人數/總人數：同戶只算年級最高的一位">待聯繫（需聯絡/總數）</span>
                  <span className="text-lg font-semibold text-amber-600">{stats.uncontactedHouseholds}/{stats.uncontacted}</span>
                </div>
              </div>
            </CardContent>
          </Card>
        </div>

        <Card>
          <CardHeader>
            <AdminSearchBox
              value={searchQuery}
              onChange={(v) => { setSearchQuery(v); setCurrentPage(1); }}
              onClear={() => { setSearchQuery(''); setActiveTab('all'); setCurrentPage(1); }}
              canClear={searchQuery.trim().length > 0 || activeTab !== 'all'}
              placeholder="搜尋報名序號、兒童姓名、戶號、家長電話…"
            />
          </CardHeader>

          <CardContent>

            {loading ? (
              <div className="text-center py-12">
                <RefreshCw className="w-8 h-8 animate-spin mx-auto text-slate-400" />
                <p className="mt-2 text-slate-600">{enteringAdmin ? '登入成功，正在載入活動資料…' : '載入中...'}</p>
              </div>
            ) : (
              <div className="overflow-x-auto">
                {(() => {
                  let dataSource: Attendee[] = [];
                  if (activeTab === 'cancelled') {
                    dataSource = attendees.filter((a) => a.已到 === 'CANCELLED');
                  } else if (activeTab === 'checked') {
                    dataSource = attendees.filter((a) => a.已到 === 'TRUE');
                  } else if (activeTab === 'unchecked') {
                    dataSource = attendees.filter(
                      (a) => a.已到 !== 'TRUE' && a.已到 !== 'CANCELLED'
                    );
                  } else if (activeTab === 'contacted' || activeTab === 'uncontacted') {
                    // 與「聯繫狀態（未報到）」卡片的統計條件一致
                    dataSource = attendees.filter(
                      (a) => a.已到 !== 'TRUE' && a.已到 !== 'CANCELLED'
                        && (a.需要聯繫 === 'TRUE') === (activeTab === 'contacted')
                    );
                  } else {
                    dataSource = attendees;
                  }
                  dataSource = filterAttendees(dataSource, searchQuery);

                  const detailsBySerial = new Map(attendees.map((a) => [a.序號, a.詳細欄位]));
                  const detailHeaders = attendees.find((a) => a.詳細欄位?.length)?.詳細欄位?.map((f) => f.標題) || [];
                  const totalItems = dataSource.length;
                  const effectivePageSize = pageSize === 0 ? totalItems : pageSize;
                  const totalPages = Math.max(1, Math.ceil(totalItems / Math.max(effectivePageSize, 1)));
                  const safeCurrentPage = Math.min(currentPage, totalPages);
                  const startIndex = (safeCurrentPage - 1) * effectivePageSize;
                  const pageItems = dataSource.slice(startIndex, startIndex + effectivePageSize);

                  return (
                    <>
                      {searchQuery.trim() && (
                        <p className="mb-2 text-xs text-slate-500">搜尋「{searchQuery.trim()}」：符合 {totalItems} 筆</p>
                      )}
                      {contactError && <p role="alert" className="mb-2 text-sm text-red-700">{contactError}</p>}
                      <table className="w-full">
                        <thead>
                          <tr className="border-b">
                            <th className="text-left p-3 font-semibold w-40">操作</th>
                            <th className="text-left p-3 font-semibold">報名序號</th>
                            <th className="text-left p-3 font-semibold">兒童姓名</th>
                            <th className="text-left p-3 font-semibold">到達時間</th>
                            <th className="text-left p-3 font-semibold">狀態</th>
                            {detailHeaders.map((header) => <th key={header} className="text-left p-3 font-semibold whitespace-nowrap">{header}</th>)}
                          </tr>
                        </thead>
                        <tbody>
                          {pageItems.map((attendee, index) => (
                            <tr key={index} className="border-b hover:bg-slate-50">
                              <td className="p-3">
                                <div className="flex flex-wrap gap-2 text-xs">
                                  {attendee.已到 !== 'TRUE' && attendee.已到 !== 'CANCELLED' && (
                                    <Button
                                      variant="outline"
                                      size="sm"
                                      className="h-7 px-2 text-xs border-amber-300 text-amber-700 hover:bg-amber-50"
                                      onClick={() => handleRowMarkCancelled(attendee)}
                                      disabled={
                                        rowActionLoading ===
                                        (attendee.序號 || attendee.姓名) + '-cancelled'
                                      }
                                    >
                                      {wording("\n                                      標記為不會出席\n                                    ")}</Button>
                                  )}
                                  {attendee.已到 !== 'TRUE' && attendee.已到 !== 'CANCELLED' && (
                                    <Button variant="outline" size="sm"
                                      className="h-7 px-2 text-xs border-green-300 text-green-700 hover:bg-green-50"
                                      onClick={() => handleRowToggleContact(attendee)}
                                      title={attendee.需要聯繫 === 'TRUE' ? '點擊改回未聯繫（同戶手足一起）' : '點擊標記為已聯繫（同戶手足一起）'}
                                      disabled={Boolean(rowActionLoading)}>
                                      {attendee.需要聯繫 === 'TRUE' ? '取消已聯繫' : '標記為已聯繫'}
                                    </Button>
                                  )}
                                  {attendee.已到 === 'TRUE' && (
                                    <Button
                                      variant="outline"
                                      size="sm"
                                      className="h-7 px-2 text-xs border-slate-300 text-slate-700 hover:bg-slate-100"
                                      onClick={() => handleRowCancelCheckIn(attendee)}
                                      disabled={
                                        rowActionLoading === (attendee.序號 || attendee.姓名) + '-cancel'
                                      }
                                    >
                                      {wording("\n                                      取消簽到\n                                    ")}</Button>
                                  )}
                                  {attendee.已到 === 'CANCELLED' && (
                                    <Button
                                      variant="outline"
                                      size="sm"
                                      className="h-7 px-2 text-xs border-slate-300 text-slate-700 hover:bg-slate-100"
                                      onClick={() => handleRowCancelCheckIn(attendee)}
                                      disabled={
                                        rowActionLoading === (attendee.序號 || attendee.姓名) + '-cancel'
                                      }
                                    >
                                      {wording("\n                                      恢復為未簽到\n                                    ")}</Button>
                                  )}
                                </div>
                              </td>
                              <td className="p-3">{attendee.序號}</td>
                              <td className="p-3">{attendee.姓名}</td>
                              <td className="p-3">{attendee.到達時間 || '-'}</td>
                              <td className="p-3">
                                {attendee.已到 === 'TRUE' ? (
                                  <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-medium bg-green-100 text-green-800">
                                    <UserCheck className="w-3 h-3 mr-1" />
                                    {wording("\n                                    已簽到\n                                  ")}</span>
                                ) : attendee.已到 === 'CANCELLED' ? (
                                  <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-medium bg-amber-100 text-amber-800">
                                    <UserX className="w-3 h-3 mr-1" />
                                    {wording("\n                                    不會出席\n                                  ")}</span>
                                ) : attendee.需要聯繫 === 'TRUE' ? (
                                  <span className="inline-flex items-center rounded-full bg-blue-100 px-2.5 py-0.5 text-xs font-medium text-blue-800">
                                    {wording('已聯繫（未簽到）')}
                                  </span>
                                ) : (
                                  <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-medium bg-red-100 text-red-800">
                                    <UserX className="w-3 h-3 mr-1" />
                                    {wording("\n                                    未簽到\n                                  ")}</span>
                                )}
                              </td>
                              {detailHeaders.map((header) => <td key={header} className="p-3 whitespace-nowrap">{detailsBySerial.get(attendee.序號)?.find((field) => field.標題 === header)?.值 || '-'}</td>)}
                            </tr>
                          ))}
                        </tbody>
                      </table>

                      {totalItems === 0 && (
                        <div className="text-center py-12 text-slate-500">
                          {searchQuery.trim() ? '找不到符合的資料' : '目前沒有資料'}
                        </div>
                      )}

                      {totalItems > 0 && (
                        <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-3 mt-4 text-xs text-slate-600">
                          <div className="flex items-center gap-2">
                            <span>每頁顯示</span>
                            <select
                              className="border rounded px-2 py-1 text-xs bg-white"
                              value={pageSize}
                              onChange={(e) => {
                                const size = Number(e.target.value) || 10;
                                setPageSize(size);
                                setCurrentPage(1);
                              }}
                            >
                              <option value={10}>10 筆</option>
                              <option value={20}>20 筆</option>
                              <option value={50}>50 筆</option>
                              <option value={0}>全部</option>
                            </select>
                          </div>

                          <div className="flex items-center gap-2">
                            <Button
                              variant="outline"
                              size="sm"
                              disabled={safeCurrentPage === 1}
                              onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
                            >
                              上一頁
                            </Button>
                            <span>
                              第 {safeCurrentPage} / {totalPages} 頁（共 {totalItems} 筆）
                            </span>
                            <Button
                              variant="outline"
                              size="sm"
                              disabled={safeCurrentPage === totalPages}
                              onClick={() =>
                                setCurrentPage((p) => Math.min(totalPages, p + 1))
                              }
                            >
                              下一頁
                            </Button>
                          </div>
                        </div>
                      )}
                    </>
                  );
                })()}
              </div>
            )}
          </CardContent>
        </Card>

        {/* 壓力測試面板（兒童版） */}
        <Card>
          <CardHeader>
            <CardTitle className="text-lg">{wording("壓力測試（兒童簽到 API）")}</CardTitle>
            <CardDescription>
              {wording("\n              連續呼叫兒童簽到 API（使用虛擬序號，不會改動名單），用來測試 Google Sheets 與流量保護機制。\n            ")}</CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="flex flex-wrap items-center gap-3 text-sm">
              <div className="flex items-center gap-2">
                <span>測試次數</span>
                <Input
                  type="number"
                  min={1}
                  max={30}
                  value={loadTestCount}
                  onChange={(e) => setLoadTestCount(Number(e.target.value) || 1)}
                  className="w-24 h-9 text-sm"
                />
                <span className="text-xs text-slate-500">（1 ~ 30 次）</span>
              </div>
              <Button
                variant="outline"
                size="sm"
                onClick={handleKidsLoadTest}
                disabled={loadTestRunning}
              >
                <RefreshCw
                  className={`w-4 h-4 mr-2 ${loadTestRunning ? 'animate-spin text-emerald-600' : ''}`}
                />
                {loadTestRunning ? '測試進行中...' : '開始壓力測試'}
              </Button>
            </div>

            <div className="text-xs text-slate-600 space-y-1">
              <p>
                測試結果：成功 {loadTestStats.success} 次，失敗 {loadTestStats.failed} 次，觸發流量保護
                {loadTestStats.limited} 次。
              </p>
              {loadTestMessage && (
                <p className="text-amber-700 bg-amber-50 border border-amber-200 rounded-md px-3 py-2 whitespace-pre-line">
                  伺服器回應：{loadTestMessage}
                </p>
              )}
              <p className="text-[11px] text-slate-500">
                提示：此測試會大量呼叫 `/api/kids/checkin`，但因為使用不存在的虛擬序號，因此不會更動
                Google Sheet 的實際兒童名單。
              </p>
            </div>
          </CardContent>
        </Card>

        {/* 實際寫入測試面板（兒童版） */}
        <Card>
          <CardHeader>
            <CardTitle className="text-lg">{wording("實際寫入測試（兒童簽到）")}</CardTitle>
            <CardDescription>
              自動建立所選筆數的測試名單，完成寫入與回讀後刪除暫存工作表。
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="flex flex-wrap items-center gap-3 text-sm">
              <div className="flex items-center gap-2">
                <span>{wording("簽到筆數")}</span>
                <select value={randomWriteCount} onChange={(e) => setRandomWriteCount(Number(e.target.value))} disabled={randomWriteRunning}>
                  {[5, 10, 20].map(count => <option key={count} value={count}>{count} 並行</option>)}
                </select>
              </div>
              <Button
                variant="outline"
                size="sm"
                onClick={handleKidsRandomWriteTest}
                disabled={randomWriteRunning}
              >
                <RefreshCw
                  className={`w-4 h-4 mr-2 ${randomWriteRunning ? 'animate-spin text-emerald-600' : ''}`}
                />
                {randomWriteRunning ? '執行中...' : wording('開始實際簽到測試')}
              </Button>
            </div>

            <div className="text-xs text-slate-600 space-y-1">
              {randomWriteMessage && (
                <p className="text-amber-700 bg-amber-50 border border-amber-200 rounded-md px-3 py-2 whitespace-pre-line">
                  伺服器回應：{randomWriteMessage}
                </p>
              )}
              <p className="text-[11px] text-red-600">
                {wording("\n                注意：這個測試會「真的」替名單中的兒童簽到，請只在測試用試算表或可接受修改的名單上執行，避免影響正式活動紀錄。\n              ")}</p>
            </div>
          </CardContent>
        </Card>
      </div>
      {householdCancel.dialog}
      <SiteFooter />
    </div>
  );
}
