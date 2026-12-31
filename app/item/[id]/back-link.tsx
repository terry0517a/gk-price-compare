"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";

// 「返回列表」：這個分頁逛過站內列表的話回到上一頁（保留搜尋、篩選與已載入的商品）；
// 直接開啟商品連結（沒有站內上一頁）才回到分區首頁
export default function BackLink({ fallback }: { fallback: string }) {
  const router = useRouter();
  return (
    <Link
      href={fallback} prefetch={false}
      onClick={(event) => {
        // 列表元件載入時會留下記號；新分頁直接開商品連結時 history 只有一筆，不會誤退到站外
        let fromList = false;
        try {
          fromList = sessionStorage.getItem("gk-from-list") === "1";
        } catch {
          // 不能用 sessionStorage 就照一般連結走
        }
        if (fromList && window.history.length > 1) {
          event.preventDefault();
          router.back();
        }
      }}
      className="mt-6 inline-block py-1 text-xs text-sky-400 hover:text-sky-300"
    >
      ← 返回列表
    </Link>
  );
}
