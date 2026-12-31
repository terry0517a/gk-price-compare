import type { MetadataRoute } from "next";
import { landingSeries, seriesPath } from "@/lib/landing";
import { SITE_URL } from "./site";

export const dynamic = "force-dynamic";

// 告訴搜尋引擎哪些可以抓。原則：只開放「有快取、不必查資料庫」的入口頁。
//
// 為什麼這麼保守：資料庫用的是免費方案，每被叫醒一次就要算 5 分鐘，一個月能醒著的時間有限。
// 搜尋引擎抓網頁是全天不間斷、一頁一頁來的；讓它逐頁抓八萬多個商品頁、或無限多種篩選組合，
// 資料庫會整天醒著，額度不到月底就用完。所以：
// - 首頁、框畫周邊、找作品、關於、隱私：開放
// - 熱門作品的頁面（/?series=海賊王）：開放，數量有限，而且每晚會先建好快取（lib/site-notify.ts）
// - 商品頁、搜尋與其他篩選、後台、API、18+ 與性感系專區、個人收藏：不開放
// 分享到 LINE／Facebook 時來抓預覽圖的不在此限（那是有人分享才會來一次）
const CLOSED = ["/api/", "/admin", "/adult", "/spicy", "/favorites", "/feedback", "/item/", "/*?"];

// 對台灣訪客沒有幫助、但抓得很兇的（SEO 工具、訓練 AI 用的、其他地區的搜尋引擎）一律不給抓
const BLOCKED_BOTS = [
  "AhrefsBot",
  "SemrushBot",
  "MJ12bot",
  "DotBot",
  "BLEXBot",
  "DataForSeoBot",
  "PetalBot",
  "Bytespider",
  "GPTBot",
  "ClaudeBot",
  "CCBot",
  "Amazonbot",
  "meta-externalagent",
  "YandexBot",
  "Baiduspider",
  "SeznamBot",
];

// 分享連結時產生預覽卡片的
const PREVIEW_BOTS = [
  "facebookexternalhit",
  "Facebot",
  "Twitterbot",
  "LinkedInBot",
  "Slackbot",
  "Discordbot",
  "TelegramBot",
  "WhatsApp",
];

export default async function robots(): Promise<MetadataRoute.Robots> {
  const series = await landingSeries();
  return {
    rules: [
      {
        userAgent: "*",
        // 結尾的 $ 表示「網址到此為止」：/?series=海賊王 可以，/?series=海賊王&sort=… 不行
        allow: ["/$", ...series.map((name) => `${seriesPath(name)}$`)],
        disallow: CLOSED,
      },
      { userAgent: PREVIEW_BOTS, allow: ["/"], disallow: ["/api/", "/admin"] },
      { userAgent: BLOCKED_BOTS, disallow: ["/"] },
    ],
    sitemap: `${SITE_URL}/sitemap.xml`,
  };
}
