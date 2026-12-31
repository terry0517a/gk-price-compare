import Link from "next/link";

// 內容最大寬度：寬螢幕（1920）下 1280 的欄位兩側會留 320px 空底，看起來像被裁切；
// 放寬到 1700 仍保留閱讀邊界。各頁 <main> 與頁首共用這個值。
export const PAGE_WIDTH = "max-w-[1700px]";
export const PAGE_GUTTER = "px-4 sm:px-6 lg:px-10";

// 導覽連結：手機上每個至少 40×40，手指才點得到
const NAV_LINK = "flex min-h-10 min-w-10 items-center justify-center px-1 transition sm:px-1.5";

// 全站共用頂欄（StockX 式）：LOGO｜置中大搜尋框｜分區入口。
// 橫跨整個視窗，放在各頁 <main> 之外；內容本身仍以 PAGE_WIDTH 置中。
// 搜尋送出後回到首頁以 ?q= 過濾；點 LOGO 回到未篩選的首頁
// searchPath：性感系／18+ 專區的搜尋要留在該專區（否則一律跳回首頁，專區商品搜不到）
// q：目前的搜尋字，留在搜尋框裡方便修改
export default function SiteHeader({ searchPath = "/", q = "" }: { searchPath?: string; q?: string }) {
  return (
    <header className={`site-header w-full py-2 sm:py-3 ${PAGE_GUTTER}`}>
      <div className={`mx-auto flex flex-wrap items-center gap-x-1 gap-y-1.5 sm:flex-nowrap sm:gap-x-4 sm:py-1 ${PAGE_WIDTH}`}>
      <Link href="/" prefetch={false} className="flex min-h-10 shrink-0 items-center gap-2.5 transition hover:opacity-80">
        <span className="logo"><b>GK</b>比價</span>
      </Link>

      <form action={searchPath} method="GET" className="order-3 w-full sm:order-none sm:w-auto sm:flex-1 sm:px-4">
        <input
          type="search"
          name="q"
          defaultValue={q}
          key={q}
          placeholder="搜尋商品、角色、作品、工作室…"
          className="glass w-full rounded-lg px-4 py-2.5 text-base text-[#111] caret-[#111] placeholder-[#666] outline-none focus:border-sky-400/50 sm:mx-auto sm:block sm:max-w-xl sm:text-sm"
        />
      </form>

      <nav className="ml-auto flex shrink-0 items-center text-[13px] sm:ml-0 sm:gap-1 sm:text-xs">
        <Link href="/favorites" prefetch={false} className={`${NAV_LINK} text-slate-400 hover:text-slate-200`}>
          收藏
        </Link>
        <Link href="/feedback" prefetch={false} className={`${NAV_LINK} text-slate-400 hover:text-slate-200`}>
          聯絡
        </Link>
        <Link href="/decor" prefetch={false} className={`${NAV_LINK} text-slate-400 hover:text-slate-200`}>
          框畫・周邊
        </Link>
        <Link href="/spicy" prefetch={false} className={`${NAV_LINK} text-slate-400 hover:text-slate-200`}>
          性感系
        </Link>
        <Link href="/adult" prefetch={false} className={`${NAV_LINK} text-amber-400/80 hover:text-amber-300`}>
          18+
        </Link>
      </nav>
      </div>
    </header>
  );
}
