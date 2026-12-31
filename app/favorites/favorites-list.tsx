"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import type { ListingSummary } from "@/lib/db/client";
import { distributorLabel } from "@/lib/distributors";
import { STOCK_LABELS, STOCK_STYLES } from "@/lib/stock-ui";
import { displayName } from "@/lib/display-name";
import { fetchInBatches, toggleFavorite, writeFavorites } from "@/lib/favorites";
import PriceTag from "../price-tag";
import { useFavorites } from "../favorite-button";
import { AGE_CONFIRM_LABEL, confirmAge, useAgeConfirmed } from "../content-gate";

interface FetchState {
  ageConfirmed: boolean;
  asked: Set<number>;
  items: ListingSummary[];
  held: number;
  failed: boolean;
}

function emptyState(ageConfirmed: boolean): FetchState {
  return { ageConfirmed, asked: new Set(), items: [], held: 0, failed: false };
}

export default function FavoritesList() {
  const ids = useFavorites();
  const ageConfirmed = useAgeConfirmed();
  // 查過的 id（含已下架查不到的）與拿回來的商品。取消收藏不必重抓，只有清單多了新的 id 才查。
  // held＝因為還沒聲明年滿 18 歲、伺服器沒給的件數（性感系與 18+ 的商品資料不會送到這裡）
  const [state, setState] = useState<FetchState>(() => emptyState(ageConfirmed));
  const [cookieBlocked, setCookieBlocked] = useState(false);
  // 聲明前後伺服器給的範圍不同：聲明狀態一變就整份重查
  if (state.ageConfirmed !== ageConfirmed) setState(emptyState(ageConfirmed));
  const pending = ids.filter((id) => !state.asked.has(id));
  const pendingKey = pending.join(",");

  useEffect(() => {
    if (pendingKey === "") return;
    let cancelled = false;
    const wanted = pendingKey.split(",").map(Number);
    let held = 0;
    fetchInBatches<ListingSummary>(wanted, async (batch) => {
      const res = await fetch(`/api/listings?ids=${batch.join(",")}`);
      if (!res.ok) throw new Error(String(res.status));
      const body = (await res.json()) as { items: ListingSummary[]; held?: number };
      held += body.held ?? 0;
      return body.items;
    })
      .then((items) => {
        if (cancelled) return;
        setState((s) =>
          s.ageConfirmed !== ageConfirmed
            ? s
            : { ...s, asked: new Set([...s.asked, ...wanted]), items: [...s.items, ...items], held: s.held + held, failed: false },
        );
      })
      .catch(() => {
        if (!cancelled) setState((s) => ({ ...s, failed: true }));
      });
    return () => {
      cancelled = true;
    };
  }, [pendingKey, ageConfirmed]);

  if (ids.length === 0) {
    return (
      <div className="glass rounded-xl p-10 text-center">
        <p className="text-sm text-slate-400">還沒有收藏。在列表或商品頁按「☆」就會出現在這裡。</p>
        <Link href="/" prefetch={false} className="mt-2 inline-block py-2.5 text-sm text-sky-400 hover:text-sky-300">
          去逛逛 →
        </Link>
      </div>
    );
  }
  if (state.failed) return <p className="text-sm text-rose-400">載入失敗，請重新整理再試一次。</p>;
  if (pending.length > 0 && state.asked.size === 0) return <p className="text-sm text-slate-500">載入中…</p>;

  // 照收藏順序排；已取消收藏的不列
  const byId = new Map(state.items.map((l) => [l.id, l]));
  const found = ids.flatMap((id) => byId.get(id) ?? []);
  const held = state.held;
  // 伺服器沒給的那幾件不算下架
  const missing = Math.max(0, ids.length - pending.length - found.length - held);
  const items = found;
  return (
    <>
      {missing > 0 && (
        <p className="mb-3 text-xs text-slate-500">有 {missing} 件收藏的商品已下架，沒有列出。</p>
      )}
      {held > 0 && (
        <div className="glass mb-4 flex flex-wrap items-center gap-3 rounded-xl p-4">
          <p className="min-w-0 flex-1 text-sm text-slate-300">
            有 {held} 件收藏屬於性感系或 18+ 專區，僅限年滿 18 歲者瀏覽，先不顯示。
          </p>
          <button
            type="button"
            onClick={() => setCookieBlocked(!confirmAge())}
            className="btn-primary px-4 py-2.5 text-sm font-medium text-white"
          >
            {AGE_CONFIRM_LABEL}
          </button>
          {cookieBlocked && (
            <p className="w-full text-xs leading-relaxed text-rose-400" role="alert">
              瀏覽器沒有讓本站儲存 Cookie，所以記不住這個聲明。請允許本站使用 Cookie 後再按一次。
            </p>
          )}
        </div>
      )}
      <ul className="grid grid-cols-2 gap-4 sm:gap-5 md:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 2xl:grid-cols-6">
        {items.map((listing) => (
          <li key={listing.id} className="card glass glass-hover overflow-hidden rounded-xl">
            <Link href={`/item/${listing.id}`} prefetch={false} className="card-link block">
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
                <p className="text-xs text-slate-500">{distributorLabel(listing.distributor)}</p>
                <h2 className="mt-1 line-clamp-2 min-h-[2.6em] text-[13px] leading-snug text-slate-200 sm:text-sm">
                  {displayName(listing.name)}
                </h2>
                <PriceTag listing={listing} size="md" className="mt-2" />
              </div>
            </Link>
            <button
              type="button"
              onClick={() => writeFavorites(toggleFavorite(ids, listing.id))}
              className="w-full border-t border-slate-600/40 py-3 text-xs font-bold text-slate-400 hover:text-rose-400"
            >
              ✕ 取消收藏
            </button>
          </li>
        ))}
      </ul>
    </>
  );
}
