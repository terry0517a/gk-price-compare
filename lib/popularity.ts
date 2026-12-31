import { POPULAR_SERIES } from "./matching";
import type { StockStatus } from "./db/client";

// 「熱門優先」的排序分數（2026-12-15 Terry：熱門、做工好、品質好的要排前面才吸引人）。
// 網站還沒有點擊資料，先用手上有的訊號估計；每天抓取後重算一次，存在 listings.popularity。
//
// 加分：多家代理商都在賣（＝市場上熱門）、正版授權、知名大廠、熱門作品、價位高（大尺寸、做工細）
// 扣分：沒有圖片、已售完或結單、不是雕像本體（裝飾畫、展示盒等周邊）、全款價不明

// 做工與品管公認在水準以上的大廠／授權品牌（商品名內出現即算）
const RENOWNED_MAKERS = [
  "prime 1", "prime1", "queen studios", "tsume", "hot toys", "sideshow", "iron studios",
  "megahouse", "threezero", "infinity studio", "blitzway", "jimei", "集美殿堂", "集美",
  "anikingdom", "開天", "kaitian", "soul wing", "soulwing", "ryu", "魔域", "figurama", "oniri",
];

// 不是雕像本體的周邊：不該擠在首頁最前面
const ACCESSORY = /裝飾畫|掛畫|冰箱貼|檯曆|桌曆|海報|展示盒|防塵罩|地台|壓克力|立牌|鑰匙圈|吊飾|徽章|滑鼠墊|卡磚|明信片|貼紙|補款|運費/;

// 店家寫在商品名裡的「已經買不到」
// 資料庫查詢也用同一份（lib/db/client.ts 的「預設不顯示買不到的商品」），所以存成字串
// 「隨時結單」是還在收單的提醒，不算
export const UNAVAILABLE_PATTERN = "(?<!隨時)結單|售罄|絕版|截單|代購請聊聊|受鑿|售完|完售";
const UNAVAILABLE = new RegExp(UNAVAILABLE_PATTERN);

// 與資料庫的 AVAILABLE_ONLY 條件一致
export function isAvailable(name: string, stockStatus: StockStatus): boolean {
  return stockStatus !== "sold_out" && !UNAVAILABLE.test(name);
}

// 入庫前的庫存定案：店家常常只改品名、不改庫存欄位（夢迴玩物「已結單」四千多件仍標有貨），品名寫明買不到的以品名為準；
// 名稱寫「預購」卻標現貨的（玩驛）是預購。同時寫了「現貨」的不猜，照頁面給的
export function settleStockStatus(name: string, scraped: StockStatus): StockStatus {
  if (scraped === "sold_out" || UNAVAILABLE.test(name)) return "sold_out";
  if (scraped === "in_stock" && name.includes("預購") && !name.includes("現貨")) return "preorder";
  return scraped;
}

export interface PopularityInput {
  name: string;
  series: string | null;
  stockStatus: StockStatus;
  hasImage: boolean;
  fullPrice: number | null;
  // 有幾家「其他」代理商也在賣同一件
  otherSellers: number;
  // 最近 30 天訪客實際點進商品頁的次數（沒有統計時當 0）
  recentViews?: number;
}

// 真實點擊的加分：越多越高，但越後面加得越少（6 次 +24、30 次 +48、126 次 +72，上限 +80）。
// 同一位訪客同一天對同一件商品只算一次（lib/db/limits.ts），所以要很多不同的人看過才會衝到上限；
// 原本每次 +4、20 次就到頂，少數幾個人就能把一件商品推到最前面
export function viewBoost(views: number): number {
  return Math.min(80, Math.round(12 * Math.log2(1 + Math.max(0, views) / 2)));
}

export function popularityScore(l: PopularityInput): number {
  let score = 0;
  const name = l.name.toLowerCase();

  score += Math.min(l.otherSellers, 3) * 30;
  if (/正版授權|官方授權|授權/.test(name)) score += 35;
  if (RENOWNED_MAKERS.some((m) => name.includes(m))) score += 30;

  if (l.series) {
    const rank = POPULAR_SERIES.indexOf(l.series);
    // 榜上作品 20–45 分（越前面越高）；榜外但認得出作品 10 分
    score += rank === -1 ? 10 : Math.max(20, 45 - rank * 2);
  }

  if (l.fullPrice === null) score -= 20;
  else if (l.fullPrice >= 20000) score += 30;
  else if (l.fullPrice >= 8000) score += 22;
  else if (l.fullPrice >= 3000) score += 12;
  else if (l.fullPrice < 800) score -= 15;

  score += viewBoost(l.recentViews ?? 0);

  if (!l.hasImage) score -= 200;
  if (l.stockStatus === "in_stock") score += 15;
  if (l.stockStatus === "sold_out" || UNAVAILABLE.test(l.name)) score -= 70;
  if (ACCESSORY.test(l.name)) score -= 80;

  return score;
}
