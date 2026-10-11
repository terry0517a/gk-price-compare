import Link from "next/link";
import { getDb, getAllListings } from "@/lib/db/client";
import { DISTRIBUTOR_INFO, distributorLabel } from "@/lib/distributors";
import ListingsBrowser from "./listings-browser";
import HeroBackdrop from "./hero-backdrop";

export const dynamic = "force-dynamic";

export default async function HomePage() {
  const db = await getDb();
  const all = await getAllListings(db);
  // 首頁只顯示一般分級；性感系與 18+ 各自有專區
  const visible = all.filter((l) => l.contentRating === "general");

  const distributors = [...new Set(visible.map((l) => l.distributor))].sort();
  const inStockCount = visible.filter((l) => l.stockStatus === "in_stock").length;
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
    <main className="relative mx-auto max-w-7xl px-4 py-10 sm:px-6">
      <HeroBackdrop images={backdropImages} />

      <header className="mb-6">
        <h1 className="text-2xl font-bold tracking-tight text-slate-50 sm:text-3xl">
          GK Price Radar
        </h1>
        <p className="mt-1.5 text-sm text-slate-400">
          一站比較多家 GK 代理商的價格與庫存
        </p>
        <p className="mt-4 text-xs text-slate-500">
          追蹤 {visible.length} 件商品 · {distributors.length} 家代理商 · 現貨{" "}
          {inStockCount} 件 · 更新於 {lastUpdated}
        </p>
        <div className="scan-divider mt-6" />
      </header>

      {visible.length === 0 ? (
        <div className="glass rounded-xl p-10 text-center text-slate-400">
          <p className="text-sm">
            目前沒有資料，請先訪問 <code className="text-sky-400">/api/scrape</code>{" "}
            觸發抓取。
          </p>
        </div>
      ) : (
        <ListingsBrowser listings={visible} />
      )}

      <footer className="mt-16">
        <div className="scan-divider mb-5" />
        <p className="text-xs leading-relaxed text-slate-500">
          目前涵蓋 {distributors.map((id) => distributorLabel(id)).join("、")} 共{" "}
          {Object.keys(DISTRIBUTOR_INFO).length}{" "}
          家代理商，未涵蓋全部市場，價格與庫存以代理商官網為準。本站僅為比價工具，非銷售方。
        </p>
        <p className="mt-3 space-x-4 text-xs">
          <Link href="/spicy" className="text-slate-600 underline hover:text-slate-400">
            性感系專區
          </Link>
          <Link href="/adult" className="text-slate-600 underline hover:text-slate-400">
            成人專區（18+）
          </Link>
          <span className="text-slate-700">v0.5</span>
        </p>
      </footer>
    </main>
  );
}
