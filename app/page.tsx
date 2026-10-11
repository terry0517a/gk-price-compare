import Link from "next/link";
import { getDb, getAllListings } from "@/lib/db/client";
import { DISTRIBUTOR_INFO, distributorLabel } from "@/lib/distributors";
import ListingsBrowser from "./listings-browser";
import HeroBackdrop from "./hero-backdrop";

export const dynamic = "force-dynamic";

function LogoMark() {
  return (
    <svg width="22" height="22" viewBox="0 0 24 24" fill="none" aria-hidden>
      <circle cx="12" cy="12" r="9" stroke="#38bdf8" strokeWidth="1.6" />
      <circle cx="12" cy="12" r="4.2" stroke="#818cf8" strokeWidth="1.6" />
      <path d="M12 1.5v4M12 18.5v4M1.5 12h4M18.5 12h4" stroke="#38bdf8" strokeWidth="1.6" strokeLinecap="round" />
      <circle cx="12" cy="12" r="1.4" fill="#38bdf8" />
    </svg>
  );
}

export default async function HomePage() {
  const db = await getDb();
  const all = await getAllListings(db);
  // 首頁只顯示一般分級；性感系與 18+ 各自有專區
  const visible = all.filter((l) => l.contentRating === "general");

  const distributors = [...new Set(visible.map((l) => l.distributor))].sort();
  const inStockCount = visible.filter((l) => l.stockStatus === "in_stock").length;
  const preorderCount = visible.filter((l) => l.stockStatus === "preorder").length;
  const lastUpdated = visible.length
    ? new Date(
        Math.max(...visible.map((l) => new Date(l.scrapedAt).getTime())),
      ).toLocaleString("zh-TW", { dateStyle: "short", timeStyle: "short" })
    : "—";

  // 背景裝飾用的 GK 雕像圖：取不同代理商的最新商品各一張
  const backdropImages: string[] = [];
  const usedDistributors = new Set<string>();
  for (const l of visible) {
    if (!l.imageUrl || usedDistributors.has(l.distributor)) continue;
    usedDistributors.add(l.distributor);
    backdropImages.push(l.imageUrl);
    if (backdropImages.length === 2) break;
  }

  return (
    <>
      <main className="relative mx-auto max-w-7xl px-4 pb-12 pt-5 sm:px-6">
        <HeroBackdrop images={backdropImages} />

        {/* 頂欄：品牌識別＋即時狀態 */}
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <LogoMark />
            <span className="font-mono text-sm font-semibold tracking-[0.22em] text-slate-100">
              GK PRICE RADAR
            </span>
          </div>
          <span className="hidden items-center gap-2 text-xs text-slate-400 sm:flex">
            <span className="live-dot" />
            最後掃描 {lastUpdated}
          </span>
        </div>

        {/* Hero */}
        <header className="pb-8 pt-12 sm:pt-16">
          <p className="overline-label">Price Intelligence</p>
          <h1 className="mt-3 max-w-xl text-3xl font-bold leading-tight tracking-tight text-slate-50 sm:text-4xl">
            一站掌握 GK 雕像
            <br />
            全代理商價格與庫存
          </h1>
          <p className="mt-3 max-w-lg text-sm leading-relaxed text-slate-400">
            自動掃描 {distributors.map((id) => distributorLabel(id)).join("、")}{" "}
            的商品，比價與庫存追蹤，一個頁面完成。
          </p>

          <div className="mt-8 grid max-w-2xl grid-cols-2 gap-3 sm:grid-cols-4">
            {[
              { label: "Tracked", zh: "追蹤商品", value: visible.length },
              { label: "Sources", zh: "代理商", value: distributors.length },
              { label: "In stock", zh: "現貨", value: inStockCount },
              { label: "Pre-order", zh: "預購", value: preorderCount },
            ].map((stat) => (
              <div key={stat.label} className="stat-card">
                <p className="font-mono text-[10px] uppercase tracking-[0.18em] text-slate-500">
                  {stat.label}
                </p>
                <p className="stat-value mt-1 text-2xl font-semibold text-slate-50">
                  {stat.value}
                </p>
                <p className="text-[11px] text-slate-500">{stat.zh}</p>
              </div>
            ))}
          </div>
        </header>

        {/* 商品列表 */}
        <section>
          <div className="mb-4 flex items-end justify-between">
            <div>
              <p className="overline-label">Catalog</p>
              <h2 className="mt-1 text-lg font-semibold text-slate-100">商品列表</h2>
            </div>
          </div>

          {visible.length === 0 ? (
            <div className="glass rounded-xl p-10 text-center text-slate-400">
              <p className="text-sm">
                目前沒有資料，請先訪問{" "}
                <code className="text-sky-400">/api/scrape</code> 觸發抓取。
              </p>
            </div>
          ) : (
            <ListingsBrowser listings={visible} />
          )}
        </section>

        <footer className="mt-16">
          <div className="scan-divider mb-6" />
          <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
            <div className="flex items-center gap-2">
              <LogoMark />
              <span className="font-mono text-xs tracking-[0.22em] text-slate-400">
                GK PRICE RADAR
              </span>
              <span className="font-mono text-[10px] text-slate-600">v0.6</span>
            </div>
            <p className="max-w-lg text-xs leading-relaxed text-slate-500">
              目前涵蓋 {distributors.map((id) => distributorLabel(id)).join("、")} 共{" "}
              {Object.keys(DISTRIBUTOR_INFO).length}{" "}
              家代理商，未涵蓋全部市場，價格與庫存以代理商官網為準。本站僅為比價工具，非銷售方。
            </p>
          </div>
          <p className="mt-5 space-x-4 text-xs">
            <Link href="/spicy" className="text-slate-600 underline hover:text-slate-400">
              性感系專區
            </Link>
            <Link href="/adult" className="text-slate-600 underline hover:text-slate-400">
              成人專區（18+）
            </Link>
          </p>
        </footer>
      </main>
    </>
  );
}
