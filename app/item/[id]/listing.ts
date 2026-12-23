import { cache } from "react";
import { getDb, getListingById, type StoredListing } from "@/lib/db/client";

// 解析網址 id 並載入商品。layout 與 page 都會呼叫，用 React cache 在同一次請求內只查一次資料庫。
// 回傳 null 代表「不存在或待審」：待審商品連直接網址都不開放（可能是漏判的裸露商品）。
export const loadPublicListing = cache(async (rawId: string): Promise<StoredListing | null> => {
  // 只接受純數字、最多 9 位：超過資料庫整數範圍的 id 會讓查詢報錯（變成 500 而不是 404），
  // 「1e3」這種寫法也不該被當成 1000
  if (!/^[1-9]\d{0,8}$/.test(rawId)) return null;
  const numericId = Number(rawId);
  const db = await getDb();
  const listing = await getListingById(db, numericId);
  if (!listing || listing.reviewStatus !== "approved") return null;
  return listing;
});
