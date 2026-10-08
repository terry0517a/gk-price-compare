"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import type { StockStatus, StoredListing } from "@/lib/db/client";
import { distributorLabel } from "@/lib/distributors";
import { STOCK_LABELS, STOCK_STYLES } from "@/lib/stock-ui";

const DISTRIBUTOR_STYLES: Record<string, string> = {
  kytoyscollection: "border-sky-400/40 bg-sky-400/10 text-sky-300",
  toyer: "border-violet-400/40 bg-violet-400/10 text-violet-300",
  toystation: "border-fuchsia-400/40 bg-fuchsia-400/10 text-fuchsia-300",
};

function Chip({
  active,
  onClick,
  children,
}: {
  active: boolean;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`shrink-0 whitespace-nowrap rounded-full border px-3 py-1.5 text-xs transition-all duration-200 active:scale-95 sm:py-1 ${
        active
          ? "border-sky-400/60 bg-sky-400/15 text-sky-200 shadow-[0_0_14px_rgba(56,189,248,0.25)]"
          : "border-slate-600/50 text-slate-400 hover:border-sky-400/40 hover:text-sky-300 hover:shadow-[0_0_10px_rgba(56,189,248,0.15)]"
      }`}
    >
      {children}
    </button>
  );
}

export default function ListingsBrowser({ listings }: { listings: StoredListing[] }) {
  const [q, setQ] = useState("");
  const [distributor, setDistributor] = useState("");
  const [stock, setStock] = useState<StockStatus | "">("");
  const [series, setSeries] = useState("");

  const distributors = useMemo(
    () => [...new Set(listings.map((l) => l.distributor))].sort(),
    [listings],
  );
  const seriesList = useMemo(() => {
    const counts = new Map<string, number>();
    for (const l of listings) {
      if (l.series) counts.set(l.series, (counts.get(l.series) ?? 0) + 1);
    }
    return [...counts.entries()].sort((a, b) => b[1] - a[1]).map(([name]) => name);
  }, [listings]);

  const filtered = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return listings.filter((l) => {
      if (needle && !l.name.toLowerCase().includes(needle)) return false;
      if (distributor && l.distributor !== distributor) return false;
      if (stock && l.stockStatus !== stock) return false;
      if (series && l.series !== series) return false;
      return true;
    });
  }, [listings, q, distributor, stock, series]);

  return (
    <>
      <section className="mb-8 space-y-4">
        <input
          type="search"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder="搜尋商品名稱、角色、作品…（即時篩選）"
          className="glass w-full rounded-xl px-4 py-3 text-base text-slate-100 placeholder-slate-500 outline-none transition-shadow focus:border-sky-400/60 focus:shadow-[0_0_18px_rgba(56,189,248,0.18)] sm:py-2.5 sm:text-sm"
        />

        <div className="no-scrollbar flex items-center gap-2 overflow-x-auto pb-1 sm:flex-wrap sm:overflow-visible sm:pb-0">
          <span className="shrink-0 font-mono text-[11px] uppercase tracking-widest text-slate-500">代理商</span>
          <Chip active={!distributor} onClick={() => setDistributor("")}>全部</Chip>
          {distributors.map((id) => (
            <Chip key={id} active={distributor === id} onClick={() => setDistributor(id)}>
              {distributorLabel(id)}
            </Chip>
          ))}

          <span className="ml-3 shrink-0 font-mono text-[11px] uppercase tracking-widest text-slate-500">狀態</span>
          <Chip active={!stock} onClick={() => setStock("")}>全部</Chip>
          {(Object.keys(STOCK_LABELS) as StockStatus[]).map((status) => (
            <Chip key={status} active={stock === status} onClick={() => setStock(status)}>
              {STOCK_LABELS[status]}
            </Chip>
          ))}
        </div>

        {seriesList.length > 0 && (
          <div className="no-scrollbar flex items-center gap-2 overflow-x-auto pb-1 sm:flex-wrap sm:overflow-visible sm:pb-0">
            <span className="shrink-0 font-mono text-[11px] uppercase tracking-widest text-slate-500">作品</span>
            <Chip active={!series} onClick={() => setSeries("")}>全部</Chip>
            {seriesList.map((name) => (
              <Chip key={name} active={series === name} onClick={() => setSeries(name)}>
                {name}
              </Chip>
            ))}
          </div>
        )}
      </section>

      {filtered.length === 0 ? (
        <div className="glass rounded-2xl p-10 text-center text-slate-400">
          <p className="font-mono text-sm">NO MATCH</p>
          <p className="mt-2 text-sm">沒有符合條件的商品，試試其他關鍵字或清除篩選。</p>
        </div>
      ) : (
        <>
          <p className="mb-4 font-mono text-xs text-slate-500">
            {filtered.length} / {listings.length} 筆
          </p>
          <ul className="grid grid-cols-1 gap-5 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
            {filtered.map((listing, index) => (
              <li
                key={listing.id}
                className="rise-in glass glass-hover group overflow-hidden rounded-2xl"
                style={{ animationDelay: `${Math.min(index, 10) * 45}ms` }}
              >
                <Link href={`/item/${listing.id}`} className="block">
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
                    <div className="flex flex-wrap gap-1.5">
                      <span
                        className={`inline-block rounded-full border px-2.5 py-0.5 text-[11px] ${
                          DISTRIBUTOR_STYLES[listing.distributor] ??
                          "border-slate-500/40 bg-slate-500/10 text-slate-300"
                        }`}
                      >
                        {distributorLabel(listing.distributor)}
                      </span>
                      {listing.series && (
                        <span className="inline-block rounded-full border border-violet-400/30 bg-violet-400/5 px-2.5 py-0.5 text-[11px] text-violet-300/80">
                          {listing.series}
                        </span>
                      )}
                    </div>
                    <h2 className="mt-2 line-clamp-2 min-h-[2.6em] text-sm leading-snug text-slate-200">
                      {listing.name}
                    </h2>
                    <p className="mt-2 font-mono text-lg font-semibold">
                      <span className="text-xs text-slate-500">NT$ </span>
                      <span className="neon-text">{listing.price.toLocaleString()}</span>
                    </p>
                    <p className="mt-1 font-mono text-[11px] text-slate-600">
                      {new Date(listing.scrapedAt).toLocaleString("zh-TW", {
                        dateStyle: "short",
                        timeStyle: "short",
                      })}
                    </p>
                  </div>
                </Link>
              </li>
            ))}
          </ul>
        </>
      )}
    </>
  );
}
