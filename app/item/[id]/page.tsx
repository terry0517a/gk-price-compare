import Link from "next/link";
import { notFound } from "next/navigation";
import {
  getDb,
  getListingById,
  getMatchesForListing,
  type StockStatus,
  type StoredListing,
} from "@/lib/db/client";
import { distributorLabel } from "@/lib/distributors";

export const dynamic = "force-dynamic";

const STOCK_LABELS: Record<StockStatus, string> = {
  in_stock: "現貨",
  sold_out: "售完",
  preorder: "預購",
};

const STOCK_STYLES: Record<StockStatus, string> = {
  in_stock: "border-emerald-400/40 bg-emerald-400/10 text-emerald-300",
  sold_out: "border-slate-500/40 bg-slate-500/10 text-slate-400",
  preorder: "border-amber-400/40 bg-amber-400/10 text-amber-300",
};

function formatTime(iso: string): string {
  return new Date(iso).toLocaleString("zh-TW", { dateStyle: "short", timeStyle: "short" });
}

interface PageProps {
  params: Promise<{ id: string }>;
}

export default async function ItemPage({ params }: PageProps) {
  const { id } = await params;
  const numericId = Number(id);
  if (!Number.isInteger(numericId) || numericId <= 0) notFound();

  const db = await getDb();
  const listing = await getListingById(db, numericId);
  if (!listing) notFound();

  const matches = await getMatchesForListing(db, numericId);
  const lowestPrice = Math.min(listing.price, ...matches.map((m) => m.price));

  return (
    <main className="mx-auto max-w-5xl px-5 py-10">
      <Link href="/" className="font-mono text-xs text-sky-400/80 hover:text-sky-300">
        ← 返回列表
      </Link>

      <section className="glass mt-4 grid gap-6 rounded-2xl p-6 sm:grid-cols-2">
        <div className="relative aspect-square overflow-hidden rounded-xl bg-slate-900/60">
          {listing.imageUrl ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={listing.imageUrl} alt={listing.name} className="h-full w-full object-cover" />
          ) : (
            <div className="flex h-full w-full items-center justify-center font-mono text-xs text-slate-600">
              NO IMAGE
            </div>
          )}
        </div>

        <div className="flex flex-col">
          <div className="flex flex-wrap gap-2">
            <span className="rounded-full border border-sky-400/40 bg-sky-400/10 px-2.5 py-0.5 text-[11px] text-sky-300">
              {distributorLabel(listing.distributor)}
            </span>
            <span className={`rounded-full border px-2.5 py-0.5 text-[11px] ${STOCK_STYLES[listing.stockStatus]}`}>
              {STOCK_LABELS[listing.stockStatus]}
            </span>
            {listing.series && (
              <span className="rounded-full border border-violet-400/40 bg-violet-400/10 px-2.5 py-0.5 text-[11px] text-violet-300">
                {listing.series}
              </span>
            )}
          </div>

          <h1 className="mt-3 text-xl font-semibold leading-snug text-slate-100">{listing.name}</h1>

          <p className="mt-4 font-mono text-3xl font-bold">
            <span className="text-sm text-slate-500">NT$ </span>
            <span className="neon-text">{listing.price.toLocaleString()}</span>
          </p>
          <p className="mt-1 font-mono text-[11px] text-slate-600">更新於 {formatTime(listing.scrapedAt)}</p>

          <a
            href={listing.sourceUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="glass glass-hover mt-6 inline-block rounded-xl border-sky-400/40 px-6 py-3 text-center text-sm font-medium text-sky-200"
          >
            前往 {distributorLabel(listing.distributor)} 購買 ↗
          </a>
        </div>
      </section>

      <section className="mt-10">
        <h2 className="font-mono text-xs uppercase tracking-widest text-slate-500">
          其他代理商的可能同款
        </h2>
        <div className="scan-divider mt-2 mb-5" />

        {matches.length === 0 ? (
          <p className="text-sm text-slate-500">其他代理商暫無同款（配對為自動猜測，可能有遺漏）。</p>
        ) : (
          <ul className="space-y-3">
            {matches.map((m: StoredListing & { score: number }) => (
              <li key={m.id}>
                <Link
                  href={`/item/${m.id}`}
                  className="glass glass-hover flex items-center gap-4 rounded-xl p-3"
                >
                  <div className="h-16 w-16 shrink-0 overflow-hidden rounded-lg bg-slate-900/60">
                    {m.imageUrl && (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img src={m.imageUrl} alt={m.name} className="h-full w-full object-cover" />
                    )}
                  </div>
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm text-slate-200">{m.name}</p>
                    <p className="mt-1 flex flex-wrap items-center gap-2 text-[11px]">
                      <span className="text-sky-300">{distributorLabel(m.distributor)}</span>
                      <span className={`rounded-full border px-2 py-0.5 ${STOCK_STYLES[m.stockStatus]}`}>
                        {STOCK_LABELS[m.stockStatus]}
                      </span>
                    </p>
                  </div>
                  <div className="shrink-0 text-right">
                    <p className="font-mono text-base font-semibold text-slate-100">
                      NT$ {m.price.toLocaleString()}
                    </p>
                    {m.price === lowestPrice && m.price < listing.price && (
                      <p className="font-mono text-[11px] text-emerald-300">最低價</p>
                    )}
                  </div>
                </Link>
              </li>
            ))}
          </ul>
        )}
        <p className="mt-4 text-[11px] leading-relaxed text-slate-600">
          「可能同款」由程式比對商品名稱自動產生，僅供參考，下單前請以代理商頁面為準。
        </p>
      </section>
    </main>
  );
}
