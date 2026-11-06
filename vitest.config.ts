import { defineConfig } from "vitest/config";
import path from "node:path";

export default defineConfig({
  test: {
    environment: "node",
  },
  // 與 tsconfig 的 "@/*" 對應，讓測試能直接 import 使用 @/ 路徑的 route
  resolve: {
    alias: { "@": path.resolve(__dirname) },
  },
});
