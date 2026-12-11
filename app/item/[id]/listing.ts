import { cache } from "react";
import { getDb, getListingById, type StoredListing } from "@/lib/db/client";

// 解析網址 id 並載入商品。layout 與 page 都會呼叫，用 React cache 在同一次請求內只查一次資料庫。
// 回傳 null 代表「不存在或待審」：待審商品連直接網址都不開放（可能是漏判的裸露商品）。
export const loadPublicListing = cache(async (rawId: string): Promise<StoredListing | null> => {
  const numericId = Number(rawId);
  if (!Number.isInteger(numericId) || numericId <= 0) return null;
  const db = await getDb();
  const listing = await getListingById(db, numericId);
  if (!listing || listing.reviewStatus !== "approved") return null;
  return listing;
});
