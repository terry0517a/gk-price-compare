import Link from "next/link";
import { notFound } from "next/navigation";
import {
  getDb,
  getGroupMembers,
} from "@/lib/db/client";
import { loadPublicListing } from "./listing";
import { distributorLabel } from "@/lib/distributors";
import { STOCK_LABELS, STOCK_STYLES } from "@/lib/stock-ui";
import { RATING_RANK } from "@/lib/matching";
import { isAvailable } from "@/lib/popularity";
import { cleanVariants, priceComparison, priceDisplay, versionCount } from "@/lib/pricing";
import { cleanDescription } from "@/lib/description";
import { isHttpUrl } from "@/lib/source-url";
import { displayName } from "@/lib/display-name";
import PriceTag from "../../price-tag";
import FavoriteButton from "../../favorite-button";
import ViewBeacon from "./view-beacon";
import BackLink from "./back-link";
import VersionPrices from "./version-table";
import { buildItemMetadata, freshness } from "./item-meta";
import GateScreen from "../../gate-screen";
import { needsAgeConfirmation } from "@/lib/age";
import { ageConfirmed } from "@/lib/age-server";
import SiteHeader from "../../site-header";
import SiteFooter from "../../site-footer";
import { pageTitle } from "../../site";

export const dynamic = "force-dynamic";

function formatTime(iso: string): string {
  return new Date(iso).toLocaleString("zh-TW", { timeZone: "Asia/Taipei", dateStyle: "short", timeStyle: "short" });
}

interface PageProps {
  params: Promise<{ id: string }>;
}

export async function generateMetadata({ params }: PageProps) {
  const { id } = await params;
  const listing = await loadPublicListing(id);
  // 查不到商品時頁面會顯示「找不到這個頁面」：標題也要一致，不能留著首頁的標題
  return listing ? buildItemMetadata(listing) : { title: pageTitle("找不到頁面"), robots: { index: false } };
}

export default async function ItemPage({ params }: PageProps) {
  const { id } = await params;
  // 存在性與待審判斷在 layout.tsx 已做過（同一請求內 cache 共用，不會重查）
  const listing = await loadPublicListing(id);
  if (!listing) notFound();
  // 性感系/18+ 商品：還沒聲明年滿 18 歲的訪客只拿到聲明畫面，品名、圖片、價格都不送出去。
  // 直接拿到連結也繞不過；聲明過（cookie）之後伺服器才會送出下面的內容
  if (needsAgeConfirmation(listing.contentRating) && !(await ageConfirmed())) {
    return (
      <>
        <SiteHeader />
        {listing.contentRating === "adult" ? (
          <GateScreen badge="18+" title="成人商品" description="此商品屬成人內容，僅限年滿 18 歲者瀏覽。" />
        ) : (
          <GateScreen
            badge="性感系"
            title="性感系商品"
            description="此商品風格較為性感（泳裝、兔女郎等），僅限年滿 18 歲者瀏覽。"
          />
        )}
      </>
    );
  }
  const numericId = listing.id;
  const db = await getDb();

  // 同一組同款（含本頁這一家）。分級較高的不帶出來，避免從一般頁繞進性感系/18+ 內容
  const members = (await getGroupMembers(db, numericId)).filter(
    (m) => m.id === numericId || RATING_RANK[m.contentRating] <= RATING_RANK[listing.contentRating],
  );
  // 家數與最低價和列表卡片用同一份規則（priceComparison），兩邊的數字才會一致
  const { rows, sellers, minPrice } = priceComparison(
    members.map((m) => ({ ...m, available: isAvailable(m.name, m.stockStatus) })),
  );

  const backHref =
    listing.contentRating === "adult"
      ? "/adult"
      : listing.contentRating === "suggestive"
        ? "/spicy"
        : "/";

  const soldOut = listing.stockStatus === "sold_out";
  const updated = freshness(listing.scrapedAt);
  // 版本裡給個別客人補款用的項目（帶客人姓名）不顯示；描述只留商品資訊，店家的購物須知截掉
  const variants = cleanVariants(listing.variants) ?? [];
  const description = cleanDescription(listing.description);

  return (
    <>
      <SiteHeader />
      <main className="mx-auto max-w-7xl px-4 pb-12 wrap-anywhere sm:px-6 lg:px-10">
        <BackLink fallback={backHref} />

        <section className="glass mt-4 grid gap-6 rounded-xl p-5 sm:grid-cols-2 sm:p-6">
          <div className="relative aspect-square overflow-hidden rounded-lg card-photo">
            {listing.imageUrl ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={listing.imageUrl} alt={listing.name} className="h-full w-full object-contain" />
            ) : (
              <div className="flex h-full w-full flex-col items-center justify-center gap-1 px-4 text-center text-slate-600">
                <span className="text-sm font-bold">店家未提供圖片</span>
                <span className="text-xs">這件商品在店家頁面上就沒有照片，不是網站載入失敗。</span>
              </div>
            )}
          </div>

          <div className="flex min-w-0 flex-col">
            <div className="flex flex-wrap gap-2">
              <span className="rounded border border-slate-600/50 px-2 py-0.5 text-xs text-slate-300">
                {distributorLabel(listing.distributor)}
              </span>
              <span className={`${STOCK_STYLES[listing.stockStatus]}`}>
                {STOCK_LABELS[listing.stockStatus]}
              </span>
              {listing.series && (
                <span className="rounded border border-slate-600/50 px-2 py-0.5 text-xs text-slate-400">
                  {listing.series}
                </span>
              )}
              {versionCount(listing.variants) > 0 && (
                <span className="rounded border border-sky-400/40 px-2 py-0.5 text-xs text-sky-400">
                  {versionCount(listing.variants)} 個版本
                </span>
              )}
            </div>

            <h1 className="mt-3 text-lg font-semibold leading-snug text-slate-100 sm:text-xl">
              {displayName(listing.name)}
            </h1>

            <PriceTag listing={listing} size="lg" className="mt-4" />
            <ViewBeacon id={listing.id} />
            <p
              className={updated.stale ? "mt-2 text-xs font-bold text-amber-400" : "mt-1 text-xs text-slate-600"}
              title={`更新於 ${formatTime(listing.scrapedAt)}`}
            >
              {updated.text}
              {updated.stale && "，價格與庫存可能已變動"}
            </p>

            {/* 只連到 http／https：資料裡萬一混進別種網址（javascript: 之類），不能變成可以點的連結 */}
            {isHttpUrl(listing.sourceUrl) && (
              <a
                href={listing.sourceUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="mt-6 inline-block w-full btn-primary px-6 py-3 text-center text-sm font-medium text-white transition sm:w-auto"
              >
                {soldOut
                  ? `查看 ${distributorLabel(listing.distributor)} 店家頁面 ↗`
                  : `前往 ${distributorLabel(listing.distributor)} 購買 ↗`}
              </a>
            )}
            <FavoriteButton id={listing.id} className="mt-3 sm:ml-3 sm:mt-6" />
            <p className="mt-4">
              <Link
                href={`/feedback?item=${listing.id}`}
                prefetch={false}
                className="inline-block py-1 text-xs text-slate-500 underline hover:text-sky-300"
              >
                回報這件商品的資訊有誤
              </Link>
            </p>
          </div>
        </section>

        {variants.length > 0 && (
          <section className="glass mt-6 overflow-hidden rounded-xl">
            <h2 className="px-5 pt-4 text-sm font-medium text-slate-200">版本與價格</h2>
            <div className="scan-divider mx-5 mt-3" />
            <VersionPrices variants={variants} />
          </section>
        )}

        {/* 價格走勢（price-chart.tsx）2026-12-20 先拿掉：目前只有各店自己的標價紀錄，沒有市場成交價可對照，
            對訪客沒有參考價值。每日價格仍照常記錄在 price_history，之後要恢復不必重新累積 */}

        {description && (
          <details className="glass mt-6 overflow-hidden rounded-xl">
            <summary className="cursor-pointer select-none px-5 py-4 text-sm font-medium text-slate-200 transition hover:text-sky-300">
              商品詳細資料
            </summary>
            <div className="scan-divider mx-5" />
            <p className="whitespace-pre-line px-5 py-4 text-sm leading-relaxed text-slate-400">
              {description}
            </p>
          </details>
        )}

        <section className="mt-10">
          <h2 className="flex flex-wrap items-baseline gap-x-3 gap-y-1 text-sm font-medium text-slate-300">
            同款比價
            {rows.length > 1 && (
              <span className="text-xs font-normal text-slate-400">
                {sellers === 0
                  ? "目前各家都買不到"
                  : `${sellers} 家在賣${minPrice === null ? "" : `・最低 NT$ ${minPrice.toLocaleString()}`}`}
              </span>
            )}
          </h2>
          <div className="scan-divider mt-2 mb-5" />

          {rows.length < 2 ? (
            <p className="text-sm text-slate-500">
              目前沒有找到其他代理商賣同一件商品（由程式比對商品名稱與價格，可能有遺漏）。
            </p>
          ) : (
            <ul className="space-y-2.5">
              {rows.map((m) => {
                const current = m.id === numericId;
                const row = (
                  <>
                    <div className="h-16 w-16 shrink-0 overflow-hidden rounded card-photo">
                      {m.imageUrl && (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img src={m.imageUrl} alt={displayName(m.name)} loading="lazy" className="h-full w-full object-cover" />
                      )}
                    </div>
                    <div className="min-w-0 flex-1">
                      <p className="line-clamp-2 text-sm text-slate-200 sm:line-clamp-1">{displayName(m.name)}</p>
                      <p className="mt-1 flex flex-wrap items-center gap-2 text-xs">
                        <span className="text-slate-400">{distributorLabel(m.distributor)}</span>
                        {/* 有些店把「已結單」寫在品名裡、庫存狀態仍是預購：以買不買得到為準 */}
                        <span className={STOCK_STYLES[m.available ? m.stockStatus : "sold_out"]}>
                          {m.available || m.stockStatus === "sold_out" ? STOCK_LABELS[m.stockStatus] : "已結單"}
                        </span>
                        {current && <span className="text-sky-400">目前瀏覽</span>}
                      </p>
                    </div>
                    <div className="shrink-0 text-right">
                      {m.fullPrice === null ? (
                        <p className="text-xs text-slate-500">全款未標示</p>
                      ) : (
                        <p className={`text-base font-semibold ${m.available ? "text-slate-100" : "text-slate-500"}`}>
                          NT$ {m.fullPrice.toLocaleString()}
                          {/* 這一家有好幾種版本（比例、標準版／豪華版）：列的是最便宜的那一種 */}
                          {priceDisplay(m).from && <span className="ml-0.5 text-xs font-normal">起</span>}
                        </p>
                      )}
                      {m.isLowest && <p className="text-xs text-emerald-400">最低價</p>}
                    </div>
                  </>
                );
                return (
                  <li key={m.id}>
                    {current ? (
                      <div aria-current="page" className="glass flex items-center gap-4 rounded-lg p-3 ring-1 ring-sky-400/30">
                        {row}
                      </div>
                    ) : (
                      <Link
                        href={`/item/${m.id}`}
                        prefetch={false}
                        className="glass glass-hover flex items-center gap-4 rounded-lg p-3"
                      >
                        {row}
                      </Link>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
          <p className="mt-4 text-xs leading-relaxed text-slate-600">
            價格一律以全款比較，訂金不列入比價；「最低價」只標在還買得到的店家。標「起」的店家有多種版本（比例、標準版／豪華版等），列的是最便宜的那一種，各家的版本不一定相同，請點進去看版本價格。同款由程式比對商品名稱與價格自動判定，下單前請以代理商頁面為準。
          </p>
        </section>

        <SiteFooter />
      </main>
    </>
  );
}
