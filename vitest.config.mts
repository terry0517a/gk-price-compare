import { defineConfig } from "vitest/config";
import { fileURLToPath } from "node:url";

export default defineConfig({
  test: {
    environment: "node",
    // 內嵌資料庫（PGlite）第一次啟動要幾秒，電腦忙的時候每個檔案的第一個測試會超過預設的 5 秒
    testTimeout: 30000,
    hookTimeout: 30000,
  },
  // 與 tsconfig 的 "@/*" 對應，讓測試能直接 import 使用 @/ 路徑的 route
  resolve: {
    alias: { "@": fileURLToPath(new URL(".", import.meta.url)).replace(/\/$/, "") },
  },
});
