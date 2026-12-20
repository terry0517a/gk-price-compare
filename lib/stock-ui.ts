import type { StockStatus } from "./db/client";

// 庫存狀態的顯示文字與樣式，供列表卡片與商品詳情頁共用
export const STOCK_LABELS: Record<StockStatus, string> = {
  in_stock: "現貨",
  sold_out: "售完",
  preorder: "預購",
};

export const STOCK_STYLES: Record<StockStatus, string> = {
  in_stock: "badge badge-in_stock",
  sold_out: "badge badge-sold_out",
  preorder: "badge badge-preorder",
};
