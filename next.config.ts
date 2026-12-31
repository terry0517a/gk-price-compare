import type { NextConfig } from "next";

const isDev = process.env.NODE_ENV === "development";

// 內容安全政策：就算哪天頁面被塞進惡意內容，瀏覽器也不會載入外站的程式、不會把表單送到外站、
// 不會被嵌進別人的網頁。商品圖來自各店家的網站，所以圖片開放所有 https 來源。
// 程式與樣式允許 inline：Next.js 自己會在頁面裡放 inline 的啟動程式（要完全禁止得讓每一頁都即時產生，
// 就不能快取了）。開發模式另外需要 eval 與 WebSocket（熱更新用）
const contentSecurityPolicy = [
  "default-src 'self'",
  `script-src 'self' 'unsafe-inline'${isDev ? " 'unsafe-eval'" : ""}`,
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob: https:",
  "font-src 'self' data:",
  `connect-src 'self'${isDev ? " ws: wss:" : ""}`,
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join("; ");

// 全站安全標頭：禁止被嵌入別人的網頁（防點擊劫持）、禁止瀏覽器猜檔案類型、
// 外連時不帶完整網址、關閉用不到的裝置權限、之後一律走 https
const securityHeaders = [
  { key: "X-Frame-Options", value: "DENY" },
  { key: "Content-Security-Policy", value: contentSecurityPolicy },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
  { key: "Strict-Transport-Security", value: "max-age=63072000; includeSubDomains" },
  { key: "Cross-Origin-Opener-Policy", value: "same-origin" },
];

const nextConfig: NextConfig = {
  // 不要在回應裡宣告「這是 Next.js」（X-Powered-By）：沒有用處，只是幫攻擊者省去辨識的功夫
  poweredByHeader: false,
  // 內嵌資料庫只在本機沒設定 DATABASE_URL 時才載入，不要打包進網站程式
  serverExternalPackages: ["@electric-sql/pglite"],
  async headers() {
    return [{ source: "/:path*", headers: securityHeaders }];
  },
};

export default nextConfig;
