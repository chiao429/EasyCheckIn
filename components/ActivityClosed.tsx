/** 活動已封存時，前台各頁只顯示這個畫面，不顯示任何操作。 */
export function ActivityClosed({ name }: { name?: string }) {
  return (
    <main className="flex min-h-screen items-center justify-center bg-slate-50 px-6">
      <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white px-8 py-12 text-center shadow-sm">
        {name && <p className="mb-3 text-sm text-slate-500">{name}</p>}
        <h1 className="text-2xl font-bold text-slate-800">此活動已關閉</h1>
      </div>
    </main>
  );
}
