// 首頁頂部背景：漂浮的 GK 雕像圖（來自最新商品）＋雷達掃描圈＋光暈
// 純裝飾，aria-hidden、不攔截點擊；圖片樣式在 globals.css 的 .backdrop-figure
export default function HeroBackdrop({ images }: { images: string[] }) {
  return (
    <div
      aria-hidden
      className="pointer-events-none absolute inset-x-0 top-0 -z-10 h-[520px] overflow-hidden"
    >
      <div className="orb orb-1" />
      <div className="orb orb-2" />
      <div className="radar" />

      {images.map((src, i) => (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          key={src}
          src={src}
          alt=""
          loading="lazy"
          className={`backdrop-figure backdrop-figure-${i + 1}`}
        />
      ))}

      {/* 底部漸層，讓背景自然融入頁面 */}
      <div className="absolute inset-x-0 bottom-0 h-44 bg-gradient-to-b from-transparent to-[#060913]" />
    </div>
  );
}
