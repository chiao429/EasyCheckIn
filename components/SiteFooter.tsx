export function SiteFooter() {
  return (
    <footer className="mt-12 border-t border-[#f0e9e1] bg-transparent">
      <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-center gap-x-2 gap-y-1 px-4 py-6 text-center text-xs leading-6 text-slate-600 sm:text-sm">
        <span>Copyright © 2026 JO-YANG All rights reserved.</span>
        <span aria-hidden="true">|</span>
        <a href="/privacy" className="text-slate-700 underline-offset-4 hover:underline">
          隱私權保護暨服務及聲明條款
        </a>
      </div>
    </footer>
  );
}
