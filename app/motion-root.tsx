"use client";

import { useEffect } from "react";

// 全站動態效果的總開關（掛在 layout，一次處理所有頁面）：
// 1. 捲動進場：標了 data-reveal 的元素進到畫面時加上 is-visible（CSS 負責淡入上滑）。
//    「載入更多」與換頁後新出現的元素也會被接手（MutationObserver）。
// 2. 頂欄捲動狀態：捲離頂端時在 <html> 標 data-scrolled，頂欄改成霧面固定列。
// 隱藏狀態只在 <html> 有 motion-ready 時才生效：JS 沒跑或出錯時內容照常顯示。
export default function MotionRoot() {
  useEffect(() => {
    const root = document.documentElement;

    const onScroll = () => {
      if (window.scrollY > 8) root.dataset.scrolled = "";
      else delete root.dataset.scrolled;
    };
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });

    // 不支援 IntersectionObserver 的舊瀏覽器：不做進場動畫，內容直接顯示
    if (!("IntersectionObserver" in window)) {
      return () => window.removeEventListener("scroll", onScroll);
    }

    const io = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) {
            entry.target.classList.add("is-visible");
            io.unobserve(entry.target);
          }
        }
      },
      // 只要露出一點就進場：畫面底部「露一半」的卡片不能是空白（手機上看起來像壞掉）
      { rootMargin: "0px 0px 40px 0px", threshold: 0 },
    );

    const watch = (scope: ParentNode) => {
      scope.querySelectorAll("[data-reveal]:not(.is-visible)").forEach((el) => io.observe(el));
    };
    watch(document);
    root.classList.add("motion-ready");

    const mo = new MutationObserver((mutations) => {
      for (const m of mutations) {
        m.addedNodes.forEach((node) => {
          if (!(node instanceof Element)) return;
          if (node.matches("[data-reveal]:not(.is-visible)")) io.observe(node);
          watch(node);
        });
      }
    });
    mo.observe(document.body, { childList: true, subtree: true });

    return () => {
      window.removeEventListener("scroll", onScroll);
      io.disconnect();
      mo.disconnect();
      root.classList.remove("motion-ready");
    };
  }, []);

  return null;
}
