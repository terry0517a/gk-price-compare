import { priceDisplay } from "@/lib/pricing";
import type { ProductVariant } from "@/lib/scrapers/types";

const SIZES = {
  sm: { main: "text-sm font-bold", unit: "text-xs", sub: "text-xs" },
  md: { main: "text-base font-semibold sm:text-lg", unit: "text-xs", sub: "text-xs" },
  lg: { main: "text-3xl font-bold", unit: "text-sm", sub: "text-xs" },
};

// 主價一律是全款；只標訂金的商品明確寫「訂金」，避免被當成售價拿去比較（2026-11-06 使用者指示）
export default function PriceTag({
  listing,
  size,
  className = "",
  grouped = false,
}: {
  listing: {
    // 有給品名時，「起」（有沒有好幾種全款價）的判斷才會和商品頁的版本表一致
    name?: string;
    price: number;
    fullPrice: number | null;
    depositPrice: number | null;
    variants: ProductVariant[] | null;
    groupSellers?: number;
    groupMinPrice?: number | null;
  };
  size: keyof typeof SIZES;
  className?: string;
  // 列表卡片用：這張卡代表好幾家在賣的同一件商品時，顯示各家之中的最低全款價
  grouped?: boolean;
}) {
  const d = priceDisplay(listing);
  const s = SIZES[size];
  const sellers = listing.groupSellers ?? 1;
  if (grouped && sellers > 1 && listing.groupMinPrice != null) {
    return (
      <div className={className}>
        <p className={`${s.main} price-main`}>
          <span className={`${s.unit} font-bold not-italic text-slate-500`}>最低 NT$ </span>
          {listing.groupMinPrice.toLocaleString()}
        </p>
        <p className={`${s.sub} font-bold text-slate-400`}>{sellers} 家在賣 · 點進去比價</p>
      </div>
    );
  }
  return (
    <div className={className}>
      <p className={`${s.main} price-main`}>
        {d.kind === "deposit" && <span className={`${s.unit} font-bold not-italic text-amber-300`}>訂金 </span>}
        <span className={`${s.unit} font-normal not-italic text-slate-500`}>NT$ </span>
        {d.amount.toLocaleString()}
        {d.from && <span className={`${s.unit} font-normal text-slate-500`}> 起</span>}
      </p>
      {d.kind === "full" && d.deposit !== null && (
        <p className={`${s.sub} text-slate-500`}>訂金 NT$ {d.deposit.toLocaleString()}</p>
      )}
      {d.kind === "deposit" && <p className={`${s.sub} text-amber-300/80`}>全款未標示，不列入比價</p>}
      {d.kind === "unknown" && <p className={`${s.sub} text-slate-500`}>未確認是否為全款，不列入比價</p>}
    </div>
  );
}
