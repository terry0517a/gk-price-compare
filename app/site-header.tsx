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

// 內容最大寬度：寬螢幕（1920）下 1280 的欄位兩側會留 320px 空底，看起來像被裁切；
// 放寬到 1700 仍保留閱讀邊界。各頁 <main> 與頁首共用這個值。
export const PAGE_WIDTH = "max-w-[1700px]";
export const PAGE_GUTTER = "px-4 sm:px-6 lg:px-10";

// 全站共用頂欄（StockX 式）：LOGO｜置中大搜尋框｜分區入口。
// 橫跨整個視窗，放在各頁 <main> 之外；內容本身仍以 PAGE_WIDTH 置中。
// 搜尋送出後回到首頁以 ?q= 過濾；點 LOGO 回到未篩選的首頁
export default function SiteHeader() {
  return (
    <header className={`site-header w-full pt-5 ${PAGE_GUTTER}`}>
      <div className={`mx-auto flex flex-wrap items-center gap-x-4 gap-y-2.5 py-1 sm:flex-nowrap ${PAGE_WIDTH}`}>
      <Link href="/" className="flex shrink-0 items-center gap-2.5 transition hover:opacity-80">
        <LogoMark />
        <span className="font-mono text-sm font-semibold tracking-[0.22em] text-slate-100">
          GK PRICE RADAR
        </span>
      </Link>

      <form action="/" method="GET" className="order-3 w-full sm:order-none sm:w-auto sm:flex-1 sm:px-4">
        <input
          type="search"
          name="q"
          placeholder="搜尋商品、角色、作品、工作室…"
          className="glass w-full rounded-lg px-4 py-2.5 text-base text-slate-100 placeholder-slate-500 outline-none focus:border-sky-400/50 sm:mx-auto sm:block sm:max-w-xl sm:text-sm"
        />
      </form>

      <nav className="ml-auto flex shrink-0 items-center gap-4 text-xs sm:ml-0">
        <Link href="/feedback" className="text-slate-400 transition hover:text-slate-200">
          聯絡
        </Link>
        <Link href="/spicy" className="text-slate-400 transition hover:text-slate-200">
          性感系
        </Link>
        <Link href="/adult" className="text-amber-400/80 transition hover:text-amber-300">
          18+
        </Link>
      </nav>
      </div>
    </header>
  );
}
