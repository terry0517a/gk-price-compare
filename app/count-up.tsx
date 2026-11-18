"use client";

import { useEffect, useRef } from "react";

// 數字從 0 跳到目標值。伺服器先輸出最終數字（沒有 JS 也正確），
// 掛載後才從 0 開始跑；系統設定「減少動態效果」時不跑
export default function CountUp({ value, duration = 900 }: { value: number; duration?: number }) {
  const ref = useRef<HTMLSpanElement>(null);

  useEffect(() => {
    const el = ref.current;
    if (!el || value <= 0) return;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;

    let frame = 0;
    const start = performance.now();
    const tick = (now: number) => {
      const t = Math.min(1, (now - start) / duration);
      const eased = 1 - Math.pow(1 - t, 3);
      el.textContent = Math.round(value * eased).toLocaleString();
      if (t < 1) frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => {
      cancelAnimationFrame(frame);
      el.textContent = value.toLocaleString();
    };
  }, [value, duration]);

  return (
    <span ref={ref} className="stat-value">
      {value.toLocaleString()}
    </span>
  );
}
