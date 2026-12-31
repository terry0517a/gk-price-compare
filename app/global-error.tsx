"use client"; // 錯誤邊界必須是 Client Component

import { useEffect, type CSSProperties } from "react";
import ErrorMessage from "./error-message";
import { pageTitle } from "./site";
import "./globals.css";

// 連根版面都壞掉時的最後一道：自己帶 <html>、<body> 與樣式，不依賴其他元件
export default function GlobalError({ error, retry }: { error: unknown; retry: () => void }) {
  useEffect(() => {
    console.error(error);
  }, [error]);

  return (
    // 這裡沒有載入網站字型，給變數一個值，否則整條 font-family 會失效變成襯線體
    <html lang="zh-TW" style={{ "--font-geist-sans": "system-ui" } as CSSProperties}>
      <body>
        <title>{pageTitle("網站出了一點問題")}</title>
        <main>
          <ErrorMessage retry={retry} />
        </main>
      </body>
    </html>
  );
}
