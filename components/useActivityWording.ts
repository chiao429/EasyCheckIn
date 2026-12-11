'use client';

import { useEffect, useState } from 'react';
import { useParams, useSearchParams } from 'next/navigation';
import { activityWording } from '@/lib/activity-wording';

/** 讀取目前活動的名稱與類型；回家類型會把「報到」等字樣換成「回家」。 */
export function useActivityInfo(version: '兒童' | '同工' = '兒童') {
  const params = useParams();
  const query = useSearchParams();
  const eventId = String(params?.eventId || '');
  const configId = query.get('configId') || '';
  const [home, setHome] = useState(false);
  const [name, setName] = useState('');
  const [archived, setArchived] = useState(false);
  useEffect(() => {
    let active = true;
    setHome(false);
    setName('');
    setArchived(false);
    if (!eventId) return;
    const controller = new AbortController();
    const search = new URLSearchParams({ onlyEventId: eventId, configId });
    void fetch(`/api/events/list?${search}`, { signal: controller.signal })
      .then((response) => response.json())
      .then((body) => {
        if (!active || !body.success) return;
        const events = (body.data || []) as { eventType: string; name?: string; version?: string; archived?: boolean }[];
        setHome(events.some((event) => event.eventType === '回家'));
        // 同一活動代碼若有同工版與兒童版，依頁面版本優先取對應的名稱
        const match = events.find((event) => event.version === version) || events[0];
        setName(String(match?.name || '').trim());
        setArchived(Boolean(match?.archived));
      })
      .catch(() => {});
    return () => { active = false; controller.abort(); };
  }, [eventId, configId, version]);
  return { name, archived, wording: (value: string) => activityWording(value, home) };
}

export function useActivityWording() {
  return useActivityInfo().wording;
}
