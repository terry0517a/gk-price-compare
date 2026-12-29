"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import type { ListingSummary } from "@/lib/db/client";
import { distributorLabel } from "@/lib/distributors";
import { STOCK_LABELS, STOCK_STYLES } from "@/lib/stock-ui";
import { displayName } from "@/lib/display-name";
import { toggleFavorite, writeFavorites } from "@/lib/favorites";
import PriceTag from "../price-tag";
import { useFavorites } from "../favorite-button";

export default function FavoritesList() {
  const ids = useFavorites();
  const key = ids.join(",");
  // loadedKey 記「目前 items 是哪一份清單的結果」：清單變了而結果還沒回來時顯示載入中
  const [state, setState] = useState<{ loadedKey: string | null; items: ListingSummary[]; failed: boolean }>({
    loadedKey: null,
    items: [],
    failed: false,
  });

  useEffect(() => {
    if (key === "") return;
    let cancelled = false;
    fetch(`/api/listings?ids=${key}`)
      .then((res) => (res.ok ? res.json() : Promise.reject(new Error(String(res.status)))))
      .then((data: { items: ListingSummary[] }) => {
        if (!cancelled) setState({ loadedKey: key, items: data.items, failed: false });
      })
      .catch(() => {
        if (!cancelled) setState({ loadedKey: key, items: [], failed: true });
      });
    return () => {
      cancelled = true;
    };
  }, [key]);

  if (key === "") {
    return (
      <div className="glass rounded-xl p-10 text-center">
        <p className="text-sm text-slate-400">還沒有收藏。在商品頁按「☆ 加入收藏」就會出現在這裡。</p>
        <Link href="/" className="mt-3 inline-block text-sm text-sky-400 hover:text-sky-300">
          去逛逛 →
        </Link>
      </div>
    );
  }
  if (state.loadedKey === null) return <p className="text-sm text-slate-500">載入中…</p>;
  if (state.failed) return <p className="text-sm text-rose-400">載入失敗，請重新整理再試一次。</p>;

  // 已取消收藏的立刻從畫面拿掉，不必等重新抓
  const items = state.items.filter((l) => ids.includes(l.id));
  const missing = ids.length - items.length;
  return (
    <>
      {missing > 0 && state.loadedKey === key && (
        <p className="mb-3 text-xs text-slate-500">有 {missing} 件收藏的商品已下架，沒有列出。</p>
      )}
      <ul className="grid grid-cols-2 gap-4 sm:gap-5 md:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 2xl:grid-cols-6">
        {items.map((listing) => (
          <li key={listing.id} className="glass glass-hover overflow-hidden rounded-xl">
            <Link href={`/item/${listing.id}`} className="block">
              <div className="relative aspect-square overflow-hidden card-photo">
                {listing.imageUrl ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={listing.imageUrl} alt={displayName(listing.name)} loading="lazy" className="card-img h-full w-full object-cover" />
                ) : (
                  <div className="flex h-full w-full items-center justify-center text-xs text-slate-600">店家未提供圖片</div>
                )}
                <span className={`absolute left-2.5 top-2.5 z-10 badge-tilt ${STOCK_STYLES[listing.stockStatus]}`}>
                  {STOCK_LABELS[listing.stockStatus]}
                </span>
              </div>
              <div className="p-3 sm:p-4">
                <p className="text-[11px] text-slate-500">{distributorLabel(listing.distributor)}</p>
                <h2 className="mt-1 line-clamp-2 min-h-[2.6em] text-[13px] leading-snug text-slate-200 sm:text-sm">
                  {displayName(listing.name)}
                </h2>
                <PriceTag listing={listing} size="md" className="mt-2" />
              </div>
            </Link>
            <button
              type="button"
              onClick={() => writeFavorites(toggleFavorite(ids, listing.id))}
              className="w-full border-t border-slate-600/40 py-2 text-xs font-bold text-slate-400 hover:text-rose-400"
            >
              ✕ 取消收藏
            </button>
          </li>
        ))}
      </ul>
    </>
  );
}
