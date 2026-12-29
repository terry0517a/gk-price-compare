import Link from "next/link";
import { notFound } from "next/navigation";
import {
  getDb,
  getMatchesForListing,
  type StoredListing,
} from "@/lib/db/client";
import { loadPublicListing } from "./listing";
import { distributorLabel } from "@/lib/distributors";
import { STOCK_LABELS, STOCK_STYLES } from "@/lib/stock-ui";
import { RATING_RANK } from "@/lib/matching";
import { classifyPayment, priceComparison, versionCount } from "@/lib/pricing";
import { displayName } from "@/lib/display-name";
import PriceTag from "../../price-tag";
import FavoriteButton from "../../favorite-button";
import ViewBeacon from "./view-beacon";
import BackLink from "./back-link";
import ContentGate from "../../content-gate";
import SiteHeader from "../../site-header";
import SiteFooter from "../../site-footer";

export const dynamic = "force-dynamic";

const PAYMENT_TAGS: Record<string, string | undefined> = { deposit: "訂金", full: "全款", balance: "尾款" };

// 版本名稱沒直接寫「訂金／全款／尾款」時（例：「預購總價」「定金-須補尾款」）才加標籤，避免「全款 全款(補運費)」重複
function paymentTag(label: string): string | undefined {
  const tag = PAYMENT_TAGS[classifyPayment(label)];
  return tag && !label.includes(tag) ? tag : undefined;
}

function formatTime(iso: string): string {
  return new Date(iso).toLocaleString("zh-TW", { timeZone: "Asia/Taipei", dateStyle: "short", timeStyle: "short" });
}

interface PageProps {
  params: Promise<{ id: string }>;
}

export async function generateMetadata({ params }: PageProps) {
  const { id } = await params;
  const listing = await loadPublicListing(id);
  return listing ? { title: `${displayName(listing.name)}｜GK 比價` } : {};
}

export default async function ItemPage({ params }: PageProps) {
  const { id } = await params;
  // 存在性與待審判斷在 layout.tsx 已做過（同一請求內 cache 共用，不會重查）
  const listing = await loadPublicListing(id);
  if (!listing) notFound();
  const numericId = listing.id;
  const db = await getDb();

  // 「可能同款」只帶出分級不高於本商品的項目，避免從一般頁繞進性感系/18+ 內容
  const matches = (await getMatchesForListing(db, numericId)).filter(
    (m) =>
      m.reviewStatus === "approved" &&
      RATING_RANK[m.contentRating] <= RATING_RANK[listing.contentRating],
  );
  // 只比全款：只標訂金（全款未知）的同款不列入，本商品全款未知時也不標「最低價」
  const { comparable, lowest } = priceComparison(listing, matches);
  // 沒有全款可比的同款也要列出連結（不比價）：同款合併後，這是訪客找到那幾家的唯一入口
  const comparableIds = new Set(comparable.map((m) => m.id));
  const uncompared = matches.filter((m) => !comparableIds.has(m.id));

  const backHref =
    listing.contentRating === "adult"
      ? "/adult"
      : listing.contentRating === "suggestive"
        ? "/spicy"
        : "/";

  const page = (
    <>
      <SiteHeader />
      <main className="mx-auto max-w-7xl px-4 pb-12 sm:px-6 lg:px-10">
        <BackLink fallback={backHref} />

        <section className="glass mt-4 grid gap-6 rounded-xl p-5 sm:grid-cols-2 sm:p-6">
          <div className="relative aspect-square overflow-hidden rounded-lg card-photo">
            {listing.imageUrl ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={listing.imageUrl} alt={listing.name} className="h-full w-full object-cover" />
            ) : (
              <div className="flex h-full w-full flex-col items-center justify-center gap-1 px-4 text-center text-slate-600">
                <span className="text-sm font-bold">店家未提供圖片</span>
                <span className="text-xs">這件商品在店家頁面上就沒有照片，不是網站載入失敗。</span>
              </div>
            )}
          </div>

          <div className="flex flex-col">
            <div className="flex flex-wrap gap-2">
              <span className="rounded border border-slate-600/50 px-2 py-0.5 text-[11px] text-slate-300">
                {distributorLabel(listing.distributor)}
              </span>
              <span className={`${STOCK_STYLES[listing.stockStatus]}`}>
                {STOCK_LABELS[listing.stockStatus]}
              </span>
              {listing.series && (
                <span className="rounded border border-slate-600/50 px-2 py-0.5 text-[11px] text-slate-400">
                  {listing.series}
                </span>
              )}
              {versionCount(listing.variants) > 0 && (
                <span className="rounded border border-sky-400/40 px-2 py-0.5 text-[11px] text-sky-400">
                  {versionCount(listing.variants)} 個版本
                </span>
              )}
            </div>

            <h1 className="mt-3 text-lg font-semibold leading-snug text-slate-100 sm:text-xl">
              {displayName(listing.name)}
            </h1>

            <PriceTag listing={listing} size="lg" className="mt-4" />
            <ViewBeacon id={listing.id} />
            <p className="mt-1 text-[11px] text-slate-600">更新於 {formatTime(listing.scrapedAt)}</p>

            <a
              href={listing.sourceUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="mt-6 inline-block w-full btn-primary px-6 py-3 text-center text-sm font-medium text-white transition sm:w-auto"
            >
              前往 {distributorLabel(listing.distributor)} 購買 ↗
            </a>
            <FavoriteButton id={listing.id} className="mt-3 sm:ml-3 sm:mt-6" />
          </div>
        </section>

        {listing.variants && (
          <section className="glass mt-6 overflow-hidden rounded-xl">
            <h2 className="px-5 pt-4 text-sm font-medium text-slate-200">版本與價格</h2>
            <div className="scan-divider mx-5 mt-3" />
            <ul className="px-5 py-2">
              {listing.variants.map((v) => (
                <li
                  key={`${v.label}-${v.price}`}
                  className="flex items-baseline justify-between gap-4 border-b border-slate-400/10 py-2.5 last:border-0"
                >
                  <span className="text-sm text-slate-400">
                    {paymentTag(v.label) && (
                      <span className="mr-2 rounded border border-slate-500/40 px-1.5 py-px text-[10px] text-slate-300">
                        {paymentTag(v.label)}
                      </span>
                    )}
                    {v.label}
                  </span>
                  <span className="shrink-0 text-sm font-semibold text-slate-100">
                    NT$ {v.price.toLocaleString()}
                  </span>
                </li>
              ))}
            </ul>
          </section>
        )}

        {/* 價格走勢（price-chart.tsx）2026-12-20 先拿掉：目前只有各店自己的標價紀錄，沒有市場成交價可對照，
            對訪客沒有參考價值。每日價格仍照常記錄在 price_history，之後要恢復不必重新累積 */}

        {listing.description && (
          <details className="glass mt-6 overflow-hidden rounded-xl">
            <summary className="cursor-pointer select-none px-5 py-4 text-sm font-medium text-slate-200 transition hover:text-sky-300">
              商品詳細資料
            </summary>
            <div className="scan-divider mx-5" />
            <p className="whitespace-pre-line px-5 py-4 text-sm leading-relaxed text-slate-400">
              {listing.description}
            </p>
          </details>
        )}

        <section className="mt-10">
          <h2 className="text-sm font-medium text-slate-300">其他代理商的可能同款</h2>
          <div className="scan-divider mt-2 mb-5" />

          {matches.length === 0 ? (
            <p className="text-sm text-slate-500">
              其他代理商暫無同款（配對為自動比對，可能有遺漏）。
            </p>
          ) : (
            <ul className="space-y-2.5">
              {comparable.map((m: StoredListing & { score: number; fullPrice: number }) => (
                <li key={m.id}>
                  <Link
                    href={`/item/${m.id}`}
                    className="glass glass-hover flex items-center gap-4 rounded-lg p-3"
                  >
                    <div className="h-16 w-16 shrink-0 overflow-hidden rounded card-photo">
                      {m.imageUrl && (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img src={m.imageUrl} alt={m.name} className="h-full w-full object-cover" />
                      )}
                    </div>
                    <div className="min-w-0 flex-1">
                      <p className="line-clamp-2 text-sm text-slate-200 sm:line-clamp-1">{displayName(m.name)}</p>
                      <p className="mt-1 flex flex-wrap items-center gap-2 text-[11px]">
                        <span className="text-slate-400">{distributorLabel(m.distributor)}</span>
                        <span className={`${STOCK_STYLES[m.stockStatus]}`}>
                          {STOCK_LABELS[m.stockStatus]}
                        </span>
                      </p>
                    </div>
                    <div className="shrink-0 text-right">
                      <p className="text-base font-semibold text-slate-100">
                        NT$ {m.fullPrice.toLocaleString()}
                      </p>
                      {lowest !== null && m.fullPrice === lowest && m.fullPrice < (listing.fullPrice ?? 0) && (
                        <p className="text-[11px] text-emerald-400">最低價</p>
                      )}
                    </div>
                  </Link>
                </li>
              ))}
            </ul>
          )}
          {uncompared.length > 0 && (
            <>
              <p className="mb-2 mt-5 text-[11px] text-slate-500">
                以下 {uncompared.length} 件沒有可比較的全款價（只標訂金或尚未確認），不列入比價：
              </p>
              <ul className="space-y-2.5">
                {uncompared.map((m) => (
                  <li key={m.id}>
                    <Link href={`/item/${m.id}`} className="glass glass-hover flex items-center gap-4 rounded-lg p-3">
                      <div className="h-12 w-12 shrink-0 overflow-hidden rounded card-photo">
                        {m.imageUrl && (
                          // eslint-disable-next-line @next/next/no-img-element
                          <img src={m.imageUrl} alt={displayName(m.name)} loading="lazy" className="h-full w-full object-cover" />
                        )}
                      </div>
                      <div className="min-w-0 flex-1">
                        <p className="line-clamp-2 text-sm text-slate-200 sm:line-clamp-1">{displayName(m.name)}</p>
                        <p className="mt-1 flex flex-wrap items-center gap-2 text-[11px]">
                          <span className="text-slate-400">{distributorLabel(m.distributor)}</span>
                          <span className={`${STOCK_STYLES[m.stockStatus]}`}>{STOCK_LABELS[m.stockStatus]}</span>
                        </p>
                      </div>
                      <span className="shrink-0 text-xs text-slate-500">看詳情 →</span>
                    </Link>
                  </li>
                ))}
              </ul>
            </>
          )}
          <p className="mt-4 text-[11px] leading-relaxed text-slate-600">
            價格一律以全款比較，訂金不列入比價。「可能同款」由程式比對商品名稱自動產生，僅供參考，下單前請以代理商頁面為準。
          </p>
        </section>

        <SiteFooter />
      </main>
    </>
  );

  // 性感系/18+ 商品的詳情頁要先過各自的確認，直接拿到連結也繞不過
  if (listing.contentRating === "adult") {
    return (
      <ContentGate
        storageKey="gk-adult-confirmed"
        badge="18+"
        title="成人商品"
        description="此商品屬成人內容，僅限年滿 18 歲者瀏覽。"
        confirmLabel="我已滿 18 歲"
      >
        {page}
      </ContentGate>
    );
  }
  if (listing.contentRating === "suggestive") {
    return (
      <ContentGate
        storageKey="gk-spicy-confirmed"
        badge="性感系"
        title="性感系商品"
        description="此商品風格較為性感，確定要繼續瀏覽嗎？"
        confirmLabel="確定進入"
      >
        {page}
      </ContentGate>
    );
  }
  return page;
}
