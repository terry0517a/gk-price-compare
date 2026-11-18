"use client";

import { useMemo, useRef, useState } from "react";

interface Point {
  price: number;
  recordedAt: string;
}

const W = 640;
const H = 180;
const PAD = { top: 14, right: 14, bottom: 26, left: 52 };

// 價格走勢：階梯折線（價格是離散跳動）。單一系列，不需圖例；
// 滑過顯示日期與價格；最後一段延伸到今天代表「目前仍是此價」。
//
// `now` 由伺服器端頁面傳入，不能在這裡讀 Date.now()：
// 這個元件會在伺服器與瀏覽器各 render 一次，兩邊時間差幾秒就會算出
// 不同的座標字串，React 會報 hydration mismatch（開發模式整頁跳錯誤）。
export default function PriceChart({ points, now }: { points: Point[]; now: number }) {
  const [hover, setHover] = useState<number | null>(null);
  const svgRef = useRef<SVGSVGElement>(null);

  const model = useMemo(() => {
    const xs = points.map((p) => new Date(p.recordedAt).getTime());
    const x0 = Math.min(...xs);
    const x1 = Math.max(now, ...xs);
    const spanX = Math.max(x1 - x0, 24 * 3600 * 1000); // 至少撐一天寬，單點也畫得出線
    const prices = points.map((p) => p.price);
    const pMin = Math.min(...prices);
    const pMax = Math.max(...prices);
    const spanP = Math.max(pMax - pMin, Math.max(pMax * 0.06, 1)); // 平線時留 6% 緩衝
    const mid = (pMax + pMin) / 2;
    const y0 = mid - spanP / 2;
    const y1 = mid + spanP / 2;

    const xOf = (t: number) => PAD.left + ((t - x0) / spanX) * (W - PAD.left - PAD.right);
    const yOf = (v: number) => PAD.top + (1 - (v - y0) / (y1 - y0)) * (H - PAD.top - PAD.bottom);

    // 階梯路徑：每點水平延伸到下一點的時間，最後延伸到今天
    let d = "";
    const dots: { x: number; y: number; i: number }[] = [];
    points.forEach((p, i) => {
      const x = xOf(xs[i]);
      const y = yOf(p.price);
      dots.push({ x, y, i });
      d += i === 0 ? `M ${x} ${y}` : ` H ${x} V ${y}`;
    });
    // 延伸到軸的最右端（此價格至今仍有效）
    d += ` H ${xOf(x0 + spanX)}`;

    return { d, dots, xOf, yOf, x0, x1, pMin, pMax };
  }, [points, now]);

  const fmtDate = (iso: string) =>
    new Date(iso).toLocaleDateString("zh-TW", { timeZone: "Asia/Taipei", month: "numeric", day: "numeric" });

  function onMove(e: React.MouseEvent<SVGSVGElement>) {
    const rect = svgRef.current?.getBoundingClientRect();
    if (!rect) return;
    const px = ((e.clientX - rect.left) / rect.width) * W;
    let best = 0;
    let bestDist = Infinity;
    model.dots.forEach((dot, i) => {
      const dist = Math.abs(dot.x - px);
      if (dist < bestDist) {
        bestDist = dist;
        best = i;
      }
    });
    setHover(best);
  }

  const h = hover !== null ? points[hover] : null;
  const hDot = hover !== null ? model.dots[hover] : null;

  return (
    <div className="relative">
      <svg
        ref={svgRef}
        viewBox={`0 0 ${W} ${H}`}
        className="w-full"
        role="img"
        aria-label="價格走勢圖"
        onMouseMove={onMove}
        onMouseLeave={() => setHover(null)}
      >
        {/* 退居背景的格線：僅最高/最低兩條 */}
        {[model.pMax, model.pMin].map((v, i) => (
          <g key={i}>
            <line
              x1={PAD.left}
              x2={W - PAD.right}
              y1={model.yOf(v)}
              y2={model.yOf(v)}
              stroke="rgba(148,163,184,0.15)"
              strokeDasharray="3 4"
            />
            <text
              x={PAD.left - 6}
              y={model.yOf(v) + 3}
              textAnchor="end"
              fontSize="10"
              fill="#64748b"
            >
              {v.toLocaleString()}
            </text>
          </g>
        ))}

        {/* 階梯折線（2px） */}
        <path d={model.d} fill="none" stroke="#38bdf8" strokeWidth="2" strokeLinejoin="round" />

        {/* 變動點（8px 熱區、4px 可見點、底色描邊） */}
        {model.dots.map((dot) => (
          <g key={dot.i}>
            <circle
              cx={dot.x}
              cy={dot.y}
              r={hover === dot.i ? 5 : 3.5}
              fill="#38bdf8"
              stroke="#11151f"
              strokeWidth="2"
            />
            <circle cx={dot.x} cy={dot.y} r="10" fill="transparent" />
          </g>
        ))}

        {/* X 軸：起點與「今天」 */}
        <text x={PAD.left} y={H - 8} fontSize="10" fill="#64748b">
          {fmtDate(points[0].recordedAt)}
        </text>
        <text x={W - PAD.right} y={H - 8} textAnchor="end" fontSize="10" fill="#64748b">
          今天
        </text>

        {/* 滑過游標線 */}
        {hDot && (
          <line
            x1={hDot.x}
            x2={hDot.x}
            y1={PAD.top}
            y2={H - PAD.bottom}
            stroke="rgba(56,189,248,0.3)"
          />
        )}
      </svg>

      {h && hDot && (
        <div
          className="pointer-events-none absolute -translate-x-1/2 rounded-lg border border-slate-600/60 bg-[#0d1119] px-2.5 py-1.5 text-xs text-slate-200 shadow-lg"
          style={{
            left: `${(hDot.x / W) * 100}%`,
            top: `${(hDot.y / H) * 100 - 22}%`,
          }}
        >
          {fmtDate(h.recordedAt)}　NT$ {h.price.toLocaleString()}
        </div>
      )}
    </div>
  );
}
