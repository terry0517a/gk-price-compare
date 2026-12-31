import Link from "next/link";
import ScrollRow from "../scroll-row";
import type { ListingSummary } from "@/lib/db/client";
import {
  getCachedComparablePairs,
  getCachedFacets,
  getCachedHomeSections,
  getListingsPage,
} from "@/lib/cached-listings";
import { listingsSearchString, parseListingsParams } from "@/lib/listings-query";
import { DISTRIBUTOR_INFO, distributorLabel } from "@/lib/distributors";
import { STOCK_LABELS, STOCK_STYLES } from "@/lib/stock-ui";
import ListingsBrowser from "../listings-browser";
import PriceTag from "../price-tag";
import { displayName } from "@/lib/display-name";
import SiteHeader, { PAGE_WIDTH, PAGE_GUTTER } from "../site-header";
import SiteFooter from "../site-footer";

export const dynamic = "force-dynamic";


function MiniCard({ listing }: { listing: ListingSummary; index?: number }) {
  return (
    <Link
      href={`/item/${listing.id}`}
      prefetch={false}
      className="glass glass-hover group w-40 shrink-0 overflow-hidden rounded-xl sm:w-44"
    >
      <div className="relative aspect-square overflow-hidden card-photo">
        {listing.imageUrl ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={listing.imageUrl} alt={displayName(listing.name)} loading="lazy" className="card-img h-full w-full object-cover" />
        ) : (
          <div className="flex h-full w-full items-center justify-center text-xs text-slate-600">店家未提供圖片</div>
        )}
        <span className={`absolute left-2 top-2 z-10 badge-tilt ${STOCK_STYLES[listing.stockStatus]}`}>
          {STOCK_LABELS[listing.stockStatus]}
        </span>
      </div>
      <div className="p-2.5">
        <p className="line-clamp-2 min-h-[2.5em] text-xs leading-snug text-slate-300">
          {displayName(listing.name)}
        </p>
        <PriceTag listing={listing} size="sm" className="mt-1.5" grouped />
      </div>
    </Link>
  );
}

function SectionHead({ title, note }: { title: string; note?: string }) {
  return (
    <div className="mb-3 flex items-baseline gap-3">
      <div>
        <h2 className="section-title"><span>{title}</span></h2>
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
  // 首頁區塊、選單計數、不加篩選的第一頁都走快取（lib/cached-listings.ts）：
  // 只是進來看一眼的訪客與搜尋引擎不會把休眠中的資料庫叫醒。搜尋、篩選、換排序才直接查
  const [page, facets, sections, pairs] = await Promise.all([
    getListingsPage(query),
    getCachedFacets("general"),
    getCachedHomeSections(),
    getCachedComparablePairs(),
  ]);
  const { featured, newest } = sections;
  const seriesParam = query.series;

  const searching = query.q !== "" || seriesParam !== "";

  // 作品快速入口（依商品數排序，取前 10）
  const topSeries = facets.series.slice(0, 10);

  const lastUpdated = facets.lastScrapedAt
    ? new Date(facets.lastScrapedAt).toLocaleString("zh-TW", {
        // 伺服器在 UTC，不指定時區會顯示成慢 8 小時的時間
        timeZone: "Asia/Taipei",
        dateStyle: "short",
        timeStyle: "short",
      })
    : "—";

  return (
    // 背景層掛在整頁的外框上，才會橫跨整個視窗（原本掛在 1280 的欄位內，寬螢幕右側會被切齊）
    <div className="relative">
      <SiteHeader q={query.q} />
    <main className={`relative mx-auto ${PAGE_WIDTH} ${PAGE_GUTTER} pb-12`}>

      {/* 精簡 hero */}
      <header className="pb-5 pt-7 sm:pt-9">
        <h1 className="text-2xl font-black italic leading-tight text-slate-50 sm:text-3xl">
          同一隻公仔，哪一家最便宜？
        </h1>
        <p className="mt-2 text-xs text-slate-500">
          收錄 {Object.keys(DISTRIBUTOR_INFO).length} 家代理商、{facets.total.toLocaleString()} 件商品（含已售完）
          {/* 只有最近抓到的那一批是這個時間，很多商品更久沒重新確認 */}
          <span className="block sm:inline">
            <span className="hidden sm:inline"> · </span>最近一次更新：{lastUpdated}（各商品更新時間不同，以商品頁為準）
          </span>
        </p>

        {/* 作品快速入口。手機是一列橫向捲動（兩側有箭頭），「依作品找」排最前面才看得到 */}
        <div className="series-row mt-4">
          <ScrollRow label="作品" className="items-center px-1 pt-0.5 sm:flex-wrap sm:overflow-visible">
            {topSeries.map(([name, count]) => (
              <Link
                key={name}
                href={`/?series=${encodeURIComponent(name)}`}
                prefetch={false}
                className={`chip ${seriesParam === name ? "chip-active" : ""}`}
              >
                {name} <span className="chip-count">{count}</span>
              </Link>
            ))}
            <Link href="/finder" prefetch={false} className="chip order-first sm:order-none">
              依作品找 →
            </Link>
          </ScrollRow>
        </div>
      </header>

      {/* 搜尋／作品過濾中：直接進列表。否則顯示分區塊 */}
      {!searching && (
        <>
          {featured.length > 0 && (
            <section className="mb-9">
              <SectionHead title="站長推薦" />
              <ScrollRow label="站長推薦">
                {featured.map((l, i) => (
                  <MiniCard key={l.id} listing={l} index={i} />
                ))}
              </ScrollRow>
            </section>
          )}

          {pairs.length > 0 && (
            <section className="mb-9">
              <SectionHead title="現省多少" note="同一件商品，兩家的全款價差" />
              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                {pairs.map((p) => {
                  // 只比全款價（getCachedComparablePairs 已排除全款未知者）
                  const aFull = p.a.fullPrice ?? p.a.price;
                  const bFull = p.b.fullPrice ?? p.b.price;
                  const [cheap, cheapPrice, dear, dearPrice] =
                    aFull <= bFull ? [p.a, aFull, p.b, bFull] : [p.b, bFull, p.a, aFull];
                  const diff = dearPrice - cheapPrice;
                  return (
                    <Link
                      key={`${p.a.id}-${p.b.id}`}
                      href={`/item/${cheap.id}`}
                      prefetch={false}
                      className="glass glass-hover group flex gap-3 rounded-xl p-3"
                    >
                      <div className="h-20 w-20 shrink-0 overflow-hidden rounded-lg card-photo">
                        {cheap.imageUrl && (
                          // eslint-disable-next-line @next/next/no-img-element
                          <img src={cheap.imageUrl} alt={cheap.name} loading="lazy" className="card-img h-full w-full object-cover" />
                        )}
                      </div>
                      <div className="min-w-0 flex-1">
                        <p className="line-clamp-2 text-xs leading-snug text-slate-300">{displayName(cheap.name)}</p>
                        <p className="mt-1.5 text-sm">
                          <span className="font-bold text-emerald-400">{distributorLabel(cheap.distributor)} 全款 NT$ {cheapPrice.toLocaleString()}</span>
                        </p>
                        <p className="text-xs text-slate-500">
                          {distributorLabel(dear.distributor)} 全款 NT$ {dearPrice.toLocaleString()}
                          {diff > 0 && <span className="save-badge ml-1.5 text-emerald-400">省 {diff.toLocaleString()}</span>}
                        </p>
                      </div>
                    </Link>
                  );
                })}
              </div>
            </section>
          )}

          <section className="mb-9">
            <SectionHead title="剛上架" />
            <ScrollRow label="剛上架">
              {newest.map((l, i) => (
                <MiniCard key={l.id} listing={l} index={i} />
              ))}
            </ScrollRow>
          </section>
        </>
      )}

      {/* 全部商品 */}
      <section>
        <SectionHead title={searching ? "搜尋結果" : "全部商品"} />
        {facets.total === 0 ? (
          <div className="glass rounded-xl p-10 text-center text-slate-400">
            <p className="text-sm">
              目前沒有資料，請等每日排程抓取完成。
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
