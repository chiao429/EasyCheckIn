'use client';

import { useEffect, useState } from 'react';
import { useParams, useSearchParams } from 'next/navigation';
import { activityWording } from '@/lib/activity-wording';

/** 讀取目前活動的名稱與類型；回家類型會把「報到」等字樣換成「回家」。 */
export function useActivityInfo() {
  const params = useParams();
  const query = useSearchParams();
  const eventId = String(params?.eventId || '');
  const configId = query.get('configId') || '';
  const [home, setHome] = useState(false);
  const [name, setName] = useState('');
  useEffect(() => {
    let active = true;
    setHome(false);
    setName('');
    if (!eventId) return;
    const controller = new AbortController();
    const search = new URLSearchParams({ onlyEventId: eventId, configId });
    void fetch(`/api/events/list?${search}`, { signal: controller.signal })
      .then((response) => response.json())
      .then((body) => {
        if (!active || !body.success) return;
        const events = (body.data || []) as { eventType: string; name?: string; version?: string }[];
        setHome(events.some((event) => event.eventType === '回家'));
        // 同一活動代碼若有同工版與兒童版，兒童頁面優先用兒童版名稱
        const match = events.find((event) => event.version === '兒童') || events[0];
        setName(String(match?.name || '').trim());
      })
      .catch(() => {});
    return () => { active = false; controller.abort(); };
  }, [eventId, configId]);
  return { name, wording: (value: string) => activityWording(value, home) };
}

export function useActivityWording() {
  return useActivityInfo().wording;
}
