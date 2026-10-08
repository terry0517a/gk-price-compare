import type { StockStatus } from "./db/client";

// 庫存狀態的顯示文字與樣式，供列表卡片與商品詳情頁共用
export const STOCK_LABELS: Record<StockStatus, string> = {
  in_stock: "現貨",
  sold_out: "售完",
  preorder: "預購",
};

export const STOCK_STYLES: Record<StockStatus, string> = {
  in_stock: "border-emerald-400/40 bg-emerald-400/10 text-emerald-300",
  sold_out: "border-slate-500/40 bg-slate-500/10 text-slate-400",
  preorder: "border-amber-400/40 bg-amber-400/10 text-amber-300",
};
