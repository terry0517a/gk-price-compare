"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import type { ListingSummary, StockStatus } from "@/lib/db/client";
import { distributorLabel } from "@/lib/distributors";
import { STOCK_LABELS, STOCK_STYLES } from "@/lib/stock-ui";

const PAGE_SIZE = 24;

export default function ListingsBrowser({
  listings,
  initialQ = "",
  initialSeries = "",
}: {
  listings: ListingSummary[];
  initialQ?: string;
  initialSeries?: string;
}) {
  // 搜尋框在全站頂欄（送出後以 ?q= 回到首頁），這裡接手初始值並提供清除
  const [q, setQ] = useState(initialQ);
  const [distributor, setDistributor] = useState("");
  const [stock, setStock] = useState<StockStatus | "">("");
  const [series, setSeries] = useState(initialSeries);
  // popular＝維持伺服器給的熱門優先順序；newest＝最新上架
  const [sort, setSort] = useState<"popular" | "newest">("popular");
  // 一次只顯示一頁，避免首頁無限長；改任何篩選就回到第一頁
  const [limit, setLimit] = useState(PAGE_SIZE);

  const distributors = useMemo(() => {
    const counts = new Map<string, number>();
    for (const l of listings) {
      counts.set(l.distributor, (counts.get(l.distributor) ?? 0) + 1);
    }
    return [...counts.entries()].sort((a, b) => a[0].localeCompare(b[0]));
  }, [listings]);

  const seriesList = useMemo(() => {
    const counts = new Map<string, number>();
    for (const l of listings) {
      if (l.series) counts.set(l.series, (counts.get(l.series) ?? 0) + 1);
    }
    return [...counts.entries()].sort((a, b) => b[1] - a[1]);
  }, [listings]);

  const stockCounts = useMemo(() => {
    const counts = new Map<StockStatus, number>();
    for (const l of listings) {
      counts.set(l.stockStatus, (counts.get(l.stockStatus) ?? 0) + 1);
    }
    return counts;
  }, [listings]);

  const filtered = useMemo(() => {
    const needle = q.trim().toLowerCase();
    const result = listings.filter((l) => {
      if (needle && !l.name.toLowerCase().includes(needle)) return false;
      if (distributor && l.distributor !== distributor) return false;
      if (stock && l.stockStatus !== stock) return false;
      if (series && l.series !== series) return false;
      return true;
    });
    if (sort === "newest") {
      result.sort(
        (a, b) => new Date(b.scrapedAt).getTime() - new Date(a.scrapedAt).getTime(),
      );
    }
    return result;
  }, [listings, q, distributor, stock, series, sort]);

  const hasFilter = q.trim() !== "" || distributor !== "" || stock !== "" || series !== "";

  // 卡片上已有庫存標籤與代理商資訊，名稱開頭的【現貨秒發】等行銷前綴只是噪音
  const displayName = (name: string) => name.replace(/^(【[^】]*】\s*)+/, "");

  return (
    <>
      {/* 工具列：篩選下拉選單＋搜尋中標籤（搜尋框在頂欄） */}
      <section className="mb-6 flex flex-wrap items-center gap-2.5">
        {q.trim() && (
          <button
            type="button"
            onClick={() => {
              setQ("");
              setLimit(PAGE_SIZE);
            }}
            className="glass flex items-center gap-1.5 rounded-lg px-3 py-2 text-sm text-sky-300 transition hover:border-sky-400/50"
          >
            搜尋「{q.trim()}」 <span aria-hidden>✕</span>
          </button>
        )}
        <div className="grid w-full grid-cols-2 gap-2 sm:flex sm:w-auto sm:gap-2.5">
          <select
            aria-label="代理商"
            className="select w-full min-w-0 sm:w-auto"
            value={distributor}
            onChange={(e) => {
              setDistributor(e.target.value);
              setLimit(PAGE_SIZE);
            }}
          >
            <option value="">代理商</option>
            {distributors.map(([id, count]) => (
              <option key={id} value={id}>
                {distributorLabel(id)}（{count}）
              </option>
            ))}
          </select>
          <select
            aria-label="庫存狀態"
            className="select w-full min-w-0 sm:w-auto"
            value={stock}
            onChange={(e) => {
              setStock(e.target.value as StockStatus | "");
              setLimit(PAGE_SIZE);
            }}
          >
            <option value="">狀態</option>
            {(Object.keys(STOCK_LABELS) as StockStatus[]).map((status) => (
              <option key={status} value={status}>
                {STOCK_LABELS[status]}（{stockCounts.get(status) ?? 0}）
              </option>
            ))}
          </select>
          <select
            aria-label="作品"
            className="select w-full min-w-0 sm:w-auto"
            value={series}
            onChange={(e) => {
              setSeries(e.target.value);
              setLimit(PAGE_SIZE);
            }}
          >
            <option value="">作品</option>
            {seriesList.map(([name, count]) => (
              <option key={name} value={name}>
                {name}（{count}）
              </option>
            ))}
          </select>
          <select
            aria-label="排序"
            className="select w-full min-w-0 sm:w-auto"
            value={sort}
            onChange={(e) => {
              setSort(e.target.value as "popular" | "newest");
              setLimit(PAGE_SIZE);
            }}
          >
            <option value="popular">熱門優先</option>
            <option value="newest">最新上架</option>
          </select>
        </div>
      </section>

      {filtered.length === 0 ? (
        <div className="glass rounded-xl p-10 text-center">
          <p className="text-sm text-slate-400">沒有符合條件的商品。</p>
          {hasFilter && (
            <button
              type="button"
              onClick={() => {
                setQ("");
                setDistributor("");
                setStock("");
                setSeries("");
              }}
              className="mt-3 text-sm text-sky-400 hover:text-sky-300"
            >
              清除篩選條件
            </button>
          )}
        </div>
      ) : (
        <>
          <p className="mb-3 text-xs text-slate-500">
            符合 {filtered.length} 件，顯示前 {Math.min(limit, filtered.length)} 件
          </p>
          <ul className="rise-in grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-3 xl:grid-cols-4">
            {filtered.slice(0, limit).map((listing) => (
              <li
                key={listing.id}
                className="glass glass-hover group overflow-hidden rounded-xl"
              >
                <Link href={`/item/${listing.id}`} className="block">
                  <div className="relative aspect-square overflow-hidden bg-[#0d1119]">
                    {listing.imageUrl ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img
                        src={listing.imageUrl}
                        alt={listing.name}
                        loading="lazy"
                        className="h-full w-full object-cover transition duration-200 group-hover:scale-[1.03]"
                      />
                    ) : (
                      <div className="flex h-full w-full items-center justify-center text-xs text-slate-600">
                        無圖片
                      </div>
                    )}
                    <span
                      className={`absolute left-2.5 top-2.5 rounded border px-2 py-0.5 text-[11px] ${STOCK_STYLES[listing.stockStatus]}`}
                    >
                      {STOCK_LABELS[listing.stockStatus]}
                    </span>
                  </div>

                  <div className="p-3 sm:p-4">
                    <p className="text-[11px] text-slate-500">
                      {distributorLabel(listing.distributor)}
                      {listing.series && <span> · {listing.series}</span>}
                      {listing.variants && (
                        <span className="ml-1.5 rounded border border-sky-400/30 px-1.5 py-px text-[10px] text-sky-400">
                          {listing.variants.length} 個版本
                        </span>
                      )}
                    </p>
                    <h2 className="mt-1 line-clamp-2 min-h-[2.6em] text-[13px] leading-snug text-slate-200 sm:text-sm">
                      {displayName(listing.name)}
                    </h2>
                    <p className="mt-2 text-base font-semibold text-slate-50 sm:text-lg">
                      NT$ {listing.price.toLocaleString()}
                      {listing.variants && (
                        <span className="text-xs font-normal text-slate-500"> 起</span>
                      )}
                    </p>
                  </div>
                </Link>
              </li>
            ))}
          </ul>
          {filtered.length > limit && (
            <div className="mt-8 text-center">
              <button
                type="button"
                onClick={() => setLimit(limit + PAGE_SIZE)}
                className="glass glass-hover rounded-lg px-8 py-3 text-sm text-slate-200"
              >
                載入更多（還有 {filtered.length - limit} 件）
              </button>
            </div>
          )}
        </>
      )}
    </>
  );
}
