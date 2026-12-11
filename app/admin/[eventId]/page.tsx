'use client';

import { useActivityInfo } from '@/components/useActivityWording';

import { useState, useEffect } from 'react';
import { useParams, useSearchParams } from 'next/navigation';
import Link from 'next/link';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { SiteFooter } from '@/components/SiteFooter';
import { AttendeeImport } from '@/components/admin/AttendeeImport';
import { 
  Users, 
  UserCheck, 
  UserX, 
  Search, 
  RefreshCw,
  Download,
  Lock,
  Eye,
  EyeOff,
  Loader2,
  ArrowLeft,
  ScrollText,
} from 'lucide-react';

const ADMIN_SESSION_KEY = 'easycheckin_admin_session';
const ADMIN_SESSION_DURATION_MS = 15 * 60 * 1000;

function formatContactPhone(value: string) {
  let digits = value.replace(/\D/g, '');
  if (digits.length === 9) digits = `0${digits}`;
  return digits.length === 10
    ? `${digits.slice(0, 4)}-${digits.slice(4, 7)}-${digits.slice(7)}`
    : '-';
}

interface DetailField {
  標題: string;
  值: string;
}

interface Attendee {
  序號: string;
  姓名: string;
  到達時間: string;
  已到: string;
  詳細欄位?: DetailField[];
}

export default function AdminPage() {
  const { wording, name: activityName } = useActivityInfo('同工');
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
    'all' | 'checked' | 'unchecked' | 'cancelled' | 'search'
  >('all');
  const [attendees, setAttendees] = useState<Attendee[]>([]);
  const [searchQuery, setSearchQuery] = useState('');
  const [searchResults, setSearchResults] = useState<Attendee[]>([]);
  const [loading, setLoading] = useState(false);
  const [stats, setStats] = useState({ total: 0, checked: 0, cancelled: 0, unchecked: 0 });
  const [testIdentifier, setTestIdentifier] = useState('');
  const [testResult, setTestResult] = useState<string | null>(null);
  const [testLoading, setTestLoading] = useState(false);
  const [healthStatus, setHealthStatus] = useState<string | null>(null);
  const [healthLoading, setHealthLoading] = useState(false);
  const [loadTestCount, setLoadTestCount] = useState(10);
  const [loadTestRunning, setLoadTestRunning] = useState(false);
  const [loadTestStats, setLoadTestStats] = useState({ success: 0, failed: 0, limited: 0 });
  const [loadTestMessage, setLoadTestMessage] = useState<string | null>(null);
  const [showTools, setShowTools] = useState(false);
  const [rowActionLoading, setRowActionLoading] = useState<string | null>(null);
  const [pageSize, setPageSize] = useState(10);
  const [currentPage, setCurrentPage] = useState(1);
  const [randomWriteCount, setRandomWriteCount] = useState(10);
  const [randomWriteRunning, setRandomWriteRunning] = useState(false);
  const [randomWriteStats, setRandomWriteStats] = useState({ success: 0, failed: 0, limited: 0 });
  const [randomWriteMessage, setRandomWriteMessage] = useState<string | null>(null);
  const [concurrentCount, setConcurrentCount] = useState(10);
  const [concurrentRunning, setConcurrentRunning] = useState(false);
  const [concurrentStats, setConcurrentStats] = useState({ success: 0, failed: 0, limited: 0 });
  const [concurrentMessage, setConcurrentMessage] = useState<string | null>(null);
  const [sessionExpiry, setSessionExpiry] = useState<number | null>(null);
  const [activitySheetUrl, setActivitySheetUrl] = useState<string | null>(null);
  const [logSheetUrl, setLogSheetUrl] = useState<string | null>(null);

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!password.trim()) {
      alert('請輸入密碼');
      return;
    }

    setLoginSubmitting(true);
    let lastLimitedMessage: string | null = null;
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
            ADMIN_SESSION_KEY,
            JSON.stringify({ eventId, expiresAt })
          );
        } catch (e) {
          console.error('Failed to persist admin session:', e);
        }
        setSessionExpiry(expiresAt);
        setEnteringAdmin(true);
        setAuthenticated(true);
      } else {
        alert(data.message || '密碼錯誤');
      }
    } catch (error) {
      console.error('Admin login error:', error);
      alert('登入時發生錯誤，請稍後再試');
    } finally {
      setLoginSubmitting(false);
    }
  };

  const handleRowCancelCheckIn = async (attendee: Attendee) => {
    const identifier = attendee.序號 || attendee.姓名;
    if (!identifier) return;
    setRowActionLoading(identifier + '-cancel');
    try {
      const response = await fetch('/api/manager/cancel-checkin', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          configId,
          sheetId: sheetFromQuery || process.env.GOOGLE_SHEET_ID || eventId,
          identifier,
          eventId,
          attendeeName: attendee.姓名,
          operator: 'Admin後台',
        }),
      });
      const data = await response.json();
      if (!data.success) {
        console.error('Row cancel check-in failed:', data.message);
      }
    } catch (error) {
      console.error('Row cancel check-in error:', error);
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
      const response = await fetch('/api/manager/mark-cancelled', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          configId,
          sheetId: sheetFromQuery || process.env.GOOGLE_SHEET_ID || eventId,
          identifier,
          eventId,
          attendeeName: attendee.姓名,
          operator: 'Admin後台',
        }),
      });
      const data = await response.json();
      if (!data.success) {
        console.error('Row mark cancelled failed:', data.message);
      }
    } catch (error) {
      console.error('Row mark cancelled error:', error);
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

  const fetchAttendees = async (filter: 'all' | 'checked' | 'unchecked') => {
    setLoading(true);
    try {
      const response = await fetch(
        `/api/attendees?sheetId=${sheetFromQuery || process.env.GOOGLE_SHEET_ID || eventId}&filter=${filter}&eventId=${encodeURIComponent(eventId)}${configId ? '&configId=' + encodeURIComponent(configId) : ''}`
      );
      const data = await response.json();
      
      if (data.success) {
        setAttendees(data.data);
        updateStats(data.data);
        setCurrentPage(1);
      }
    } catch (error) {
      console.error('Error fetching attendees:', error);
    } finally {
      setLoading(false);
      setEnteringAdmin(false);
    }
  };

  const handleSearch = async () => {
    if (!searchQuery.trim()) return;
    
    setLoading(true);
    try {
      const response = await fetch(
        `/api/search?sheetId=${sheetFromQuery || process.env.GOOGLE_SHEET_ID || eventId}&query=${encodeURIComponent(
          searchQuery
        )}&eventId=${encodeURIComponent(eventId)}${configId ? '&configId=' + encodeURIComponent(configId) : ''}`
      );
      const data = await response.json();
      
      if (data.success) {
        setSearchResults(data.data);
        setCurrentPage(1);
      }
    } catch (error) {
      console.error('Error searching:', error);
    } finally {
      setLoading(false);
    }
  };

  const updateStats = (data: Attendee[]) => {
    const checked = data.filter((a) => a.已到 === 'TRUE').length;
    const cancelled = data.filter((a) => a.已到 === 'CANCELLED').length;
    const total = data.length;
    setStats({
      total,
      checked,
      cancelled,
      unchecked: total - checked - cancelled,
    });
  };

  const handleTabChange = (
    tab: 'all' | 'checked' | 'unchecked' | 'cancelled' | 'search'
  ) => {
    setActiveTab(tab);
    setCurrentPage(1);
    // 名單已載入在前端，切換分頁只做前端篩選即可；實際重新載入交給「重新整理」按鈕
  };

  const handleTestCheckIn = async () => {
    if (!testIdentifier.trim()) {
      setTestResult('請先輸入要測試的序號或姓名');
      return;
    }

    setTestLoading(true);
    setTestResult(null);

    try {
      const response = await fetch('/api/checkin', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          identifier: testIdentifier.trim(),
          configId,
          sheetId: sheetFromQuery || process.env.GOOGLE_SHEET_ID || eventId,
        }),
      });

      const data = await response.json();
      if (data.success) {
        setTestResult(wording(`✅ 測試簽到成功：${data.data?.序號 || ''} ${data.data?.姓名 || ''}（${data.data?.到達時間 || ''}）`));
        const backendFilter: 'all' | 'checked' | 'unchecked' =
          activeTab === 'checked' ? 'checked' : activeTab === 'unchecked' ? 'unchecked' : 'all';
        fetchAttendees(backendFilter);
      } else {
        setTestResult(wording(`❌ 測試簽到失敗：${data.message || '未知錯誤'}`));
      }
    } catch (error) {
      setTestResult(wording('❌ 測試簽到發生錯誤，請稍後再試'));
      console.error('Test check-in error:', error);
    } finally {
      setTestLoading(false);
    }
  };

  const handleHealthCheck = async () => {
    setHealthLoading(true);
    setHealthStatus(null);

    try {
      const response = await fetch(
        `/api/attendees?sheetId=${sheetFromQuery || process.env.GOOGLE_SHEET_ID || eventId}&filter=all&eventId=${encodeURIComponent(
          eventId
        )}${configId ? '&configId=' + encodeURIComponent(configId) : ''}`
      );
      const data = await response.json();

      if (data.success) {
        setHealthStatus('✅ Google Sheets 連線正常');
      } else {
        setHealthStatus(`❌ 連線異常：${data.message || '未知錯誤'}`);
      }
    } catch (error) {
      setHealthStatus('❌ 連線發生錯誤，請檢查設定或稍後再試');
      console.error('Health check error:', error);
    } finally {
      setHealthLoading(false);
    }
  };

  const handleLoadTest = async () => {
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
          const response = await fetch('/api/checkin', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
            },
            body: JSON.stringify({
              identifier: `LOADTEST-${index + 1}`,
              configId,
              sheetId: sheetFromQuery || process.env.GOOGLE_SHEET_ID || eventId,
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
            console.log('Load test failed identifier', `LOADTEST-${index + 1}`, 'response:', data);
          }
        } catch (error) {
          failed += 1;
          console.error('Load test request error for identifier', `LOADTEST-${index + 1}`, error);
        }
      });

      await Promise.all(requests);
    } finally {
      setLoadTestStats({ success, failed, limited });
      setLoadTestRunning(false);
      const backendFilter: 'all' | 'checked' | 'unchecked' =
        activeTab === 'checked' ? 'checked' : activeTab === 'unchecked' ? 'unchecked' : 'all';
      fetchAttendees(backendFilter);
      if (lastLimitedMessage) {
        setLoadTestMessage(lastLimitedMessage);
      }
      try {
        await fetch('/api/admin/log-loadtest-summary', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            configId, sheetId: sheetFromQuery, eventId,
            type: 'loadtest',
            success,
            failed,
            limited,
          }),
        });
      } catch (e) {
        console.error('Failed to log loadtest summary:', e);
      }
    }
  };

  const handleRandomWriteTest = async () => {
    const dataSource = activeTab === 'search' ? searchResults : attendees;
    // 只從「尚未簽到、且不是 CANCELLED」的名單中挑選
    const available = dataSource.filter(
      (a) => {
        const serial = (a.序號 || '').trim();
        // 排除 1~5 號，保留給手動測試
        const isProtected = ['1', '2', '3', '4', '5'].includes(serial);
        return a.已到 !== 'TRUE' && a.已到 !== 'CANCELLED' && !isProtected;
      }
    );
    const total = available.length;
    if (total === 0) {
      setRandomWriteStats({ success: 0, failed: 0, limited: 0 });
      return;
    }

    const count = Math.max(1, Math.min(randomWriteCount, total));
    setRandomWriteCount(count);
    setRandomWriteRunning(true);
    setRandomWriteStats({ success: 0, failed: 0, limited: 0 });
    setRandomWriteMessage(null);

    let success = 0;
    let failed = 0;
    let limited = 0;
    let lastLimitedMessage: string | null = null;

    try {
      // 隨機挑選 count 個不重複的參加者（僅限尚未簽到且非 CANCELLED）
      const shuffled = [...available].sort(() => Math.random() - 0.5);
      const selected = shuffled.slice(0, count);

      const requests = selected.map(async (attendee) => {
        const identifier = attendee.序號 || attendee.姓名;
        if (!identifier) {
          failed += 1;
          console.log('Random write test failed: empty identifier for attendee', attendee);
          return;
        }
        try {
          const response = await fetch('/api/checkin', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
            },
            body: JSON.stringify({
              identifier,
              configId,
              sheetId: sheetFromQuery || process.env.GOOGLE_SHEET_ID || eventId,
            }),
          });

          const data = await response.json();
          if (response.status === 429) {
            limited += 1;
          } else if (data.success) {
            success += 1;
          } else {
            failed += 1;
          }
        } catch (error) {
          failed += 1;
          console.error('Random write test request error:', error);
        }
      });

      await Promise.all(requests);
    } finally {
      setRandomWriteStats({ success, failed, limited });
      setRandomWriteRunning(false);
      const backendFilter: 'all' | 'checked' | 'unchecked' =
        activeTab === 'checked' ? 'checked' : activeTab === 'unchecked' ? 'unchecked' : 'all';
      fetchAttendees(backendFilter);
      if (lastLimitedMessage) {
        setRandomWriteMessage(lastLimitedMessage);
      }
      try {
        await fetch('/api/admin/log-loadtest-summary', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            configId, sheetId: sheetFromQuery, eventId,
            type: 'random_write',
            success,
            failed,
            limited,
          }),
        });
      } catch (e) {
        console.error('Failed to log random write summary:', e);
      }
    }
  };

  const handleConcurrentTest = async () => {
    const dataSource = activeTab === 'search' ? searchResults : attendees;
    // 只從「尚未簽到、且不是 CANCELLED」的名單中挑選
    const available = dataSource.filter(
      (a) => {
        const serial = (a.序號 || '').trim();
        // 排除 1~5 號，保留給手動測試
        const isProtected = ['1', '2', '3', '4', '5'].includes(serial);
        return a.已到 !== 'TRUE' && a.已到 !== 'CANCELLED' && !isProtected;
      }
    );
    const total = available.length;
    if (total === 0) {
      setConcurrentStats({ success: 0, failed: 0, limited: 0 });
      return;
    }

    const count = Math.max(1, Math.min(concurrentCount, total));
    setConcurrentCount(count);
    setConcurrentRunning(true);
    setConcurrentStats({ success: 0, failed: 0, limited: 0 });
    setConcurrentMessage(null);

    let success = 0;
    let failed = 0;
    let limited = 0;
    let lastLimitedMessage: string | null = null;

    try {
      // 隨機挑選 count 個不重複的參加者，並同時發送簽到請求
      const shuffled = [...available].sort(() => Math.random() - 0.5);
      const selected = shuffled.slice(0, count);

      const requests = selected.map(async (attendee) => {
        const identifier = attendee.序號 || attendee.姓名;
        if (!identifier) {
          failed += 1;
          return;
        }
        try {
          const response = await fetch('/api/checkin', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
            },
            body: JSON.stringify({
              identifier,
              configId,
              sheetId: sheetFromQuery || process.env.GOOGLE_SHEET_ID || eventId,
            }),
          });

          const data = await response.json();
          if (response.status === 429) {
            limited += 1;
          } else if (data.success) {
            success += 1;
          } else {
            failed += 1;
          }
        } catch (error) {
          failed += 1;
          console.error('Concurrent test request error:', error);
        }
      });

      await Promise.all(requests);
    } finally {
      setConcurrentStats({ success, failed, limited });
      setConcurrentRunning(false);
      const backendFilter: 'all' | 'checked' | 'unchecked' =
        activeTab === 'checked' ? 'checked' : activeTab === 'unchecked' ? 'unchecked' : 'all';
      fetchAttendees(backendFilter);
      if (lastLimitedMessage) {
        setConcurrentMessage(lastLimitedMessage);
      }
    }
  };

  const exportToCSV = () => {
    const data = activeTab === 'search' ? searchResults : attendees;

    // 根據第一筆有詳細欄位的資料動態產生額外欄位標題
    const firstWithDetails = data.find((a) => a.詳細欄位 && a.詳細欄位.length > 0);
    const extraHeaders = firstWithDetails
      ? (firstWithDetails.詳細欄位 || [])
          .filter((f) => f.標題 && f.標題.trim().length > 0)
          .map((f) => f.標題.trim())
      : [];

    const headerRow = ['序號', '姓名', '到達時間', '狀態', ...extraHeaders];

    const csv = [
      headerRow,
      ...data.map((a) => {
        const status = a.已到 === 'TRUE' ? wording('已簽到') : a.已到 === 'CANCELLED' ? '取消' : wording('未簽到');
        const extraValues = extraHeaders.map((h) => {
          const field = a.詳細欄位?.find((f) => f.標題.trim() === h);
          return field?.值 ?? '';
        });
        return [a.序號, a.姓名, a.到達時間, status, ...extraValues];
      }),
    ]
      .map((row) => row.join(','))
      .join('\n');

    const blob = new Blob(['\ufeff' + csv], { type: 'text/csv;charset=utf-8;' });
    const link = document.createElement('a');
    link.href = URL.createObjectURL(blob);
    link.download = `attendees_${eventId}_${new Date().toISOString().split('T')[0]}.csv`;
    link.click();
  };

  useEffect(() => {
    try {
      const raw = window.localStorage.getItem(ADMIN_SESSION_KEY);
      if (!raw) {
        return;
      }
      const parsed = JSON.parse(raw) as { eventId?: string; expiresAt?: number };
      if (!parsed || !parsed.eventId || typeof parsed.expiresAt !== 'number') {
        window.localStorage.removeItem(ADMIN_SESSION_KEY);
        return;
      }
      if (parsed.eventId !== eventId) {
        return;
      }
      if (Date.now() > parsed.expiresAt) {
        window.localStorage.removeItem(ADMIN_SESSION_KEY);
        return;
      }
      setSessionExpiry(parsed.expiresAt);
      setAuthenticated(true);
    } catch (e) {
      console.error('Failed to restore admin session:', e);
    }
  }, [eventId]);

  useEffect(() => {
    if (!authenticated || !sessionExpiry) {
      return;
    }
    const interval = window.setInterval(() => {
      if (Date.now() > sessionExpiry) {
        try {
          window.localStorage.removeItem(ADMIN_SESSION_KEY);
        } catch (e) {
          console.error('Failed to clear expired admin session:', e);
        }
        setAuthenticated(false);
        setPassword('');
        setSessionExpiry(null);
        alert('後台登入已超過 15 分鐘，請重新登入');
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
          console.error('Admin: failed to load event sheets', e);
        }
      })();
    }
  }, [authenticated]);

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
            <CardTitle className="text-3xl">管理後台</CardTitle>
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
        {/* Header */}
        <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-4">
          <div>
            <Link href={configId ? `/activities?configId=${encodeURIComponent(configId)}` : '/activities'} className="mb-3 inline-flex items-center gap-2 rounded-full border border-slate-300 bg-white/70 px-4 py-2 text-sm text-slate-700 transition-colors hover:bg-white">
              <ArrowLeft className="h-4 w-4" />
              返回活動列表
            </Link>
            <h1 className="text-3xl font-bold text-slate-900">活動管理後台{activityName && <span className="ml-2">{activityName}</span>}</h1>
            <p className="text-slate-600 mt-1">活動 ID: {eventId}</p>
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
            <Link href={`/admin/${encodeURIComponent(eventId)}/logs${searchParams.toString() ? `?${searchParams.toString()}` : ''}`}>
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

        <AttendeeImport eventId={eventId} configId={configId} version="同工" onCleared={() => {
          setSearchResults([]);
          void fetchAttendees('all');
        }} />

        {/* Stats Cards */}
        <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
          <Card>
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

          <Card>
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

          <Card>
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

          <Card>
            <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
              <CardTitle className="text-sm font-medium">{wording("不會出席")}</CardTitle>
              <UserX className="h-4 w-4 text-amber-600" />
            </CardHeader>
            <CardContent>
              <div className="text-2xl font-bold text-amber-600">{stats.cancelled}</div>
            </CardContent>
          </Card>
        </div>

        {/* Tabs */}
        <Card>
          <CardHeader>
            <div className="flex flex-col gap-3">
              <div className="flex flex-wrap items-center gap-4 text-sm">
                <span className="text-slate-700 mr-1">篩選：</span>
                <label className="inline-flex items-center gap-2 cursor-pointer">
                  <input
                    type="radio"
                    name="admin-filter"
                    className="h-4 w-4 border-slate-300 text-slate-900 focus:ring-slate-500"
                    checked={activeTab === 'all'}
                    onChange={() => handleTabChange('all')}
                  />
                  <span>全部名單</span>
                </label>
                <label className="inline-flex items-center gap-2 cursor-pointer">
                  <input
                    type="radio"
                    name="admin-filter"
                    className="h-4 w-4 border-slate-300 text-slate-900 focus:ring-slate-500"
                    checked={activeTab === 'checked'}
                    onChange={() => handleTabChange('checked')}
                  />
                  <span>{wording("已簽到")}</span>
                </label>
                <label className="inline-flex items-center gap-2 cursor-pointer">
                  <input
                    type="radio"
                    name="admin-filter"
                    className="h-4 w-4 border-slate-300 text-slate-900 focus:ring-slate-500"
                    checked={activeTab === 'unchecked'}
                    onChange={() => handleTabChange('unchecked')}
                  />
                  <span>{wording("未簽到")}</span>
                </label>
                <label className="inline-flex items-center gap-2 cursor-pointer">
                  <input
                    type="radio"
                    name="admin-filter"
                    className="h-4 w-4 border-slate-300 text-slate-900 focus:ring-slate-500"
                    checked={activeTab === 'cancelled'}
                    onChange={() => handleTabChange('cancelled')}
                  />
                  <span>{wording("不會出席（不會來）")}</span>
                </label>
                <Button
                  variant={activeTab === 'search' ? 'default' : 'outline'}
                  onClick={() => handleTabChange('search')}
                  className="ml-auto"
                >
                  <Search className="w-4 h-4 mr-2" />
                  搜尋
                </Button>
              </div>
            </div>
          </CardHeader>

          <CardContent>
            {activeTab === 'search' && (
              <div className="mb-6 flex gap-2">
                <Input
                  placeholder="搜尋序號或姓名..."
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  onKeyPress={(e) => e.key === 'Enter' && handleSearch()}
                />
                <Button onClick={handleSearch} disabled={loading}>
                  <Search className="w-4 h-4 mr-2" />
                  搜尋
                </Button>
              </div>
            )}

            {loading ? (
              <div className="text-center py-12">
                <RefreshCw className="w-8 h-8 animate-spin mx-auto text-slate-400" />
                <p className="mt-2 text-slate-600">{enteringAdmin ? '登入成功，正在載入活動資料…' : '載入中...'}</p>
              </div>
            ) : (
              <div className="overflow-x-auto">
                {(() => {
                  let dataSource: Attendee[] = [];
                  if (activeTab === 'search') {
                    dataSource = searchResults;
                  } else if (activeTab === 'cancelled') {
                    dataSource = attendees.filter((a) => a.已到 === 'CANCELLED');
                  } else if (activeTab === 'checked') {
                    dataSource = attendees.filter((a) => a.已到 === 'TRUE');
                  } else if (activeTab === 'unchecked') {
                    dataSource = attendees.filter(
                      (a) => a.已到 !== 'TRUE' && a.已到 !== 'CANCELLED'
                    );
                  } else {
                    dataSource = attendees;
                  }

                  const totalItems = dataSource.length;
                  const totalPages = Math.max(1, Math.ceil(totalItems / pageSize));
                  const safeCurrentPage = Math.min(currentPage, totalPages);
                  const startIndex = (safeCurrentPage - 1) * pageSize;
                  const pageItems = dataSource.slice(startIndex, startIndex + pageSize);

                  // 根據第一筆有詳細欄位的資料動態決定要顯示的額外欄位
                  const firstWithDetails = dataSource.find(
                    (a) => a.詳細欄位 && a.詳細欄位.length > 0
                  );
                  const extraHeaders = firstWithDetails
                    ? (firstWithDetails.詳細欄位 || [])
                        .filter((f) => f.標題 && f.標題.trim().length > 0)
                        .map((f) => f.標題.trim())
                    : [];

                  return (
                    <>
                      <table className="w-full">
                        <thead>
                    <tr className="border-b">
                      <th className="text-left p-3 font-semibold">序號</th>
                          <th className="text-left p-3 font-semibold">姓名</th>
                          <th className="text-left p-3 font-semibold">到達時間</th>
                          <th className="text-left p-3 font-semibold">狀態</th>
                          {extraHeaders.map((h) => (
                            <th
                              key={h}
                              className="text-left p-3 font-semibold"
                            >
                              {h}
                            </th>
                          ))}
                          <th className="text-left p-3 font-semibold w-40">操作</th>
                    </tr>
                  </thead>
                        <tbody>
                          {pageItems.map((attendee, index) => (
                      <tr key={index} className="border-b hover:bg-slate-50">
                        <td className="p-3">{attendee.序號}</td>
                        <td className="p-3">{attendee.姓名}</td>
                        <td className="p-3">{attendee.到達時間 || '-'}</td>
                        <td className="p-3">
                          {attendee.已到 === 'TRUE' ? (
                            <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-medium bg-green-100 text-green-800">
                              <UserCheck className="w-3 h-3 mr-1" />
                              {wording("\n                              已簽到\n                            ")}</span>
                          ) : attendee.已到 === '晚到' ? (
                            <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-medium bg-sky-100 text-sky-800">
                              <UserX className="w-3 h-3 mr-1" />
                              晚到
                            </span>
                          ) : attendee.已到 === 'CANCELLED' ? (
                            <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-medium bg-amber-100 text-amber-800">
                              <UserX className="w-3 h-3 mr-1" />
                              不會來
                            </span>
                          ) : (
                            <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-medium bg-red-100 text-red-800">
                              <UserX className="w-3 h-3 mr-1" />
                              {wording("\n                              未簽到\n                            ")}</span>
                          )}
                        </td>
                        {extraHeaders.map((h) => {
                          const field = attendee.詳細欄位?.find((f) => f.標題.trim() === h);
                          return (
                            <td
                              key={h}
                              className="p-3 text-sm text-slate-700"
                            >
                              {field?.值 ? (h.includes('電話') ? formatContactPhone(field.值) : field.值) : '-'}
                            </td>
                          );
                        })}
                        <td className="p-3">
                          <div className="flex flex-wrap gap-2 text-xs">
                            {attendee.已到 === 'TRUE' && (
                              <Button
                                variant="outline"
                                size="sm"
                                className="h-7 px-2 text-xs border-slate-300 text-slate-700 hover:bg-slate-100"
                                onClick={() => handleRowCancelCheckIn(attendee)}
                                disabled={rowActionLoading === (attendee.序號 || attendee.姓名) + '-cancel'}
                              >
                                {wording("\n                                取消簽到\n                              ")}</Button>
                            )}
                            {attendee.已到 === 'CANCELLED' && (
                              <Button
                                variant="outline"
                                size="sm"
                                className="h-7 px-2 text-xs border-slate-300 text-slate-700 hover:bg-slate-100"
                                onClick={() => handleRowCancelCheckIn(attendee)}
                                disabled={rowActionLoading === (attendee.序號 || attendee.姓名) + '-cancel'}
                              >
                                {wording("\n                                恢復為未簽到\n                              ")}</Button>
                            )}
                            {attendee.已到 !== 'TRUE' && attendee.已到 !== 'CANCELLED' && (
                              <Button
                                variant="outline"
                                size="sm"
                                className="h-7 px-2 text-xs border-amber-300 text-amber-700 hover:bg-amber-50"
                                onClick={() => handleRowMarkCancelled(attendee)}
                                disabled={rowActionLoading === (attendee.序號 || attendee.姓名) + '-cancelled'}
                              >
                                標記為不會來
                              </Button>
                            )}
                          </div>
                        </td>
                      </tr>
                    ))}
                        </tbody>
                      </table>

                      {totalItems === 0 && (
                        <div className="text-center py-12 text-slate-500">
                          {activeTab === 'search' ? '沒有搜尋結果' : '目前沒有資料'}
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
                              <option value={30}>30 筆</option>
                            </select>
                            <span>
                              ，共 {totalItems} 筆
                            </span>
                          </div>

                          <div className="flex items-center gap-2 justify-end">
                            <button
                              type="button"
                              className="px-2 py-1 border rounded disabled:opacity-50 bg-white"
                              onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
                              disabled={safeCurrentPage <= 1}
                            >
                              上一頁
                            </button>
                            <span>
                              第 {safeCurrentPage} / {totalPages} 頁
                            </span>
                            <button
                              type="button"
                              className="px-2 py-1 border rounded disabled:opacity-50 bg-white"
                              onClick={() => setCurrentPage((p) => Math.min(totalPages, p + 1))}
                              disabled={safeCurrentPage >= totalPages}
                            >
                              下一頁
                            </button>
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
    </div>
    <SiteFooter />
  </div>
  );
}
