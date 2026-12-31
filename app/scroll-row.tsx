"use client";

import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";

// 橫向捲動列：桌機滑鼠沒辦法橫向捲，所以兩側放箭頭按鈕（觸控裝置照常用手指滑，不顯示箭頭）。
// 捲到頭的那一側箭頭會隱藏，內容不足一列時兩邊都不顯示
export default function ScrollRow({
  children,
  label,
  className = "",
}: {
  children: ReactNode;
  label: string;
  className?: string;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [canLeft, setCanLeft] = useState(false);
  const [canRight, setCanRight] = useState(false);

  const update = useCallback(() => {
    const el = ref.current;
    if (!el) return;
    setCanLeft(el.scrollLeft > 4);
    setCanRight(el.scrollLeft + el.clientWidth < el.scrollWidth - 4);
  }, []);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    update();
    el.addEventListener("scroll", update, { passive: true });
    const observer = new ResizeObserver(update);
    observer.observe(el);
    return () => {
      el.removeEventListener("scroll", update);
      observer.disconnect();
    };
  }, [update]);

  const move = (direction: 1 | -1) => {
    const el = ref.current;
    if (!el) return;
    el.scrollBy({ left: direction * Math.max(240, el.clientWidth * 0.8), behavior: "smooth" });
  };

  return (
    <div className="scroll-row">
      {canLeft && (
        <button type="button" className="scroll-arrow scroll-arrow-left" onClick={() => move(-1)} aria-label={`${label}：往前`}>
          ‹
        </button>
      )}
      <div ref={ref} className={`no-scrollbar flex gap-3 overflow-x-auto pb-1.5 ${className}`}>
        {children}
      </div>
      {canRight && (
        <button type="button" className="scroll-arrow scroll-arrow-right" onClick={() => move(1)} aria-label={`${label}：往後`}>
          ›
        </button>
      )}
    </div>
  );
}
