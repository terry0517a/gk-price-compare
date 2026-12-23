"use client";

import { useEffect } from "react";

// 記一次商品瀏覽。同一個分頁工作階段內同一件商品只記一次（重新整理、上一頁回來不重複算）
export default function ViewBeacon({ id }: { id: number }) {
  useEffect(() => {
    const key = `gk-viewed-${id}`;
    try {
      if (sessionStorage.getItem(key)) return;
      sessionStorage.setItem(key, "1");
    } catch {
      // 無痕模式等不能用 sessionStorage：照樣記
    }
    void fetch("/api/view", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id }),
      keepalive: true,
    }).catch(() => {});
  }, [id]);
  return null;
}
