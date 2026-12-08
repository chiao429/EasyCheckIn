'use client';

import { useEffect, useState } from 'react';
import { useParams, useSearchParams } from 'next/navigation';
import { activityWording } from '@/lib/activity-wording';

export function useActivityWording() {
  const params = useParams();
  const query = useSearchParams();
  const eventId = String(params?.eventId || '');
  const configId = query.get('configId') || '';
  const [home, setHome] = useState(false);
  useEffect(() => {
    let active = true;
    setHome(false);
    if (!eventId) return;
    const controller = new AbortController();
    const search = new URLSearchParams({ onlyEventId: eventId, configId });
    void fetch(`/api/events/list?${search}`, { signal: controller.signal })
      .then((response) => response.json())
      .then((body) => { if (active) setHome(body.success && body.data?.some((event: { eventType: string }) => event.eventType === '回家')); })
      .catch(() => {});
    return () => { active = false; controller.abort(); };
  }, [eventId, configId]);
  return (value: string) => activityWording(value, home);
}
