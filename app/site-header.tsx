import Link from "next/link";

export function LogoMark({ size = 22 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden>
      <circle cx="12" cy="12" r="9" stroke="#38bdf8" strokeWidth="1.6" />
      <circle cx="12" cy="12" r="4.2" stroke="#818cf8" strokeWidth="1.6" />
      <path d="M12 1.5v4M12 18.5v4M1.5 12h4M18.5 12h4" stroke="#38bdf8" strokeWidth="1.6" strokeLinecap="round" />
      <circle cx="12" cy="12" r="1.4" fill="#38bdf8" />
    </svg>
  );
}

// 全站共用頂欄：點 LOGO 回首頁（重置所有篩選），右側是分區入口
export default function SiteHeader() {
  return (
    <div className="flex items-center justify-between py-1">
      <Link href="/" className="flex items-center gap-2.5 transition hover:opacity-80">
        <LogoMark />
        <span className="font-mono text-sm font-semibold tracking-[0.22em] text-slate-100">
          GK PRICE RADAR
        </span>
      </Link>
      <nav className="flex items-center gap-4 text-xs">
        <Link href="/feedback" className="text-slate-400 transition hover:text-slate-200">
          回報
        </Link>
        <Link href="/spicy" className="text-slate-400 transition hover:text-slate-200">
          性感系
        </Link>
        <Link href="/adult" className="text-amber-400/80 transition hover:text-amber-300">
          18+
        </Link>
      </nav>
    </div>
  );
}
