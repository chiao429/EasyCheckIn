'use client';

import { useActivityInfo } from '@/components/useActivityWording';
import { ActivityClosed } from '@/components/ActivityClosed';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useParams, useSearchParams } from 'next/navigation';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { SiteFooter } from '@/components/SiteFooter';
import { useHouseholdCancel } from '@/components/HouseholdCancel';
import { CheckInResultDialog, type CheckInInfo } from '@/components/CheckInDialogs';
import { Ban, MapPin, Phone, RefreshCw, UserCheck, UserX, Users } from 'lucide-react';

interface SquadKid {
  rowIndex: number;
  序號: string;
  姓名: string;
  性別: string;
  年級: string;
  已到: string;
  到達時間: string;
  已聯繫: boolean;
  家長: string;
  電話: string;
  備註: string;
  詳細欄位: { 標題: string; 值: string }[];
  戶號?: string;
  /** 同戶由年級較高的手足代表聯繫時，代表人的名字 */
  由手足聯繫?: string;
}

interface ScheduleItem {
  area: string;
  time: string;
  place: string;
}

type Filter = 'all' | 'pending' | 'arrived' | 'absent';
const FILTERS: Filter[] = ['all', 'pending', 'arrived', 'absent'];

const REFRESH_MS = 30_000;
const REFRESH_JITTER_MS = 10_000;
// 兩次更新至少間隔 10 秒（與伺服器名單快取相同）：連按重新整理、切換 App、重新載入頁面都不會一直打 API
const MIN_REFRESH_MS = 10_000;

const toMinutes = (hhmm: string) => {
  const [h, m] = hhmm.split(':').map((v) => parseInt(v, 10));
  return Number.isNaN(h) || Number.isNaN(m) ? null : h * 60 + m;
};

export default function KidsSquadPage() {
  const { wording, name: activityName, archived } = useActivityInfo();
  const params = useParams();
  const eventId = params.eventId as string;
  const searchParams = useSearchParams();
  const configId = searchParams.get('configId') || undefined;
  const sheetId = searchParams.get('sheet') || eventId;
  const settingsKey = `easycheck_kids_squad:${eventId}`;
  const filterKey = `easycheck_kids_squad_filter:${eventId}`;

  const [ready, setReady] = useState(false);
  const [squad, setSquad] = useState('');
  const [leader, setLeader] = useState('');

  // 設定表單
  const [squadOptions, setSquadOptions] = useState<string[]>([]);
  const [draftSquad, setDraftSquad] = useState('');
  const [draftLeader, setDraftLeader] = useState('');

  const [kids, setKids] = useState<SquadKid[]>([]);
  const [schedule, setSchedule] = useState<ScheduleItem[]>([]);
  const [filter, setFilterState] = useState<Filter>('all');
  // 記住上次選的篩選，下次打開或重新整理時沿用
  const setFilter = (next: Filter) => {
    setFilterState(next);
    try {
      window.localStorage.setItem(filterKey, next);
    } catch {
      // 略過
    }
  };
  // 報到／聯繫分成頁籤，避免同一張卡片上誤按
  const [activeTab, setActiveTab] = useState<'checkin' | 'contact'>('checkin');
  const [loading, setLoading] = useState(false);
  const [busyRow, setBusyRow] = useState<number | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [updatedAt, setUpdatedAt] = useState('');
  const [now, setNow] = useState(() => new Date());
  const [popup, setPopup] = useState<CheckInInfo[] | null>(null);
  const closePopup = useCallback(() => setPopup(null), []);

  // 讀取這台裝置記住的登入與小隊
  useEffect(() => {
    try {
      const saved = JSON.parse(window.localStorage.getItem(settingsKey) || 'null');
      if (saved?.squad) setSquad(saved.squad);
      if (saved?.leader) setLeader(saved.leader);
      setDraftLeader(saved?.leader || '');
      const savedFilter = window.localStorage.getItem(filterKey);
      if (savedFilter && FILTERS.includes(savedFilter as Filter)) setFilterState(savedFilter as Filter);
    } catch {
      // 無痕模式等情況讀不到就略過
    }
    setReady(true);
  }, [settingsKey, filterKey]);

  const fetchRoster = useCallback(
    async (targetSquad: string) => {
      const response = await fetch(
        `/api/kids/squad/roster?sheetId=${encodeURIComponent(sheetId)}&squad=${encodeURIComponent(targetSquad)}&eventId=${encodeURIComponent(eventId)}${configId ? '&configId=' + encodeURIComponent(configId) : ''}`,
        { cache: 'no-store' }
      );
      return response.json();
    },
    [sheetId]
  );

  // 上次更新時間與名單存在 sessionStorage：重新載入頁面時，10 秒內直接用上次的資料
  const lastLoadKey = `${settingsKey}:lastLoad`;
  const lastLoadAt = useRef(0);
  const [cooldownLeft, setCooldownLeft] = useState(0);

  useEffect(() => {
    if (cooldownLeft <= 0) return;
    const timer = setTimeout(
      () => setCooldownLeft(Math.max(0, Math.ceil((lastLoadAt.current + MIN_REFRESH_MS - Date.now()) / 1000))),
      1000
    );
    return () => clearTimeout(timer);
  }, [cooldownLeft]);

  const applyRoster = useCallback((data: { kids?: SquadKid[]; schedule?: ScheduleItem[] }, at: number) => {
    setKids(data.kids || []);
    setSchedule(data.schedule || []);
    setNow(new Date(at));
    setUpdatedAt(new Date(at).toLocaleTimeString('zh-TW', { hour12: false }));
  }, []);

  /** force：報到等操作後一定要更新；其他情況（手動、自動、回到前景）10 秒內只更新一次 */
  const load = useCallback(async (force = false) => {
    if (!squad) return;
    if (!force && Date.now() - lastLoadAt.current < MIN_REFRESH_MS) {
      setCooldownLeft(Math.ceil((lastLoadAt.current + MIN_REFRESH_MS - Date.now()) / 1000));
      return;
    }
    if (!force && lastLoadAt.current === 0) {
      try {
        const saved = JSON.parse(window.sessionStorage.getItem(lastLoadKey) || 'null');
        if (saved?.squad === squad && Date.now() - saved.at < MIN_REFRESH_MS) {
          lastLoadAt.current = saved.at;
          applyRoster(saved, saved.at);
          setCooldownLeft(Math.ceil((saved.at + MIN_REFRESH_MS - Date.now()) / 1000));
          return;
        }
      } catch {
        // 讀不到就照常載入
      }
    }
    lastLoadAt.current = Date.now();
    setCooldownLeft(Math.ceil(MIN_REFRESH_MS / 1000));
    setLoading(true);
    try {
      const data = await fetchRoster(squad);
      if (!data) return;
      if (!data.success) {
        setError(data.message || '載入失敗');
        return;
      }
      setError(null);
      const at = Date.now();
      applyRoster(data.data, at);
      try {
        window.sessionStorage.setItem(
          lastLoadKey,
          JSON.stringify({ squad, at, kids: data.data.kids || [], schedule: data.data.schedule || [] })
        );
      } catch {
        // 略過
      }
    } catch {
      setError('網路錯誤，請檢查連線後再試');
    } finally {
      setLoading(false);
    }
  }, [fetchRoster, squad, lastLoadKey, applyRoster]);

  // 自動更新：每台裝置錯開時間（避免 30 支手機同一秒一起讀），畫面在背景時暫停，回到前景立即更新
  useEffect(() => {
    void load();
    if (!squad) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const schedule = () => {
      clearTimeout(timer);
      timer = setTimeout(() => {
        if (document.visibilityState === 'visible') void load();
        schedule();
      }, REFRESH_MS + Math.floor(Math.random() * REFRESH_JITTER_MS));
    };
    const onVisible = () => {
      if (document.visibilityState === 'visible') {
        void load();
        schedule();
      }
    };
    schedule();
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      clearTimeout(timer);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [load, squad]);

  // 尚未選小隊：載入小隊清單
  useEffect(() => {
    if (squad) return;
    // 載入失敗（例如多人同時開頁被 Google 限流）時顯示原因，並在 10~20 秒後自動重試，
    // 不需要使用者自己重新整理（大家一起重新整理只會讓限流更嚴重）
    let timer: ReturnType<typeof setTimeout> | undefined;
    let active = true;
    const loadSquads = () => {
      fetchRoster('')
        .then((data) => {
          if (!active) return;
          if (data?.success) {
            setError(null);
            setSquadOptions(data.data.squads || []);
            return;
          }
          setError(data?.message || '小隊清單載入失敗，稍後自動重試');
          timer = setTimeout(loadSquads, 10_000 + Math.floor(Math.random() * 10_000));
        })
        .catch(() => {
          if (!active) return;
          setError('網路錯誤，稍後自動重試');
          timer = setTimeout(loadSquads, 10_000 + Math.floor(Math.random() * 10_000));
        });
    };
    loadSquads();
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [squad, fetchRoster]);

  const saveSettings = (e: React.FormEvent) => {
    e.preventDefault();
    if (!draftSquad || !draftLeader.trim()) return;
    const next = { squad: draftSquad, leader: draftLeader.trim() };
    try {
      window.localStorage.setItem(settingsKey, JSON.stringify(next));
    } catch {
      // 略過
    }
    setSquad(next.squad);
    setLeader(next.leader);
  };

  const changeSquad = () => {
    setDraftSquad(squad);
    setSquad('');
    setKids([]);
    setMessage(null);
    lastLoadAt.current = 0; // 換小隊後要立刻載入新小隊
    setCooldownLeft(0);
  };

  const operator = `小隊長 ${leader}`;
  const householdCancel = useHouseholdCancel({ configId, sheetId, eventId, operator });

  const post = async (url: string, body: Record<string, unknown>) => {
    const response = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ configId, sheetId, eventId, operator, ...body }),
    });
    return response.json();
  };

  const runAction = async (kid: SquadKid, action: 'checkin' | 'cancel' | 'absent' | 'restore' | 'contact') => {
    setBusyRow(kid.rowIndex);
    setMessage(null);
    const identifier = kid.序號 || kid.姓名;
    try {
      if (action === 'checkin') {
        const data = await post('/api/kids/checkin', { identifier, attendeeName: kid.姓名, rowIndex: kid.rowIndex });
        if (!data.success) {
          setMessage(wording(`❌ ${kid.姓名}：${data.message || wording('報到失敗')}`));
        } else {
          setMessage(wording(`✅ ${kid.姓名} 報到成功`));
          setPopup([{ 序號: kid.序號, 姓名: kid.姓名, 到達時間: data.data?.到達時間 || '', 詳細欄位: kid.詳細欄位 }]);
        }
      } else if (action === 'cancel' || action === 'restore') {
        if (action === 'cancel' && kid.已到 === 'TRUE') {
          // 同一戶還有其他已報到的孩子（可能在別的小隊）：先列出來讓小隊長勾選一起取消
          const opened = await householdCancel.open(kid, async (msg) => {
            setMessage(msg);
            await load(true);
          });
          if (opened) return;
        }
        if (action === 'cancel' && !window.confirm(wording(`確定取消 ${kid.姓名} 的報到？`))) return;
        const data = await post('/api/kids/manager/cancel-checkin', { identifier, attendeeName: kid.姓名 });
        setMessage(data.success ? wording(`✅ ${kid.姓名} 已恢復為未報到`) : `❌ ${data.message || '操作失敗'}`);
      } else if (action === 'absent') {
        if (!window.confirm(wording(`確定將 ${kid.姓名} 標記為不會出席？`))) return;
        const data = await post('/api/kids/manager/mark-cancelled', { identifier, attendeeName: kid.姓名 });
        setMessage(data.success ? wording(`✅ ${kid.姓名} 已標記為不會出席`) : `❌ ${data.message || '操作失敗'}`);
      } else {
        const data = await post('/api/kids/manager/toggle-contact', { identifier, attendeeName: kid.姓名 });
        setMessage(data.success ? `✅ 已更新 ${kid.姓名} 的聯繫狀態` : `❌ ${data.message || '操作失敗'}`);
      }
      await load(true);
    } catch {
      setMessage('❌ 網路錯誤，請稍後再試');
    } finally {
      setBusyRow(null);
    }
  };

  const counts = useMemo(() => {
    const arrived = kids.filter((k) => k.已到 === 'TRUE').length;
    const absent = kids.filter((k) => k.已到 === 'CANCELLED').length;
    const pendingList = kids.filter((k) => k.已到 !== 'TRUE' && k.已到 !== 'CANCELLED');
    const toContactList = pendingList.filter((k) => !k.已聯繫);
    return {
      total: kids.length,
      arrived,
      absent,
      pending: pendingList.length,
      toContact: toContactList.length,
      // 同戶只需聯絡一次（由年級最高的手足代表）
      toContactHouseholds: toContactList.filter((k) => !k.由手足聯繫).length,
    };
  }, [kids]);

  const visible = useMemo(() => {
    const rank = (k: SquadKid) => (k.已到 === 'TRUE' ? 1 : k.已到 === 'CANCELLED' ? 2 : 0);
    return kids
      .filter((k) =>
        filter === 'arrived'
          ? k.已到 === 'TRUE'
          : filter === 'absent'
            ? k.已到 === 'CANCELLED'
            : filter === 'pending'
              ? k.已到 !== 'TRUE' && k.已到 !== 'CANCELLED'
              : true
      )
      .sort((a, b) => rank(a) - rank(b) || (Number(a.序號) || 0) - (Number(b.序號) || 0));
  }, [kids, filter]);

  const { currentSlot, nextSlot } = useMemo(() => {
    const nowMin = now.getHours() * 60 + now.getMinutes();
    const withMin = schedule
      .map((s) => {
        const [a, b] = s.time.split('-');
        return { ...s, start: toMinutes(a || ''), end: toMinutes(b || '') };
      })
      .filter((s) => s.start !== null && s.end !== null);
    return {
      currentSlot: withMin.find((s) => (s.start as number) <= nowMin && nowMin <= (s.end as number)),
      nextSlot: withMin.find((s) => (s.start as number) > nowMin),
    };
  }, [schedule, now]);

  const statusBadge = (k: SquadKid) => {
    const base = 'inline-flex shrink-0 items-center whitespace-nowrap rounded-full px-2.5 py-0.5 text-xs font-medium';
    if (k.已到 === 'TRUE')
      return (
        <span className={`${base} bg-green-100 text-green-800`}>
          <UserCheck className="mr-1 h-3 w-3" /> {wording(" 已報到\n        ")}</span>
      );
    if (k.已到 === 'CANCELLED')
      return (
        <span className={`${base} bg-amber-100 text-amber-800`}>
          <Ban className="mr-1 h-3 w-3" /> {wording(" 不會出席\n        ")}</span>
      );
    return (
      <span className={`${base} bg-slate-100 text-slate-800`}>
        <UserX className="mr-1 h-3 w-3" /> {wording(" 未報到\n      ")}</span>
    );
  };

  const shell = (children: React.ReactNode) => (
    <div className="flex min-h-screen flex-col craft-field p-3 sm:p-4 md:p-8">
      <div className="mx-auto w-full min-w-0 max-w-2xl flex-1 space-y-4">
        {activityName && <p className="px-1 text-sm font-semibold text-slate-700">{activityName}</p>}
        {children}
      </div>
      <SiteFooter />
      {householdCancel.dialog}
      {popup && <CheckInResultDialog people={popup} onClose={closePopup} />}
    </div>
  );

  // 活動已封存：只顯示「此活動已關閉」，不顯示任何操作畫面
  if (archived) return <ActivityClosed name={activityName} />;
  if (!ready) return shell(null);

  // 步驟 1：選擇自己的小隊
  if (!squad) {
    return shell(
      <Card className="shadow-md">
        <CardHeader className="px-4 sm:px-6">
          <CardTitle className="flex items-center gap-2 text-xl sm:text-2xl">
            <Users className="h-5 w-5" /> 選擇你的小隊
          </CardTitle>
          <CardDescription>設定會記在這台裝置，之後打開就直接看到你的小隊。</CardDescription>
        </CardHeader>
        <CardContent className="px-4 sm:px-6">
          <form onSubmit={saveSettings} className="space-y-3">
            <label className="block space-y-1">
              <span className="text-sm font-medium">小隊</span>
              <select
                className="h-11 w-full rounded-md border border-input bg-background px-3 text-base"
                value={draftSquad}
                onChange={(e) => setDraftSquad(e.target.value)}
              >
                <option value="">{squadOptions.length ? '請選擇' : '載入中…'}</option>
                {squadOptions.map((s) => (
                  <option key={s} value={s}>
                    {s}
                  </option>
                ))}
              </select>
            </label>
            <label className="block space-y-1">
              <span className="text-sm font-medium">你的名字（記錄在操作日誌）</span>
              <Input value={draftLeader} onChange={(e) => setDraftLeader(e.target.value)} placeholder="例如：王小明" />
            </label>
            {error && <p className="text-sm text-rose-700">{error}</p>}
            <Button type="submit" className="h-11 w-full" disabled={!draftSquad || !draftLeader.trim()}>
              開始
            </Button>
          </form>
        </CardContent>
      </Card>
    );
  }

  // 步驟 2：小隊狀況與操作
  const filters: { key: Filter; label: string; n: number }[] = [
    { key: 'all', label: '全部', n: counts.total },
    { key: 'pending', label: wording('未報到'), n: counts.pending },
    { key: 'arrived', label: wording('已報到'), n: counts.arrived },
    { key: 'absent', label: wording('不會出席'), n: counts.absent },
  ];

  const TABS = [
    { id: 'checkin' as const, label: wording('報到'), active: 'bg-emerald-600 text-white hover:bg-emerald-700' },
    { id: 'contact' as const, label: '聯繫', active: 'bg-blue-600 text-white hover:bg-blue-700' },
  ];
  const tabBorder = activeTab === 'checkin' ? 'border-emerald-400' : 'border-blue-400';
  const switchTab = (tab: 'checkin' | 'contact') => {
    setActiveTab(tab);
    setMessage(null);
  };

  const messageTone = message?.startsWith('✅') ? 'success' : message?.startsWith('❌') ? 'error' : 'info';
  const messageClass = {
    success: 'border-emerald-300 bg-emerald-50 text-emerald-900',
    error: 'border-rose-300 bg-rose-50 text-rose-900',
    info: 'border-amber-300 bg-amber-50 text-amber-900',
  }[messageTone];

  return shell(
    <>
      <Card className="shadow-md">
        <CardHeader className="px-4 pb-3 sm:px-6">
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0">
              <CardTitle className="text-2xl sm:text-3xl">
                小隊 <span className="text-red-600">{squad}</span>
              </CardTitle>
              <CardDescription>小隊長：{leader}</CardDescription>
            </div>
            <Button variant="outline" size="sm" className="shrink-0" onClick={changeSquad}>
              切換小隊
            </Button>
          </div>
        </CardHeader>
        <CardContent className="space-y-3 px-4 sm:px-6">
          {(currentSlot || nextSlot) && (
            <div className="rounded-md border border-sky-200 bg-sky-50 p-3 text-sm">
              <p className="flex items-center gap-1 font-medium text-sky-900">
                <MapPin className="h-4 w-4" /> 目前位置
              </p>
              {currentSlot ? (
                <p className="mt-1 text-base font-semibold text-red-700">
                  {currentSlot.time}　{currentSlot.place}
                  {currentSlot.area && <span className="ml-1 text-xs font-normal text-slate-600">（{currentSlot.area}）</span>}
                </p>
              ) : (
                <p className="mt-1 text-slate-600">目前沒有進行中的時段</p>
              )}
              {nextSlot && (
                <p className="mt-1 text-slate-700">
                  下一站：{nextSlot.time}　{nextSlot.place}
                </p>
              )}
            </div>
          )}

          <div className="grid grid-cols-4 gap-2 text-center">
            <div className="rounded-md bg-slate-100 p-2">
              <div className="text-xs text-slate-600">總人數</div>
              <div className="text-2xl font-bold tabular-nums">{counts.total}</div>
            </div>
            <div className="rounded-md bg-green-100 p-2">
              <div className="text-xs text-green-800">{wording("已報到")}</div>
              <div className="text-2xl font-bold tabular-nums text-green-800">{counts.arrived}</div>
            </div>
            <div className="rounded-md bg-rose-100 p-2">
              <div className="text-xs text-rose-800">{wording("未報到")}</div>
              <div className="text-2xl font-bold tabular-nums text-rose-800">{counts.pending}</div>
            </div>
            <div className="rounded-md bg-amber-100 p-2">
              <div className="text-xs text-amber-800">{wording("不會出席")}</div>
              <div className="text-2xl font-bold tabular-nums text-amber-800">{counts.absent}</div>
            </div>
          </div>
          {counts.pending > 0 && (
            <p className="text-xs text-slate-600">
              {wording('未報到中：待聯繫 ')}{counts.toContactHouseholds}/{counts.toContact} 位（實際需聯絡人數/總人數）、已聯繫 {counts.pending - counts.toContact} 位
            </p>
          )}

          <div className="flex items-center justify-between gap-2">
            <div className="flex flex-wrap gap-1">
              {filters.map((f) => (
                <button
                  key={f.key}
                  type="button"
                  onClick={() => setFilter(f.key)}
                  className={`rounded-full border px-3 py-1 text-sm ${
                    filter === f.key ? 'border-slate-900 bg-slate-900 text-white' : 'border-slate-300 bg-white'
                  }`}
                >
                  {f.label} {f.n}
                </button>
              ))}
            </div>
            <Button
              variant="ghost"
              size="sm"
              onClick={() => void load()}
              disabled={loading || cooldownLeft > 0}
              aria-label={cooldownLeft > 0 ? `${cooldownLeft} 秒後可再重新整理` : '重新整理'}
              title={cooldownLeft > 0 ? `${cooldownLeft} 秒後可再重新整理` : '重新整理'}
            >
              <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} />
              {cooldownLeft > 0 && !loading && <span className="ml-1 text-xs tabular-nums text-slate-500">{cooldownLeft}</span>}
            </Button>
          </div>
          {error && <p className="text-sm text-rose-700">{error}</p>}
        </CardContent>
      </Card>

      {/* 模式頁籤：報到在前（預設），顏色區分 */}
      <div className="grid grid-cols-2 gap-1 rounded-lg bg-slate-100 p-1 shadow-sm" role="tablist" aria-label="小隊操作">
        {TABS.map((tab) => (
          <button
            key={tab.id}
            id={`kids-squad-tab-${tab.id}`}
            type="button"
            role="tab"
            aria-selected={activeTab === tab.id}
            aria-controls="kids-squad-tab-panel"
            tabIndex={activeTab === tab.id ? 0 : -1}
            disabled={busyRow !== null}
            className={`h-12 rounded-md text-base font-semibold transition-colors after:hidden disabled:opacity-50 ${
              activeTab === tab.id ? tab.active : 'text-slate-600 hover:bg-white'
            }`}
            onClick={() => switchTab(tab.id)}
            onKeyDown={(event) => {
              if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
              event.preventDefault();
              const next = event.key === 'Home' ? 'checkin' : event.key === 'End' ? 'contact'
                : tab.id === 'checkin' ? 'contact' : 'checkin';
              switchTab(next);
              document.getElementById(`kids-squad-tab-${next}`)?.focus();
            }}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {/* 回饋訊息：依成功／失敗上色，捲動時停在畫面上方 */}
      {message && (
        <div role="status" className={`sticky top-2 z-10 rounded-md border px-3 py-2 text-sm font-medium shadow-sm ${messageClass}`}>
          {wording(message)}
        </div>
      )}

      <div id="kids-squad-tab-panel" role="tabpanel" aria-labelledby={`kids-squad-tab-${activeTab}`} className="space-y-2">
        {visible.map((k) => {
          const busy = busyRow === k.rowIndex;
          const arrived = k.已到 === 'TRUE';
          const absent = k.已到 === 'CANCELLED';
          return (
            <div key={k.rowIndex} className={`rounded-lg border-2 bg-white p-3 shadow-sm ${tabBorder}`}>
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <p className="text-lg font-semibold">
                    <span className="mr-2 text-sm font-normal text-slate-500">#{k.序號}</span>
                    {k.姓名}
                    {(k.性別 || k.年級) && (
                      <span className="ml-2 text-xs font-normal text-slate-500">
                        {[k.性別, k.年級].filter(Boolean).join('・')}
                      </span>
                    )}
                  </p>
                  {arrived && <p className="text-xs text-slate-500">{wording("報到時間：")}{k.到達時間}</p>}
                </div>
                {statusBadge(k)}
              </div>

              <div className="mt-1 space-y-0.5 text-sm text-slate-700">
                {activeTab === 'checkin' && (k.家長 || k.電話) && (
                  <p className="flex flex-wrap items-center gap-x-2">
                    <span>家長：{k.家長 || '—'}</span>
                    {k.電話 && (
                      <a href={`tel:${k.電話}`} className="inline-flex items-center text-blue-700 underline">
                        <Phone className="mr-1 h-3 w-3" />
                        {k.電話}
                      </a>
                    )}
                    {!arrived && !absent && (
                      <span className={`text-xs ${k.已聯繫 ? 'text-green-700' : 'text-rose-700'}`}>
                        {k.已聯繫 ? '✓ 已聯繫' : k.由手足聯繫 ? `同戶由 ${k.由手足聯繫} 聯繫` : '待聯繫'}
                      </span>
                    )}
                  </p>
                )}
                {k.備註 && <p className="text-xs text-amber-800">備註：{k.備註}</p>}
              </div>

              {activeTab === 'checkin' ? (
                <div className="mt-2 space-y-2 border-t pt-2">
                  {arrived ? (
                    <Button variant="outline" className="w-full border-slate-300 text-slate-700" disabled={busy} onClick={() => runAction(k, 'cancel')}>
                      {wording('取消報到')}
                    </Button>
                  ) : absent ? (
                    <Button variant="outline" className="w-full border-slate-300 text-slate-700" disabled={busy} onClick={() => runAction(k, 'restore')}>
                      {wording('恢復為未報到')}
                    </Button>
                  ) : (
                    <>
                      <Button
                        className="h-12 w-full bg-emerald-600 text-lg font-semibold text-white hover:bg-emerald-700"
                        disabled={busy}
                        onClick={() => runAction(k, 'checkin')}
                      >
                        <UserCheck className="mr-2 h-5 w-5" />
                        {busy ? '處理中…' : wording('報到')}
                      </Button>
                      <Button
                        variant="outline"
                        size="sm"
                        className="border-amber-300 text-amber-700 hover:bg-amber-50"
                        disabled={busy}
                        onClick={() => runAction(k, 'absent')}
                      >
                        <Ban className="mr-1 h-4 w-4" />
                        {wording('標記為不會出席')}
                      </Button>
                    </>
                  )}
                </div>
              ) : (
                <div className="mt-2 space-y-2 border-t pt-2">
                  <div className="rounded-md bg-blue-50 px-3 py-2">
                    <p className="text-xs text-blue-800">家長</p>
                    <p className="text-base font-semibold text-slate-900">{k.家長 || '未填寫'}</p>
                    {k.電話 ? (
                      <a href={`tel:${k.電話.replace(/[^\d+]/g, '')}`} className="mt-1 inline-flex items-center gap-1 text-lg font-bold text-blue-700 underline">
                        <Phone className="h-4 w-4" />
                        {k.電話}
                      </a>
                    ) : (
                      <p className="text-sm text-slate-600">未填寫電話</p>
                    )}
                  </div>
                  {arrived || absent ? (
                    <p className="text-sm text-slate-600">
                      {arrived ? wording('這位兒童已報到，不需要聯繫。') : wording('這位兒童已標記為不會出席。')}
                    </p>
                  ) : k.已聯繫 ? (
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-sm font-medium text-green-700">✓ 已聯繫</span>
                      <Button variant="outline" size="sm" className="border-slate-300 text-slate-700" disabled={busy} onClick={() => runAction(k, 'contact')}>
                        改為待聯繫
                      </Button>
                    </div>
                  ) : (
                    <>
                      {k.由手足聯繫 && (
                        <p className="text-sm text-slate-600">同戶只需聯絡一次，由 {k.由手足聯繫} 代表聯繫；標記任一位已聯繫，同戶手足會一起標記。</p>
                      )}
                      <Button
                        className="h-12 w-full bg-blue-600 text-lg font-semibold text-white hover:bg-blue-700"
                        disabled={busy}
                        onClick={() => runAction(k, 'contact')}
                      >
                        {busy ? '處理中…' : '標記為已聯繫'}
                      </Button>
                    </>
                  )}
                </div>
              )}
            </div>
          );
        })}
        {visible.length === 0 && !loading && <p className="py-6 text-center text-sm text-slate-500">沒有符合的隊員</p>}
      </div>
      <p className="text-center text-xs text-slate-400">每 30 秒自動更新・{updatedAt}</p>
    </>
  );
}
