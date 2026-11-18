import type { Metadata } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import "./globals.css";
import MotionRoot from "./motion-root";

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

export const metadata: Metadata = {
  title: "GK PRICE RADAR｜GK 代理商比價",
  description: "一站比較多家 GK 代理商的商品價格與庫存",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html
      lang="zh-TW"
      className={`${geistSans.variable} ${geistMono.variable} h-full antialiased`}
    >
      {/* 不可用 flex 佈局：橫向滑動列的內容寬會透過 flex item 的 min-content
          把 main 撐到 max-w 上限（正式編譯版在手機上整頁爆版，2026-10-22 事故） */}
      <body className="min-h-full">
        <div className="accent-line" aria-hidden />
        <MotionRoot />
        {children}
      </body>
    </html>
  );
}
