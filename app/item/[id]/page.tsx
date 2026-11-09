import Link from "next/link";
import { notFound } from "next/navigation";
import {
  getDb,
  getMatchesForListing,
  getPriceHistory,
  type StoredListing,
} from "@/lib/db/client";
import PriceChart from "./price-chart";
import { loadPublicListing } from "./listing";
import { distributorLabel } from "@/lib/distributors";
import { STOCK_LABELS, STOCK_STYLES } from "@/lib/stock-ui";
import { RATING_RANK } from "@/lib/matching";
import { classifyPayment, priceComparison } from "@/lib/pricing";
import PriceTag from "../../price-tag";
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
  return new Date(iso).toLocaleString("zh-TW", { dateStyle: "short", timeStyle: "short" });
}

interface PageProps {
  params: Promise<{ id: string }>;
}

export default async function ItemPage({ params }: PageProps) {
  const { id } = await params;
  // 存在性與待審判斷在 layout.tsx 已做過（同一請求內 cache 共用，不會重查）
  const listing = await loadPublicListing(id);
  if (!listing) notFound();
  const numericId = listing.id;
  const db = await getDb();

  // 「可能同款」只帶出分級不高於本商品的項目，避免從一般頁繞進性感系/18+ 內容
  const history = await getPriceHistory(db, numericId);
  // 走勢圖的「今天」在伺服器端定一次再傳給用戶端元件，兩邊才會畫出同一張圖。
  // 伺服器元件每個請求只 render 一次，這裡的 Date.now() 就是請求時間，不是不純的重算。
  // eslint-disable-next-line react-hooks/purity
  const chartNow = Date.now();
  const first = history[0];
  const latest = history[history.length - 1];
  const changePct =
    first && latest && first.price > 0
      ? ((latest.price - first.price) / first.price) * 100
      : 0;

  const matches = (await getMatchesForListing(db, numericId)).filter(
    (m) =>
      m.reviewStatus === "approved" &&
      RATING_RANK[m.contentRating] <= RATING_RANK[listing.contentRating],
  );
  // 只比全款：只標訂金（全款未知）的同款不列入，本商品全款未知時也不標「最低價」
  const { comparable, lowest } = priceComparison(listing, matches);
  const depositOnlyMatches = matches.length - comparable.length;

  const backHref =
    listing.contentRating === "adult"
      ? "/adult"
      : listing.contentRating === "suggestive"
        ? "/spicy"
        : "/";

  const page = (
    <>
      <SiteHeader />
      <main className="mx-auto max-w-5xl px-4 pb-12 sm:px-6">
        <Link href={backHref} className="mt-6 inline-block text-xs text-sky-400 hover:text-sky-300">
          ← 返回列表
        </Link>

        <section className="glass mt-4 grid gap-6 rounded-xl p-5 sm:grid-cols-2 sm:p-6">
          <div className="relative aspect-square overflow-hidden rounded-lg bg-[#0d1119]">
            {listing.imageUrl ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={listing.imageUrl} alt={listing.name} className="h-full w-full object-cover" />
            ) : (
              <div className="flex h-full w-full items-center justify-center text-xs text-slate-600">
                無圖片
              </div>
            )}
          </div>

          <div className="flex flex-col">
            <div className="flex flex-wrap gap-2">
              <span className="rounded border border-slate-600/50 px-2 py-0.5 text-[11px] text-slate-300">
                {distributorLabel(listing.distributor)}
              </span>
              <span className={`rounded border px-2 py-0.5 text-[11px] ${STOCK_STYLES[listing.stockStatus]}`}>
                {STOCK_LABELS[listing.stockStatus]}
              </span>
              {listing.series && (
                <span className="rounded border border-slate-600/50 px-2 py-0.5 text-[11px] text-slate-400">
                  {listing.series}
                </span>
              )}
              {listing.variants && (
                <span className="rounded border border-sky-400/40 px-2 py-0.5 text-[11px] text-sky-400">
                  {listing.variants.length} 個版本
                </span>
              )}
            </div>

            <h1 className="mt-3 text-lg font-semibold leading-snug text-slate-100 sm:text-xl">
              {listing.name}
            </h1>

            <PriceTag listing={listing} size="lg" className="mt-4" />
            <p className="mt-1 text-[11px] text-slate-600">更新於 {formatTime(listing.scrapedAt)}</p>

            <a
              href={listing.sourceUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="mt-6 inline-block w-full rounded-lg bg-sky-500 px-6 py-3 text-center text-sm font-medium text-white transition hover:bg-sky-400 sm:w-auto"
            >
              前往 {distributorLabel(listing.distributor)} 購買 ↗
            </a>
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

        <section className="glass mt-6 overflow-hidden rounded-xl">
          <div className="flex flex-wrap items-baseline justify-between gap-2 px-5 pt-4">
            <h2 className="text-sm font-medium text-slate-200">價格走勢</h2>
            {history.length >= 2 ? (
              <p className="text-xs">
                {changePct <= -0.5 ? (
                  <span className="text-emerald-400">▼ 比首次記錄降 {Math.abs(changePct).toFixed(1)}%</span>
                ) : changePct >= 0.5 ? (
                  <span className="text-red-400">▲ 比首次記錄漲 {changePct.toFixed(1)}%</span>
                ) : (
                  <span className="text-slate-500">－ 與首次記錄持平</span>
                )}
              </p>
            ) : (
              <p className="text-xs text-slate-500">每日自動記錄中，價格變動會畫在這裡</p>
            )}
          </div>
          <div className="scan-divider mx-5 mt-3" />
          {history.length > 0 ? (
            <div className="px-3 py-3 sm:px-5">
              <PriceChart
                points={history.map((p) => ({ price: p.price, recordedAt: p.recordedAt }))}
                now={chartNow}
              />
              <details className="mt-1 px-2">
                <summary className="cursor-pointer select-none text-[11px] text-slate-500 hover:text-slate-400">
                  歷史紀錄（文字版）
                </summary>
                <ul className="mt-2 space-y-1 text-[11px] text-slate-400">
                  {history.map((p) => (
                    <li key={p.recordedAt}>
                      {new Date(p.recordedAt).toLocaleDateString("zh-TW")}　NT$ {p.price.toLocaleString()}（{p.stockStatus === "in_stock" ? "現貨" : p.stockStatus === "preorder" ? "預購" : "售完"}）
                    </li>
                  ))}
                </ul>
              </details>
            </div>
          ) : (
            <p className="px-5 py-4 text-sm text-slate-500">
              尚無紀錄——價格追蹤自 2026/10/24 啟用，明天起每日自動記錄。
            </p>
          )}
        </section>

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

          {comparable.length === 0 ? (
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
                    <div className="h-16 w-16 shrink-0 overflow-hidden rounded bg-[#0d1119]">
                      {m.imageUrl && (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img src={m.imageUrl} alt={m.name} className="h-full w-full object-cover" />
                      )}
                    </div>
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm text-slate-200">{m.name}</p>
                      <p className="mt-1 flex flex-wrap items-center gap-2 text-[11px]">
                        <span className="text-slate-400">{distributorLabel(m.distributor)}</span>
                        <span className={`rounded border px-1.5 py-0.5 ${STOCK_STYLES[m.stockStatus]}`}>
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
          {depositOnlyMatches > 0 && (
            <p className="mt-3 text-[11px] text-slate-500">
              另有 {depositOnlyMatches} 件同款沒有可比較的全款價（只標訂金或尚未確認），未列出。
            </p>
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
