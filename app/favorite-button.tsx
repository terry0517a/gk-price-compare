"use client";

import { useSyncExternalStore } from "react";
import { parseFavorites, readFavoritesRaw, subscribeFavorites, toggleFavorite, writeFavorites } from "@/lib/favorites";

export function useFavorites(): number[] {
  const raw = useSyncExternalStore(subscribeFavorites, readFavoritesRaw, () => "[]");
  return parseFavorites(raw);
}

export default function FavoriteButton({ id, className = "" }: { id: number; className?: string }) {
  const ids = useFavorites();
  const on = ids.includes(id);
  return (
    <button
      type="button"
      aria-pressed={on}
      onClick={() => writeFavorites(toggleFavorite(ids, id))}
      className={`btn-fav ${className}`}
    >
      {on ? "★ 已收藏" : "☆ 加入收藏"}
    </button>
  );
}
