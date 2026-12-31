import type { Metadata } from "next";
import type { StoredListing } from "@/lib/db/client";
import { displayName } from "@/lib/display-name";
import { distributorLabel } from "@/lib/distributors";
import { priceDisplay } from "@/lib/pricing";
import { STOCK_LABELS } from "@/lib/stock-ui";
import { pageTitle, SHARE_IMAGE, SITE_NAME } from "../../site";

type MetaListing = Pick<
  StoredListing,
  | "id"
  | "name"
  | "distributor"
  | "imageUrl"
  | "stockStatus"
  | "contentRating"
  | "price"
  | "fullPrice"
  | "depositPrice"
  | "variants"
>;

function shareTags(title: string, description: string, image: string) {
  return {
    description,
    openGraph: { type: "website", siteName: SITE_NAME, locale: "zh_TW", title, description, images: [image] },
    twitter: { card: "summary_large_image", title, description, images: [image] },
  } satisfies Metadata;
}

function priceText(listing: MetaListing): string {
  const d = priceDisplay(listing);
  const amount = `NT$ ${d.amount.toLocaleString("en-US")}`;
  if (d.kind === "full") return `全款 ${amount}${d.from ? " 起" : ""}`;
  return d.kind === "deposit" ? `訂金 ${amount}（全款未標示）` : `標價 ${amount}`;
}

export function buildItemMetadata(listing: MetaListing): Metadata {
  // 分級商品：不讓搜尋引擎收錄，分頁標題與分享卡片也不透露品名、商品圖與介紹
  if (listing.contentRating !== "general") {
    const title = pageTitle(listing.contentRating === "adult" ? "18+ 商品" : "性感系商品");
    return {
      title,
      robots: { index: false, follow: false },
      ...shareTags(title, "此商品有瀏覽限制，請進站確認後觀看。", SHARE_IMAGE),
    };
  }
  const title = pageTitle(displayName(listing.name));
  const description = `${distributorLabel(listing.distributor)}｜${priceText(listing)}｜${STOCK_LABELS[listing.stockStatus]}。在 GK 比價查看版本價格與各代理商比價。`;
  return {
    title,
    alternates: { canonical: `/item/${listing.id}` },
    ...shareTags(title, description, listing.imageUrl || SHARE_IMAGE),
  };
}

const DAY = 24 * 3600 * 1000;
// 超過這個天數沒更新，價格與庫存很可能已經不同
const STALE_DAYS = 30;

export function freshness(scrapedAt: string, now: number = Date.now()): { text: string; stale: boolean } {
  const days = Math.max(0, Math.floor((now - new Date(scrapedAt).getTime()) / DAY));
  return { text: days === 0 ? "今天更新" : `${days} 天前更新`, stale: days > STALE_DAYS };
}
