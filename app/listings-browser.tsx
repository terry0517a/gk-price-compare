"use client";

import { versionCount } from "@/lib/pricing";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import type { ListingFacets, ListingSummary, ListingsQuery, StockStatus } from "@/lib/db/client";
import { distributorLabel } from "@/lib/distributors";
import { listingsSearchString, MAX_OFFSET, PAGE_SIZE } from "@/lib/listings-query";
import { STOCK_LABELS, STOCK_STYLES } from "@/lib/stock-ui";
import { displayName } from "@/lib/display-name";
import PriceTag from "./price-tag";
import CardFavorite from "./card-favorite";
import { useFavorites } from "./favorite-button";
import { useListRestore } from "./use-list-restore";

// 篩選、搜尋、排序都由伺服器處理：換條件＝導到新網址重新渲染第一頁，
// 「載入更多」向 /api/listings 取下一頁接在後面（不再一次拿全部商品）
export default function ListingsBrowser({
  basePath,
  query,
  initialItems,
  total: initialTotal,
  facets,
}: {
  basePath: string;
  query: ListingsQuery;
  initialItems: ListingSummary[];
  total: number;
  facets: ListingFacets;
}) {
  const router = useRouter();
  const [items, setItems] = useState(initialItems);
  const [total, setTotal] = useState(initialTotal);
  const restoreSettled = useListRestore(
    `${basePath}${listingsSearchString(query)}`,
    items,
    total,
    setItems,
    setTotal,
  );
  const favorites = useFavorites();
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState(false);
  // 父層以篩選條件當 key：換條件時元件整個重掛，舊條件「載入更多」晚回來的結果
  // 只會寫進已卸載的舊元件，不會接到新列表後面

  const { q, distributor, stock, series, sort } = query;
  const includeUnavailable = query.includeUnavailable === true;
  const hasFilter = q !== "" || distributor !== "" || stock !== "" || series !== "";
  const stockCounts = new Map(facets.stock);
  // 選單件數是全站的統計，不會跟著搜尋字變；搜尋中顯示只會誤導
  const showCounts = q === "";
  // 指定代理商時列表不合併同款，卡片就照那一家自己的價格顯示
  const merged = (l: ListingSummary) => distributor === "" && l.groupSellers > 1;

  const navigate = (changes: Partial<ListingsQuery>) => {
    const next = { ...query, ...changes, offset: 0 };
    router.push(`${basePath}${listingsSearchString(next)}`, { scroll: false });
  };

  // 給商品頁的「返回列表」用：這個分頁逛過列表，上一頁才是列表
  useEffect(() => {
    try {
      sessionStorage.setItem("gk-from-list", "1");
    } catch {
      // 無痕模式等存不了就算了
    }
  }, []);

  const fetchPage = useCallback(
    async (offset: number): Promise<ListingSummary[]> => {
      const params = new URLSearchParams(listingsSearchString(query).slice(1));
      params.set("rating", query.contentRating);
      if (query.kind) params.set("kind", query.kind);
      params.set("offset", String(offset));
      const response = await fetch(`/api/listings?${params}`);
      if (!response.ok) throw new Error(String(response.status));
      const page: { items: ListingSummary[] } = await response.json();
      return page.items;
    },
    [query],
  );

  // 下一頁先在背景抓好：按「載入更多」時資料通常已經到了，不必等伺服器
  // （主機閒置後第一次查詢要好幾秒，這段等待改成發生在使用者還在看目前這頁的時候）
  const prefetched = useRef<{ offset: number; page: Promise<ListingSummary[]> } | null>(null);
  const hasMore = total > items.length;
  useEffect(() => {
    if (!hasMore || !restoreSettled || prefetched.current?.offset === items.length) return;
    const page = fetchPage(items.length);
    // 失敗留到真的按下去時再處理（那時會重抓一次），這裡只避免未處理的錯誤訊息
    page.catch(() => {});
    prefetched.current = { offset: items.length, page };
  }, [hasMore, items.length, fetchPage, restoreSettled]);

  const loadMore = async () => {
    const offset = items.length;
    setLoading(true);
    setLoadError(false);
    try {
      const ready = prefetched.current?.offset === offset ? prefetched.current.page : null;
      // 預抓失敗（例如剛好斷線）就當場重抓一次
      const pageItems = await (ready ? ready.catch(() => fetchPage(offset)) : fetchPage(offset));
      setItems((current) => {
        const seen = new Set(current.map((l) => l.id));
        return [...current, ...pageItems.filter((l) => !seen.has(l.id))];
      });
    } catch {
      setLoadError(true);
    } finally {
      setLoading(false);
    }
  };


  return (
    <>
      {/* 工具列：篩選下拉選單＋搜尋中標籤（搜尋框在頂欄） */}
      <section className="mb-6 flex flex-wrap items-center gap-2.5">
        {q && (
          <button
            type="button"
            onClick={() => navigate({ q: "" })}
            className="glass flex min-h-10 items-center gap-1.5 rounded-lg px-3 py-2 text-sm text-sky-300 transition hover:border-sky-400/50"
          >
            搜尋「{q}」 <span aria-hidden>✕</span>
          </button>
        )}
        <div className="grid w-full grid-cols-2 gap-2 sm:flex sm:w-auto sm:gap-2.5">
          <select
            aria-label="代理商"
            className="select w-full min-w-0 sm:w-auto"
            value={distributor}
            onChange={(e) => navigate({ distributor: e.target.value })}
          >
            <option value="">代理商</option>
            {facets.distributors.map(([id, count]) => (
              <option key={id} value={id}>
                {distributorLabel(id)}
                {showCounts && `（${count}）`}
              </option>
            ))}
          </select>
          <select
            aria-label="庫存狀態"
            className="select w-full min-w-0 sm:w-auto"
            value={stock}
            onChange={(e) => navigate({ stock: e.target.value as StockStatus | "" })}
          >
            <option value="">狀態</option>
            {(Object.keys(STOCK_LABELS) as StockStatus[]).map((status) => (
              <option key={status} value={status}>
                {STOCK_LABELS[status]}
                {showCounts && `（${stockCounts.get(status) ?? 0}）`}
              </option>
            ))}
          </select>
          <select
            aria-label="作品"
            className="select w-full min-w-0 sm:w-auto"
            value={series}
            onChange={(e) => navigate({ series: e.target.value })}
          >
            <option value="">作品</option>
            {facets.series.map(([name, count]) => (
              <option key={name} value={name}>
                {name}
                {showCounts && `（${count}）`}
              </option>
            ))}
          </select>
          <select
            aria-label="排序"
            className="select w-full min-w-0 sm:w-auto"
            value={sort}
            onChange={(e) => navigate({ sort: e.target.value as ListingsQuery["sort"] })}
          >
            <option value="popular">熱門優先</option>
            <option value="newest">最新上架</option>
            <option value="price_asc">全款價：低到高</option>
            <option value="price_desc">全款價：高到低</option>
          </select>
        </div>
        {/* 指定了庫存狀態時這個開關沒有作用，不顯示 */}
        {stock === "" && (
          <label className="flex cursor-pointer select-none items-center gap-2 py-2.5 text-xs font-bold text-slate-400">
            <input
              type="checkbox"
              className="h-5 w-5 accent-[#e60012]"
              checked={includeUnavailable}
              onChange={(e) => navigate({ includeUnavailable: e.target.checked })}
            />
            也顯示已售完、已結單的
          </label>
        )}
      </section>

      {items.length === 0 ? (
        <div className="glass rounded-xl p-10 text-center">
          <p className="text-sm text-slate-400">沒有符合條件的商品。</p>
          {hasFilter && (
            <button
              type="button"
              onClick={() => navigate({ q: "", distributor: "", stock: "", series: "" })}
              className="mt-2 min-h-10 px-3 text-sm text-sky-400 hover:text-sky-300"
            >
              清除篩選條件
            </button>
          )}
        </div>
      ) : (
        <>
          <p className="mb-3 text-xs text-slate-500">
            {stock === "" && !includeUnavailable ? "現在買得到的" : "符合"} {total.toLocaleString()} 件
            {q === "" && distributor === "" && stock === "" ? "（同款合併計算）" : ""}，顯示前 {items.length} 件
          </p>
          <ul className="grid grid-cols-2 gap-4 sm:gap-5 md:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 2xl:grid-cols-6">
            {items.map((listing) => (
              <li
                key={listing.id}
                className="card glass glass-hover group relative overflow-hidden rounded-xl"
              >
                <Link href={`/item/${listing.id}`} prefetch={false} className="card-link block">
                  <div className="relative aspect-square overflow-hidden card-photo">
                    {listing.imageUrl ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img
                        src={listing.imageUrl}
                        alt={displayName(listing.name)}
                        loading="lazy"
                        className="card-img h-full w-full object-cover"
                      />
                    ) : (
                      <div className="flex h-full w-full items-center justify-center text-xs text-slate-600">
                        店家未提供圖片
                      </div>
                    )}
                    <span
                      className={`absolute left-2.5 top-2.5 z-10 badge-tilt ${STOCK_STYLES[listing.stockStatus]}`}
                    >
                      {STOCK_LABELS[listing.stockStatus]}
                    </span>
                  </div>

                  <div className="p-3 sm:p-4">
                    <p className="text-xs text-slate-500">
                      {merged(listing) ? `${listing.groupSellers} 家代理商` : distributorLabel(listing.distributor)}
                      {listing.series && <span> · {listing.series}</span>}
                      {versionCount(listing.variants) > 0 && (
                        <span className="ml-1.5 whitespace-nowrap rounded border border-sky-400/30 px-1.5 py-px text-xs text-sky-400">
                          {versionCount(listing.variants)} 個版本
                        </span>
                      )}
                    </p>
                    <h2 className="mt-1 line-clamp-2 min-h-[2.6em] text-[13px] leading-snug text-slate-200 sm:text-sm">
                      {displayName(listing.name)}
                    </h2>
                    {/* 固定高度：有沒有第二行（訂金／幾家在賣）卡片都一樣高 */}
                    <PriceTag listing={listing} size="md" className="mt-2 min-h-[3.25rem]" grouped={merged(listing)} />
                  </div>
                </Link>
                <CardFavorite id={listing.id} ids={favorites} name={displayName(listing.name)} />
              </li>
            ))}
          </ul>
          {total > items.length && items.length >= MAX_OFFSET + PAGE_SIZE && (
            <p className="mt-10 text-center text-xs font-bold text-slate-400">
              已顯示 {items.length.toLocaleString()} 件。想找特定商品，用上方的搜尋或篩選會更快。
            </p>
          )}
          {total > items.length && items.length < MAX_OFFSET + PAGE_SIZE && (
            <div className="mt-10">
              <p className="mb-3 text-center text-xs font-bold text-slate-400">
                已顯示 {items.length.toLocaleString()} ／ {total.toLocaleString()} 件
              </p>
              <button
                type="button"
                onClick={loadMore}
                disabled={loading}
                className="btn-more"
              >
                {loading ? "載入中…" : "看更多商品 ▼"}
              </button>
              {loadError && <p className="mt-2 text-center text-xs text-rose-400">載入失敗，請再試一次</p>}
            </div>
          )}
        </>
      )}
    </>
  );
}
