import { getDb, getAllListings } from "@/lib/db/client";
import { distributorLabel } from "@/lib/distributors";
import { seriesRank } from "@/lib/matching";
import ListingsBrowser from "./listings-browser";
import HeroBackdrop from "./hero-backdrop";
import SiteHeader from "./site-header";
import SiteFooter from "./site-footer";

export const dynamic = "force-dynamic";

export default async function HomePage() {
  const db = await getDb();
  const all = await getAllListings(db);
  // 首頁只顯示一般分級；性感系與 18+ 各自有專區。
  // 預設「熱門作品優先」：門面要讓人一眼認出這是 GK 比價站
  const visible = all
    .filter((l) => l.contentRating === "general")
    .sort(
      // 人工精選的門面商品永遠最前；其後依作品熱門度、同作品內高價雕像優先，
      // 刀架、小配件、灰模打樣這類「看不出是什麼」的沉後面
      (a, b) =>
        Number(b.isFeatured) - Number(a.isFeatured) ||
        seriesRank(a.series) - seriesRank(b.series) ||
        b.price - a.price,
    );

  const distributors = [...new Set(visible.map((l) => l.distributor))].sort();
  const inStockCount = visible.filter((l) => l.stockStatus === "in_stock").length;
  const preorderCount = visible.filter((l) => l.stockStatus === "preorder").length;
  const lastUpdated = visible.length
    ? new Date(
        Math.max(...visible.map((l) => new Date(l.scrapedAt).getTime())),
      ).toLocaleString("zh-TW", { dateStyle: "short", timeStyle: "short" })
    : "—";

  // 背景裝飾用的 GK 雕像圖：直接用招牌角色關鍵字挑，一秒認出才有門面效果。
  // 耿鬼的深底棚拍圖與網站背景融合最好；皮卡丘現有圖是海報（主體偏置＋標語）故排最後
  const ICONIC_CHARACTERS = ["耿鬼", "悟空", "魯夫", "可達鴨", "佐助", "皮卡丘"];
  const backdropImages: string[] = [];
  const usedIds = new Set<number>();
  for (const character of ICONIC_CHARACTERS) {
    const pick = visible.find(
      (l) => l.imageUrl && !usedIds.has(l.id) && l.name.includes(character),
    );
    if (pick?.imageUrl) {
      usedIds.add(pick.id);
      backdropImages.push(pick.imageUrl);
    }
    if (backdropImages.length === 2) break;
  }

  return (
    <main className="relative mx-auto max-w-7xl px-4 pb-12 pt-5 sm:px-6">
      <HeroBackdrop images={backdropImages} />
      <SiteHeader />

      {/* Hero：精簡版 */}
      <header className="pb-7 pt-9 sm:pt-12">
        <p className="overline-label">Price Intelligence</p>
        <h1 className="mt-3 max-w-xl text-2xl font-bold leading-tight tracking-tight text-slate-50 sm:text-3xl">
          一站掌握 GK 雕像全代理商價格與庫存
        </h1>
        <p className="mt-2.5 max-w-lg text-sm leading-relaxed text-slate-400">
          自動掃描 {distributors.map((id) => distributorLabel(id)).join("、")}{" "}
          的商品，比價與庫存追蹤，一個頁面完成。
        </p>

        <div className="mt-6 grid max-w-xl grid-cols-4 gap-2.5">
          {[
            { label: "追蹤商品", value: visible.length },
            { label: "代理商", value: distributors.length },
            { label: "現貨", value: inStockCount },
            { label: "預購", value: preorderCount },
          ].map((stat) => (
            <div key={stat.label} className="stat-card !px-3 !py-2">
              <p className="stat-value text-lg font-semibold text-slate-50">{stat.value}</p>
              <p className="text-[11px] text-slate-500">{stat.label}</p>
            </div>
          ))}
        </div>
        <p className="mt-3 flex items-center gap-2 text-[11px] text-slate-500">
          <span className="live-dot" />
          最後掃描 {lastUpdated}
        </p>
      </header>

      {/* 商品列表 */}
      <section>
        <div className="mb-4">
          <p className="overline-label">Catalog</p>
          <h2 className="mt-1 text-lg font-semibold text-slate-100">商品列表</h2>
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

      <SiteFooter />
    </main>
  );
}
