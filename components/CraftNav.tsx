'use client';

import Image from 'next/image';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useState } from 'react';

export function CraftNav({ working = false }: { working?: boolean }) {
  const pathname = usePathname();
  const [loggingOut, setLoggingOut] = useState(false);

  async function logout() {
    setLoggingOut(true);
    try {
      const response = await fetch('/api/admin/years', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'logout' }),
      });
      if (!response.ok) throw new Error('登出失敗');
      window.location.assign('/activities');
    } catch {
      setLoggingOut(false);
    }
  }

  return (
    <nav className="craft-nav" aria-label="主要導覽">
      <Link href="/" className="craft-brand inline-flex items-center">
        <Image src="/logo.png" alt="" width={48} height={47} className="-my-1.5 -ml-2 shrink-0" />
        EasyCheckIn
      </Link>
      {working ? (
        <div className="craft-actions">
          <Link className="craft-ghost craft-nav-link" href="/activities?view=public" target="_blank" rel="noopener noreferrer">前台</Link>
          <Link className={`craft-ghost craft-nav-link ${pathname === '/activities' ? 'is-active' : ''}`} aria-current={pathname === '/activities' ? 'page' : undefined} href="/activities">活動列表</Link>
          <Link className={`craft-ghost craft-nav-link ${pathname === '/years' ? 'is-active' : ''}`} aria-current={pathname === '/years' ? 'page' : undefined} href="/years">年度設定</Link>
          <Link className={`craft-ghost craft-nav-link ${pathname === '/squad-schedule' ? 'is-active' : ''}`} aria-current={pathname === '/squad-schedule' ? 'page' : undefined} href="/squad-schedule">小隊闖關</Link>
          <button type="button" className="craft-ghost craft-nav-link" onClick={logout} disabled={loggingOut}>{loggingOut ? '正在登出…' : '登出'}</button>
        </div>
      ) : <Link className="craft-ghost craft-nav-link" href="/years?next=activities">管理員登入</Link>}
    </nav>
  );
}
