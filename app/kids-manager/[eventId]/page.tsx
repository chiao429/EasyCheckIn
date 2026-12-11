'use client';

import { useActivityInfo } from '@/components/useActivityWording';

import { useState, useEffect, useCallback, useRef } from 'react';
import { useParams, useSearchParams } from 'next/navigation';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { SiteFooter } from '@/components/SiteFooter';
import {
  CheckInResultDialog,
  FamilyCancelDialog,
  FamilyPickDialog,
  type CheckInInfo,
  type FamilyCandidate,
} from '@/components/CheckInDialogs';
import { Search, UserCheck, UserX, Ban, MapPin, Eraser, Keyboard, Delete, Phone } from 'lucide-react';

interface KidsDetailField {
  標題: string;
  值: string;
}

interface Attendee {
  序號: string;
  姓名: string;
  到達時間: string;
  已到: string;
  需要聯繫?: string;
  詳細欄位?: KidsDetailField[];
  rowIndex?: number;
}

interface SquadScheduleItem {
  area?: string;
  time: string;
  place: string;
}

type SquadScheduleMap = Record<string, SquadScheduleItem[]>;

export default function KidsManagerPage() {
  const { wording, name: activityName } = useActivityInfo();
  const params = useParams();
  const eventId = params.eventId as string;
  const searchParams = useSearchParams();
  const configId = searchParams.get('configId') || undefined;
  const sheetFromQuery = searchParams.get('sheet');

  const [now, setNow] = useState<Date>(() => new Date());

  const [activeTab, setActiveTab] = useState<'contact' | 'checkin'>('checkin');
  const [keyword, setKeyword] = useState('');
  const [staffName, setStaffName] = useState('');
  // 名稱輸入框：沒有已存的名稱時保持展開，按「完成」後才縮成一行
  const [editingStaff, setEditingStaff] = useState(true);
  const [results, setResults] = useState<Attendee[]>([]);
  const [selected, setSelected] = useState<Attendee | null>(null);
  const [loading, setLoading] = useState(false);
  const [actionLoading, setActionLoading] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [showDetails, setShowDetails] = useState(false);

  // 報到成功的報名資訊視窗、同一家庭一起報到
  const [popup, setPopup] = useState<CheckInInfo[] | null>(null);
  const [family, setFamily] = useState<FamilyCandidate[] | null>(null);
  const [picked, setPicked] = useState<Set<number>>(new Set());
  const [cancelFamily, setCancelFamily] = useState<FamilyCandidate[] | null>(null);
  const [cancelPicked, setCancelPicked] = useState<Set<number>>(new Set());
  const closePopup = useCallback(() => setPopup(null), []);
  // 最近的報到紀錄：最新在前，最多保留 3 筆（存在這台裝置的瀏覽器）
  const HISTORY_LIMIT = 3;
  type CheckInRecord = { 時間: string; 操作人員: string; people: CheckInInfo[]; 不會出席?: string[] };
  const lastKey = `easycheck_kids_last_checkin:${eventId}`;
  const [history, setHistory] = useState<CheckInRecord[]>([]);
  useEffect(() => {
    try {
      const raw = window.localStorage.getItem(lastKey);
      if (!raw) return;
      const parsed = JSON.parse(raw);
      // 舊版只存一筆物件，轉成陣列
      setHistory((Array.isArray(parsed) ? parsed : [parsed]).slice(0, HISTORY_LIMIT));
    } catch {
      // 無痕模式等情況讀不到就略過
    }
  }, [lastKey]);
  const rememberCheckIn = (people: CheckInInfo[], absent: string[] = []) => {
    const record: CheckInRecord = {
      時間: new Date().toLocaleTimeString('zh-TW', { hour: '2-digit', minute: '2-digit', hour12: false }),
      操作人員: staffName,
      people,
      ...(absent.length ? { 不會出席: absent } : {}),
    };
    setHistory((prev) => {
      const next = [record, ...prev].slice(0, HISTORY_LIMIT);
      try {
        window.localStorage.setItem(lastKey, JSON.stringify(next));
      } catch {
        // 略過
      }
      return next;
    });
  };
  const searchInputRef = useRef<HTMLInputElement>(null);
  // 數字鍵盤（快速輸入序號），展開狀態記在這台裝置
  const KEYPAD_KEY = 'easycheck_kids_manager_keypad';
  const [showKeypad, setShowKeypad] = useState(false);
  useEffect(() => {
    try {
      setShowKeypad(window.localStorage.getItem(KEYPAD_KEY) === '1');
    } catch {
      // 略過
    }
  }, []);
  const toggleKeypad = () => {
    setShowKeypad((v) => {
      try {
        window.localStorage.setItem(KEYPAD_KEY, v ? '0' : '1');
      } catch {
        // 略過
      }
      return !v;
    });
  };

  const [squadSchedule, setSquadSchedule] = useState<SquadScheduleMap | null>(null);
  const [squadLookupLoading, setSquadLookupLoading] = useState(false);
  const [squadLookupError, setSquadLookupError] = useState<string | null>(null);
  const [squadLookupResult, setSquadLookupResult] = useState<SquadScheduleItem[] | null>(null);

  const effectiveSheetId = sheetFromQuery || process.env.GOOGLE_SHEET_ID || eventId;

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const saved = window.localStorage.getItem('easycheck_kids_manager_staff_name');
    if (saved) {
      setStaffName(saved);
      setEditingStaff(false);
    }
  }, []);

  const handleStaffNameChange = (value: string) => {
    setStaffName(value);
    if (typeof window !== 'undefined') {
      window.localStorage.setItem('easycheck_kids_manager_staff_name', value);
    }
  };

  const getSquadLabel = (attendee: Attendee | null) => {
    if (!attendee || !attendee.詳細欄位 || attendee.詳細欄位.length === 0) return null;
    const first = attendee.詳細欄位[0];
    if (!first || (!first.標題 && !first.值)) return null;
    return (
      <p className="text-sm text-slate-800 mt-2 font-semibold">
        {first.標題 || '所屬小隊'}：
        <span className="ml-1 text-red-600 text-base font-bold">
          {first.值 || '未填寫'}
        </span>
      </p>
    );
  };

  const getSquadCodeFromSelected = (attendee: Attendee | null) => {
    if (!attendee || !attendee.詳細欄位 || attendee.詳細欄位.length === 0) return '';
    const first = attendee.詳細欄位[0];
    return (first?.值 || '').toString().trim();
  };

  // 小隊時間表：優先讀活動試算表的「小隊時間表」分頁，沒有分頁時用 public/groupSchedule.json
  // 快取 30 秒，試算表修改後很快就會生效
  const [scheduleLoadedAt, setScheduleLoadedAt] = useState(0);
  const loadSquadScheduleIfNeeded = async () => {
    if (squadSchedule && Date.now() - scheduleLoadedAt < 30_000) return squadSchedule;
    setSquadLookupLoading(true);
    setSquadLookupError(null);
    try {
      const response = await fetch(`/api/kids/schedule?sheetId=${encodeURIComponent(effectiveSheetId)}&eventId=${encodeURIComponent(eventId)}${configId ? '&configId=' + encodeURIComponent(configId) : ''}`);
      const result = await response.json();
      if (!result.success) {
        throw new Error(result.message || `讀取小隊地點資料失敗（HTTP ${response.status}）`);
      }
      let data = result.data as SquadScheduleMap | null;
      if (result.source === 'file') {
        const fileResponse = await fetch('/groupSchedule.json');
        if (!fileResponse.ok) throw new Error(`讀取小隊地點資料失敗（HTTP ${fileResponse.status}）`);
        data = (await fileResponse.json()) as SquadScheduleMap;
      }
      setSquadSchedule(data);
      setScheduleLoadedAt(Date.now());
      return data;
    } catch (error) {
      console.error('Load squad schedule error:', error);
      setSquadLookupError(
        error instanceof Error && error.message ? error.message : '讀取小隊地點資料失敗，請確認「小隊時間表」分頁格式正確'
      );
      return squadSchedule;
    } finally {
      setSquadLookupLoading(false);
    }
  };

  const handleSquadLookup = async (code: string) => {
    setNow(new Date());
    const normalized = code.trim().toUpperCase();
    if (!normalized) {
      setSquadLookupError('此兒童尚未填寫小隊代碼');
      setSquadLookupResult(null);
      return;
    }

    setSquadLookupError(null);
    setSquadLookupResult(null);

    const scheduleMap = await loadSquadScheduleIfNeeded();
    if (!scheduleMap) return;

    const result = scheduleMap[normalized];
    if (!result || result.length === 0) {
      setSquadLookupError(`查無小隊「${normalized}」的地點資料`);
      return;
    }
    setSquadLookupResult(result);
  };

  const toMinutesOfDay = (hhmm: string) => {
    const [h, m] = hhmm.split(':').map((v) => parseInt(v, 10));
    if (Number.isNaN(h) || Number.isNaN(m)) return null;
    return h * 60 + m;
  };

  const isNowInTimeRange = (range: string) => {
    const [startRaw, endRaw] = range.split('-').map((s) => s.trim());
    if (!startRaw || !endRaw) return false;
    const startMin = toMinutesOfDay(startRaw);
    const endMin = toMinutesOfDay(endRaw);
    if (startMin === null || endMin === null) return false;

    const nowMin = now.getHours() * 60 + now.getMinutes();
    return nowMin >= startMin && nowMin <= endMin;
  };

  // 清空搜尋，準備下一筆
  const resetSearch = () => {
    setKeyword('');
    setResults([]);
    setSelected(null);
    setShowDetails(false);
    setSquadLookupResult(null);
    setSquadLookupError(null);
    setTimeout(() => searchInputRef.current?.focus(), 0);
  };

  type FamilyApiMember = {
    rowIndex: number;
    序號: string;
    姓名: string;
    已到: string;
    到達時間: string;
    小隊: string;
    詳細欄位: KidsDetailField[];
  };

  const fetchHousehold = async (rowIndex: number): Promise<Attendee[]> => {
    const res = await fetch('/api/kids/family', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ configId, sheetId: effectiveSheetId, eventId, rowIndex }),
    });
    const data = await res.json();
    if (!data.success || data.data.others.length === 0) return [];
    return ([data.data.main, ...data.data.others] as FamilyApiMember[])
      .map(({ 小隊: _小隊, ...m }) => m)
      .sort((a, b) => (Number(a.序號) || 0) - (Number(b.序號) || 0));
  };

  // 代為報到：同一戶有其他兄弟姊妹時讓工作人員勾選一起報到
  const handleManagerCheckIn = async () => {
    if (!selected || !effectiveSheetId) return;
    if (selected.已到 === 'TRUE') {
      setMessage(wording(`❌ ${selected.姓名} 已於 ${selected.到達時間} 報到，不可重複報到`));
      return;
    }
    if (typeof selected.rowIndex === 'number') {
      setActionLoading(true);
      setMessage(null);
      try {
        const members = await fetchHousehold(selected.rowIndex);
        if (members.length > 1) {
          const list: FamilyCandidate[] = members.map((m) => ({
            rowIndex: m.rowIndex as number,
            序號: m.序號,
            姓名: m.姓名,
            已到: m.已到,
            已聯繫: m.需要聯繫 === 'TRUE',
            到達時間: m.到達時間,
            備註: m.詳細欄位?.[0]?.值 ? `小隊 ${m.詳細欄位[0].值}` : undefined,
          }));
          setFamily(list);
          setPicked(new Set(list.filter((m) => m.已到 !== 'TRUE').map((m) => m.rowIndex)));
          setActionLoading(false);
          return;
        }
      } catch (error) {
        // 查不到家人時直接走單人報到
        console.error('Kids family lookup error:', error);
      }
      setActionLoading(false);
    }
    await checkInSelectedOnly();
  };

  const handleFamilyCheckIn = async () => {
    if (!family || !selected) return;
    const targets = family.filter((m) => picked.has(m.rowIndex)).map((m) => ({ rowIndex: m.rowIndex, 姓名: m.姓名 }));
    if (targets.length === 0) return;
    // 同戶未勾選（且尚未報到）的孩子視為缺席，標記為不會出席
    const absentTargets = family
      .filter((m) => !picked.has(m.rowIndex) && m.已到 !== 'TRUE')
      .map((m) => ({ rowIndex: m.rowIndex, 姓名: m.姓名 }));
    setActionLoading(true);
    try {
      const res = await fetch('/api/kids/checkin/batch', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ configId, sheetId: effectiveSheetId, targets, absentTargets, eventId, operator: staffName }),
      });
      const data = await res.json();
      const skippedText = (data.skipped || []).map((x: { 姓名: string; reason: string }) => `${x.姓名}：${x.reason}`).join('；');
      setFamily(null);
      if (data.success) {
        const absentNames: string[] = (data.markedAbsent || []).map((a: { 姓名: string }) => a.姓名);
        setMessage(
          wording(`✅ 已由工作人員代為報到 ${data.data.length} 位（兒童）`) +
            (absentNames.length ? wording(`；標記不會出席：${absentNames.join('、')}`) : '') +
            (skippedText ? `；${skippedText}` : '')
        );
        setPopup(data.data as CheckInInfo[]);
        rememberCheckIn(data.data as CheckInInfo[], absentNames);
        resetSearch();
      } else {
        setMessage(wording(`❌ 報到失敗：${data.message || '未知錯誤'}`));
      }
    } catch (error) {
      console.error('Kids family check-in error:', error);
      setMessage(wording('❌ 代為報到時發生錯誤'));
    } finally {
      setActionLoading(false);
    }
  };

  const checkInSelectedOnly = async () => {
    if (!selected || !effectiveSheetId) return;
    setActionLoading(true);
    setMessage(null);

    try {
      const response = await fetch('/api/kids/checkin', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          configId,
          sheetId: effectiveSheetId,
          identifier: selected.序號 || selected.姓名,
          eventId,
          attendeeName: selected.姓名,
          operator: staffName,
          rowIndex: selected.rowIndex,
        }),
      });
      const data = await response.json();
      if (data.success) {
        setMessage(wording('✅ 已由工作人員代為報到（兒童）'));
        const people: CheckInInfo[] = [
          {
            序號: selected.序號,
            姓名: selected.姓名,
            到達時間: data.data?.到達時間 || '',
            詳細欄位: selected.詳細欄位,
          },
        ];
        setPopup(people);
        rememberCheckIn(people);
        resetSearch();
      } else {
        setMessage(wording(`❌ 報到失敗：${data.message || '未知錯誤'}`));
      }
    } catch (error) {
      console.error('Kids manager check-in error:', error);
      setMessage(wording('❌ 代為報到時發生錯誤'));
    } finally {
      setActionLoading(false);
    }
  };

  // 取消報到：同一戶有其他兄弟姊妹時，列出全戶讓工作人員勾選要一起取消的人
  const handleCancelCheckIn = async () => {
    if (!selected || !effectiveSheetId) return;
    if (typeof selected.rowIndex === 'number') {
      setActionLoading(true);
      setMessage(null);
      try {
        const members = await fetchHousehold(selected.rowIndex);
        if (members.length > 1) {
          const list: FamilyCandidate[] = members.map((m) => ({
            rowIndex: m.rowIndex as number,
            序號: m.序號,
            姓名: m.姓名,
            已到: m.已到,
            到達時間: m.到達時間,
            備註: m.詳細欄位?.[0]?.值 ? `小隊 ${m.詳細欄位[0].值}` : undefined,
          }));
          setCancelFamily(list);
          // 預設勾選與目前這位狀態相同的家人（通常是一起報到的兄弟姊妹）
          setCancelPicked(new Set(list.filter((m) => m.已到 === selected.已到).map((m) => m.rowIndex)));
          setActionLoading(false);
          return;
        }
      } catch (error) {
        // 查不到家人時直接取消這一位
        console.error('Kids family lookup error:', error);
      }
      setActionLoading(false);
    }
    await cancelSelectedOnly();
  };

  const handleFamilyCancel = async () => {
    if (!cancelFamily || !selected) return;
    const targets = cancelFamily.filter((m) => cancelPicked.has(m.rowIndex));
    if (targets.length === 0) return;
    setActionLoading(true);
    setMessage(null);
    const done: string[] = [];
    const failed: string[] = [];
    try {
      // 依序處理，避免同時寫入同一份名單
      for (const m of targets) {
        try {
          const response = await fetch('/api/kids/manager/cancel-checkin', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              configId,
              sheetId: effectiveSheetId,
              identifier: m.序號 || m.姓名,
              eventId,
              attendeeName: m.姓名,
              operator: staffName,
            }),
          });
          const data = await response.json();
          (data.success ? done : failed).push(m.姓名);
        } catch {
          failed.push(m.姓名);
        }
      }
      setCancelFamily(null);
      setMessage(
        (done.length ? wording(`✅ 已取消報到 ${done.length} 位，狀態恢復為未報到：${done.join('、')}`) : '') +
          (failed.length ? `${done.length ? '；' : ''}${wording(`❌ 取消失敗：${failed.join('、')}，請稍等 10 秒後再重試`)}` : '')
      );
      await refreshSelected(selected.序號 || selected.姓名);
    } finally {
      setActionLoading(false);
    }
  };

  const cancelSelectedOnly = async () => {
    if (!selected || !effectiveSheetId) return;
    setActionLoading(true);
    setMessage(null);

    try {
      const response = await fetch('/api/kids/manager/cancel-checkin', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          configId,
          sheetId: effectiveSheetId,
          identifier: selected.序號 || selected.姓名,
          eventId,
          attendeeName: selected.姓名,
          operator: staffName,
        }),
      });
      const data = await response.json();
      if (data.success) {
        setMessage(wording('✅ 已取消報到，狀態恢復為未報到（兒童）'));
        await refreshSelected(selected.序號 || selected.姓名);
      } else {
        setMessage(wording(`❌ 取消報到失敗：${data.message || '請稍等 10 秒後再重試'}`));
      }
    } catch (error) {
      console.error('Kids manager cancel check-in error:', error);
      setMessage(wording('❌ 取消報到時發生錯誤'));
    } finally {
      setActionLoading(false);
    }
  };

  const handleMarkCancelled = async () => {
    if (!selected || !effectiveSheetId) return;
    setActionLoading(true);
    setMessage(null);

    try {
      const response = await fetch('/api/kids/manager/mark-cancelled', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          configId,
          sheetId: effectiveSheetId,
          identifier: selected.序號 || selected.姓名,
          eventId,
          attendeeName: selected.姓名,
          operator: staffName,
        }),
      });
      const data = await response.json();
      if (data.success) {
        setMessage(wording('✅ 已標記為不會出席（兒童）'));
        await refreshSelected(selected.序號 || selected.姓名);
      } else {
        setMessage(`❌ 標記失敗：${data.message || '未知錯誤'}`);
      }
    } catch (error) {
      console.error('Kids manager mark cancelled error:', error);
      setMessage(wording('❌ 標記不會出席時發生錯誤'));
    } finally {
      setActionLoading(false);
    }
  };

  const handleMarkContacted = async () => {
    if (!selected || !effectiveSheetId || actionLoading) return;
    const identifier = selected.序號 || selected.姓名;
    setActionLoading(true);
    setMessage(null);

    try {
      const response = await fetch('/api/kids/manager/toggle-contact', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          configId,
          sheetId: effectiveSheetId,
          eventId,
          identifier,
          attendeeName: selected.姓名,
          operator: staffName,
          markContacted: true,
        }),
      });
      const data = await response.json();
      if (!response.ok || !data.success) throw new Error(data.message || '標記為已聯繫失敗');
      const updatedRows = new Set<number>(data.updatedRows);
      setResults(current => current.map(attendee =>
        attendee.rowIndex !== undefined && updatedRows.has(attendee.rowIndex)
          ? { ...attendee, 需要聯繫: 'TRUE' } : attendee));
      setSelected(current => current === selected ? { ...current, 需要聯繫: 'TRUE' } : current);
      setMessage('✅ 已標記為已聯繫');
    } catch (error) {
      setMessage(`❌ ${error instanceof Error ? error.message : '標記為已聯繫失敗'}`);
    } finally {
      setActionLoading(false);
    }
  };

  const handleSearch = () => searchFor(keyword);

  const searchFor = async (keyword: string) => {
    if (!keyword.trim()) {
      setMessage('請先輸入序號或姓名再搜尋');
      return;
    }
    if (!effectiveSheetId) {
      setMessage('缺少 sheetId，請確認網址有帶 ?sheet= 參數');
      return;
    }

    setLoading(true);
    setMessage(null);
    setSelected(null);

    try {
      const response = await fetch(
        `/api/kids/search?sheetId=${encodeURIComponent(effectiveSheetId)}&query=${encodeURIComponent(
          keyword.trim()
        )}&eventId=${encodeURIComponent(eventId)}${configId ? '&configId=' + encodeURIComponent(configId) : ''}`
      );
      const data = await response.json();

      if (data.success) {
        setResults(data.data || []);
        if (data.data && data.data.length === 1) {
          setSelected(data.data[0]);
        }
        if (!data.data || data.data.length === 0) {
          setMessage('找不到符合的資料，請確認序號或姓名');
        }
      } else {
        setMessage(data.message || '搜尋失敗');
      }
    } catch (error) {
      console.error('Kids manager search error:', error);
      setMessage('搜尋過程發生錯誤，請稍後再試');
    } finally {
      setLoading(false);
    }
  };

  const refreshSelected = async (identifier: string) => {
    if (!effectiveSheetId) return;
    try {
      const response = await fetch(
        `/api/kids/search?sheetId=${encodeURIComponent(effectiveSheetId)}&query=${encodeURIComponent(
          identifier
        )}&eventId=${encodeURIComponent(eventId)}${configId ? '&configId=' + encodeURIComponent(configId) : ''}`
      );
      const data = await response.json();
      if (data.success && data.data && data.data.length > 0) {
        setSelected(data.data[0]);
        setShowDetails(false);
      }
    } catch (error) {
      console.error('Kids manager refresh selected error:', error);
    }
  };

  const getStatusLabel = (attendee: Attendee | null) => {
    if (!attendee) return null;
    if (attendee.已到 === 'TRUE') {
      return (
        <span className="inline-flex shrink-0 items-center whitespace-nowrap px-2.5 py-0.5 rounded-full text-xs font-medium bg-green-100 text-green-800">
          <UserCheck className="w-3 h-3 mr-1" /> {wording(" 已報到\n        ")}</span>
      );
    }
    if (attendee.已到 === 'CANCELLED') {
      return (
        <span className="inline-flex shrink-0 items-center whitespace-nowrap px-2.5 py-0.5 rounded-full text-xs font-medium bg-amber-100 text-amber-800">
          <Ban className="w-3 h-3 mr-1" /> {wording(" 不會出席\n        ")}</span>
      );
    }
    if (attendee.需要聯繫 === 'TRUE') {
      return <span className="inline-flex shrink-0 items-center whitespace-nowrap rounded-full bg-blue-100 px-2.5 py-0.5 text-xs font-medium text-blue-800">
        {wording('已聯繫（未簽到）')}
      </span>;
    }
    return (
      <span className="inline-flex shrink-0 items-center whitespace-nowrap px-2.5 py-0.5 rounded-full text-xs font-medium bg-slate-100 text-slate-800">
        <UserX className="w-3 h-3 mr-1" /> {wording(" 未報到\n      ")}</span>
    );
  };

  const isPending = (attendee: Attendee) => attendee.已到 !== 'TRUE' && attendee.已到 !== 'CANCELLED';

  const getParentInfo = (attendee: Attendee) => {
    const detail = attendee.詳細欄位 || [];
    const phone = detail.find((f) => f.標題.includes('電話'))?.值?.trim() || '';
    const parent = detail.find((f) => f.標題.includes('家長') && !f.標題.includes('電話'))?.值?.trim() || '';
    return { parent, phone };
  };

  const confirmMarkCancelled = () => {
    if (!selected) return;
    if (!window.confirm(wording(`確定將 ${selected.姓名} 標記為不會出席？`))) return;
    void handleMarkCancelled();
  };

  const messageTone = message?.startsWith('✅') ? 'success' : message?.startsWith('❌') ? 'error' : 'info';
  const messageClass = {
    success: 'border-emerald-300 bg-emerald-50 text-emerald-900',
    error: 'border-rose-300 bg-rose-50 text-rose-900',
    info: 'border-amber-300 bg-amber-50 text-amber-900',
  }[messageTone];

  const TABS = [
    { id: 'checkin' as const, label: wording('報到'), active: 'bg-emerald-600 text-white hover:bg-emerald-700' },
    { id: 'contact' as const, label: '聯繫', active: 'bg-blue-600 text-white hover:bg-blue-700' },
  ];
  const tabBorder = activeTab === 'checkin' ? 'border-emerald-400' : 'border-blue-400';
  const showStaffInput = editingStaff || !staffName.trim();

  return (
    <div className="min-h-screen craft-field p-3 sm:p-4 md:p-8 flex flex-col">
      <div className="w-full max-w-2xl mx-auto space-y-6 flex-1 min-w-0">
        {/* 活動名稱：與小隊長頁相同，放在卡片上方獨立一行 */}
        {activityName && <p className="-mb-3 px-1 text-sm font-semibold text-slate-700">{activityName}</p>}
        <Card className="shadow-md">
          <CardHeader className="px-4 sm:px-6">
            <CardTitle className="text-xl sm:text-2xl">兒童 Manager（現場工作人員工具）</CardTitle>
            <CardDescription>
              {wording("\n              給現場工作人員使用的兒童報到介面，用來協助快速查詢與報到。\n              ")}<br />
              <span className="text-amber-600 font-medium">第一次查詢會比較久，請稍等。</span>
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4 px-4 sm:px-6">
            {/* 1. 工作人員：填過後縮成一行 */}
            {showStaffInput ? (
              <div className="space-y-2">
                <label className="text-sm font-medium" htmlFor="kids-manager-staff">工作人員名稱</label>
                <div className="flex gap-2">
                  <Input
                    id="kids-manager-staff"
                    placeholder="例如：兒童組 A、小華..."
                    value={staffName}
                    onChange={(e) => handleStaffNameChange(e.target.value)}
                    onKeyDown={(e) => e.key === 'Enter' && staffName.trim() && setEditingStaff(false)}
                    className="max-w-xs"
                    autoFocus={editingStaff}
                  />
                  {staffName.trim() && (
                    <Button type="button" variant="outline" onClick={() => setEditingStaff(false)}>完成</Button>
                  )}
                </div>
                {!staffName.trim() && (
                  <p className="text-xs text-amber-700 bg-amber-50 border border-amber-200 rounded-md px-3 py-2">
                    {wording("\n                請先輸入工作人員名稱，之後即可使用下方的搜尋與代為報到功能。名稱會保存在這台裝置的瀏覽器中，下次開啟會自動帶入。\n              ")}</p>
                )}
              </div>
            ) : (
              <div className="flex items-center justify-between gap-2 rounded-md bg-slate-50 px-3 py-2 text-sm">
                <span>工作人員：<span className="font-semibold">{staffName}</span></span>
                <Button type="button" variant="ghost" size="sm" onClick={() => setEditingStaff(true)}>更換</Button>
              </div>
            )}

            {staffName.trim() && (
              <>
                {/* 2. 模式頁籤：報到在前（預設），顏色區分 */}
                <div className="grid grid-cols-2 gap-1 rounded-lg bg-slate-100 p-1" role="tablist" aria-label="兒童操作">
                  {TABS.map((tab) => (
                    <button
                      key={tab.id}
                      id={`kids-manager-tab-${tab.id}`}
                      type="button"
                      role="tab"
                      aria-selected={activeTab === tab.id}
                      aria-controls="kids-manager-tab-panel"
                      tabIndex={activeTab === tab.id ? 0 : -1}
                      disabled={actionLoading}
                      className={`h-12 rounded-md text-base font-semibold transition-colors after:hidden disabled:opacity-50 ${
                        activeTab === tab.id ? tab.active : 'text-slate-600 hover:bg-white'
                      }`}
                      onClick={() => { setActiveTab(tab.id); setMessage(null); }}
                      onKeyDown={(event) => {
                        if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
                        event.preventDefault();
                        const next = event.key === 'Home' ? 'checkin' : event.key === 'End' ? 'contact'
                          : tab.id === 'checkin' ? 'contact' : 'checkin';
                        setActiveTab(next);
                        setMessage(null);
                        document.getElementById(`kids-manager-tab-${next}`)?.focus();
                      }}
                    >
                      {tab.label}
                    </button>
                  ))}
                </div>

                <div id="kids-manager-tab-panel" role="tabpanel" aria-labelledby={`kids-manager-tab-${activeTab}`} className="space-y-4">
                  {/* 3. 回饋訊息：依成功／失敗上色 */}
                  {message && (
                    <div role="status" className={`rounded-md border px-3 py-2 text-sm font-medium whitespace-pre-line ${messageClass}`}>
                      {wording(message)}
                    </div>
                  )}

                  {/* 4. 搜尋結果放在搜尋框上方：多筆清單在上，選中的卡片在下 */}
                  {results.length > 1 && (
                    <div className="space-y-2">
                      <p className="text-xs text-slate-600">找到多筆結果，請選擇其中一筆：</p>
                      <div className="border rounded-md divide-y bg-white">
                        {results.map((attendee, index) => (
                          <button
                            key={`${attendee.序號}-${index}`}
                            type="button"
                            className={`w-full text-left px-3 py-2 text-sm hover:bg-slate-50 flex items-center justify-between ${
                              selected &&
                              selected.序號 === attendee.序號 &&
                              selected.姓名 === attendee.姓名
                                ? 'bg-slate-100'
                                : ''
                            }`}
                            onClick={() => {
                              setSelected(attendee);
                              setShowDetails(false);
                              setSquadLookupResult(null);
                              setSquadLookupError(null);
                            }}
                          >
                            <span>
                              <span className="font-medium mr-2">{attendee.序號}</span>
                              <span>{attendee.姓名}</span>
                            </span>
                            {getStatusLabel(attendee)}
                          </button>
                        ))}
                      </div>
                    </div>
                  )}

                  {selected && (
                    <div className={`p-3 sm:p-4 rounded-md border-2 bg-white space-y-3 ${tabBorder}`}>
                      {/* 已報到：在卡片最上方明顯提示，避免重複處理 */}
                      {selected.已到 === 'TRUE' && (
                        <div role="status" className="flex items-center gap-2 rounded-md border border-emerald-300 bg-emerald-50 px-3 py-2 text-base font-semibold text-emerald-800">
                          <UserCheck className="w-5 h-5 shrink-0" />
                          {wording('已經報到')}
                        </div>
                      )}
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <p className="text-xs text-slate-500">序號 {selected.序號}</p>
                          <p className="text-xl font-bold text-slate-900">{selected.姓名}</p>
                          <p className="text-xs text-slate-600 mt-1">
                            {wording("報到時間：")}{selected.到達時間 || wording('尚未報到')}
                          </p>
                          {getSquadLabel(selected)}
                        </div>
                        {getStatusLabel(selected)}
                      </div>

                      {activeTab === 'checkin' && (
                        <div className="space-y-2 pt-2 border-t">
                          {isPending(selected) && (
                            <Button
                              className="h-14 w-full bg-emerald-600 text-lg font-semibold text-white hover:bg-emerald-700"
                              onClick={handleManagerCheckIn}
                              disabled={actionLoading}
                            >
                              <UserCheck className="w-5 h-5 mr-2" />
                              {actionLoading ? '處理中...' : wording('報到（兒童）')}
                            </Button>
                          )}
                          {selected.已到 === 'TRUE' && (
                            <Button variant="outline" className="w-full border-slate-300 text-slate-700" onClick={handleCancelCheckIn} disabled={actionLoading}>
                              {wording('取消報到（允許重報）')}
                            </Button>
                          )}
                          {selected.已到 === 'CANCELLED' && (
                            <Button variant="outline" className="w-full border-slate-300 text-slate-700" onClick={handleCancelCheckIn} disabled={actionLoading}>
                              {wording('恢復為未報到')}
                            </Button>
                          )}
                          <div className="flex flex-wrap gap-2">
                            {isPending(selected) && (
                              <Button
                                variant="outline"
                                size="sm"
                                className="border-amber-300 text-amber-700 hover:bg-amber-50"
                                onClick={confirmMarkCancelled}
                                disabled={actionLoading}
                              >
                                <Ban className="w-4 h-4 mr-1" />
                                {wording('標記為不會出席')}
                              </Button>
                            )}
                            <Button
                              variant="outline"
                              size="sm"
                              className="border-slate-300 text-slate-700 hover:bg-slate-100"
                              onClick={() => handleSquadLookup(getSquadCodeFromSelected(selected))}
                              disabled={squadLookupLoading}
                            >
                              <MapPin className="w-4 h-4 mr-1" />
                              {squadLookupLoading ? '查詢中...' : '查詢小隊地點'}
                            </Button>
                            <Button
                              variant="outline"
                              size="sm"
                              className="border-slate-300 text-slate-700 hover:bg-slate-100"
                              onClick={() => setShowDetails((prev) => !prev)}
                            >
                              {showDetails ? '隱藏詳細資訊' : '顯示詳細資訊'}
                            </Button>
                          </div>
                        </div>
                      )}

                      {activeTab === 'contact' && (() => {
                        const { parent, phone } = getParentInfo(selected);
                        return (
                          <div className="space-y-3 pt-2 border-t">
                            <div className="rounded-md bg-blue-50 px-3 py-2">
                              <p className="text-xs text-blue-800">家長</p>
                              <p className="text-base font-semibold text-slate-900">{parent || '未填寫'}</p>
                              {phone ? (
                                <a href={`tel:${phone.replace(/[^\d+]/g, '')}`} className="mt-1 inline-flex items-center gap-1 text-lg font-bold text-blue-700 underline">
                                  <Phone className="w-4 h-4" />
                                  {phone}
                                </a>
                              ) : (
                                <p className="text-sm text-slate-600">未填寫電話</p>
                              )}
                            </div>
                            {isPending(selected) ? (
                              <Button
                                className="h-14 w-full bg-blue-600 text-lg font-semibold text-white hover:bg-blue-700"
                                onClick={handleMarkContacted}
                                disabled={actionLoading || selected.需要聯繫 === 'TRUE'}
                              >
                                {selected.需要聯繫 === 'TRUE' ? '已聯繫' : actionLoading ? '處理中...' : '標記為已聯繫'}
                              </Button>
                            ) : (
                              <p className="text-sm text-slate-600">
                                {selected.已到 === 'TRUE' ? wording('這位兒童已報到，不需要聯繫。') : wording('這位兒童已標記為不會出席。')}
                              </p>
                            )}
                            <Button
                              variant="outline"
                              size="sm"
                              className="border-slate-300 text-slate-700 hover:bg-slate-100"
                              onClick={() => setShowDetails((prev) => !prev)}
                            >
                              {showDetails ? '隱藏詳細資訊' : '顯示詳細資訊'}
                            </Button>
                          </div>
                        );
                      })()}

                      {(squadLookupError || squadLookupResult) && (
                        <div className="pt-3 border-t space-y-2">
                          {squadLookupError && (
                            <p className="text-xs text-rose-700 whitespace-pre-line">{squadLookupError}</p>
                          )}

                          {squadLookupResult && (
                            <div className="border rounded-md bg-white">
                              <div className="overflow-x-auto">
                                <table className="w-full text-xs">
                                  <thead className="bg-slate-50 text-slate-600">
                                    <tr className="text-left">
                                      <th className="px-2 sm:px-3 py-2 font-medium whitespace-nowrap">區域</th>
                                      <th className="px-2 sm:px-3 py-2 font-medium whitespace-nowrap">時間</th>
                                      <th className="px-2 sm:px-3 py-2 font-medium">地點</th>
                                    </tr>
                                  </thead>
                                  <tbody className="divide-y">
                                    {squadLookupResult.map((item, idx) => {
                                      const isNow = isNowInTimeRange(item.time);
                                      return (
                                        <tr
                                          key={`${item.time}-${idx}`}
                                          className={isNow ? 'bg-red-50 text-red-700' : 'text-slate-800'}
                                        >
                                          <td className="px-2 sm:px-3 py-2 align-top whitespace-nowrap">
                                            {item.area || '-'}
                                          </td>
                                          <td className={`px-2 sm:px-3 py-2 align-top whitespace-nowrap ${isNow ? 'font-semibold' : ''}`}>
                                            {item.time}
                                          </td>
                                          <td className={`px-2 sm:px-3 py-2 align-top ${isNow ? 'font-semibold' : 'text-slate-700'}`}>
                                            <span className="break-words">{item.place}</span>
                                          </td>
                                        </tr>
                                      );
                                    })}
                                  </tbody>
                                </table>
                              </div>
                            </div>
                          )}
                        </div>
                      )}

                      {showDetails && selected.詳細欄位 && selected.詳細欄位.length > 0 && (
                        <div className="mt-3 pt-3 border-t text-xs text-slate-700 space-y-1">
                          {selected.詳細欄位.map((field, idx) => {
                            const hasValue = field.值 && field.值.trim().length > 0;
                            const hasTitle = field.標題 && field.標題.trim().length > 0;
                            if (!hasTitle && !hasValue) return null;
                            return (
                              <p key={idx} className="flex justify-between gap-2">
                                <span className="font-medium text-slate-600">
                                  {field.標題 || `欄位 ${idx + 1}`}：
                                </span>
                                <span className="text-slate-800 break-all">{field.值 || '-'}</span>
                              </p>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  )}


                  {/* 5. 搜尋：放在結果下方；輸入框在上，數字鍵盤在下 */}
                  <div className="space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <label className="text-sm font-medium" htmlFor="kids-manager-search">搜尋序號或兒童姓名</label>
                      <Button type="button" variant="outline" size="sm" onClick={toggleKeypad} aria-expanded={showKeypad}>
                        <Keyboard className="w-4 h-4 mr-1" />
                        {showKeypad ? '收起鍵盤' : '數字鍵盤'}
                      </Button>
                    </div>
                    <div className="flex gap-2">
                      <Input
                        id="kids-manager-search"
                        ref={searchInputRef}
                        placeholder="請輸入報名序號或姓名"
                        value={keyword}
                        onChange={(e) => setKeyword(e.target.value)}
                        onKeyDown={(e) => e.key === 'Enter' && handleSearch()}
                      />
                      {!showKeypad && (
                        <Button onClick={handleSearch} disabled={loading} className="shrink-0 bg-purple-600 text-white hover:bg-purple-700">
                          <Search className="w-4 h-4 mr-1" />
                          {loading ? '搜尋中...' : '搜尋'}
                        </Button>
                      )}
                      <Button
                        variant="outline"
                        className="shrink-0"
                        onClick={() => {
                          resetSearch();
                          setMessage(null);
                        }}
                        disabled={loading || actionLoading}
                      >
                        <Eraser className="w-4 h-4 mr-1" />
                        清空
                      </Button>
                    </div>
                    {showKeypad && (
                      <div className="grid grid-cols-3 gap-2 w-full max-w-xs mx-auto pt-1" aria-label="數字鍵盤">
                        {['1', '2', '3', '4', '5', '6', '7', '8', '9'].map((d) => (
                          <Button
                            key={d}
                            type="button"
                            variant="outline"
                            className="h-14 text-2xl font-semibold"
                            onClick={() => setKeyword((k) => k + d)}
                          >
                            {d}
                          </Button>
                        ))}
                        <Button
                          type="button"
                          variant="outline"
                          className="h-14"
                          aria-label="刪除一個字"
                          onClick={() => setKeyword((k) => k.slice(0, -1))}
                        >
                          <Delete className="w-6 h-6" />
                        </Button>
                        <Button
                          type="button"
                          variant="outline"
                          className="h-14 text-2xl font-semibold"
                          onClick={() => setKeyword((k) => k + '0')}
                        >
                          0
                        </Button>
                        <Button
                          type="button"
                          className="h-14 bg-purple-600 text-lg font-semibold text-white hover:bg-purple-700"
                          disabled={loading || !keyword.trim()}
                          onClick={handleSearch}
                        >
                          <Search className="w-5 h-5 mr-1" />
                          {loading ? '搜尋中' : '搜尋'}
                        </Button>
                      </div>
                    )}
                    <div className="text-xs text-slate-600 space-y-0.5 pl-1">
                      <p>• 請輸入完整序號，未滿 100 可省略前導零（如 010 可輸入 10）</p>
                      <p>• 姓名支援輸入關鍵字查詢</p>
                    </div>
                  </div>

                {activeTab === 'checkin' && history.length > 0 && (
                  <div className="mt-2 rounded-md border border-emerald-200 bg-emerald-50 p-3">
                    <p className="text-xs font-medium text-emerald-800">{wording("最近報到紀錄（最多 ")}{HISTORY_LIMIT} 筆）</p>
                    <ol className="mt-1 divide-y divide-emerald-100">
                      {history.map((record, ri) => (
                        <li key={ri} className="py-1.5">
                          <p className="text-xs text-emerald-700">
                            {record.時間}
                            {record.操作人員 ? `・${record.操作人員}` : ''}
                            {record.people.length > 1 ? `・${record.people.length} 位` : ''}
                          </p>
                          <ul className="space-y-0.5">
                            {record.people.map((p) => (
                              <li key={`${p.序號}-${p.姓名}`}>
                                <button
                                  type="button"
                                  className="text-sm text-slate-800 hover:underline"
                                  title="點選重新查詢這位兒童"
                                  onClick={() => {
                                    setKeyword(p.序號 || p.姓名);
                                    void searchFor(p.序號 || p.姓名);
                                  }}
                                >
                                  <span className="font-medium mr-2">{p.序號}</span>
                                  {p.姓名}
                                  {p.詳細欄位?.[0]?.值 && (
                                    <span className="ml-2 text-xs text-slate-500">{p.詳細欄位[0].值}</span>
                                  )}
                                </button>
                              </li>
                            ))}
                          </ul>
                          {record.不會出席 && record.不會出席.length > 0 && (
                            <p className="text-xs text-amber-700">{wording("不會出席：")}{record.不會出席.join('、')}</p>
                          )}
                        </li>
                      ))}
                    </ol>
                  </div>
                )}
                </div>
              </>
            )}
          </CardContent>
        </Card>
      </div>
      <SiteFooter />

      {family && (
        <FamilyPickDialog
          members={family}
          picked={picked}
          loading={actionLoading}
          hint="以下是同一個家長電話的兄弟姊妹，請勾選今天有來的孩子。"
          uncheckedNote={wording("未勾選的孩子會標記為「不會出席」")}
          onToggle={(rowIndex, checked) => {
            const next = new Set(picked);
            if (checked) next.add(rowIndex);
            else next.delete(rowIndex);
            setPicked(next);
          }}
          onConfirm={handleFamilyCheckIn}
          onCancel={() => setFamily(null)}
        />
      )}

      {cancelFamily && (
        <FamilyCancelDialog
          members={cancelFamily}
          picked={cancelPicked}
          loading={actionLoading}
          onToggle={(rowIndex, checked) => {
            const next = new Set(cancelPicked);
            if (checked) next.add(rowIndex);
            else next.delete(rowIndex);
            setCancelPicked(next);
          }}
          onConfirm={handleFamilyCancel}
          onCancel={() => setCancelFamily(null)}
        />
      )}

      {popup && <CheckInResultDialog people={popup} onClose={closePopup} />}
    </div>
  );
}
