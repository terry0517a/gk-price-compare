import type { NextConfig } from "next";

// 全站安全標頭：禁止被嵌入別人的網頁（防點擊劫持）、禁止瀏覽器猜檔案類型、
// 外連時不帶完整網址、關閉用不到的裝置權限
const securityHeaders = [
  { key: "X-Frame-Options", value: "DENY" },
  { key: "Content-Security-Policy", value: "frame-ancestors 'none'" },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
];

const nextConfig: NextConfig = {
  // 內嵌資料庫只在本機沒設定 DATABASE_URL 時才載入，不要打包進網站程式
  serverExternalPackages: ["@electric-sql/pglite"],
  async headers() {
    return [{ source: "/:path*", headers: securityHeaders }];
  },
};

export default nextConfig;
