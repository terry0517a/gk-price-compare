// 首頁頂部背景：點陣網格＋青色光暈＋GK 雕像圖（來自最新商品）。
// 純裝飾：aria-hidden、不攔截點擊；樣式在 globals.css
export default function HeroBackdrop({ images }: { images: string[] }) {
  return (
    <div
      aria-hidden
      className="pointer-events-none absolute inset-x-0 top-0 -z-10 h-[460px] overflow-hidden"
    >
      <div className="dot-grid" />
      <div className="hero-glow" />
      {images.slice(0, 2).map((src, i) => (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          key={src}
          src={src}
          alt=""
          loading="lazy"
          className={`backdrop-figure backdrop-figure-${i + 1}`}
        />
      ))}
      <div className="absolute inset-x-0 bottom-0 h-44 bg-gradient-to-b from-transparent to-[#0b0e14]" />
    </div>
  );
}
