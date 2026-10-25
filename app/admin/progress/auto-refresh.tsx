"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";

// 每 60 秒重新抓一次伺服器資料，讓進度頁「活著」
export default function AutoRefresh() {
  const router = useRouter();
  useEffect(() => {
    const timer = setInterval(() => router.refresh(), 60_000);
    return () => clearInterval(timer);
  }, [router]);
  return null;
}
