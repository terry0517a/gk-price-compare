"use client";

import { useState, useSyncExternalStore } from "react";
import { isFavoritesFull, MAX_FAVORITES, parseFavorites, readFavoritesRaw, subscribeFavorites, toggleFavorite, writeFavorites } from "@/lib/favorites";

export function useFavorites(): number[] {
  const raw = useSyncExternalStore(subscribeFavorites, readFavoritesRaw, () => "[]");
  return parseFavorites(raw);
}

export default function FavoriteButton({ id, className = "" }: { id: number; className?: string }) {
  const ids = useFavorites();
  const on = ids.includes(id);
  const [full, setFull] = useState(false);
  return (
    <>
      <button
        type="button"
        aria-pressed={on}
        onClick={() => {
          if (isFavoritesFull(ids, id)) setFull(true);
          else writeFavorites(toggleFavorite(ids, id));
        }}
        className={`btn-fav ${className}`}
      >
        {on ? "★ 已收藏" : "☆ 加入收藏"}
      </button>
      {full && isFavoritesFull(ids, id) && (
        <span role="status" className="ml-3 text-xs font-bold text-red-400">
          收藏已達 {MAX_FAVORITES} 件上限
        </span>
      )}
    </>
  );
}
