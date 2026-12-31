"use client";

import { useEffect, useState } from "react";
import { isFavoritesFull, MAX_FAVORITES, toggleFavorite, writeFavorites } from "@/lib/favorites";

// 列表卡片圖片右上角的收藏鈕。放在卡片連結外面，按了不會跳進商品頁。
// ids 由列表傳入：幾百張卡片不必各自訂閱 localStorage
export default function CardFavorite({ id, ids, name }: { id: number; ids: number[]; name: string }) {
  const on = ids.includes(id);
  const [full, setFull] = useState(false);
  useEffect(() => {
    if (!full) return;
    const timer = setTimeout(() => setFull(false), 3000);
    return () => clearTimeout(timer);
  }, [full]);

  return (
    <>
      <button
        type="button"
        aria-pressed={on}
        aria-label={`${on ? "取消收藏" : "加入收藏"}：${name}`}
        title={on ? "取消收藏" : "加入收藏"}
        onClick={() => {
          if (isFavoritesFull(ids, id)) setFull(true);
          else writeFavorites(toggleFavorite(ids, id));
        }}
        className="card-fav"
      >
        {on ? "★" : "☆"}
      </button>
      <span role="status">
        {full && <span className="card-fav-note">收藏已達 {MAX_FAVORITES} 件上限</span>}
      </span>
    </>
  );
}
