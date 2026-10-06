import Link from "next/link";
import { getDb, getAllListings, type StockStatus, type StoredListing } from "@/lib/db/client";
import { DISTRIBUTOR_INFO, distributorLabel } from "@/lib/distributors";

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

const DISTRIBUTOR_STYLES: Record<string, string> = {
  kytoyscollection: "border-sky-400/40 bg-sky-400/10 text-sky-300",
  toyer: "border-violet-400/40 bg-violet-400/10 text-violet-300",
  toystation: "border-fuchsia-400/40 bg-fuchsia-400/10 text-fuchsia-300",
};

function buildQuery(params: {
  q?: string;
  d?: string;
  s?: string;
}): string {
  const query = new URLSearchParams();
  if (params.q) query.set("q", params.q);
  if (params.d) query.set("d", params.d);
  if (params.s) query.set("s", params.s);
  const str = query.toString();
  return str ? `?${str}` : "/";
}

interface PageProps {
  searchParams: Promise<{ q?: string; d?: string; s?: string }>;
}

export default async function HomePage({ searchParams }: PageProps) {
  const { q = "", d = "", s = "" } = await searchParams;

  const db = await getDb();
  const all = await getAllListings(db);

  const distributors = [...new Set(all.map((l) => l.distributor))].sort();

  const listings = all.filter((listing: StoredListing) => {
    if (q && !listing.name.toLowerCase().includes(q.toLowerCase())) return false;
    if (d && listing.distributor !== d) return false;
    if (s && listing.stockStatus !== s) return false;
    return true;
  });

  const inStockCount = all.filter((l) => l.stockStatus === "in_stock").length;
  const lastUpdated = all.length
    ? new Date(
        Math.max(...all.map((l) => new Date(l.scrapedAt).getTime())),
      ).toLocaleString("zh-TW", { dateStyle: "short", timeStyle: "short" })
    : "—";

  return (
    <main className="mx-auto max-w-7xl px-5 py-10">
      {/* Header */}
      <header className="mb-8">
        <div className="flex items-baseline gap-3">
          <h1 className="text-3xl font-bold tracking-tight sm:text-4xl">
            <span className="neon-text">GK PRICE RADAR</span>
          </h1>
          <span className="font-mono text-xs tracking-[0.3em] text-sky-400/70">
            v0.2
          </span>
        </div>
        <p className="mt-2 text-sm text-slate-400">
          GK 代理商比價雷達 — 一站掃描多家代理商的價格與庫存
        </p>
        <div className="scan-divider mt-6" />
      </header>

      {/* Stats */}
      <section className="mb-8 grid grid-cols-2 gap-3 sm:grid-cols-4">
        {[
          { label: "追蹤商品", value: String(all.length) },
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

      {/* Controls */}
      <section className="mb-8 space-y-4">
        <form method="GET" className="flex gap-2">
          {d && <input type="hidden" name="d" value={d} />}
          {s && <input type="hidden" name="s" value={s} />}
          <input
            type="text"
            name="q"
            defaultValue={q}
            placeholder="搜尋商品名稱、角色、作品…"
            className="glass w-full rounded-xl px-4 py-2.5 text-sm text-slate-100 placeholder-slate-500 outline-none focus:border-sky-400/60"
          />
          <button
            type="submit"
            className="glass glass-hover shrink-0 rounded-xl px-5 py-2.5 text-sm font-medium text-sky-300"
          >
            掃描
          </button>
        </form>

        <div className="flex flex-wrap items-center gap-2">
          <span className="font-mono text-[11px] uppercase tracking-widest text-slate-500">
            代理商
          </span>
          <Link
            href={buildQuery({ q, s })}
            className={`rounded-full border px-3 py-1 text-xs transition ${
              !d
                ? "border-sky-400/60 bg-sky-400/15 text-sky-200"
                : "border-slate-600/50 text-slate-400 hover:border-sky-400/40"
            }`}
          >
            全部
          </Link>
          {distributors.map((id) => (
            <Link
              key={id}
              href={buildQuery({ q, s, d: id })}
              className={`rounded-full border px-3 py-1 text-xs transition ${
                d === id
                  ? "border-sky-400/60 bg-sky-400/15 text-sky-200"
                  : "border-slate-600/50 text-slate-400 hover:border-sky-400/40"
              }`}
            >
              {distributorLabel(id)}
            </Link>
          ))}

          <span className="ml-3 font-mono text-[11px] uppercase tracking-widest text-slate-500">
            狀態
          </span>
          <Link
            href={buildQuery({ q, d })}
            className={`rounded-full border px-3 py-1 text-xs transition ${
              !s
                ? "border-sky-400/60 bg-sky-400/15 text-sky-200"
                : "border-slate-600/50 text-slate-400 hover:border-sky-400/40"
            }`}
          >
            全部
          </Link>
          {(Object.keys(STOCK_LABELS) as StockStatus[]).map((status) => (
            <Link
              key={status}
              href={buildQuery({ q, d, s: status })}
              className={`rounded-full border px-3 py-1 text-xs transition ${
                s === status
                  ? "border-sky-400/60 bg-sky-400/15 text-sky-200"
                  : "border-slate-600/50 text-slate-400 hover:border-sky-400/40"
              }`}
            >
              {STOCK_LABELS[status]}
            </Link>
          ))}
        </div>
      </section>

      {/* Results */}
      {all.length === 0 ? (
        <div className="glass rounded-2xl p-10 text-center text-slate-400">
          <p className="font-mono text-sm">NO DATA</p>
          <p className="mt-2 text-sm">
            目前沒有資料，請先訪問 <code className="text-sky-300">/api/scrape</code>{" "}
            觸發抓取。
          </p>
        </div>
      ) : listings.length === 0 ? (
        <div className="glass rounded-2xl p-10 text-center text-slate-400">
          <p className="font-mono text-sm">NO MATCH</p>
          <p className="mt-2 text-sm">沒有符合條件的商品，試試其他關鍵字或清除篩選。</p>
        </div>
      ) : (
        <>
          <p className="mb-4 font-mono text-xs text-slate-500">
            {listings.length} / {all.length} 筆
          </p>
          <ul className="grid grid-cols-1 gap-5 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
            {listings.map((listing) => (
              <li
                key={listing.id}
                className="glass glass-hover group overflow-hidden rounded-2xl"
              >
                <a
                  href={listing.sourceUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="block"
                >
                  <div className="relative aspect-square overflow-hidden bg-slate-900/60">
                    {listing.imageUrl ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img
                        src={listing.imageUrl}
                        alt={listing.name}
                        loading="lazy"
                        className="h-full w-full object-cover transition duration-300 group-hover:scale-105"
                      />
                    ) : (
                      <div className="flex h-full w-full items-center justify-center font-mono text-xs text-slate-600">
                        NO IMAGE
                      </div>
                    )}
                    <span
                      className={`absolute left-3 top-3 rounded-full border px-2.5 py-0.5 text-[11px] backdrop-blur ${STOCK_STYLES[listing.stockStatus]}`}
                    >
                      {STOCK_LABELS[listing.stockStatus]}
                    </span>
                  </div>

                  <div className="p-4">
                    <span
                      className={`inline-block rounded-full border px-2.5 py-0.5 text-[11px] ${
                        DISTRIBUTOR_STYLES[listing.distributor] ??
                        "border-slate-500/40 bg-slate-500/10 text-slate-300"
                      }`}
                    >
                      {distributorLabel(listing.distributor)}
                    </span>
                    <h2 className="mt-2 line-clamp-2 min-h-[2.6em] text-sm leading-snug text-slate-200">
                      {listing.name}
                    </h2>
                    <p className="mt-2 font-mono text-lg font-semibold">
                      <span className="text-xs text-slate-500">NT$ </span>
                      <span className="neon-text">
                        {listing.price.toLocaleString()}
                      </span>
                    </p>
                    <p className="mt-1 font-mono text-[11px] text-slate-600">
                      {new Date(listing.scrapedAt).toLocaleString("zh-TW", {
                        dateStyle: "short",
                        timeStyle: "short",
                      })}
                    </p>
                  </div>
                </a>
              </li>
            ))}
          </ul>
        </>
      )}

      {/* Footer */}
      <footer className="mt-12">
        <div className="scan-divider mb-5" />
        <p className="text-xs leading-relaxed text-slate-500">
          目前涵蓋 {distributors.map((id) => distributorLabel(id)).join("、")}{" "}
          {Object.keys(DISTRIBUTOR_INFO).length} 家代理商，未涵蓋全部市場，價格與庫存以代理商官網為準。
          本站僅為比價工具，非銷售方；點擊商品將前往代理商網站。
        </p>
      </footer>
    </main>
  );
}
