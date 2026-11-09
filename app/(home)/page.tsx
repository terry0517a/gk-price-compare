import Link from "next/link";
import { getDb, queryListingsPage, type ListingSummary } from "@/lib/db/client";
import {
  getCachedComparablePairs,
  getCachedFacets,
  getCachedHomeSections,
} from "@/lib/cached-listings";
import { listingsSearchString, parseListingsParams } from "@/lib/listings-query";
import { DISTRIBUTOR_INFO, distributorLabel } from "@/lib/distributors";
import { STOCK_LABELS, STOCK_STYLES } from "@/lib/stock-ui";
import ListingsBrowser from "../listings-browser";
import HeroBackdrop from "../hero-backdrop";
import SiteHeader, { PAGE_WIDTH, PAGE_GUTTER } from "../site-header";
import SiteFooter from "../site-footer";

export const dynamic = "force-dynamic";

const stripPrefix = (name: string) => name.replace(/^(【[^】]*】\s*)+/, "");

function MiniCard({ listing }: { listing: ListingSummary }) {
  return (
    <Link
      href={`/item/${listing.id}`}
      className="glass glass-hover w-40 shrink-0 overflow-hidden rounded-xl sm:w-44"
    >
      <div className="relative aspect-square overflow-hidden bg-[#0d1119]">
        {listing.imageUrl ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={listing.imageUrl} alt={listing.name} loading="lazy" className="h-full w-full object-cover" />
        ) : (
          <div className="flex h-full w-full items-center justify-center text-xs text-slate-600">無圖片</div>
        )}
        <span className={`absolute left-2 top-2 rounded border px-1.5 py-px text-[10px] ${STOCK_STYLES[listing.stockStatus]}`}>
          {STOCK_LABELS[listing.stockStatus]}
        </span>
      </div>
      <div className="p-2.5">
        <p className="line-clamp-2 min-h-[2.5em] text-xs leading-snug text-slate-300">
          {stripPrefix(listing.name)}
        </p>
        <p className="mt-1.5 text-sm font-bold text-slate-50">
          NT$ {listing.price.toLocaleString()}
          {listing.variants && <span className="text-[10px] font-normal text-slate-500"> 起</span>}
        </p>
      </div>
    </Link>
  );
}

function SectionHead({ overline, title, note }: { overline: string; title: string; note?: string }) {
  return (
    <div className="mb-3 flex items-baseline gap-3">
      <div>
        <p className="overline-label">{overline}</p>
        <h2 className="mt-0.5 text-lg font-semibold text-slate-100">{title}</h2>
      </div>
      {note && <p className="text-xs text-slate-500">{note}</p>}
    </div>
  );
}

interface PageProps {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}

export default async function HomePage({ searchParams }: PageProps) {
  const query = parseListingsParams(await searchParams, "general");
  const db = await getDb();
  // 首頁區塊與選單計數走一小時快取；列表只查當前這一頁
  const [page, facets, sections, pairs] = await Promise.all([
    queryListingsPage(db, query),
    getCachedFacets("general"),
    getCachedHomeSections(),
    getCachedComparablePairs(),
  ]);
  const { featured, newest, backdropImages } = sections;
  const seriesParam = query.series;

  const searching = query.q !== "" || seriesParam !== "";

  // 作品快速入口（依商品數排序，取前 10）
  const topSeries = facets.series.slice(0, 10);

  const lastUpdated = facets.lastScrapedAt
    ? new Date(facets.lastScrapedAt).toLocaleString("zh-TW", {
        dateStyle: "short",
        timeStyle: "short",
      })
    : "—";

  return (
    // 背景層掛在整頁的外框上，才會橫跨整個視窗（原本掛在 1280 的欄位內，寬螢幕右側會被切齊）
    <div className="relative">
      <HeroBackdrop images={backdropImages} />
      <SiteHeader />
    <main className={`relative mx-auto ${PAGE_WIDTH} ${PAGE_GUTTER} pb-12`}>

      {/* 精簡 hero */}
      <header className="pb-5 pt-7 sm:pt-9">
        <h1 className="max-w-xl text-xl font-bold leading-tight tracking-tight text-slate-50 sm:text-2xl">
          一站掌握 GK 雕像全代理商價格與庫存
        </h1>
        <p className="mt-2 text-xs text-slate-500">
          追蹤 {facets.total} 件商品 · {Object.keys(DISTRIBUTOR_INFO).length} 家代理商 ·{" "}
          <span className="live-dot mx-0.5 align-middle" /> 最後掃描 {lastUpdated}
        </p>

        {/* 作品快速入口 */}
        <div className="no-scrollbar mt-4 flex items-center gap-2 overflow-x-auto pb-1 sm:flex-wrap sm:overflow-visible">
          {topSeries.map(([name, count]) => (
            <Link
              key={name}
              href={`/?series=${encodeURIComponent(name)}`}
              className={`shrink-0 whitespace-nowrap rounded-full border px-3.5 py-1.5 text-xs transition ${
                seriesParam === name
                  ? "border-sky-400/60 bg-sky-400/15 text-sky-200"
                  : "border-slate-600/50 text-slate-300 hover:border-sky-400/40 hover:text-sky-300"
              }`}
            >
              {name} <span className="text-slate-500">{count}</span>
            </Link>
          ))}
          <Link
            href="/finder"
            className="shrink-0 whitespace-nowrap rounded-full border border-dashed border-sky-400/40 px-3.5 py-1.5 text-xs text-sky-400 transition hover:bg-sky-400/10"
          >
            不知道名字？用圖片找 →
          </Link>
        </div>
      </header>

      {/* 搜尋／作品過濾中：直接進列表。否則顯示分區塊 */}
      {!searching && (
        <>
          {featured.length > 0 && (
            <section className="mb-9">
              <SectionHead overline="Featured" title="精選門面" />
              <div className="no-scrollbar flex gap-3 overflow-x-auto pb-1.5">
                {featured.map((l) => (
                  <MiniCard key={l.id} listing={l} />
                ))}
              </div>
            </section>
          )}

          {pairs.length > 0 && (
            <section className="mb-9">
              <SectionHead overline="Compare" title="可比價商品" note="同一件商品，兩家全款價直接比" />
              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                {pairs.map((p) => {
                  // 只比全款價（getCachedComparablePairs 已排除全款未知者）
                  const aFull = p.a.fullPrice ?? p.a.price;
                  const bFull = p.b.fullPrice ?? p.b.price;
                  const [cheap, cheapPrice, dear, dearPrice] =
                    aFull <= bFull ? [p.a, aFull, p.b, bFull] : [p.b, bFull, p.a, aFull];
                  const diff = dearPrice - cheapPrice;
                  return (
                    <Link key={`${p.a.id}-${p.b.id}`} href={`/item/${cheap.id}`} className="glass glass-hover flex gap-3 rounded-xl p-3">
                      <div className="h-20 w-20 shrink-0 overflow-hidden rounded-lg bg-[#0d1119]">
                        {cheap.imageUrl && (
                          // eslint-disable-next-line @next/next/no-img-element
                          <img src={cheap.imageUrl} alt={cheap.name} loading="lazy" className="h-full w-full object-cover" />
                        )}
                      </div>
                      <div className="min-w-0 flex-1">
                        <p className="line-clamp-2 text-xs leading-snug text-slate-300">{stripPrefix(cheap.name)}</p>
                        <p className="mt-1.5 text-sm">
                          <span className="font-bold text-emerald-400">{distributorLabel(cheap.distributor)} 全款 NT$ {cheapPrice.toLocaleString()}</span>
                        </p>
                        <p className="text-xs text-slate-500">
                          {distributorLabel(dear.distributor)} 全款 NT$ {dearPrice.toLocaleString()}
                          {diff > 0 && <span className="ml-1.5 text-emerald-400">省 {diff.toLocaleString()}</span>}
                        </p>
                      </div>
                    </Link>
                  );
                })}
              </div>
            </section>
          )}

          <section className="mb-9">
            <SectionHead overline="New" title="最新上架" />
            <div className="no-scrollbar flex gap-3 overflow-x-auto pb-1.5">
              {newest.map((l) => (
                <MiniCard key={l.id} listing={l} />
              ))}
            </div>
          </section>
        </>
      )}

      {/* 全部商品 */}
      <section>
        <SectionHead overline="Catalog" title={searching ? "搜尋結果" : "全部商品"} />
        {facets.total === 0 ? (
          <div className="glass rounded-xl p-10 text-center text-slate-400">
            <p className="text-sm">
              目前沒有資料，請先訪問 <code className="text-sky-400">/api/scrape</code> 觸發抓取。
            </p>
          </div>
        ) : (
          <ListingsBrowser
            key={listingsSearchString(query)}
            basePath="/"
            query={query}
            initialItems={page.items}
            total={page.total}
            facets={facets}
          />
        )}
      </section>

      <SiteFooter />
    </main>
    </div>
  );
}
