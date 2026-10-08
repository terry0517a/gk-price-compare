import Link from "next/link";
import { getDb, getAllListings } from "@/lib/db/client";
import { DISTRIBUTOR_INFO, distributorLabel } from "@/lib/distributors";
import ListingsBrowser from "./listings-browser";
import HeroBackdrop from "./hero-backdrop";

export const dynamic = "force-dynamic";

export default async function HomePage() {
  const db = await getDb();
  const all = await getAllListings(db);
  const visible = all.filter((l) => !l.isAdult);

  const distributors = [...new Set(visible.map((l) => l.distributor))].sort();
  const inStockCount = visible.filter((l) => l.stockStatus === "in_stock").length;
  const lastUpdated = visible.length
    ? new Date(
        Math.max(...visible.map((l) => new Date(l.scrapedAt).getTime())),
      ).toLocaleString("zh-TW", { dateStyle: "short", timeStyle: "short" })
    : "—";

  // 背景裝飾用的 GK 雕像圖：每家代理商各挑一張最新的
  const backdropImages: string[] = [];
  const usedDistributors = new Set<string>();
  for (const l of visible) {
    if (!l.imageUrl || usedDistributors.has(l.distributor)) continue;
    usedDistributors.add(l.distributor);
    backdropImages.push(l.imageUrl);
    if (backdropImages.length === 3) break;
  }

  return (
    <main className="relative mx-auto max-w-7xl px-4 py-10 sm:px-5">
      <HeroBackdrop images={backdropImages} />
      <header className="mb-8">
        <div className="flex items-baseline gap-3">
          <h1 className="text-3xl font-bold tracking-tight sm:text-4xl">
            <span className="neon-text">GK PRICE RADAR</span>
          </h1>
          <span className="font-mono text-xs tracking-[0.3em] text-sky-400/70">v0.4</span>
        </div>
        <p className="mt-2 text-sm text-slate-400">
          GK 代理商比價雷達 — 一站掃描多家代理商的價格與庫存
        </p>
        <div className="scan-divider mt-6" />
      </header>

      <section className="mb-8 grid grid-cols-2 gap-3 sm:grid-cols-4">
        {[
          { label: "追蹤商品", value: String(visible.length) },
          { label: "代理商", value: String(distributors.length) },
          { label: "現貨中", value: String(inStockCount) },
          { label: "最後掃描", value: lastUpdated },
        ].map((stat) => (
          <div key={stat.label} className="glass rounded-xl px-4 py-3">
            <p className="font-mono text-[11px] uppercase tracking-widest text-sky-400/70">
              {stat.label}
            </p>
            <p className="mt-1 truncate font-mono text-xl font-semibold text-slate-100">
              {stat.value}
            </p>
          </div>
        ))}
      </section>

      {visible.length === 0 ? (
        <div className="glass rounded-2xl p-10 text-center text-slate-400">
          <p className="font-mono text-sm">NO DATA</p>
          <p className="mt-2 text-sm">
            目前沒有資料，請先訪問 <code className="text-sky-300">/api/scrape</code> 觸發抓取。
          </p>
        </div>
      ) : (
        <ListingsBrowser listings={visible} />
      )}

      <footer className="mt-12">
        <div className="scan-divider mb-5" />
        <p className="text-xs leading-relaxed text-slate-500">
          目前涵蓋 {distributors.map((id) => distributorLabel(id)).join("、")}{" "}
          {Object.keys(DISTRIBUTOR_INFO).length} 家代理商，未涵蓋全部市場，價格與庫存以代理商官網為準。
          本站僅為比價工具，非銷售方。
        </p>
        <p className="mt-2 text-xs">
          <Link href="/adult" className="text-slate-600 underline hover:text-slate-400">
            成人專區（18+）
          </Link>
        </p>
      </footer>
    </main>
  );
}
