"use client";

import { useEffect, useLayoutEffect, useRef, useState, type Dispatch, type SetStateAction } from "react";
import { createReturnTracker, loadListSnapshot, saveListSnapshot, type ListSnapshot } from "@/lib/list-snapshot";

const tracker = createReturnTracker();
const currentUrl = () => window.location.pathname + window.location.search;

if (typeof window !== "undefined") {
  window.addEventListener("popstate", () => tracker.popped(currentUrl()));
  // 整頁重新載入的上一頁（例如從站外按返回）不會有 popstate
  const entry = performance.getEntriesByType("navigation")[0] as PerformanceNavigationTiming | undefined;
  if (entry?.type === "back_forward") {
    const url = new URL(entry.name);
    if (url.pathname + url.search === currentUrl()) tracker.popped(currentUrl());
  }
}

// 離開列表時記下已載入的商品與捲動位置；按上一頁回來時還原。
// 回傳 false 表示「還在判斷或還原中」，呼叫端不要拿第一批去預抓下一頁
export function useListRestore<T>(
  key: string,
  items: T[],
  total: number,
  setItems: Dispatch<SetStateAction<T[]>>,
  setTotal: (total: number) => void,
): boolean {
  // undefined＝還沒判斷；快照＝還原中；null＝平常狀態
  const pending = useRef<ListSnapshot<T> | null | undefined>(undefined);
  const latest = useRef({ items, total, scrollY: 0 });
  const [settled, setSettled] = useState(false);

  useLayoutEffect(() => {
    // 晚一拍才判斷：按上一頁時 Next 會在 popstate 事件「裡面」就把列表畫出來，
    // 這時上面那個 popstate 監聽還沒輪到執行
    const check = setTimeout(() => {
      if (pending.current !== undefined) return;
      const snapshot = tracker.consume(currentUrl()) ? loadListSnapshot<T>(sessionStorage, key) : null;
      pending.current = snapshot;
      latest.current.scrollY = snapshot ? snapshot.scrollY : window.scrollY;
      if (snapshot) {
        setItems(snapshot.items);
        setTotal(snapshot.total);
      } else {
        setSettled(true);
      }
    }, 0);

    // 換頁時 Next 會把畫面捲回頂端，所以平常就記著位置，不能離開時才讀
    const track = () => {
      if (pending.current === null) latest.current.scrollY = window.scrollY;
    };
    const save = () => {
      // 還沒判斷或還原完就離開：保留原本那份快照
      if (pending.current === null) saveListSnapshot(sessionStorage, key, latest.current);
    };
    window.addEventListener("scroll", track, { passive: true });
    // 點連結的當下再記一次：畫面沒在更新時（例如分頁在背景）scroll 事件不會送出
    document.addEventListener("click", track, { capture: true });
    window.addEventListener("pagehide", save);
    return () => {
      clearTimeout(check);
      window.removeEventListener("scroll", track);
      document.removeEventListener("click", track, { capture: true });
      window.removeEventListener("pagehide", save);
      save();
    };
  }, [key, setItems, setTotal]);

  useEffect(() => {
    latest.current.items = items;
    latest.current.total = total;
    const snapshot = pending.current;
    if (snapshot && items === snapshot.items) {
      // 等這批商品畫出來再捲。不用 requestAnimationFrame：分頁在背景時它不會執行
      setTimeout(() => {
        window.scrollTo({ top: snapshot.scrollY, behavior: "instant" });
        pending.current = null;
        setSettled(true);
      }, 0);
    }
  }, [items, total]);

  return settled;
}
